// app/api/rubrics/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { rubricListWhere } from '@/lib/rubric-ownership';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import { readJsonWithCap, JSON_BODY_CAPS } from '@/lib/body-cap';
import { rubricQuestionSchema, validateRubricQuestions } from '@/lib/rubric-validation';

// Validation schemas
const createRubricSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional(),
  examId: z.string().max(64).optional(),
  isTemplate: z.boolean().optional().default(false),
  questions: z.array(rubricQuestionSchema).min(1).max(100),
}).strict();

// GET /api/rubrics - List rubrics for the authenticated user
export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { searchParams } = new URL(request.url);
    const page = Math.min(Math.max(parseInt(searchParams.get('page') || '1') || 1, 1), 1000);
    const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '10') || 10, 1), 100);
    const includeTemplates = searchParams.get('templates') === 'true';
    const examId = searchParams.get('examId');
    const search = searchParams.get('search');

    const skip = (page - 1) * limit;

    if (examId) {
      const exam = await prisma.exam.findFirst({
        where: { id: examId, createdById: session.userId },
        select: { id: true },
      });
      if (!exam) {
        return NextResponse.json({ error: 'Exam not found or access denied' }, { status: 404 });
      }
    }
    const where = rubricListWhere(session.userId!, {
      includeTemplates, examId, search,
    });

    const [rubrics, total] = await Promise.all([
      prisma.rubric.findMany({
        where,
        skip,
        take: limit,
        orderBy: { updatedAt: 'desc' },
        include: {
          questions: {
            include: {
              points: true,
            },
          },
          exam: {
            select: {
              id: true,
              title: true,
              courseCode: true,
              courseName: true,
            },
          },
        },
      }),
      prisma.rubric.count({ where }),
    ]);

    // Template rubrics from other lecturers: no owner id, no linked
    // exam metadata.
    const visibleRubrics = rubrics.map((rubric) => {
      if (rubric.createdById === session.userId) return rubric;
      const rest = { ...rubric } as Record<string, unknown>;
      delete rest.createdById;
      return { ...rest, exam: null };
    });
    return NextResponse.json({
      rubrics: visibleRubrics,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.warn('[rubrics] fetch failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to fetch rubrics' },
      { status: 500 }
    );
  }
}

// POST /api/rubrics - Create a new rubric
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const limited = await consumeRateLimit({
      action: 'rubric-create', identifiers: [`user:${session.userId}`],
      limit: 60, windowSeconds: 60 * 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);
    const ownedCount = await prisma.rubric.count({
      where: { createdById: session.userId },
    });
    if (ownedCount >= 500) {
      return NextResponse.json(
        { error: 'Rubric limit reached for this account' },
        { status: 409 },
      );
    }
    const { body, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.rubric);
    if (bodyError) return bodyError;
    const validatedData = createRubricSchema.parse(body);
    const rubricError = validateRubricQuestions(validatedData.questions);
    if (rubricError) {
      return NextResponse.json({ error: rubricError }, { status: 400 });
    }

    // Calculate total marks
    const totalMarks = validatedData.questions.reduce(
      (acc, q) => acc + q.maxScore, 
      0
    );

    if (validatedData.examId) {
      const exam = await prisma.exam.findFirst({
        where: { id: validatedData.examId, createdById: session.userId },
        select: { id: true },
      });
      if (!exam) {
        return NextResponse.json({ error: 'Exam not found or access denied' }, { status: 404 });
      }
    }
    const rubric = await prisma.$transaction(async (tx) => {
      if (validatedData.examId) {
        // Lock the exam row: concurrent rubric writes serialise, so
        // exactly one active rubric survives.
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "exams"
          WHERE "id" = ${validatedData.examId} AND "createdById" = ${session.userId}
          FOR UPDATE`;
        if (locked.length !== 1) throw new Error('EXAM_NOT_FOUND');
        await tx.rubric.updateMany({
          where: { examId: validatedData.examId, isActive: true },
          data: { isActive: false, version: { increment: 1 } },
        });
      }
      return tx.rubric.create({
      data: {
        title: validatedData.title,
        description: validatedData.description,
        totalMarks,
        isTemplate: validatedData.isTemplate,
        isActive: Boolean(validatedData.examId),
        examId: validatedData.examId,
        createdById: session.userId!,
        questions: {
          create: validatedData.questions.map((q, index) => ({
            questionId: q.questionId || `Q${index + 1}`,
            question: q.question,
            maxScore: q.maxScore,
            points: {
              create: q.points.map(point => ({
                point: point.point,
                weight: point.weight,
                maxScore: point.maxScore,
              })),
            },
          })),
        },
      },
      include: {
        questions: {
          include: {
            points: true,
          },
        },
      },
      });
    });

    return NextResponse.json(rubric, { status: 201 });
  } catch (error) {
    console.warn('[rubrics] create failed', { error: error instanceof Error ? error.name : 'unknown' });
    
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Validation failed' },
        { status: 400 }
      );
    }

    if (error instanceof Error && error.message === 'EXAM_NOT_FOUND') {
      return NextResponse.json({ error: 'Exam not found or access denied' }, { status: 404 });
    }
    return NextResponse.json(
      { error: 'Failed to create rubric' },
      { status: 500 }
    );
  }
}
