import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { ACTIVE_RUBRIC_ORDER } from '@/lib/rubric-ownership';
import { deleteFileFromSupabase } from '@/lib/supabase';
import { isSafeOwnedScriptPath, uploadsBucket } from '@/lib/file-validation';
import { parseExamInstruction, validateParsedInstruction } from '@/lib/utils/instruction-parser';
import { requiredDenominator, selectionInstructionError } from '@/lib/utils/answer-selector';
import { withMissingColumnFallback } from '@/lib/db-compat';
import { lockExamRow } from '@/lib/exam-lock';

const updateExamSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  courseCode: z.string().max(32).nullable().optional(),
  courseName: z.string().max(200).nullable().optional(),
  totalMarks: z.number().int().min(1).max(10000).optional(),
  duration: z.number().int().min(1).max(1440).nullable().optional(),
  examDate: z.string().max(64).nullable().optional()
    .refine((val) => !val || !Number.isNaN(Date.parse(val)), 'Invalid exam date')
    .transform((val) => (val === undefined ? undefined : val ? new Date(val) : null)),
  status: z.enum(['DRAFT', 'ACTIVE', 'COMPLETED', 'ARCHIVED']).optional(),
  examInstructions: z.string().max(5000).nullable().optional(),
  selectionStrategy: z.enum(['BEST_SCORE', 'FIRST_N']).optional(),
});

// GET /api/exams/[id] - Get a single exam
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // Prisma selects every Exam column unless told otherwise, including
    // selectionMaxScore, which does not exist on the live DB until migration
    // 20261210161858 is applied. Retry without it so the exam detail loads
    // instead of 500ing. The fallback fills it back in as null (its
    // legitimate "not derived yet" value) so both branches return the same
    // shape. Remove the fallback once the migration is deployed.
    const exam = await withMissingColumnFallback(
      () =>
        prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
          include: {
            createdBy: {
              select: {
                id: true,
                name: true,
              },
            },
            rubrics: {
              where: { createdById: session.userId },
              orderBy: [...ACTIVE_RUBRIC_ORDER],
              include: {
                questions: {
                  include: {
                    points: true,
                  },
                },
              },
            },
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
        const row = await prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
          omit: { selectionMaxScore: true },
          include: {
            createdBy: {
              select: {
                id: true,
                name: true,
              },
            },
            rubrics: {
              where: { createdById: session.userId },
              orderBy: [...ACTIVE_RUBRIC_ORDER],
              include: {
                questions: {
                  include: {
                    points: true,
                  },
                },
              },
            },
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
        if (!row) return row;
        return { ...row, selectionMaxScore: null };
      },
      "exams.selectionMaxScore",
    );

    if (!exam) {
      return NextResponse.json(
        { error: 'Exam not found' },
        { status: 404 }
      );
    }

    const mappedExam = {
      ...exam,
      _count: {
        scripts: exam._count?.scripts || 0,
        graded: exam.scripts?.length || 0,
      },
      scripts: undefined, // Keep HTTP response payload lightweight
    };

    return NextResponse.json(mappedExam);
  } catch (error) {
    console.warn('[exams] fetching exam failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to fetch exam' },
      { status: 500 }
    );
  }
}

// PATCH /api/exams/[id] - Update an exam (full or partial)
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // Check if exam exists and belongs to user. Same missing-column
    // fallback as GET above: selectionMaxScore does not exist on the live
    // DB until migration 20261210161858 is applied.
    const existingExam = await withMissingColumnFallback(
      () =>
        prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
        }),
      async () => {
        const row = await prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
          omit: { selectionMaxScore: true },
        });
        if (!row) return row;
        return { ...row, selectionMaxScore: null };
      },
      "exams.selectionMaxScore",
    );

    if (!existingExam) {
      return NextResponse.json(
        { error: 'Exam not found' },
        { status: 404 }
      );
    }

    const { body, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.exam);

    if (bodyError) return bodyError;
    const validatedData = updateExamSchema.parse(body);

    const { examInstructions, selectionStrategy, ...rest } = validatedData;

    // Clearing instructions clears the parsed rule too; a stale
    // rule must never keep driving totals after removal.
    const instructionProvided = examInstructions !== undefined;
    const parsedInstruction = examInstructions
      ? parseExamInstruction(examInstructions)
      : null;
    const effectiveInstruction = instructionProvided
      ? parsedInstruction
      : validateParsedInstruction(existingExam.parsedInstruction);
    const effectiveTotalMarks = rest.totalMarks ?? existingExam.totalMarks;
    let selectionMaxScore: number | null | undefined;
    if (instructionProvided || rest.totalMarks !== undefined) {
      if (!effectiveInstruction || effectiveInstruction.type === 'ANSWER_ALL') {
        selectionMaxScore = effectiveTotalMarks;
      } else {
        const activeRubric = await prisma.rubric.findFirst({
          where: { examId: id, isActive: true },
          select: { questions: { select: { id: true, questionId: true, maxScore: true } } },
        }).catch(() => null);
        if (activeRubric && instructionProvided) {
          const selectionError = selectionInstructionError(
            activeRubric.questions.map((q) => ({
              id: q.id, questionId: q.questionId, score: 0,
              maxScore: q.maxScore, documentOrder: 0,
            })),
            effectiveInstruction,
          );
          if (selectionError) {
            return NextResponse.json({ error: selectionError }, { status: 400 });
          }
        }
        selectionMaxScore = activeRubric
          ? requiredDenominator(
              activeRubric.questions.map((q) => ({
                id: q.id, questionId: q.questionId, score: 0,
                maxScore: q.maxScore, documentOrder: 0,
              })),
              effectiveInstruction,
            )
          : null;
      }
    }
    const instructionData = instructionProvided
      ? {
          examInstructions: examInstructions || null,
          parsedInstruction: parsedInstruction
            ? JSON.parse(JSON.stringify(parsedInstruction))
            : null,
        }
      : {};

    // CAS on updatedAt: a concurrent exam edit (especially an
    // instruction change) between the read above and this write
    // is refused instead of clobbered. The selectionMaxScore
    // column may not exist pre-migration; retry without it.
    const casUpdate = async (includeSelectionMax: boolean) => {
      // Exam lock (round 6): instruction/strategy edits serialise
      // against override re-selection and grading saves, which
      // re-read the rule under the same lock.
      return prisma.$transaction(async (tx) => {
      if (!(await lockExamRow(tx, id, session.userId!))) {
        throw new Error('EXAM_NOT_FOUND');
      }
      const cas = await tx.exam.updateMany({
        where: {
          id: id, createdById: session.userId,
          updatedAt: existingExam.updatedAt,
        },
        data: {
          ...rest,
          ...instructionData,
          ...(includeSelectionMax && selectionMaxScore !== undefined
            ? { selectionMaxScore }
            : {}),
          ...(selectionStrategy !== undefined && { selectionStrategy }),
        },
      });
      if (cas.count !== 1) throw new Error('EXAM_VERSION_CONFLICT');
      const row = includeSelectionMax
        ? await tx.exam.findFirst({
            where: { id: id, createdById: session.userId },
            include: { createdBy: { select: { id: true, name: true } } },
          })
        : await tx.exam.findFirst({
            where: { id: id, createdById: session.userId },
            omit: { selectionMaxScore: true },
            include: { createdBy: { select: { id: true, name: true } } },
          }).then((r) => (r ? { ...r, selectionMaxScore: null } : r));
      if (!row) throw new Error('EXAM_NOT_FOUND');
      return row;
      });
    };
    const updatedExam = await withMissingColumnFallback(
      () => casUpdate(true),
      () => casUpdate(false),
      "exams.selectionMaxScore",
    );

    return NextResponse.json({
      ...updatedExam,
      instructionWarning: parsedInstruction?.warning ?? null,
    });
  } catch (error) {
    console.warn('[exams] updating exam failed', { error: error instanceof Error ? error.name : 'unknown' });
    
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Validation failed' },
        { status: 400 }
      );
    }
    if (error instanceof Error && error.message === 'EXAM_VERSION_CONFLICT') {
      return NextResponse.json(
        { error: 'This exam changed since you opened it. Reload and try again.', code: 'EXAM_VERSION_CONFLICT' },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { error: 'Failed to update exam' },
      { status: 500 }
    );
  }
}

// DELETE /api/exams/[id] - Delete an exam
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // Check if exam exists and belongs to user. Same missing-column
    // fallback as GET above: selectionMaxScore does not exist on the live
    // DB until migration 20261210161858 is applied.
    const existingExam = await withMissingColumnFallback(
      () =>
        prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
        }),
      async () => {
        const row = await prisma.exam.findFirst({
          where: {
            id: id,
            createdById: session.userId,
          },
          omit: { selectionMaxScore: true },
        });
        if (!row) return row;
        return { ...row, selectionMaxScore: null };
      },
      "exams.selectionMaxScore",
    );

    if (!existingExam) {
      return NextResponse.json(
        { error: 'Exam not found' },
        { status: 404 }
      );
    }

    const scripts = await prisma.script.findMany({
      where: { examId: id },
      select: { filePath: true },
    });
    await prisma.notificationOutbox.deleteMany({ where: { examId: id } }).catch(() => ({ count: 0 }));
    await prisma.$transaction(async (tx) => {
      await tx.gradingBatchAttempt.deleteMany({ where: { examId: id } });
      await tx.result.deleteMany({ where: { examId: id } });
      await tx.script.deleteMany({ where: { examId: id } });
      // Non-owned rubrics are detached, never deleted or left
      // blocking the exam delete on a foreign key.
      await tx.rubric.updateMany({
        where: { examId: id, createdById: { not: session.userId } },
        data: { examId: null, isActive: false, version: { increment: 1 } },
      });
      await tx.rubric.deleteMany({ where: { examId: id, createdById: session.userId } });
      await tx.exam.deleteMany({ where: { id, createdById: session.userId } });
    });
    let storageCleanupFailed = 0;
    for (const script of scripts) {
      if (isSafeOwnedScriptPath(script.filePath, session.userId!, id)) {
        const ok = await deleteFileFromSupabase(uploadsBucket(), script.filePath)
          .then(() => true)
          .catch(() => false);
        if (!ok) storageCleanupFailed += 1;
      }
    }
    return NextResponse.json({
      message: storageCleanupFailed
        ? 'Exam deleted, but some uploaded files could not be removed from storage.'
        : 'Exam deleted successfully',
      storageCleanupFailed,
    });
  } catch (error) {
    console.warn('[exams] deleting exam failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to delete exam' },
      { status: 500 }
    );
  }
}
