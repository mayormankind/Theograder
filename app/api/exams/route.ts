import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { parseExamInstruction } from '@/lib/utils/instruction-parser';
import { logActivity } from '@/lib/services/activity-log';
import { withMissingColumnFallback } from '@/lib/db-compat';

// Validation schemas
const createExamSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).nullable().optional(),
  courseCode: z.string().max(32).nullable().optional(),
  courseName: z.string().max(200).nullable().optional(),
  totalMarks: z.number().int().min(1).max(10000),
  duration: z.number().int().min(1).max(1440).nullable().optional(),
  examDate: z.string().max(64).nullable().optional()
    .refine((val) => !val || !Number.isNaN(Date.parse(val)), 'Invalid exam date')
    .transform((val) => (val === undefined ? undefined : val ? new Date(val) : null)),
  examInstructions: z.string().max(5000).nullable().optional(),
  selectionStrategy: z.enum(['BEST_SCORE', 'FIRST_N']).optional(),
});



// GET /api/exams - List exams for the authenticated user
export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { searchParams } = new URL(request.url);
    const page = Math.min(Math.max(parseInt(searchParams.get('page') || '1') || 1, 1), 1000);
    const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '10') || 10, 1), 100);
    const status = searchParams.get('status');
    const search = searchParams.get('search')?.slice(0, 100);

    const skip = (page - 1) * limit;

    // Build where clause
    const where: Prisma.ExamWhereInput = {
      createdById: session.userId,
    };

    if (status && status !== 'ALL') {
      if (!['DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED'].includes(status)) {
        return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
      }
      where.status = status as Prisma.EnumExamStatusFilter;
    }

    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { courseCode: { contains: search, mode: 'insensitive' } },
        { courseName: { contains: search, mode: 'insensitive' } },
      ];
    }

    // Get exams with counts. Prisma selects every Exam column unless told
    // otherwise, including selectionMaxScore, which does not exist on the
    // live DB until migration 20261210161858 is applied. Retry without it
    // so the Exams page loads instead of 500ing; the page never reads that
    // field. The fallback fills it back in as null (its legitimate
    // "not derived yet" value) so both branches return the same shape.
    // Remove the fallback once the migration is deployed.
    // Count only aggregates; it never selects columns, so it is unaffected
    // by the missing column. Started up front so it still runs in parallel
    // with the list query, as before.
    const totalPromise = prisma.exam.count({ where });
    const exams = await withMissingColumnFallback(
      () =>
        prisma.exam.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: 'desc' },
          include: {
            _count: {
              select: {
                scripts: true,
              },
            },
            scripts: {
              where: {
                status: 'GRADED',
              },
              select: {
                id: true,
              },
            },
          },
        }),
      async () => {
        const rows = await prisma.exam.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: 'desc' },
          omit: { selectionMaxScore: true },
          include: {
            _count: {
              select: {
                scripts: true,
              },
            },
            scripts: {
              where: {
                status: 'GRADED',
              },
              select: {
                id: true,
              },
            },
          },
        });
        return rows.map((row) => ({ ...row, selectionMaxScore: null }));
      },
      "exams.selectionMaxScore",
    );
    const total = await totalPromise;

    const mappedExams = exams.map(exam => ({
      ...exam,
      _count: {
        scripts: exam._count?.scripts || 0,
        graded: exam.scripts?.length || 0,
      },
      scripts: undefined, // Keep HTTP response payload lightweight
    }));

    return NextResponse.json({
      exams: mappedExams,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.warn('[exams] fetch failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to fetch exams' },
      { status: 500 }
    );
  }
}

// POST /api/exams - Create a new exam
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { body, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.exam);

    if (bodyError) return bodyError;
    const validatedData = createExamSchema.parse(body);

    const { examInstructions, selectionStrategy, ...rest } = validatedData;

    // Parse instruction if provided
    const parsedInstruction = examInstructions
      ? parseExamInstruction(examInstructions)
      : null;

    // Derive the post-selection max score at creation. ANSWER_ALL counts
    // every question, so the max is the exam total. Choice-based rules
    // (OPEN_CHOICE / COMPULSORY_PLUS_CHOICE) cannot be derived yet: the
    // per-question marks live on the rubric, which does not exist at
    // creation time. Store null so it is filled when a rubric is attached,
    // rather than guessing.
    let selectionMaxScore: number | null = null;
    let selectionMaxScoreWarning: string | null = null;
    if (parsedInstruction) {
      if (parsedInstruction.type === 'ANSWER_ALL') {
        selectionMaxScore = validatedData.totalMarks;
      } else {
        selectionMaxScoreWarning =
          `Selection rule is ${parsedInstruction.type}; selectionMaxScore cannot be derived until a rubric is attached (per-question marks are not known yet).`;
      }
    }

    if (parsedInstruction?.fellBack && parsedInstruction.warning) {
      console.warn('[exams] instruction fallback applied');
    }
    if (selectionMaxScoreWarning) {
      console.warn(`[exams] ${selectionMaxScoreWarning}`);
    }

    // The create writes selectionMaxScore and reads the new row back, so it
    // fails on the live DB until migration 20261210161858 is applied.
    // Retry without the column (it stays null until a rubric is attached,
    // which is its legitimate "not derived yet" state). Remove the fallback
    // once the migration is deployed.
    const exam = await withMissingColumnFallback(
      () =>
        prisma.exam.create({
          data: {
            ...rest,
            examInstructions: examInstructions || null,
            parsedInstruction: parsedInstruction
              ? JSON.parse(JSON.stringify(parsedInstruction))
              : null,
            selectionStrategy: selectionStrategy || 'BEST_SCORE',
            selectionMaxScore,
            createdById: session.userId!,
          },
          include: {
            createdBy: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        }),
      async () => {
        const row = await prisma.exam.create({
          data: {
            ...rest,
            examInstructions: examInstructions || null,
            parsedInstruction: parsedInstruction
              ? JSON.parse(JSON.stringify(parsedInstruction))
              : null,
            selectionStrategy: selectionStrategy || 'BEST_SCORE',
            createdById: session.userId!,
          },
          omit: { selectionMaxScore: true },
          include: {
            createdBy: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        });
        return { ...row, selectionMaxScore: null };
      },
      "exams.selectionMaxScore",
    );

    void logActivity({
      userId: session.userId,
      action: 'EXAM_CREATED',
      resource: 'EXAM',
      resourceId: exam.id,
      metadata: { examTitle: exam.title },
    });

    return NextResponse.json(
      {
        ...exam,
        instructionWarning: parsedInstruction?.warning ?? null,
        selectionMaxScoreWarning,
      },
      { status: 201 },
    );
  } catch (error) {
    console.warn('[exams] create failed', { error: error instanceof Error ? error.name : 'unknown' });
    
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Validation failed' },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: 'Failed to create exam' },
      { status: 500 }
    );
  }
}
