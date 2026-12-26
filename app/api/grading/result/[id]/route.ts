import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { sanitizeActivityMetadata } from '@/lib/services/activity-log';
import { validateParsedInstruction } from '@/lib/utils/instruction-parser';
import { requiredDenominator, selectionInstructionError } from '@/lib/utils/answer-selector';
import { normalizeQuestionLabel } from '@/lib/utils/question-label';
import {
  finalisationBlock,
  LOW_CONFIDENCE_REVIEW_REASON,
  newlyCountedLowConfidenceIds,
  normalizeConfidenceThreshold,
} from '@/lib/finalisation';
import { withMissingColumnFallback } from '@/lib/db-compat';
import { reselectionAfterOverride } from '@/lib/utils/answer-selector';
import { duplicateMatricExists, lockExamRow } from '@/lib/exam-lock';
import type { ParsedInstruction } from '@/lib/utils/instruction-parser';
import {
  round2,
  selectionExcludedReason,
  sumCountedScores,
} from '@/lib/utils/result-totals';

const updateResultSchema = z.object({
  status: z.enum(['PENDING', 'REVIEWED', 'APPROVED', 'REJECTED']).optional(),
  feedback: z.string().max(2000).optional(),
  acknowledgeReview: z.boolean().optional(),
  // Required CAS token: the result version the lecturer read.
  expectedVersion: z.number().int().min(1),
  // Required whenever questionOverrides are present: every manual score
  // change must be justified for the audit trail.
  reason: z.string().trim().min(1).max(1000).optional(),
  questionOverrides: z.array(z.object({
    questionId: z.string().trim().min(1).max(32),
    score: z.number().finite(),
    feedback: z.string().max(2000).optional(),
  })).max(100).optional(),
}).strict().refine(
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

    // Missing-column fallback (PR #5 db-compat, extended for the
    // needs_review columns): the questions include selects every
    // QuestionResult column, so retry omitting not-yet-migrated
    // columns and fill schema defaults back in.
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
        const row = await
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

    return NextResponse.json(result);
  } catch (error) {
    console.warn('[results] operation failed', { error: error instanceof Error ? error.name : 'unknown' });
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
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { id } = await params;

    // Missing-column fallback as in GET above; the exam selection
    // fields and question ordering from the override re-selection
    // logic are kept in both branches.
    const existingResult = await withMissingColumnFallback(
      () =>
      prisma.result.findFirst({
            where: {
              id: id,
              gradedById: session.userId,
            },
            include: {
              questions: {
                orderBy: { questionId: 'asc' },
              },
              script: { select: { studentId: true, status: true, examId: true } },
              exam: {
                select: {
                  parsedInstruction: true,
                  selectionStrategy: true,
                },
              },
            },
          }),
      async () => {
        const row = await
          prisma.result.findFirst({
                where: {
                  id: id,
                  gradedById: session.userId,
                },
                include: {
                  questions: {
                    omit: {
                      attempted: true,
                      answerFound: true,
                      needsReview: true,
                      reviewReason: true,
                      documentOrder: true,
                    },
                    orderBy: { questionId: 'asc' },
                  },
                  script: { select: { studentId: true, status: true, examId: true } },
                  exam: {
                    select: {
                      parsedInstruction: true,
                      selectionStrategy: true,
                    },
                  },
                },
              });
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

    if (!existingResult) {
      return NextResponse.json(
        { error: 'Result not found or access denied' },
        { status: 404 }
      );
    }

    const { body, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);

    if (bodyError) return bodyError;
    const validatedData = updateResultSchema.parse(body);

    // Fence re-grading: while a script is PROCESSING its result is
    // about to be replaced; an override now would be lost or,
    // worse, land on the new result. Refuse until grading settles.
    if (existingResult.script?.status === 'PROCESSING') {
      return NextResponse.json(
        {
          error: 'This script is being re-graded. Wait for grading to finish, then reload before correcting scores.',
          code: 'SCRIPT_PROCESSING',
        },
        { status: 409 },
      );
    }
    if (validatedData.expectedVersion !== existingResult.version) {
      return NextResponse.json(
        { error: 'This result changed since you opened it. Reload and try again.', code: 'RESULT_VERSION_CONFLICT' },
        { status: 409 },
      );
    }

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
      const seenQuestions = new Set<string>();
      for (const override of validatedData.questionOverrides) {
        const normalizedOverrideId = normalizeQuestionLabel(override.questionId);
        if (seenQuestions.has(normalizedOverrideId)) {
          return NextResponse.json(
            { error: `Duplicate override for question: ${override.questionId}` },
            { status: 400 },
          );
        }
        seenQuestions.add(normalizedOverrideId);
        const questionResult = existingResult.questions.find(
          q => normalizeQuestionLabel(q.questionId) === normalizedOverrideId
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

    // Re-run the same answer selection used at grading time (exam
    // instruction + strategy) with the corrected scores on EVERY
    // override (round 5), not only when the corrected question was
    // excluded: under BEST_SCORE, lowering a counted score below
    // an excluded answer reselects that answer in and drops the
    // lowered one; under FIRST_N, selection follows the persisted
    // document order and score changes never move an answer in or
    // out. A corrected question that still does not earn a place
    // keeps its new score, stays visible as not counted, and
    // selectionNote says so plainly.
    const rawInstruction = existingResult.exam?.parsedInstruction;
    const instruction: ParsedInstruction | null = rawInstruction
      ? validateParsedInstruction(rawInstruction)
      : null;
    if (rawInstruction && !instruction && overrideDetails.length > 0) {
      return NextResponse.json(
        { error: 'This exam has an invalid answer-selection rule, so the correction cannot be applied safely. The score was not changed.' },
        { status: 400 },
      );
    }
    const strategy =
      existingResult.exam?.selectionStrategy === 'FIRST_N'
        ? 'FIRST_N'
        : 'BEST_SCORE';
    if (instruction && overrideDetails.length > 0) {
      const selectionError = selectionInstructionError(
        existingResult.questions.map((q, index) => ({
          id: q.id, questionId: q.questionId,
          score: newScores.get(q.id) ?? q.score,
          maxScore: q.maxScore, documentOrder: q.documentOrder ?? index,
        })),
        instruction,
      );
      if (selectionError) {
        return NextResponse.json({ error: selectionError }, { status: 400 });
      }
    }

    const overridesNotCounted = overrideDetails.some((detail) => {
      const q = existingResult.questions.find(
        (row) => row.id === detail.questionResultId,
      );
      return q !== undefined && !q.countedInTotal;
    });

    if (overridesNotCounted && !instruction) {
      // Without the exam's selection rule we cannot tell which counted
      // answer this correction should replace, so block rather than
      // guess or silently drop the lecturer's marks.
      return NextResponse.json(
        {
          error:
            'This question is not counted in the total, and this exam has no saved rule for which answers count, so the correction cannot be applied safely. The score was not changed.',
        },
        { status: 400 },
      );
    }

    let countedIds: Set<string> | null = null;
    let selectionNote: string | null = null;

    if (overrideDetails.length > 0 && instruction) {
      const selection = reselectionAfterOverride(
        existingResult.questions.map((q) => ({
          id: q.id,
          questionId: q.questionId,
          score: newScores.get(q.id) ?? q.score,
          maxScore: q.maxScore,
          countedInTotal: q.countedInTotal,
          documentOrder: q.documentOrder,
          attempted: q.attempted,
        })),
        instruction,
        strategy,
      );
      countedIds = selection.countedIds;

      const label = (questionResultId: string) =>
        existingResult.questions.find((q) => q.id === questionResultId)
          ?.questionId ?? 'The corrected question';
      const notes: string[] = [];
      for (const detail of overrideDetails) {
        const wasCounted = existingResult.questions.find(
          (q) => q.id === detail.questionResultId,
        )?.countedInTotal;
        if (!wasCounted && countedIds.has(detail.questionResultId)) {
          notes.push(
            `${label(detail.questionResultId)} now counts toward the total.`,
          );
        } else if (!wasCounted && !countedIds.has(detail.questionResultId)) {
          notes.push(
            strategy === 'BEST_SCORE'
              ? `${label(detail.questionResultId)} was saved but still does not count toward the total, because the counted answers scored higher. It stays visible under "Not counted".`
              : `${label(detail.questionResultId)} was saved but still does not count toward the total, because this exam counts the first answers given. It stays visible under "Not counted".`,
          );
        }
      }
      const dropped = existingResult.questions.filter(
        (q) => q.countedInTotal && !countedIds!.has(q.id),
      );
      for (const q of dropped) {
        notes.push(
          `${q.questionId} no longer counts toward the total. It stays visible under "Not counted".`,
        );
      }
      selectionNote = notes.length > 0 ? notes.join(' ') : null;
    }

    // Round 6 (M1): an answer swapped into the counted set by
    // re-selection was excluded at grading time, so its confidence
    // was never flagged. Evaluate newly counted answers against
    // the lecturer's current validated threshold/auto-flag setting
    // and persist/gate/note the flag below.
    const userSettings = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { confidenceThreshold: true, autoFlag: true },
    }).catch(() => null);
    const newlyCountedLowConfidence = newlyCountedLowConfidenceIds(
      existingResult.questions.map((q) => ({
        id: q.id,
        questionId: q.questionId,
        confidence: q.confidence,
        countedBefore: q.countedInTotal,
        countedAfter: countedIds ? countedIds.has(q.id) : q.countedInTotal,
      })),
      {
        thresholdPct: normalizeConfidenceThreshold(
          userSettings?.confidenceThreshold,
        ),
        autoFlag: userSettings?.autoFlag ?? true,
      },
    );
    const prospectiveNeedsReview = (
      q: (typeof existingResult.questions)[number],
    ) => q.needsReview || newlyCountedLowConfidence.has(q.id);
    if (countedIds && newlyCountedLowConfidence.size > 0) {
      const flaggedLabels = existingResult.questions
        .filter((q) => newlyCountedLowConfidence.has(q.id))
        .map((q) => q.questionId);
      const alreadyNoted = flaggedLabels.every((label) =>
        (selectionNote ?? '').includes(`${label} now counts`),
      );
      const note = alreadyNoted
        ? `${flaggedLabels.join(', ')} ${flaggedLabels.length === 1 ? 'is' : 'are'} flagged for review because the AI confidence was low. Check ${flaggedLabels.length === 1 ? 'it' : 'them'} against the original script before approving.`
        : `${flaggedLabels.join(', ')} now counts toward the total and ` +
          `${flaggedLabels.length === 1 ? 'is' : 'are'} flagged for review ` +
          `because the AI confidence was low. Check ` +
          `${flaggedLabels.length === 1 ? 'it' : 'them'} against the original script before approving.`;
      selectionNote = selectionNote ? `${selectionNote} ${note}` : note;
    } else if (countedIds) {
      const newlyCounted = existingResult.questions.filter(
        (q) => !q.countedInTotal && countedIds!.has(q.id),
      );
      const unnoted = newlyCounted.filter(
        (q) => !(selectionNote ?? '').includes(`${q.questionId} now counts`),
      );
      if (unnoted.length > 0) {
        const note = unnoted
          .map((q) => `${q.questionId} now counts toward the total.`)
          .join(' ');
        selectionNote = selectionNote ? `${selectionNote} ${note}` : note;
      }
    }

    const prospectiveTotal = overrideDetails.length > 0
      ? sumCountedScores(
          existingResult.questions.map((q) => ({
            score: newScores.get(q.id) ?? q.score,
            countedInTotal: countedIds ? countedIds.has(q.id) : q.countedInTotal,
          })),
        )
      : existingResult.totalScore;
    const prospectiveMax = instruction
      ? round2(
          requiredDenominator(
            existingResult.questions.map((q) => ({
              id: q.id, questionId: q.questionId,
              score: newScores.get(q.id) ?? q.score,
              maxScore: q.maxScore, documentOrder: 0,
            })),
            instruction,
          ),
        )
      : existingResult.maxScore;
    // An override can never push the total past the denominator,
    // even when each question score is within its own maximum.
    if (
      overrideDetails.length > 0 &&
      prospectiveTotal > prospectiveMax + 0.11
    ) {
      return NextResponse.json(
        {
          error: 'These corrections would make the total higher than the maximum marks. The score was not changed.',
          code: 'TOTAL_EXCEEDS_MAX',
        },
        { status: 400 },
      );
    }
    // Duplicate matric in the same exam blocks approval.
    let duplicateMatric = false;
    if (existingResult.script?.studentId && existingResult.script?.examId) {
      const duplicate = await prisma.script.findFirst({
        where: {
          examId: existingResult.script.examId,
          studentId: existingResult.script.studentId,
          id: { not: existingResult.scriptId },
        },
        select: { id: true },
      });
      duplicateMatric = Boolean(duplicate);
    }
    // APPROVED re-gate: approving now, or overriding an already
    // APPROVED result while asking to stay approved, must pass the
    // full gate with the prospective scores. An override on an
    // APPROVED result that does not re-approve demotes it to
    // PENDING and clears the old acknowledgement, so a changed
    // total never rides on a stale approval.
    const effectiveStatus =
      overrideDetails.length > 0 &&
      existingResult.status === 'APPROVED' &&
      validatedData.status !== 'APPROVED'
        ? 'PENDING'
        : validatedData.status || existingResult.status;
    if (effectiveStatus === 'APPROVED') {
      const block = finalisationBlock({
        studentId: existingResult.script?.studentId,
        duplicateMatric,
        totalScore: prospectiveTotal,
        maxScore: prospectiveMax,
        questions: existingResult.questions.map((q) => ({
          score: newScores.get(q.id) ?? q.score,
          maxScore: q.maxScore,
          countedInTotal: countedIds ? countedIds.has(q.id) : q.countedInTotal,
          needsReview: prospectiveNeedsReview(q),
        })),
        acknowledgeReview: validatedData.acknowledgeReview === true,
      });
      if (block) {
        return NextResponse.json(
          { error: block.message, code: block.code },
          { status: 409 },
        );
      }
    }

    const isCountedAfter = (q: (typeof existingResult.questions)[number]) =>
      countedIds ? countedIds.has(q.id) : q.countedInTotal;
    const countedSetChanged =
      countedIds !== null &&
      existingResult.questions.some(
        (q) => q.countedInTotal !== countedIds!.has(q.id),
      );

    // The final update reads back every QuestionResult column. If that
    // fails only because a migration column is missing, the whole
    // transaction rolls back, so retrying omitting those columns is
    // safe (PR #5 db-compat). Per-question updates select only id.
    const runUpdate = (tolerant: boolean) =>
      prisma.$transaction(async (tx) => {
      // Round 5: exam lock first, then the script row lock, then
      // a fresh duplicate-matric re-check, so an override that
      // stays/ becomes APPROVED serialises against a concurrent
      // matric correction or approval in the same exam. Then CAS
      // the result version BEFORE touching question rows: a
      // concurrent override, approval or re-grade claim makes
      // this whole transaction roll back instead of half-applying.
      if (
        existingResult.script?.examId &&
        !(await lockExamRow(tx, existingResult.script.examId, session.userId!))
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
      // Instruction lock (round 6 low): selection was computed
      // before this transaction, so re-read the exam rule under
      // the exam lock and refuse if it changed underneath us.
      // Exam PATCH takes the same lock, so the rule cannot move
      // between this check and the write.
      if (overrideDetails.length > 0 && existingResult.script?.examId) {
        const freshExam = await tx.exam.findFirst({
          where: { id: existingResult.script.examId, createdById: session.userId },
          select: { parsedInstruction: true, selectionStrategy: true },
        });
        const freshInstruction = freshExam?.parsedInstruction
          ? validateParsedInstruction(freshExam.parsedInstruction)
          : null;
        const freshStrategy =
          freshExam?.selectionStrategy === 'FIRST_N' ? 'FIRST_N' : 'BEST_SCORE';
        if (
          JSON.stringify(freshInstruction) !== JSON.stringify(instruction) ||
          freshStrategy !== strategy
        ) {
          throw new Error('EXAM_INSTRUCTION_CHANGED');
        }
      }
      if (effectiveStatus === 'APPROVED') {
        const freshScript = await tx.script.findFirst({
          where: { id: existingResult.scriptId },
          select: { studentId: true, examId: true },
        });
        if (!freshScript) throw new Error('RESULT_NOT_FOUND');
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
          totalScore: prospectiveTotal,
          maxScore: prospectiveMax,
          questions: existingResult.questions.map((q) => ({
            score: newScores.get(q.id) ?? q.score,
            maxScore: q.maxScore,
            countedInTotal: countedIds ? countedIds.has(q.id) : q.countedInTotal,
            needsReview: prospectiveNeedsReview(q),
          })),
          acknowledgeReview: validatedData.acknowledgeReview === true,
        });
        if (block) {
          throw Object.assign(new Error(block.message), { code: block.code });
        }
      }
      const casMaxScore =
        overrideDetails.length > 0 && instruction
          ? prospectiveMax
          : countedSetChanged
            ? round2(
                existingResult.questions.reduce(
                  (sum, q) => sum + q.maxScore,
                  0,
                ),
              )
            : existingResult.maxScore;
      const cas = await tx.result.updateMany({
        where: {
          id: id, gradedById: session.userId,
          version: validatedData.expectedVersion,
        },
        data: {
          status: effectiveStatus,
          feedback: validatedData.feedback,
          totalScore: prospectiveTotal,
          maxScore: casMaxScore,
          version: { increment: 1 },
          ...(effectiveStatus === 'APPROVED' &&
          validatedData.acknowledgeReview === true
            ? { reviewAcknowledgedAt: new Date() }
            : effectiveStatus !== 'APPROVED' &&
                existingResult.status === 'APPROVED'
              ? { reviewAcknowledgedAt: null }
              : {}),
        },
      });
      if (cas.count !== 1) throw new Error('RESULT_VERSION_CONFLICT');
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

      // Apply the re-run selection, if any: update counted flags and
      // reasons so the breakdown always explains the total.
      if (countedIds) {
        for (const q of existingResult.questions) {
          const counted = countedIds.has(q.id);
          // Skip rows that are already consistent; a counted row with a
          // stale exclusion reason still gets cleaned up below.
          const flagNewlyCounted =
            !tolerant && newlyCountedLowConfidence.has(q.id) && !q.needsReview;
          if (
            counted === q.countedInTotal &&
            (counted ? !q.excludedReason : !!q.excludedReason) &&
            !flagNewlyCounted
          ) {
            continue;
          }
          await tx.questionResult.update({
            where: { id: q.id },
            data: {
              countedInTotal: counted,
              // Counted questions carry no exclusion reason. A question
              // that stays not counted keeps its existing reason (it may
              // be a lecturer note); only newly dropped questions get
              // the selection reason.
              excludedReason: counted
                ? null
                : q.countedInTotal || !q.excludedReason
                  ? selectionExcludedReason(
                      strategy,
                      newScores.get(q.id) ?? q.score,
                      q.maxScore,
                    )
                  : q.excludedReason,
              ...(flagNewlyCounted
                ? {
                    needsReview: true,
                    reviewReason: q.reviewReason
                      ? `${q.reviewReason} ${LOW_CONFIDENCE_REVIEW_REASON}`
                      : LOW_CONFIDENCE_REVIEW_REASON,
                  }
                : {}),
            },
            select: { id: true },
          });
        }
      }

      // Recompute the total from counted-in-total questions only, using the
      // new scores where an override was applied. A status-only update
      // (no overrides) leaves the stored total untouched.
      const totalScore = overrideDetails.length > 0
        ? sumCountedScores(
            existingResult.questions.map((q) => ({
              score: newScores.get(q.id) ?? q.score,
              countedInTotal: isCountedAfter(q),
            })),
          )
        : existingResult.totalScore;

      // The max only moves when the counted set itself changed (a swap
      // between questions worth different marks).
      const maxScore =
        overrideDetails.length > 0 && instruction
          ? prospectiveMax
          : countedSetChanged
            ? round2(
                existingResult.questions.reduce(
                  (sum, q) => sum + q.maxScore,
                  0,
                ),
              )
            : existingResult.maxScore;

      // Audit rows commit or roll back with the override itself.
      for (const detail of overrideDetails) {
        await tx.activityLog.create({
          data: {
            userId: session.userId!,
            action: 'RESULT_OVERRIDDEN',
            resource: 'RESULT',
            resourceId: id,
            metadata: sanitizeActivityMetadata({
              reason: validatedData.reason,
              questionId: detail.questionId,
              previousScore: detail.previousScore,
              newScore: detail.newScore,
              countedInTotal: countedIds
                ? countedIds.has(detail.questionResultId)
                : existingResult.questions.find(
                    (q) => q.id === detail.questionResultId,
                  )?.countedInTotal ?? false,
            }) as never,
          },
        });
      }

      const questionsInclude = tolerant
        ? {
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

      // Read back the CAS-updated result with its questions.
      void totalScore;
      void maxScore;
      const result = await tx.result.findFirst({
        where: { id: id, gradedById: session.userId },
        include: {
          questions: questionsInclude,
        },
      });
      if (!result) throw new Error('RESULT_NOT_FOUND');

      if (!tolerant) return result;
      return {
        ...result,
        questions: result.questions.map((q) => ({
          ...q,
          attempted: false,
          answerFound: false,
          needsReview: false,
          reviewReason: null,
          documentOrder: null,
        })),
      };
      });

    const updatedResult = await withMissingColumnFallback(
      () => runUpdate(false),
      () => runUpdate(true),
      'question_results.attempted, question_results.answerFound, ' +
        'question_results.needs_review, question_results.review_reason',
    );

    return NextResponse.json({ ...updatedResult, selectionNote });
  } catch (error) {
    console.warn('[results] operation failed', { error: error instanceof Error ? error.name : 'unknown' });
    
    const blockCode = (error as { code?: unknown })?.code;
    if (
      error instanceof Error &&
      typeof blockCode === 'string' &&
      (blockCode.startsWith('MATRIC_') || blockCode === 'REVIEW_NOT_ACKNOWLEDGED')
    ) {
      return NextResponse.json(
        { error: error.message, code: blockCode },
        { status: 409 },
      );
    }
    if (
      error instanceof Error &&
      error.message === 'EXAM_INSTRUCTION_CHANGED'
    ) {
      return NextResponse.json(
        {
          error:
            'The exam answer-selection rule changed since you opened this result. Reload and try again.',
          code: 'EXAM_INSTRUCTION_CHANGED',
        },
        { status: 409 },
      );
    }
    if (
      error instanceof Error &&
      (error.message === 'RESULT_VERSION_CONFLICT' ||
        error.message === 'SCRIPT_PROCESSING')
    ) {
      return NextResponse.json(
        {
          error:
            error.message === 'SCRIPT_PROCESSING'
              ? 'This script is being re-graded. Wait for grading to finish, then reload before correcting scores.'
              : 'This result changed since you opened it. Reload and try again.',
          code: error.message,
        },
        { status: 409 },
      );
    }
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
