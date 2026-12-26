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
import { notificationService } from "@/lib/services/notification-service";
import { selectAnswers, GradedQuestion } from '@/lib/utils/answer-selector';
import { validateParsedInstruction } from '@/lib/utils/instruction-parser';
import { readJsonWithCap, JSON_BODY_CAPS } from '@/lib/body-cap';
import { gradeResponseSchema, ocrResponseSchema, parseAiResponse, segmentResponseSchema } from '@/lib/ai-schemas';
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
  const { body: rawBody, error: bodyError } = await readJsonWithCap(
    request,
    JSON_BODY_CAPS.small,
  );
  if (bodyError) return bodyError;
  const requestBody = (rawBody ?? {}) as { force?: unknown; batchId?: unknown };
  const forceRegrade = requestBody?.force === true;
  const batchId = isUuid(requestBody?.batchId) ? requestBody.batchId : null;
  if (requestBody?.batchId !== undefined && !batchId) {
    return NextResponse.json({ error: "Invalid batch" }, { status: 400 });
  }
  const attemptId = crypto.randomUUID();
  const processClaimToken = crypto.randomUUID();
  let processClaimed = false;
  let batchClaimToken: string | null = null;
  const startedAt = Date.now();
  let previousResult: { totalScore: number; maxScore: number } | null = null;
  let authenticatedUserId: string | null = null;
  let authenticatedExamId: string | null = null;

  const recordBatchAttempt = async (
    status: "SUCCESS" | "FAILED",
    needsReview = false,
    resultId?: string,
  ) => {
    if (!batchId || !authenticatedUserId || !authenticatedExamId || !batchClaimToken) return;
    try {
      // Fenced by this attempt's claim token: a stale worker can
      // never overwrite a newer attempt's recorded outcome.
      await prisma.gradingBatchAttempt.updateMany({
        where: {
          batchId, scriptId, userId: authenticatedUserId,
          status: "PROCESSING", claimToken: batchClaimToken,
        },
        data: { status, needsReview, resultId, claimToken: null },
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
    // Pre-claim failures belong to whoever holds the claim, not us.
    if (!processClaimed && !batchClaimToken) return;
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
    const ownedClaim = processClaimed || Boolean(batchClaimToken);
    await recordBatchAttempt("FAILED");
    // Only the claim owner may reset the script. A pre-claim failure
    // must never disturb another request's PROCESSING claim.
    if (authenticatedUserId && processClaimed) {
      await prisma.script
        .updateMany({
          where: {
            id: scriptId,
            exam: { createdById: authenticatedUserId },
            status: "PROCESSING",
            processClaimToken,
          },
          data: {
            status: previousResult ? "PROCESSED" : "UPLOADED",
            processClaimToken: null,
            processAttemptId: null,
            processClaimedAt: null,
          },
        })
        .catch(() => {});
      processClaimed = false;
    }
    if (options.notifyFailure && ownedClaim) {
      processClaimed = true;
      scheduleFailureNotification();
      processClaimed = false;
    }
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
              where: { createdById: session.userId, isActive: true },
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
      // Atomic attempt claim with a fencing token: one in-flight
      // attempt per batch/script, bounded retries after FAILED, and
      // stale PROCESSING recovery. SUCCESS is terminal in a batch.
      const token = crypto.randomUUID();
      try {
        await prisma.gradingBatchAttempt.create({
          data: {
            batchId, scriptId, userId: session.userId!, examId: script.examId,
            status: "PROCESSING", attemptCount: 1,
            claimToken: token, claimedAt: new Date(),
          },
          select: { id: true },
        });
        batchClaimToken = token;
      } catch (error) {
        const code = (error as { code?: unknown })?.code;
        if (code !== "P2002") throw error;
        const existing = await prisma.gradingBatchAttempt.findFirst({
          where: { batchId, scriptId, userId: session.userId },
          select: { status: true, updatedAt: true, claimedAt: true, attemptCount: true },
        });
        const claimTime = existing?.claimedAt ?? existing?.updatedAt;
        const reclaimable =
          existing &&
          existing.attemptCount < 3 &&
          (existing.status === "FAILED" ||
            (existing.status === "PROCESSING" &&
              claimTime &&
              Date.now() - claimTime.getTime() > 6 * 60 * 1000));
        if (!reclaimable) {
          return NextResponse.json(
            { error: "This script was already processed in this batch" },
            { status: 409 },
          );
        }
        const reclaimed = await prisma.gradingBatchAttempt.updateMany({
          where: {
            batchId, scriptId, userId: session.userId,
            status: existing.status,
            attemptCount: existing.attemptCount,
          },
          data: {
            status: "PROCESSING",
            attemptCount: { increment: 1 },
            claimToken: token,
            claimedAt: new Date(),
            resultId: null,
            needsReview: false,
          },
        });
        if (reclaimed.count !== 1) {
          return NextResponse.json(
            { error: "This script is already being processed" },
            { status: 409 },
          );
        }
        batchClaimToken = token;
      }
    }

    previousResult = await prisma.result.findFirst({
      where: { scriptId: script.id },
      orderBy: { gradedAt: "desc" },
      select: { totalScore: true, maxScore: true },
    });

    // Exactly one active rubric or fail closed: never fall back to
    // an inactive rubric, and never guess between two actives.
    if (!script.exam.rubrics || script.exam.rubrics.length !== 1) {
      await recordBatchAttempt("FAILED");
      return NextResponse.json(
        {
          error:
            "This exam does not have exactly one active rubric. Set the active rubric before grading.",
          code: "ACTIVE_RUBRIC_REQUIRED",
        },
        { status: 409 },
      );
    }
    const rubric = script.exam.rubrics[0];

    if (!rubric.questions || rubric.questions.length === 0) {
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

    // Atomic processing claim with token + attempt id. Only this
    // token may reset, update or finalise the script; stale claims
    // (older than the function limit + buffer) can be reclaimed.
    const staleBefore = new Date(Date.now() - 6 * 60 * 1000);
    const claim = await prisma.script.updateMany({
      where: {
        id: scriptId,
        exam: { createdById: session.userId },
        OR: [
          { status: { not: "PROCESSING" } },
          { status: "PROCESSING", processClaimedAt: { lt: staleBefore } },
          {
            status: "PROCESSING",
            processClaimedAt: null,
            updatedAt: { lt: staleBefore },
          },
        ],
      },
      data: {
        status: "PROCESSING",
        processClaimToken,
        processAttemptId: attemptId,
        processClaimedAt: new Date(),
      },
    });
    if (claim.count !== 1) {
      await recordBatchAttempt("FAILED");
      return NextResponse.json(
        { error: "This script is already being processed" },
        { status: 409 },
      );
    }
    processClaimed = true;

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
      // Generic filename: the original name may contain student identity.
      ocrFormData.append("file", fileBlob, "script-upload");

      const ocrResponse = await aiFetch("/ocr", {
        method: "POST",
        body: ocrFormData,
      }, stageTimeoutMs({ startedAt, stageCapMs: STAGE_CAPS_MS.ocr }));

      if (!ocrResponse.ok) {
        console.warn("[ai] ocr failed", { status: ocrResponse.status });
        throw aiUpstreamError(ocrResponse.status);
      }

      const freshOcr = parseAiResponse(
        ocrResponseSchema,
        await readAiJson<unknown>(ocrResponse, 2_000_000),
      );
      if (!freshOcr) throw new AiUnavailableError(502);
      extractedText = freshOcr.extracted_text;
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
    const identityUpdate = await prisma.script.updateMany({
      where: {
        id: scriptId,
        exam: { createdById: session.userId },
        status: "PROCESSING",
        processClaimToken,
      },
      data: dataToUpdate,
    });
    if (identityUpdate.count !== 1) {
      throw new Error("Processing claim was lost; please retry.");
    }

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

    const segments = parseAiResponse(
      segmentResponseSchema,
      await readAiJson<unknown>(segmentResponse, 2_000_000),
    );
    if (!segments) throw new AiUnavailableError(502);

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
    formData.append("file", fileBlob, "script-upload");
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

    const gradeData = parseAiResponse(
      gradeResponseSchema,
      await readAiJson<unknown>(gradeResponse, 2_000_000),
    );
    if (!gradeData) throw new AiUnavailableError(502);

    if (gradeData.questions.length === 0) {
      return guardrailResponse({
        code: "GRADE_EMPTY",
        message:
          "Grading produced no question results. This usually means the rubric is empty or the OCR text could not be matched to any rubric questions. The script was NOT graded, any previous result is unchanged, and it can be retried.",
        status: 422,
        transient: false,
      }, { notifyFailure: true });
    }

    // ── APPLY ANSWER SELECTION ──────────────────────
    // Stored instruction JSON is validated before it drives totals;
    // a malformed rule fails closed instead of silently changing
    // which answers count.
    const rawInstruction = script.exam.parsedInstruction;
    const instruction = rawInstruction
      ? validateParsedInstruction(rawInstruction)
      : null;
    if (rawInstruction && !instruction) {
      return guardrailResponse({
        code: "INSTRUCTION_INVALID",
        message:
          "This exam's answer-selection rule is not valid, so the script was NOT graded and any previous result is unchanged. Fix the exam instructions and retry.",
        status: 422,
        transient: false,
      }, { notifyFailure: true });
    }
    const strategy = (script.exam.selectionStrategy ||
      'BEST_SCORE') as 'BEST_SCORE' | 'FIRST_N';

    // Build the graded set from the FULL rubric: questions the AI or
    // segmentation missed enter as explicit zeros, so the required
    // denominator can never shrink to only returned questions.
    const aiByLabel = new Map(
      gradeData.questions.map((q, index) => [
        normalizeQuestionLabel(q.question),
        { question: q, index },
      ]),
    );
    const segmentByLabel = new Map(
      Object.entries(segments).map(([label, text]) => [
        normalizeQuestionLabel(label),
        text,
      ]),
    );
    const gradedQuestions: GradedQuestion[] = rubric.questions.map(
      (rubricQ, rubricIndex) => {
        const ai = aiByLabel.get(normalizeQuestionLabel(rubricQ.questionId));
        const segment = segmentByLabel.get(
          normalizeQuestionLabel(rubricQ.questionId),
        );
        return {
          id: rubricQ.id,
          questionId: rubricQ.questionId,
          score: ai?.question.score ?? 0,
          maxScore: rubricQ.maxScore,
          documentOrder: ai ? ai.index : 1000 + rubricIndex,
          attempted: Boolean(ai?.question.attempted ?? segment?.trim()),
        };
      },
    );

    const selectionResult = instruction
      ? selectAnswers(gradedQuestions, instruction, strategy)
      : {
          selected: gradedQuestions,
          excluded: [],
          totalScore: gradedQuestions.reduce((sum, q) => sum + q.score, 0),
          totalMaxScore: gradedQuestions.reduce(
            (sum, q) => sum + q.maxScore,
            0,
          ),
          selectionApplied: false,
          strategy: 'BEST_SCORE',
        };

    const selectedQuestionIds = new Set(
      selectionResult.selected.map((q) => q.questionId),
    );
    const exclusionReasons = new Map<string, string>();
    selectionResult.excluded.forEach((q) => {
      exclusionReasons.set(
        q.questionId,
        strategy === 'BEST_SCORE'
          ? `Not selected — lower score (${q.score}/${q.maxScore})`
          : `Not selected — answered after required limit`,
      );
    });

    // ── SAVE RESULT WITH CORRECT TOTALS ─────────────
    // Use selectionResult totals, NOT raw gradeData totals
    const totalScore = selectionResult.totalScore;
    const avgConfidence =
      selectionResult.selected.reduce((sum, selected) => {
        const ai = aiByLabel.get(normalizeQuestionLabel(selected.questionId));
        return sum + (ai?.question.confidence ?? 0);
      }, 0) / Math.max(selectionResult.selected.length, 1);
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
        // Claim fence first: only the current claim owner may replace
        // the result, in the same transaction as the replacement.
        const fenced = await tx.script.updateMany({
          where: {
            id: scriptId,
            exam: { createdById: session.userId },
            status: "PROCESSING",
            processClaimToken,
            processAttemptId: attemptId,
          },
          data: {
            status: "PROCESSED",
            processClaimToken: null,
            processAttemptId: null,
            processClaimedAt: null,
          },
        });
        if (fenced.count !== 1) throw new Error("CLAIM_LOST");
        // Exactly one current result per script (unique index too).
        await tx.result.deleteMany({ where: { scriptId: script.id } });
        const newResult = await tx.result.create({
          data: {
            scriptId: script.id,
            examId: script.examId,
            gradedById: session.userId!,
            totalScore: Math.round(totalScore * 10) / 10,
            maxScore: selectionResult.totalMaxScore,
            confidence: avgConfidence,
            status: resultStatus,
          },
        });
        // One row per rubric question, including explicit zeros for
        // questions missing from the AI/segmentation response.
        for (const rubricQuestion of rubric.questions) {
          const label = normalizeQuestionLabel(rubricQuestion.questionId);
          const ai = aiByLabel.get(label)?.question;
          const answerFromSegments = segmentByLabel.get(label) ?? "";
          await tx.questionResult.create({
            data: {
              resultId: newResult.id,
              questionId: rubricQuestion.questionId,
              question: rubricQuestion.questionId,
              answer: ai?.answer || answerFromSegments || "",
              score: ai?.score ?? 0,
              maxScore: rubricQuestion.maxScore,
              confidence: ai?.confidence ?? 0,
              breakdown: {
                similarities: ai?.breakdown ?? [],
                matchedConcepts: ai?.matched_concepts ?? [],
                partialConcepts: ai?.partial_concepts ?? [],
                missingConcepts:
                  ai?.missing_concepts ??
                  rubricQuestion.points.map((point) => point.point),
              },
              countedInTotal: selectedQuestionIds.has(rubricQuestion.questionId),
              excludedReason:
                exclusionReasons.get(rubricQuestion.questionId) ?? null,
              rubricQuestionId: rubricQuestion.id,
              attempted: ai?.attempted ?? Boolean(answerFromSegments.trim()),
              answerFound:
                ai?.answer_found ?? Boolean(answerFromSegments.trim()),
              ...(includeReviewFields
                ? reviewFlagFor(reviewFlags, rubricQuestion.questionId)
                : {}),
            },
          });
        }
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

    const totalPossible = selectionResult.totalMaxScore;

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
    const ownedClaim = processClaimed || Boolean(batchClaimToken);
    if (authenticatedUserId && processClaimed) {
      await prisma.script
        .updateMany({
          where: {
            id: scriptId,
            exam: { createdById: authenticatedUserId },
            status: "PROCESSING",
            processClaimToken,
          },
          data: {
            status: previousResult ? "PROCESSED" : "UPLOADED",
            processClaimToken: null,
            processAttemptId: null,
            processClaimedAt: null,
          },
        })
        .catch(() => {});
      processClaimed = false;
    }

    await recordBatchAttempt("FAILED");
    if (ownedClaim) {
      processClaimed = true;
      scheduleFailureNotification();
      processClaimed = false;
    }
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
