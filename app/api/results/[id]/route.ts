// src/app/api/results/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { withMissingColumnFallback } from '@/lib/db-compat';
import { finalisationBlock } from '@/lib/finalisation';

// GET /api/results/[id] - Get individual result details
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
                status: true,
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
                status: true,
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
              omit: {
                attempted: true,
                answerFound: true,
                needsReview: true,
                reviewReason: true,
              },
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
            needsReview: false,
            reviewReason: null,
          })),
        };
      },
      'question_results.attempted, question_results.answerFound, ' +
        'question_results.needs_review, question_results.review_reason',
    );

    if (!result) {
      return NextResponse.json(
        { error: 'Result not found' },
        { status: 404 }
      );
    }

    // Map the breakdown JSON for easier consumption in the frontend
    const mappedQuestions = result.questions.map(q => {
      const breakdown = (q.breakdown as unknown as Record<string, unknown>) || {};
      const similarities = (breakdown.similarities as number[]) || [];
      const avgSimilarity = similarities.length > 0
        ? similarities.reduce((sum: number, s: number) => sum + s, 0) / similarities.length
        : 0;

      return {
        ...q,
        matchedConcepts: breakdown.matchedConcepts || [],
        partialConcepts: breakdown.partialConcepts || [],
        missingConcepts: breakdown.missingConcepts || [],
        similarityScore: Math.round(avgSimilarity * 100),
      };
    });

    return NextResponse.json({
      ...result,
      questions: mappedQuestions
    });
  } catch (error) {
    console.warn('[results] operation failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to fetch result' },
      { status: 500 }
    );
  }
}

// PUT /api/results/[id]/approve - Approve a single result
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const { id } = await params;
    const existingResult = await prisma.result.findFirst({
      where: { id: id, gradedById: session.userId },
      select: {
        id: true, scriptId: true, totalScore: true, version: true,
        script: { select: { studentId: true } },
        questions: {
          select: { score: true, countedInTotal: true, needsReview: true },
        },
      },
    }).catch(async () => {
      const row = await prisma.result.findFirst({
        where: { id: id, gradedById: session.userId },
        select: {
          id: true, scriptId: true, totalScore: true,
          script: { select: { studentId: true } },
          questions: { select: { score: true, countedInTotal: true } },
        },
      });
      return row
        ? {
            ...row,
            version: 1,
            questions: row.questions.map((q) => ({ ...q, needsReview: false })),
          }
        : null;
    });

    if (!existingResult) {
      return NextResponse.json(
        { error: 'Result not found or access denied' },
        { status: 404 }
      );
    }

    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as { status?: 'APPROVED' | 'REJECTED'; overrides?: unknown; resultIds?: unknown; acknowledgeReview?: unknown };
    const status = body?.status;
    const overrides = body?.overrides;

    if (!status || !['APPROVED', 'REJECTED'].includes(status)) {
      return NextResponse.json(
        { error: 'Invalid status. Must be APPROVED or REJECTED' },
        { status: 400 }
      );
    }

    // Score overrides live on PUT /api/grading/result/[id], which validates
    // ranges, requires a reason and audit-logs the change. This endpoint
    // only approves/rejects; it no longer accepts overrides.
    if (overrides !== undefined && overrides !== null) {
      return NextResponse.json(
        { error: 'Overrides are not accepted here. Use PUT /api/grading/result/[id] with a reason.' },
        { status: 400 }
      );
    }

    if (status === 'APPROVED') {
      const block = finalisationBlock({
        studentId: existingResult.script.studentId,
        totalScore: existingResult.totalScore,
        questions: existingResult.questions,
        acknowledgeReview: body.acknowledgeReview === true,
      });
      if (block) {
        return NextResponse.json(
          { error: block.message, code: block.code },
          { status: 409 },
        );
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.result.update({
        where: { id: id, gradedById: session.userId },
        data: {
          status,
          version: { increment: 1 },
          ...(status === 'APPROVED' && body.acknowledgeReview === true
            ? { reviewAcknowledgedAt: new Date() }
            : {}),
        },
        select: { id: true, scriptId: true, status: true, totalScore: true, maxScore: true },
      });

      // 2. Update script status to GRADED if approved
      if (status === 'APPROVED') {
        await tx.script.update({
          where: { id: updated.scriptId },
          data: { status: 'GRADED' }
        });
      }

      return updated;
    });

    return NextResponse.json({
      message: `Result ${status.toLowerCase()} successfully`,
      result,
    });
  } catch (error) {
    console.warn('[results] operation failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to update result status' },
      { status: 500 }
    );
  }
}
