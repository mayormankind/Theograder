// src/app/api/results/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { withMissingColumnFallback } from '@/lib/db-compat';
import { finalisationBlock } from '@/lib/finalisation';
import { duplicateMatricExists, lockExamRow } from '@/lib/exam-lock';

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
                documentOrder: true,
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
            documentOrder: null,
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
        id: true, scriptId: true, totalScore: true, maxScore: true, version: true,
        script: { select: { studentId: true, status: true, examId: true } },
        questions: {
          select: { score: true, maxScore: true, countedInTotal: true, needsReview: true },
        },
      },
    }).catch(async () => {
      const row = await prisma.result.findFirst({
        where: { id: id, gradedById: session.userId },
        select: {
          id: true, scriptId: true, totalScore: true, maxScore: true,
          script: { select: { studentId: true, status: true, examId: true } },
          questions: { select: { score: true, maxScore: true, countedInTotal: true } },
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
    const body = (rawBody ?? {}) as { status?: 'APPROVED' | 'REJECTED'; overrides?: unknown; resultIds?: unknown; acknowledgeReview?: unknown; expectedVersion?: unknown };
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

    // Required CAS token + PROCESSING fence.
    if (
      typeof body.expectedVersion !== 'number' ||
      !Number.isInteger(body.expectedVersion) ||
      body.expectedVersion !== existingResult.version
    ) {
      return NextResponse.json(
        { error: 'This result changed since you opened it. Reload and try again.', code: 'RESULT_VERSION_CONFLICT' },
        { status: 409 },
      );
    }
    if (existingResult.script.status === 'PROCESSING') {
      return NextResponse.json(
        { error: 'This script is being re-graded. Wait for grading to finish, then reload.', code: 'SCRIPT_PROCESSING' },
        { status: 409 },
      );
    }
    if (status === 'APPROVED') {
      const duplicate = existingResult.script.studentId
        ? await prisma.script.findFirst({
            where: {
              examId: existingResult.script.examId,
              studentId: existingResult.script.studentId,
              id: { not: existingResult.scriptId },
            },
            select: { id: true },
          })
        : null;
      const block = finalisationBlock({
        studentId: existingResult.script.studentId,
        duplicateMatric: Boolean(duplicate),
        totalScore: existingResult.totalScore,
        maxScore: existingResult.maxScore,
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

    const expectedVersion = body.expectedVersion as number;
    const result = await prisma.$transaction(async (tx) => {
      // Round 5: exam lock first, then script lock, then a fresh
      // duplicate-matric check inside the transaction. The
      // pre-check above only fails fast; this re-check is the
      // one that serialises against a concurrent matric
      // correction or approval in the same exam.
      if (
        !(await lockExamRow(
          tx,
          existingResult.script.examId,
          session.userId!,
        ))
      ) {
        throw new Error('RESULT_NOT_FOUND');
      }
      const lockedScript = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT "status" FROM "scripts"
        WHERE "id" = ${existingResult.scriptId}
        FOR UPDATE`;
      if (lockedScript.length !== 1) throw new Error('RESULT_NOT_FOUND');
      if (lockedScript[0].status === 'PROCESSING') {
        throw new Error('SCRIPT_PROCESSING');
      }
      if (status === 'APPROVED') {
        const freshScript = await tx.script.findFirst({
          where: { id: existingResult.scriptId },
          select: { studentId: true, examId: true },
        });
        if (!freshScript || freshScript.examId !== existingResult.script.examId) {
          throw new Error('RESULT_NOT_FOUND');
        }
        const duplicate = freshScript.studentId
          ? await duplicateMatricExists(tx, {
              examId: freshScript.examId,
              studentId: freshScript.studentId,
              excludeScriptId: existingResult.scriptId,
            })
          : false;
        const block = finalisationBlock({
          studentId: freshScript.studentId,
          duplicateMatric: duplicate,
          totalScore: existingResult.totalScore,
          maxScore: existingResult.maxScore,
          questions: existingResult.questions,
          acknowledgeReview: body.acknowledgeReview === true,
        });
        if (block) {
          throw Object.assign(new Error(block.message), { code: block.code });
        }
      }
      const cas = await tx.result.updateMany({
        where: {
          id: id, gradedById: session.userId, version: expectedVersion,
        },
        data: {
          status,
          version: { increment: 1 },
          ...(status === 'APPROVED' && body.acknowledgeReview === true
            ? { reviewAcknowledgedAt: new Date() }
            : {}),
        },
      });
      if (cas.count !== 1) throw new Error('RESULT_VERSION_CONFLICT');
      if (status === 'APPROVED') {
        await tx.script.updateMany({
          where: {
            id: existingResult.scriptId,
            status: { not: 'PROCESSING' },
          },
          data: { status: 'GRADED' },
        });
      }
      const updated = await tx.result.findFirst({
        where: { id: id, gradedById: session.userId },
        select: {
          id: true, scriptId: true, status: true,
          totalScore: true, maxScore: true, version: true,
        },
      });
      if (!updated) throw new Error('RESULT_NOT_FOUND');
      return updated;
    });

    return NextResponse.json({
      message: `Result ${status.toLowerCase()} successfully`,
      result,
    });
  } catch (error) {
    const blockCode = (error as { code?: unknown })?.code;
    if (
      error instanceof Error &&
      typeof blockCode === 'string' &&
      blockCode.startsWith('MATRIC_')
    ) {
      return NextResponse.json(
        { error: error.message, code: blockCode },
        { status: 409 },
      );
    }
    if (
      error instanceof Error &&
      (error.message === 'RESULT_VERSION_CONFLICT' ||
        error.message === 'SCRIPT_PROCESSING')
    ) {
      return NextResponse.json(
        { error: 'This result changed since you opened it. Reload and try again.', code: error.message },
        { status: 409 },
      );
    }
    console.warn('[results] operation failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to update result status' },
      { status: 500 }
    );
  }
}
