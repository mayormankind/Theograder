import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { logActivity } from '@/lib/services/activity-log';
import { withMissingColumnFallback } from '@/lib/db-compat';

const updateResultSchema = z.object({
  status: z.enum(['PENDING', 'REVIEWED', 'APPROVED', 'REJECTED']).optional(),
  feedback: z.string().optional(),
  // Required whenever questionOverrides are present: every manual score
  // change must be justified for the audit trail.
  reason: z.string().min(1, 'Reason is required when overriding scores').optional(),
  questionOverrides: z.array(z.object({
    questionId: z.string(),
    score: z.number(),
    feedback: z.string().optional(),
  })).optional(),
}).refine(
  (data) =>
    !(data.questionOverrides && data.questionOverrides.length > 0) ||
    (data.reason !== undefined && data.reason.trim().length > 0),
  {
    message: 'Reason is required when overriding scores',
    path: ['reason'],
  },
);

// GET /api/grading/result/[id] - Get full result detail
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // The questions include selects every QuestionResult column, including
    // attempted/answerFound, which do not exist on the live DB until
    // migration 20261210171500 is applied. Retry without them so this
    // endpoint loads instead of 500ing. Remove the fallback once the
    // migration is deployed.
    const result = await withMissingColumnFallback(
      () =>
        prisma.result.findFirst({
          where: {
            id: id,
            gradedById: session.userId,
          },
          include: {
            script: {
              select: {
                id: true,
                filename: true,
                originalName: true,
                studentId: true,
                studentName: true,
                extractedText: true,
                filePath: true,
              },
            },
            exam: {
              select: {
                id: true,
                title: true,
                courseCode: true,
                courseName: true,
                totalMarks: true,
              },
            },
            questions: {
              include: {
                rubricQuestion: {
                  include: {
                    points: true,
                  },
                },
              },
              orderBy: {
                questionId: 'asc',
              },
            },
          },
        }),
      async () => {
        const row = await prisma.result.findFirst({
          where: {
            id: id,
            gradedById: session.userId,
          },
          include: {
            script: {
              select: {
                id: true,
                filename: true,
                originalName: true,
                studentId: true,
                studentName: true,
                extractedText: true,
                filePath: true,
              },
            },
            exam: {
              select: {
                id: true,
                title: true,
                courseCode: true,
                courseName: true,
                totalMarks: true,
              },
            },
            questions: {
              omit: { attempted: true, answerFound: true },
              include: {
                rubricQuestion: {
                  include: {
                    points: true,
                  },
                },
              },
              orderBy: {
                questionId: 'asc',
              },
            },
          },
        });
        // Fill the omitted columns back in with their schema defaults so
        // both branches return the same shape.
        if (!row) return row;
        return {
          ...row,
          questions: row.questions.map((q) => ({
            ...q,
            attempted: false,
            answerFound: false,
          })),
        };
      },
      "question_results.attempted, question_results.answerFound",
    );

    if (!result) {
      return NextResponse.json(
        { error: 'Result not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error('Error fetching result:', error);
    return NextResponse.json(
      { error: 'Failed to fetch result' },
      { status: 500 }
    );
  }
}

// PUT /api/grading/result/[id] - Update result (lecturer override)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // `questions: true` selects every QuestionResult column, including
    // attempted/answerFound, which do not exist on the live DB until
    // migration 20261210171500 is applied. Retry without them so overrides
    // keep working. Remove the fallback once the migration is deployed.
    const existingResult = await withMissingColumnFallback(
      () =>
        prisma.result.findFirst({
          where: {
            id: id,
            gradedById: session.userId,
          },
          include: {
            questions: true,
          },
        }),
      async () => {
        const row = await prisma.result.findFirst({
          where: {
            id: id,
            gradedById: session.userId,
          },
          include: {
            questions: {
              omit: { attempted: true, answerFound: true },
            },
          },
        });
        // Fill the omitted columns back in with their schema defaults so
        // both branches return the same shape.
        if (!row) return row;
        return {
          ...row,
          questions: row.questions.map((q) => ({
            ...q,
            attempted: false,
            answerFound: false,
          })),
        };
      },
      "question_results.attempted, question_results.answerFound",
    );

    if (!existingResult) {
      return NextResponse.json(
        { error: 'Result not found or access denied' },
        { status: 404 }
      );
    }

    const body = await request.json();
    const validatedData = updateResultSchema.parse(body);

    // Validate overrides up front: every override must target a known
    // question and stay within 0..maxScore for that question.
    const newScores = new Map<string, number>();
    const overrideDetails: {
      questionResultId: string;
      questionId: string;
      previousScore: number;
      newScore: number;
      feedback?: string;
    }[] = [];

    if (validatedData.questionOverrides && validatedData.questionOverrides.length > 0) {
      for (const override of validatedData.questionOverrides) {
        const questionResult = existingResult.questions.find(
          q => q.questionId === override.questionId
        );

        if (!questionResult) {
          return NextResponse.json(
            { error: `Unknown question: ${override.questionId}` },
            { status: 400 }
          );
        }

        if (
          !Number.isFinite(override.score) ||
          override.score < 0 ||
          override.score > questionResult.maxScore
        ) {
          return NextResponse.json(
            { error: `Score for ${override.questionId} must be between 0 and ${questionResult.maxScore}` },
            { status: 400 }
          );
        }

        newScores.set(questionResult.id, override.score);
        overrideDetails.push({
          questionResultId: questionResult.id,
          questionId: override.questionId,
          previousScore: questionResult.score,
          newScore: override.score,
          feedback: override.feedback,
        });
      }
    }

    // The final update reads back every QuestionResult column, including
    // attempted/answerFound, which do not exist on the live DB until
    // migration 20261210171500 is applied. If the read-back fails for that
    // reason the whole transaction rolls back, so retrying it without those
    // columns is safe. Remove the fallback once the migration is deployed.
    // (The per-question updates select only id: their return value is
    // unused, so they never touch the missing columns in either mode.)
    const runUpdate = (tolerant: boolean) =>
      prisma.$transaction(async (tx) => {
        // Apply question overrides, preserving the first original score so a
        // repeat override does not overwrite the audit trail.
        for (const detail of overrideDetails) {
          const questionResult = existingResult.questions.find(
            q => q.id === detail.questionResultId
          )!;

          await tx.questionResult.update({
            where: { id: questionResult.id },
            data: {
              score: detail.newScore,
              feedback: detail.feedback,
              overridden: true,
              originalScore: questionResult.overridden
                ? (questionResult.originalScore ?? questionResult.score)
                : questionResult.score,
            },
            select: { id: true },
          });
        }

        // Recompute the total from counted-in-total questions only, using the
        // new scores where an override was applied. A status-only update
        // (no overrides) leaves the stored total untouched.
        const totalScore = overrideDetails.length > 0
          ? existingResult.questions
              .filter(q => q.countedInTotal)
              .reduce(
                (sum, q) => sum + (newScores.get(q.id) ?? q.score),
                0
              )
          : existingResult.totalScore;

        const questionsInclude = tolerant
          ? {
              omit: { attempted: true, answerFound: true },
              include: {
                rubricQuestion: {
                  include: {
                    points: true,
                  },
                },
              },
            }
          : {
              include: {
                rubricQuestion: {
                  include: {
                    points: true,
                  },
                },
              },
            };

        // Update main result
        const result = await tx.result.update({
          where: { id: id },
          data: {
            status: validatedData.status || existingResult.status,
            feedback: validatedData.feedback,
            totalScore,
          },
          include: {
            questions: questionsInclude,
          },
        });

        return result;
      });

    const updatedResult = await withMissingColumnFallback(
      () => runUpdate(false),
      () => runUpdate(true),
      "question_results.attempted, question_results.answerFound",
    );

    // Audit-log every override with its reason and before/after scores.
    for (const detail of overrideDetails) {
      await logActivity({
        userId: session.userId,
        action: 'RESULT_OVERRIDDEN',
        resource: 'RESULT',
        resourceId: id,
        metadata: {
          reason: validatedData.reason,
          questionId: detail.questionId,
          previousScore: detail.previousScore,
          newScore: detail.newScore,
        },
      });
    }

    // Log recent activity
    await prisma.activityLog.create({
      data: {
        userId: session.userId,
        action: 'REVIEWED',
        resource: 'RESULT',
        resourceId: id,
        metadata: { status: validatedData.status || existingResult.status },
      },
    }).catch(err => console.error('Failed to log script reviewed activity:', err));

    return NextResponse.json(updatedResult);
  } catch (error) {
    console.error('Error updating result:', error);
    
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Validation failed', details: error.issues },
        { status: 400 }
      );
    }

    return NextResponse.json(
      { error: 'Failed to update result' },
      { status: 500 }
    );
  }
}
