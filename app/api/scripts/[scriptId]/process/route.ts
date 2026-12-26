// app/api/scripts/[scriptId]/process/route.ts
// OCR + segmentation + grading is long-running; override Vercel's 10s default.
// Requires Vercel Pro (max 300s). On Hobby the cap is 60s — adjust accordingly.
export const maxDuration = 300;

import { after, NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { downloadFileFromSupabase } from "@/lib/supabase";
import { requireSameOrigin } from "@/lib/request-security";
import { aiFetch, AiUnavailableError, aiUpstreamError, readAiJson } from "@/lib/ai-service";
import { consumeRateLimit, rateLimitedResponse } from "@/lib/rate-limit";
import { isUuid, sniffMime, uploadsBucket } from "@/lib/file-validation";
import { ACTIVE_RUBRIC_ORDER } from "@/lib/rubric-ownership";
import { notificationService } from "@/lib/services/notification-service";
import { selectAnswers, GradedQuestion } from '@/lib/utils/answer-selector';
import { ParsedInstruction } from '@/lib/utils/instruction-parser';
import { normalizeQuestionLabel } from '@/lib/utils/question-label';
import {
  extractReviewFlags,
  reviewFlagFor,
  isMissingReviewColumnError,
} from '@/lib/utils/segmentation-warnings';
import { logActivity } from '@/lib/services/activity-log';
import {
  gradingFailureDedupeKey,
  scriptReviewDedupeKey,
  shouldPushSingleGrade,
} from "@/lib/push-policy";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import { STAGE_CAPS_MS, stageTimeoutMs } from "@/lib/ai-budget";

import { normalizeMatric, isValidMatric } from "@/lib/utils/matric";
import {
  validateRubric,
  validateSegments,
  validateGrade,
  type GuardrailFailure,
} from "@/lib/utils/grading-guardrails";

// POST /api/scripts/[scriptId]/process - Process a single script (OCR, segment, grade)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ scriptId: string }> },
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const { scriptId } = await params;

  // `force` only overrides the catastrophic-drop guard, after the
  // lecturer has seen the old and new scores and chosen to replace.
  // It never overrides segmentation/grade sanity checks.
  const requestBody = await request.json().catch(() => ({}));
  const forceRegrade = requestBody?.force === true;
  const batchId = isUuid(requestBody?.batchId) ? requestBody.batchId : null;
  if (requestBody?.batchId !== undefined && !batchId) {
    return NextResponse.json({ error: "Invalid batch" }, { status: 400 });
  }
  const attemptId = crypto.randomUUID();
  const startedAt = Date.now();
  let previousResult: { totalScore: number; maxScore: number } | null = null;
  let authenticatedUserId: string | null = null;
  let authenticatedExamId: string | null = null;

  const recordBatchAttempt = async (
    status: "SUCCESS" | "FAILED",
    needsReview = false,
    resultId?: string,
  ) => {
    if (!batchId || !authenticatedUserId || !authenticatedExamId) return;
    try {
      await prisma.gradingBatchAttempt.updateMany({
        where: { batchId, scriptId, userId: authenticatedUserId },
        data: { status, needsReview, resultId },
      });
    } catch (error) {
      if (!isMissingMigrationObjectError(error)) {
        console.warn("Failed to record batch attempt", {
          error: error instanceof Error ? error.name : "unknown",
        });
      }
    }
  };

  const scheduleFailureNotification = () => {
    if (batchId || !authenticatedUserId) return;
    const userId = authenticatedUserId;
    const examId = authenticatedExamId ?? undefined;
    const preservedPrevious = Boolean(previousResult);
    after(async () => {
      await notificationService
        .notify({
          userId,
          type: "SYSTEM_ERROR",
          title: "Grading could not finish",
          message: preservedPrevious
            ? "A script could not be graded. The previous result was kept."
            : "A script could not be graded. Please open TheoGrader and retry.",
          link: "/dashboard/scripts",
          scriptId,
          examId,
          dedupeKey: gradingFailureDedupeKey(scriptId, attemptId),
          channels: { inApp: true, email: true, push: true },
          push: {
            eventType: "grading_failed",
            title: "Grading could not finish",
            body: preservedPrevious
              ? "A script was not graded. The previous result was kept."
              : "A script was not graded. Open TheoGrader to retry.",
            url: "/dashboard/scripts",
            tag: `script:${scriptId}:failed`,
          },
          metadata: { scriptId, examId, preservedPrevious },
        })
        .catch(() => {});
    });
  };

  // Current stored result is read before anything can replace it.
  const guardrailResponse = async (
    failure: GuardrailFailure,
    options: { notifyFailure?: boolean } = {},
  ) => {
    await recordBatchAttempt("FAILED");
    if (authenticatedUserId) {
      await prisma.script
        .updateMany({
          where: { id: scriptId, exam: { createdById: authenticatedUserId } },
          data: { status: previousResult ? "PROCESSED" : "UPLOADED" },
        })
        .catch(() => {});
    }
    if (options.notifyFailure) scheduleFailureNotification();
    return NextResponse.json(
      {
        error: failure.message,
        code: failure.code,
        transient: failure.transient,
        preservedPrevious: Boolean(previousResult),
        previousTotalScore: previousResult?.totalScore ?? null,
        previousMaxScore: previousResult?.maxScore ?? null,
      },
      { status: failure.status },
    );
  };

  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const hourly = await consumeRateLimit({
      action: "ai-process", identifiers: [`user:${session.userId}`],
      limit: 300, windowSeconds: 60 * 60,
    });
    if (!hourly.allowed) return rateLimitedResponse(hourly);
    const daily = await consumeRateLimit({
      action: "ai-process-daily", identifiers: [`user:${session.userId}`],
      limit: 500, windowSeconds: 24 * 60 * 60,
    });
    if (!daily.allowed) return rateLimitedResponse(daily);

    // Fetch script and its exam's rubric
    const script = await prisma.script.findFirst({
      where: {
        id: scriptId,
        exam: {
          createdById: session.userId,
        },
      },
      include: {
        exam: {
          include: {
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
          },
        },
      },
    });

    if (!script) {
      return NextResponse.json({ error: "Script not found" }, { status: 404 });
    }
    authenticatedUserId = session.userId!;
    authenticatedExamId = script.examId;

    if (batchId) {
      const batch = await prisma.gradingBatch.findFirst({
        where: { id: batchId, userId: session.userId, examId: script.examId },
        select: { id: true, state: true, expiresAt: true, expectedScriptIds: true },
      });
      if (
        !batch ||
        batch.state !== "OPEN" ||
        batch.expiresAt.getTime() <= Date.now() ||
        !batch.expectedScriptIds.includes(scriptId)
      ) {
        return NextResponse.json(
          { error: "This script is not part of an open grading batch" },
          { status: 409 },
        );
      }
      // Atomic attempt claim: one in-flight attempt per batch/script.
      try {
        await prisma.gradingBatchAttempt.create({
          data: {
            batchId, scriptId, userId: session.userId!, examId: script.examId,
            status: "PROCESSING", attemptCount: 1,
          },
          select: { id: true },
        });
      } catch (error) {
        const code = (error as { code?: unknown })?.code;
        if (code !== "P2002") throw error;
        const existing = await prisma.gradingBatchAttempt.findFirst({
          where: { batchId, scriptId, userId: session.userId },
          select: { status: true, updatedAt: true },
        });
        const stale =
          existing?.status === "PROCESSING" &&
          Date.now() - existing.updatedAt.getTime() > 6 * 60 * 1000;
        if (!stale) {
          return NextResponse.json(
            { error: "This script was already processed in this batch" },
            { status: 409 },
          );
        }
        const reclaimed = await prisma.gradingBatchAttempt.updateMany({
          where: {
            batchId, scriptId, userId: session.userId,
            status: "PROCESSING",
            updatedAt: { lt: new Date(Date.now() - 6 * 60 * 1000) },
          },
          data: { attemptCount: { increment: 1 } },
        });
        if (reclaimed.count !== 1) {
          return NextResponse.json(
            { error: "This script is already being processed" },
            { status: 409 },
          );
        }
      }
    }

    previousResult = await prisma.result.findFirst({
      where: { scriptId: script.id },
      orderBy: { gradedAt: "desc" },
      select: { totalScore: true, maxScore: true },
    });

    const rubric = script.exam.rubrics?.[0];

    if (!rubric || !rubric.questions || rubric.questions.length === 0) {
      await recordBatchAttempt("FAILED");
      return NextResponse.json(
        {
          error:
            "No rubric questions found for this exam. Add questions to the rubric before grading.",
        },
        { status: 400 },
      );
    }

    // Refuse an ungradeable rubric before touching status or storage:
    // a question with no points / bad weights / bad labels would
    // otherwise come back as silent zeros and replace a real result.
    const rubricFailure = validateRubric(rubric.questions);
    if (rubricFailure) return guardrailResponse(rubricFailure);

    // Fetch user preferences for auto-flagging and confidence threshold
    const userSettings = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { confidenceThreshold: true, autoFlag: true },
    });
    const threshold = userSettings?.confidenceThreshold ?? 70;
    const shouldAutoFlag = userSettings?.autoFlag ?? true;

    // Atomic processing claim (stale PROCESSING rows can be reclaimed).
    const claim = await prisma.script.updateMany({
      where: {
        id: scriptId,
        exam: { createdById: session.userId },
        OR: [
          { status: { not: "PROCESSING" } },
          { updatedAt: { lt: new Date(Date.now() - 6 * 60 * 1000) } },
        ],
      },
      data: { status: "PROCESSING" },
    });
    if (claim.count !== 1) {
      await recordBatchAttempt("FAILED");
      return NextResponse.json(
        { error: "This script is already being processed" },
        { status: 409 },
      );
    }

    // ── STAGE 1: DOWNLOAD & OCR ───────────────────────────
    let fileBuffer: Buffer;
    try {
      if (
        script.filePath.includes("..") ||
        script.filePath.includes("\\") ||
        !script.filePath.startsWith(`${session.userId}/${script.examId}/`)
      ) {
        throw new Error("Script file path is invalid");
      }
      fileBuffer = await downloadFileFromSupabase(
        uploadsBucket(),
        script.filePath,
        Math.min(Math.max(script.fileSize, 1), 20 * 1024 * 1024),
      );
      if (
        fileBuffer.length === 0 ||
        fileBuffer.length > 20 * 1024 * 1024 ||
        sniffMime(new Uint8Array(fileBuffer)) !==
          (script.mimeType === "image/jpg" ? "image/jpeg" : script.mimeType)
      ) {
        throw new Error("Script file failed verification");
      }
    } catch (downloadError) {
      console.warn("[process] script download failed", {
        error: downloadError instanceof Error ? downloadError.name : "unknown",
      });
      throw new Error("Failed to download script file from storage");
    }

    const fileBlob = new Blob([new Uint8Array(fileBuffer)], {
      type: script.mimeType,
    });

    // Reuse previously extracted text when available. OCR is non-deterministic
    // and expensive; re-running it on every re-grade was a key source of
    // score drift between attempts. We only re-OCR when there is no usable
    // text yet (or the previous extraction was flagged low quality).
    let extractedText: string = script.extractedText || "";
    const needsOcr =
      !extractedText.trim() ||
      script.confidenceFlag === "low_quality_fallback_used";

    let ocrData: { extraction_method?: string; confidence_flag?: string } = {
      extraction_method: script.extractionMethod || "hybrid",
      confidence_flag: script.confidenceFlag || "acceptable",
    };

    if (needsOcr) {
      const ocrFormData = new FormData();
      ocrFormData.append("file", fileBlob, script.originalName);

      const ocrResponse = await aiFetch("/ocr", {
        method: "POST",
        body: ocrFormData,
      }, stageTimeoutMs({ startedAt, stageCapMs: STAGE_CAPS_MS.ocr }));

      if (!ocrResponse.ok) {
        console.warn("[ai] ocr failed", { status: ocrResponse.status });
        throw aiUpstreamError(ocrResponse.status);
      }

      const freshOcr = await readAiJson<{
        extracted_text?: string; extraction_method?: string; confidence_flag?: string;
      }>(ocrResponse, 2_000_000);
      extractedText = freshOcr.extracted_text ?? "";
      if (extractedText.length > 500_000) {
        throw new Error("Extracted text is too large to grade safely");
      }

      if (!extractedText) {
        throw new Error("OCR returned no text");
      }

      ocrData = {
        extraction_method: freshOcr.extraction_method,
        confidence_flag: freshOcr.confidence_flag,
      };
    }

    // Fallback Identity Extraction from the OCR'd text.
    // Uses the canonical normaliser (lib/utils/matric.ts, twin of the AI
    // service's app/utils/matric.py) to handle spaces, missing slashes, and
    // common OCR confusions (I/1, S/5, O/0). Unlike the old local parser it
    // returns undefined when no clean matric is present, instead of raw text.
    const fallbackMatric = normalizeMatric(extractedText);

    // The stored matric is trusted only when it is a real value in canonical
    // DEPT/YY/NNNN form. A missing/placeholder value, or one that merely
    // looks like a matric (raw concatenated string with no slashes, bad
    // format), is plausibly wrong and gets the fallback retry too.
    const storedMatric = script.studentId;
    const storedIsPlaceholder =
      !storedMatric ||
      storedMatric === "Not extracted" ||
      storedMatric === "Unknown";
    const storedIsCanonical = !!storedMatric && isValidMatric(storedMatric);
    const hasValidIdentity = !storedIsPlaceholder && storedIsCanonical;

    const dataToUpdate: Prisma.ScriptUpdateInput = {
      extractedText: extractedText,
      extractionMethod: ocrData.extraction_method || "hybrid",
      confidenceFlag: ocrData.confidence_flag || "acceptable",
    };

    if (!hasValidIdentity) {
      if (storedIsPlaceholder) {
        if (fallbackMatric) dataToUpdate.studentId = fallbackMatric;
      } else {
        // Stored matric is present but plausibly wrong. Never overwrite a
        // lecturer-confirmed value: if the script has an ActivityLog UPDATE
        // for studentId (i.e. a lecturer corrected it by hand via PATCH),
        // leave it alone and flag the script for review instead.
        const priorEdits = await prisma.activityLog.findMany({
          where: {
            action: "UPDATE",
            resource: "SCRIPT",
            resourceId: scriptId,
          },
          select: { metadata: true },
          orderBy: { createdAt: "desc" },
          take: 10,
        });
        const lecturerConfirmed = priorEdits.some(
          (log) =>
            (log.metadata as Record<string, unknown> | null)?.field ===
            "studentId",
        );

        if (lecturerConfirmed) {
          await prisma.activityLog
            .create({
              data: {
                userId: session.userId,
                action: "IDENTITY_REVIEW_NEEDED",
                resource: "SCRIPT",
                resourceId: scriptId,
                metadata: {
                  field: "studentId",
                  reviewNeeded: true,
                  reason:
                    "Stored matric fails the canonical DEPT/YY/NNNN check but was manually corrected by a lecturer, so it was left unchanged.",
                  storedValue: storedMatric,
                  fallbackValue: fallbackMatric ?? null,
                },
              },
            })
            .catch((err) =>
              console.warn("[process] matric flag log failed", { error: err instanceof Error ? err.name : "unknown" }),
            );
        } else if (fallbackMatric && fallbackMatric !== storedMatric) {
          dataToUpdate.studentId = fallbackMatric;
        } else {
          // No better value could be extracted; leave the stored value and
          // flag the script for review rather than silently keeping a
          // plausibly wrong matric.
          await prisma.activityLog
            .create({
              data: {
                userId: session.userId,
                action: "IDENTITY_REVIEW_NEEDED",
                resource: "SCRIPT",
                resourceId: scriptId,
                metadata: {
                  field: "studentId",
                  reviewNeeded: true,
                  reason:
                    "Stored matric fails the canonical DEPT/YY/NNNN check and no clean matric could be re-extracted from the OCR text.",
                  storedValue: storedMatric,
                  fallbackValue: fallbackMatric ?? null,
                },
              },
            })
            .catch((err) =>
              console.warn("[process] matric flag log failed", { error: err instanceof Error ? err.name : "unknown" }),
            );
        }
      }
    }

    // Save extracted text and potentially fallback identity
    await prisma.script.updateMany({
      where: { id: scriptId, exam: { createdById: session.userId } },
      data: dataToUpdate,
    });

    // ── STAGE 2: SEGMENTATION ─────────────────────────────
    // Send the rubric's canonical labels so the AI service performs
    // rubric-aware (and deterministic) segmentation instead of guessing.
    const expectedLabels = rubric.questions.map((q) =>
      normalizeQuestionLabel(q.questionId),
    );

    if (extractedText.length > 500_000) {
      throw new Error("Extracted text is too large to grade safely");
    }
    const segmentResponse = await aiFetch("/segment", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        raw_text: extractedText,
        expected_labels: expectedLabels,
      }),
    }, stageTimeoutMs({ startedAt, stageCapMs: STAGE_CAPS_MS.segment }));

    if (!segmentResponse.ok) {
      // 429/504 retryable later; 401/503 configuration. Either way the
      // script is not graded and no zero result is persisted.
      if ([429, 504].includes(segmentResponse.status)) {
        throw aiUpstreamError(segmentResponse.status);
      }
      if (segmentResponse.status === 503 || segmentResponse.status === 422) {
        return guardrailResponse({
          code: "SEGMENTATION_SERVICE_FAILED",
          message:
            "The AI service could not separate this script into answers, so it was NOT graded and any previous result is unchanged. Please retry in a moment.",
          status: segmentResponse.status,
          transient: segmentResponse.status === 503,
        }, { notifyFailure: true });
      }
      throw aiUpstreamError(segmentResponse.status);
    }

    const segments = await readAiJson<Record<string, string>>(segmentResponse, 2_000_000);

    // An "Uncategorized" blob or zero recognised answers on a
    // substantial script grades everything 0. Fail here, before the
    // grade call and long before the previous result is deleted.
    const segmentFailure = validateSegments(
      segments,
      expectedLabels,
      extractedText,
    );
    if (segmentFailure) return guardrailResponse(segmentFailure, { notifyFailure: true });

    // ── STAGE 3: GRADING ──────────────────────────────────
    // Build rubric payload in the shape FastAPI /grade expects
    const rubricPayload: Record<string, unknown> = {};

    for (const question of rubric.questions) {
      const questionKey = question.questionId;
      rubricPayload[questionKey] = question.points.map((point) => ({
        point: point.point,
        weight: point.weight,
        maxScore: point.maxScore,
        // Pass question total marks on every point
        // so grading.py can access it regardless of
        // which point it reads from
        questionMaxScore: question.maxScore,
      }));
    }

    // Create form data for AI service
    const formData = new FormData();
    formData.append("file", fileBlob, script.originalName);
    formData.append("rubric_str", JSON.stringify(rubricPayload));
    formData.append("extracted_text", extractedText);

    const gradeResponse = await aiFetch("/grade", {
      method: "POST",
      body: formData,
    }, stageTimeoutMs({ startedAt, stageCapMs: STAGE_CAPS_MS.grade }));

    if (!gradeResponse.ok) {
      // A 503 from the AI service means the embedding/OCR provider is
      // temporarily unavailable. Crucially, the grade transaction below is
      // never reached, so NO zero-score result is persisted — the script
      // stays retryable. Surface this as transient so the UI can say
      // "try again" rather than implying the script itself is bad.
      if ([429, 504].includes(gradeResponse.status)) {
        throw aiUpstreamError(gradeResponse.status);
      }
      if (gradeResponse.status === 503) {
        const transientErr = new Error(
          "AI grading service is temporarily unavailable. The script was NOT graded — please retry in a moment.",
        );
        (transientErr as unknown as { transient: boolean }).transient = true;
        throw transientErr;
      }
      if (gradeResponse.status === 422) {
        return guardrailResponse({
          code: "GRADE_SERVICE_REJECTED",
          message:
            "The AI service rejected this grading request (the rubric may be incomplete), so the script was NOT graded and any previous result is unchanged.",
          status: 422,
          transient: false,
        }, { notifyFailure: true });
      }
      throw aiUpstreamError(gradeResponse.status);
    }

    interface AiGradeQuestion {
      question: string;
      score: number;
      maxScore?: number;
      confidence?: number;
      feedback?: string;
      answer?: string;
      [key: string]: unknown;
    }
    const gradeData = await readAiJson<{
      questions?: AiGradeQuestion[];
      [key: string]: unknown;
    }>(gradeResponse, 2_000_000);
    if (gradeData.questions && gradeData.questions.length > 200) {
      throw new Error("Grading response is too large to save safely");
    }

    if (!gradeData.questions || gradeData.questions.length === 0) {
      return guardrailResponse({
        code: "GRADE_EMPTY",
        message:
          "Grading produced no question results. This usually means the rubric is empty or the OCR text could not be matched to any rubric questions. The script was NOT graded, any previous result is unchanged, and it can be retried.",
        status: 422,
        transient: false,
      }, { notifyFailure: true });
    }

    // ── APPLY ANSWER SELECTION ──────────────────────
    const instruction = script.exam.parsedInstruction as 
      ParsedInstruction | null;
    const strategy = (script.exam.selectionStrategy || 
      'BEST_SCORE') as 'BEST_SCORE' | 'FIRST_N';

    // Build GradedQuestion array from gradeData
    const gradedQuestions: GradedQuestion[] =
      (gradeData.questions || []).map(
        (q: Record<string, unknown>, index: number) => {
          const rubricQ = rubric.questions.find(rq =>
            normalizeQuestionLabel(rq.questionId) === normalizeQuestionLabel(q.question as string)
          );
          return {
            id: q.question as string,        // temp id for selection
            questionId: q.question as string,
            score: (q.score as number) || 0,
            maxScore: rubricQ?.maxScore || 0,
            documentOrder: index
          };
        }
      );

    // Run selection
    const selectionResult = instruction
      ? selectAnswers(gradedQuestions, instruction, strategy)
      : {
          selected: gradedQuestions,
          excluded: [],
          totalScore: gradedQuestions.reduce(
            (s, q) => s + q.score, 0
          ),
          totalMaxScore: gradedQuestions.reduce(
            (s, q) => s + q.maxScore, 0
          ),
          selectionApplied: false,
          strategy: 'BEST_SCORE'
        };

    // Build a set of selected question IDs for lookup
    const selectedQuestionIds = new Set(
      selectionResult.selected.map(q => q.questionId)
    );

    // Build exclusion reason map
    const exclusionReasons = new Map<string, string>();
    selectionResult.excluded.forEach(q => {
      exclusionReasons.set(
        q.questionId,
        strategy === 'BEST_SCORE'
          ? `Not selected — lower score (${q.score}/${q.maxScore})` 
          : `Not selected — answered after required limit` 
      );
    });

    // ── SAVE RESULT WITH CORRECT TOTALS ─────────────
    // Use selectionResult totals, NOT raw gradeData totals
    const totalScore = selectionResult.totalScore;
    const avgConfidence = gradeData.questions?.length > 0
      ? gradeData.questions
          .filter((q: Record<string, unknown>) =>
            selectedQuestionIds.has(q.question as string)
          )
          .reduce(
            (sum: number, q) => sum + (q.confidence || 0),
            0
          ) / Math.max(selectionResult.selected.length, 1)
      : 0.5;
    const avgConfidencePct = Math.round(avgConfidence * 100);
    const isFlagged = shouldAutoFlag && avgConfidencePct < threshold;
    const resultStatus = isFlagged ? "PENDING" : "APPROVED";

    // Last check before the delete-and-replace transaction: answer
    // coverage, all-zero-on-substantial-text, score ranges and the
    // catastrophic-drop guard against the previous result.
    const gradeFailure = validateGrade({
      questions: gradeData.questions,
      rubric: rubric.questions,
      segments,
      extractedText,
      newTotal: totalScore,
      newMax: selectionResult.totalMaxScore || undefined,
      previous: previousResult,
      force: forceRegrade,
    });
    if (gradeFailure) return guardrailResponse(gradeFailure, { notifyFailure: true });

    // Segmentation warnings from the AI service (per-question
    // needs_review/review_reason and/or top-level
    // segmentation_warnings). Absent on older service versions, in
    // which case nothing is flagged. Grading completes either way;
    // flagged answers need lecturer acknowledgement before finalising.
    const reviewFlags = extractReviewFlags(gradeData);

    // ── SAVE GRADES TO DB ─────────────────────────────────
    // includeReviewFields is false only on the pre-migration retry
    // below. The whole transaction is retried, not just the failing
    // insert: once an insert fails inside a Postgres transaction the
    // transaction is aborted and cannot accept further statements.
    const saveGrades = async (includeReviewFields: boolean): Promise<string> => {
    return prisma.$transaction(async (tx) => {
      // Idempotency: a script has exactly ONE current result. Re-grading used
      // to append a new Result each time, leaving duplicates that the results
      // API (findFirst) could pick between arbitrarily — so the same script
      // appeared to score differently on refresh. Delete prior results first;
      // QuestionResult rows cascade on the Result delete.
      await tx.result.deleteMany({ where: { scriptId: script.id } });

      // Create main result
      const newResult = await tx.result.create({
        data: {
          scriptId: script.id,
          examId: script.examId,
          gradedById: session.userId!,
          totalScore: Math.round(totalScore * 10) / 10,
          maxScore: selectionResult.totalMaxScore || 
                    script.exam.totalMarks,
          confidence: avgConfidence,
          status: resultStatus,
        },
      });

      // Create question results
      if (gradeData.questions && Array.isArray(gradeData.questions)) {
        for (const question of gradeData.questions) {
          // Use the shared normaliser (mirrors the AI service) so rubric
          // matching is consistent across the whole pipeline.
          const target = normalizeQuestionLabel(question.question);

          const rubricQuestion = rubric.questions.find(
            (rq) => normalizeQuestionLabel(rq.questionId) === target,
          );

          if (rubricQuestion) {
            const isCounted = selectedQuestionIds.has(
              question.question
            );
            const excludedReason = exclusionReasons.get(
              question.question
            ) || null;

            // Find the student answer from segments
            const answerFromSegments =
              Object.entries(segments).find(
                ([k]) => normalizeQuestionLabel(k) === target,
              )?.[1] || "";

            await tx.questionResult.create({
              data: {
                resultId: newResult.id,
                questionId: question.question,
                question: question.question,
                answer: question.answer || (answerFromSegments as string) || "",
                score: question.score || 0,
                maxScore: rubricQuestion.maxScore,
                confidence: question.confidence || 0.5,
                breakdown: {
                  similarities: question.breakdown || [],
                  matchedConcepts: question.matched_concepts || [],
                  partialConcepts: question.partial_concepts || [],
                  missingConcepts: question.missing_concepts || [],
                },
                countedInTotal: isCounted,
                excludedReason: excludedReason,
                rubricQuestionId: rubricQuestion.id,
                // Attempted signal from the AI service: distinguishes
                // "did not attempt" from "attempted but the answer could
                // not be located". Falls back to segment presence when the
                // service predates the new fields.
                attempted:
                  (question.attempted as boolean | undefined) ??
                  !!answerFromSegments,
                answerFound:
                  (question.answer_found as boolean | undefined) ??
                  !!answerFromSegments,
                ...(includeReviewFields
                  ? reviewFlagFor(reviewFlags, question.question)
                  : {}),
              },
            });
          }
        }
      }

      // Safety net: ensure every rubric question has a QuestionResult row.
      // The AI may return fewer questions than the rubric defines (e.g. when
      // segmentation misses an answer). Missing questions get an explicit
      // zero-score row so the Review page always shows a complete picture.
      const returnedQuestionIds = new Set(
        (gradeData.questions || [])
          .map((q: Record<string, unknown>) => normalizeQuestionLabel(q.question as string))
      );

      for (const rq of rubric.questions) {
        const normId = normalizeQuestionLabel(rq.questionId);
        if (!returnedQuestionIds.has(normId)) {
          const isCounted = selectedQuestionIds.has(rq.questionId);
          const excludedReason = exclusionReasons.get(rq.questionId) || null;
          const answerFromSegments: string = Object.entries(segments).find(
            ([k]) => normalizeQuestionLabel(k) === normId,
          )?.[1] || "";

          await tx.questionResult.create({
            data: {
              resultId: newResult.id,
              questionId: rq.questionId,
              question: rq.questionId,
              answer: answerFromSegments || "",
              score: 0,
              maxScore: rq.maxScore,
              confidence: 0,
              breakdown: {
                similarities: [],
                matchedConcepts: [],
                partialConcepts: [],
                missingConcepts: rq.points.map((p) => p.point),
              },
              countedInTotal: isCounted,
              excludedReason: excludedReason,
              rubricQuestionId: rq.id,
              // No grading response for this question: it counts as
              // attempted only if a segment was actually found for it.
              attempted: !!answerFromSegments,
              answerFound: !!answerFromSegments,
              ...(includeReviewFields
                ? reviewFlagFor(reviewFlags, rq.questionId)
                : {}),
            },
          });
        }
      }

      // Update script status
      await tx.script.updateMany({
        where: { id: scriptId, exam: { createdById: session.userId } },
        data: { status: "PROCESSED" },
      });
      return newResult.id;
    });
    };

    let newResultId: string;
    try {
      newResultId = await saveGrades(true);
    } catch (error) {
      if (!isMissingReviewColumnError(error)) throw error;
      // The needs_review migration has not been applied yet. Save the
      // grades without the review fields rather than failing grading;
      // warnings from this run are lost, so say so plainly in the log.
      console.warn(
        "needs_review columns missing (migration 20261211100000_add_needs_review not applied); " +
          "saving grades without segmentation-warning flags for script " + scriptId,
      );
      newResultId = await saveGrades(false);
    }

    void logActivity({
      userId: session.userId,
      action: 'GRADING_COMPLETED',
      resource: 'SCRIPT',
      resourceId: scriptId,
      metadata: { examId: script.examId },
    });

    const totalPossible = selectionResult.totalMaxScore || script.exam.totalMarks;

    const segmentationNeedsReview =
      reviewFlags.forAll.needsReview ||
      [...reviewFlags.byLabel.values()].some((flag) => flag.needsReview);
    const finalMatric =
      typeof dataToUpdate.studentId === "string"
        ? dataToUpdate.studentId
        : script.studentId;
    const matricNeedsReview =
      !finalMatric ||
      finalMatric === "Not extracted" ||
      finalMatric === "Unknown" ||
      !isValidMatric(finalMatric);
    const needsReview = segmentationNeedsReview || isFlagged || matricNeedsReview;

    await recordBatchAttempt("SUCCESS", needsReview, newResultId);

    if (!batchId && !needsReview) {
      // Clean single grade: in-app notification only, no email/push.
      // Settings copy promises exactly this behaviour.
      const userId = session.userId!;
      after(async () => {
        await notificationService
          .notify({
            userId,
            type: "GRADING_COMPLETE",
            title: "Script graded",
            message: "A script finished grading with no review flags. Open the result to see the breakdown.",
            link: `/dashboard/results?scriptId=${script.id}`,
            scriptId: script.id,
            examId: script.examId,
            dedupeKey: `script:${script.id}:result:${newResultId}:graded`,
            channels: { inApp: true, email: false, push: false },
            metadata: { scriptId: script.id, resultId: newResultId },
          })
          .catch(() => {});
      });
    }
    if (
      shouldPushSingleGrade({
        batchId,
        needsReview: segmentationNeedsReview,
        lowConfidence: isFlagged,
        matricNeedsReview,
      })
    ) {
      const userId = session.userId!;
      after(async () => {
        await notificationService
          .notify({
            userId,
            type: "SCRIPT_FLAGGED",
            title: "Script needs your review",
            message:
              "A graded script needs lecturer review before finalising. Open the result to check it against the original script.",
            link: `/dashboard/results?scriptId=${script.id}`,
            scriptId: script.id,
            examId: script.examId,
            dedupeKey: scriptReviewDedupeKey(script.id, newResultId),
            channels: { inApp: true, email: true, push: true },
            push: {
              eventType: "script_needs_review",
              title: "A script needs your review",
              body: "Open TheoGrader to check the flagged result.",
              url: `/dashboard/results?scriptId=${script.id}`,
              tag: `script:${script.id}:review`,
            },
            metadata: {
              scriptId: script.id,
              resultId: newResultId,
              confidence: avgConfidencePct,
              threshold,
              segmentationNeedsReview,
              matricNeedsReview,
            },
          })
          .catch(() => {});
      });
    }

    return NextResponse.json({
      success: true,
      scriptId,
      totalScore: Math.round(selectionResult.totalScore * 10) / 10,
      totalPossible,
      selectionApplied: selectionResult.selectionApplied,
      selectedCount: selectionResult.selected.length,
      excludedCount: selectionResult.excluded.length,
      grades: (gradeData.questions ?? []).map((q) => ({
        question: q.question,
        score: q.score,
        maxScore: q.maxScore,
        confidence: q.confidence,
      })),
    });
  } catch (error: unknown) {
    console.warn("[process] grading failed", {
      error: error instanceof Error ? error.name : "unknown",
    });

    // Mark script retryable. We deliberately do NOT persist a zero-score
    // Result on failure — an ungraded script must never look like a
    // student who scored 0. When a previous result exists the script
    // goes back to PROCESSED, because that result is still current.
    if (authenticatedUserId) {
      await prisma.script
        .updateMany({
          where: { id: scriptId, exam: { createdById: authenticatedUserId } },
          data: { status: previousResult ? "PROCESSED" : "UPLOADED" },
        })
        .catch(() => {});
    }

    await recordBatchAttempt("FAILED");
    scheduleFailureNotification();
    const isTransient =
      (error as { transient?: boolean })?.transient === true ||
      error instanceof AiUnavailableError;
    const knownSafe = [
      "Failed to download script file from storage",
      "Extracted text is too large to grade safely",
      "Grading response is too large to save safely",
      "OCR returned no text",
    ];
    const errorMessage =
      error instanceof AiUnavailableError
        ? error.message
        : error instanceof Error && knownSafe.includes(error.message)
          ? error.message
          : "Processing failed. Any previous result is unchanged; please retry.";
    return NextResponse.json(
      {
        error: errorMessage,
        transient: isTransient,
        retryable:
          error instanceof AiUnavailableError ? error.retryable : isTransient,
        configError:
          error instanceof AiUnavailableError ? error.configError : false,
      },
      { status: isTransient ? 503 : 500 },
    );
  }
}
