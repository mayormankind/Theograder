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
import { consumeRateLimits, rateLimitedResponse } from "@/lib/rate-limit";
import { isSafeOwnedScriptPath, isUuid, sniffMime, uploadsBucket } from "@/lib/file-validation";
import { isValidContentHash } from "@/lib/upload-duplicate";
import { notificationService } from "@/lib/services/notification-service";
import { selectAnswers, selectionInstructionError, GradedQuestion } from '@/lib/utils/answer-selector';
import {
  hasLowConfidenceCountedAnswer,
  initialResultStatus,
  isLowConfidenceCountedAnswer,
  LOW_CONFIDENCE_REVIEW_REASON,
  normalizeConfidenceThreshold,
} from '@/lib/finalisation';
import { demoteApprovedDuplicateResults, lockExamRow } from '@/lib/exam-lock';
import { makeGradingPin, gradingPinMatches, type GradingPin } from '@/lib/grading-pin';
import { validateParsedInstruction } from '@/lib/utils/instruction-parser';
import { readJsonWithCap, JSON_BODY_CAPS } from '@/lib/body-cap';
import { gradeResponseSchema, normalizeSegmentResponse, ocrResponseSchema, parseAiResponse, segmentResponseSchema } from '@/lib/ai-schemas';
import {
  canonicalOcrWarnings,
  mergeOcrWarnings,
  parsePersistedOcrWarnings,
  type CanonicalOcrWarning,
} from '@/lib/ocr-warnings';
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
  let previousResult: { id: string; version: number; totalScore: number; maxScore: number } | null = null;
  let gradingPin: GradingPin | null = null;
  let authenticatedUserId: string | null = null;
  let authenticatedExamId: string | null = null;

  const recordBatchAttempt = async (
    status: "SUCCESS" | "FAILED",
    needsReview = false,
    resultId?: string,
  ) => {
    if (!batchId || !authenticatedUserId || !authenticatedExamId || !batchClaimToken) return;
    const claimToken = batchClaimToken;
    const userId = authenticatedUserId;
    try {
      // Fenced by claim token AND by the batch still being OPEN,
      // under the batch row lock that batch-close also takes: a
      // stale worker can never overwrite a newer attempt, and a
      // late worker can never flip an attempt after the batch
      // summary was already closed over it.
      await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<Array<{ state: string }>>`
          SELECT "state" FROM "grading_batches"
          WHERE "id" = ${batchId} AND "userId" = ${userId}
          FOR UPDATE`;
        if (locked.length !== 1 || locked[0].state !== "OPEN") return;
        await tx.gradingBatchAttempt.updateMany({
          where: {
            batchId, scriptId, userId,
            status: "PROCESSING", claimToken,
          },
          data: { status, needsReview, resultId, claimToken: null },
        });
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
    const limited = await consumeRateLimits([
      {
        action: "ai-process", identifiers: [`user:${session.userId}`],
        limit: 300, windowSeconds: 60 * 60,
      },
      {
        action: "ai-process-daily", identifiers: [`user:${session.userId}`],
        limit: 500, windowSeconds: 24 * 60 * 60,
      },
    ]);
    if (!limited.allowed) return rateLimitedResponse(limited);

    // Fetch script and its exam's rubric
    let script = await prisma.script.findFirst({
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
      // Atomic attempt claim with a fencing token, under the
      // batch row lock batch-close also takes: a claim can never
      // land in a batch that is closing/closed. One in-flight
      // attempt per batch/script, bounded retries after FAILED,
      // stale PROCESSING recovery. SUCCESS is terminal in a batch.
      const token = crypto.randomUUID();
      const batchExamId = script.examId;
      const claimOutcome = await prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{ state: string; expiresAt: Date; expectedScriptIds: string[] }>
        >`
          SELECT "state", "expiresAt", "expectedScriptIds"
          FROM "grading_batches"
          WHERE "id" = ${batchId} AND "userId" = ${session.userId}
            AND "examId" = ${batchExamId}
          FOR UPDATE`;
        if (
          locked.length !== 1 ||
          locked[0].state !== "OPEN" ||
          new Date(locked[0].expiresAt).getTime() <= Date.now() ||
          !locked[0].expectedScriptIds.includes(scriptId)
        ) {
          return "BATCH_CLOSED" as const;
        }
        const inserted = await tx.$executeRaw`
          INSERT INTO "grading_batch_attempts"
            ("id", "batchId", "scriptId", "userId", "examId", "status",
             "needsReview", "attemptCount", "claimToken", "claimedAt",
             "createdAt", "updatedAt")
          VALUES
            (${crypto.randomUUID()}, ${batchId}, ${scriptId},
             ${session.userId}, ${batchExamId}, 'PROCESSING',
             false, 1, ${token}, CURRENT_TIMESTAMP,
             CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          ON CONFLICT ("userId", "batchId", "scriptId") DO NOTHING`;
        if (inserted === 1) return "CLAIMED" as const;
        const existing = await tx.gradingBatchAttempt.findFirst({
          where: { batchId, scriptId, userId: session.userId },
          select: {
            status: true, updatedAt: true, claimedAt: true, attemptCount: true,
          },
        });
        const claimTime = existing?.claimedAt ?? existing?.updatedAt;
        const reclaimable =
          existing &&
          existing.attemptCount < 3 &&
          (existing.status === "FAILED" ||
            (existing.status === "PROCESSING" &&
              claimTime &&
              Date.now() - claimTime.getTime() > 6 * 60 * 1000));
        if (!reclaimable) return "ALREADY" as const;
        const reclaimed = await tx.gradingBatchAttempt.updateMany({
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
        return reclaimed.count === 1 ? ("CLAIMED" as const) : ("ALREADY" as const);
      });
      if (claimOutcome !== "CLAIMED") {
        return NextResponse.json(
          {
            error:
              claimOutcome === "BATCH_CLOSED"
                ? "This script is not part of an open grading batch"
                : "This script was already processed in this batch",
          },
          { status: 409 },
        );
      }
      batchClaimToken = token;
    }

    previousResult = await prisma.result.findFirst({
      where: { scriptId: script.id },
      orderBy: { gradedAt: "desc" },
      select: { id: true, version: true, totalScore: true, maxScore: true },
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
    let rubric = script.exam.rubrics[0];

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
    // Round 6 (M3): clamp legacy stored thresholds into 50-95 at
    // read time; an invalid legacy value must never disable flagging.
    const threshold = normalizeConfidenceThreshold(
      userSettings?.confidenceThreshold,
    );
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

    // Pin at claim: re-read script/exam/rubric/previous result now
    // that this attempt owns the script, and grade against exactly
    // that snapshot. The save transaction re-checks the pin, so a
    // rubric or instruction edit mid-grading refuses the save
    // instead of persisting a grade against a stale rubric.
    const pinnedScript = await prisma.script.findFirst({
      where: { id: scriptId, exam: { createdById: session.userId } },
      include: {
        exam: {
          include: {
            rubrics: {
              where: { createdById: session.userId, isActive: true },
              include: { questions: { include: { points: true } } },
            },
          },
        },
      },
    });
    if (
      !pinnedScript ||
      pinnedScript.processClaimToken !== processClaimToken ||
      pinnedScript.exam.rubrics.length !== 1
    ) {
      return guardrailResponse({
        code: "ACTIVE_RUBRIC_REQUIRED",
        message:
          "This exam does not have exactly one active rubric. Set the active rubric before grading.",
        status: 409,
        transient: false,
      });
    }
    script = pinnedScript;
    rubric = pinnedScript.exam.rubrics[0];
    const pinnedRubricFailure = validateRubric(rubric.questions);
    if (pinnedRubricFailure) return guardrailResponse(pinnedRubricFailure);
    gradingPin = makeGradingPin({
      rubricId: rubric.id,
      rubricVersion: rubric.version,
      questions: rubric.questions,
      parsedInstruction: script.exam.parsedInstruction,
      selectionStrategy: script.exam.selectionStrategy,
    });
    previousResult = await prisma.result.findFirst({
      where: { scriptId: script.id },
      orderBy: { gradedAt: "desc" },
      select: { id: true, version: true, totalScore: true, maxScore: true },
    });

    // ── STAGE 1: DOWNLOAD & OCR ───────────────────────────
    let fileBuffer: Buffer;
    try {
      if (
        !isSafeOwnedScriptPath(script.filePath, session.userId!, script.examId)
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
        (script.fileSize > 0 && fileBuffer.length !== script.fileSize) ||
        sniffMime(new Uint8Array(fileBuffer)) !==
          (script.mimeType === "image/jpg" ? "image/jpeg" : script.mimeType)
      ) {
        throw new Error("Script file failed verification");
      }
      // Verify the downloaded bytes are the uploaded bytes. A
      // mismatched stored hash fails closed: grading substituted
      // storage content would attribute marks to the wrong script.
      const downloadedHash = crypto
        .createHash("sha256")
        .update(fileBuffer)
        .digest("hex");
      if (
        isValidContentHash(script.contentHash) &&
        script.contentHash !== downloadedHash
      ) {
        throw new Error("Script content hash mismatch");
      }
      if (!isValidContentHash(script.contentHash)) {
        // Legacy script uploaded before content hashing, or with an
        // empty/malformed stored hash (rounds 5-6):
        // the download above is verified (canonical owner path,
        // exact recorded size, magic-byte MIME), so backfill the
        // hash in place under the exam lock and process normally
        // instead of forcing a re-upload. The backfill is fenced
        // by the processing claim and by contentHash still being
        // null, and refuses if another script in the exam already
        // carries these exact bytes (duplicate content).
        const legacyExamId = script.examId;
        const legacyScriptId = script.id;
        const legacyContentHash = script.contentHash ?? null;
        const backfilled = await prisma.$transaction(async (tx) => {
          if (!(await lockExamRow(tx, legacyExamId, session.userId!))) {
            return false;
          }
          const duplicate = await tx.script.findFirst({
            where: {
              examId: legacyExamId,
              contentHash: downloadedHash,
              id: { not: legacyScriptId },
            },
            select: { id: true },
          });
          if (duplicate) throw new Error("Script content duplicate");
          const updated = await tx.script.updateMany({
            where: {
              id: scriptId,
              exam: { createdById: session.userId },
              status: "PROCESSING",
              processClaimToken,
              // CAS on exactly the legacy value read (null, empty or
              // malformed), so a concurrent backfill cannot be clobbered.
              contentHash: legacyContentHash,
            },
            data: { contentHash: downloadedHash },
          });
          return updated.count === 1;
        });
        if (!backfilled) {
          const current = await prisma.script.findFirst({
            where: { id: scriptId, exam: { createdById: session.userId } },
            select: { contentHash: true },
          });
          if (current?.contentHash !== downloadedHash) {
            throw new Error("Script content hash mismatch");
          }
        }
        script = { ...script, contentHash: downloadedHash };
      }
    } catch (downloadError) {
      console.warn("[process] script download failed", {
        error: downloadError instanceof Error ? downloadError.name : "unknown",
      });
      if (
        downloadError instanceof Error &&
        downloadError.message === "Script content hash mismatch"
      ) {
        throw new Error(
          "Script file could not be verified against its upload record. Please re-upload the script.",
        );
      }
      if (
        downloadError instanceof Error &&
        downloadError.message === "Script content duplicate"
      ) {
        throw new Error(
          "This exact file has already been uploaded to this exam as another script. Delete the duplicate before grading this one.",
        );
      }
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
    // Round 7: persisted warning state travels with cached OCR.
    // Null/malformed state on legacy cached text is unknown, not
    // clean: re-OCR once to establish the truth instead of letting
    // a previously truncated/flagged extraction regrade clean.
    const persistedOcrWarnings = parsePersistedOcrWarnings(
      script.ocrWarnings,
    );
    const needsOcr =
      !extractedText.trim() ||
      script.confidenceFlag === "low_quality_fallback_used" ||
      persistedOcrWarnings === null;

    let ocrData: { extraction_method?: string; confidence_flag?: string } = {
      extraction_method: script.extractionMethod || "hybrid",
      confidence_flag: script.confidenceFlag || "acceptable",
    };
    // Round 6/7: warnings known locally (fresh /ocr or persisted
    // with cached text) are forwarded to /grade as ocr_warnings
    // AND merged into the persisted review flags locally, so they
    // survive even if /grade drops or fails to echo them. Only
    // canonical AI codes are ever sent (unknown codes would 422).
    let ocrWarnings: CanonicalOcrWarning[] = persistedOcrWarnings ?? [];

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
      ocrWarnings = canonicalOcrWarnings(freshOcr.warnings ?? []);
      if (
        (freshOcr.needs_review || freshOcr.truncated) &&
        ocrWarnings.length === 0
      ) {
        ocrWarnings = canonicalOcrWarnings([
          {
            code: freshOcr.truncated
              ? "ocr_page_truncated"
              : "ocr_low_quality",
            page: null,
          },
        ]);
      }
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
      // Persist known warning state (empty array = known clean)
      // atomically with the text it describes, under the claim.
      ocrWarnings: ocrWarnings as unknown as Prisma.InputJsonValue,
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

    // Save extracted text and potentially fallback identity under
    // the exam lock (round 5): a matric written here serialises
    // against approval/override/matric-correction duplicate
    // checks in the same exam.
    const identityUpdateCount = await prisma.$transaction(async (tx) => {
      if (!(await lockExamRow(tx, script.examId, session.userId!))) return 0;
      const updated = await tx.script.updateMany({
        where: {
          id: scriptId,
          exam: { createdById: session.userId },
          status: "PROCESSING",
          processClaimToken,
        },
        data: dataToUpdate,
      });
      if (updated.count === 1 && typeof dataToUpdate.studentId === "string") {
        await demoteApprovedDuplicateResults(tx, {
          examId: script.examId,
          studentId: dataToUpdate.studentId,
          excludeScriptId: script.id,
        });
      }
      return updated.count;
    });
    if (identityUpdateCount !== 1) {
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
        // AI 19f54ec: excess/unassigned unnumbered headings only
        // surface as warnings in this shape; a bare dict must
        // never be treated as proof the split was clean.
        include_warnings: true,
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

    const segmentPayload = parseAiResponse(
      segmentResponseSchema,
      await readAiJson<unknown>(segmentResponse, 2_000_000),
    );
    if (!segmentPayload) throw new AiUnavailableError(502);
    const {
      segments,
      segmentationWarnings: segmentWarnings,
      needsReview: segmentNeedsReview,
    } = normalizeSegmentResponse(segmentPayload);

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
    if (ocrWarnings.length > 0) {
      formData.append("ocr_warnings", JSON.stringify(ocrWarnings));
    }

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

    // Compulsory labels must match the rubric and the choice
    // count must fit it; an absent compulsory question fails
    // closed instead of shrinking the denominator.
    const selectionError = selectionInstructionError(
      gradedQuestions,
      instruction,
    );
    if (selectionError) {
      return guardrailResponse({
        code: "INSTRUCTION_INVALID",
        message: selectionError,
        status: 422,
        transient: false,
      }, { notifyFailure: true });
    }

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
    // Round 5: any counted answer below the threshold flags the
    // script for review; the average can no longer mask one
    // low-confidence counted answer. Excluded answers do not gate.
    const countedConfidences = rubric.questions.map((rubricQuestion) => ({
      confidence:
        aiByLabel.get(normalizeQuestionLabel(rubricQuestion.questionId))
          ?.question.confidence ?? 0,
      countedInTotal: selectedQuestionIds.has(rubricQuestion.questionId),
    }));
    const lowConfidenceCounted = hasLowConfidenceCountedAnswer(
      countedConfidences,
      threshold,
    );
    const isFlagged =
      shouldAutoFlag && (avgConfidencePct < threshold || lowConfidenceCounted);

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
    // Local OCR knowledge is merged regardless of the /grade echo,
    // and /segment warnings are merged with /grade warnings: a
    // dropped echo can never turn a flagged script clean.
    const reviewFlags = extractReviewFlags({
      ...gradeData,
      segmentation_warnings: [
        ...segmentWarnings,
        ...(gradeData.segmentation_warnings ?? []),
      ],
      ocr_warnings: mergeOcrWarnings(
        ocrWarnings,
        canonicalOcrWarnings(gradeData.ocr_warnings ?? []),
      ),
      needs_review:
        gradeData.needs_review === true ||
        segmentNeedsReview ||
        ocrWarnings.length > 0,
    });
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
    // Duplicate matric in the same exam blocks auto-approval.
    // Re-checked inside the save transaction under the exam lock;
    // this pre-check only feeds the initial status.
    let duplicateMatric = false;
    if (!matricNeedsReview && finalMatric) {
      const duplicate = await prisma.script.findFirst({
        where: {
          examId: script.examId,
          studentId: finalMatric,
          id: { not: script.id },
        },
        select: { id: true },
      });
      duplicateMatric = Boolean(duplicate);
    }
    // Review flags are computed BEFORE the save: a flagged
    // (merged/needs-review) answer or an invalid/duplicate matric
    // is never auto-APPROVED, however high the confidence and
    // whether or not low-confidence auto-flagging is enabled.
    // APPROVED requires the full finalisation gate to pass.
    let resultStatus = initialResultStatus({
      lowConfidenceFlagged: isFlagged,
      segmentationNeedsReview,
      studentId: finalMatric,
      duplicateMatric,
      totalScore: Math.round(totalScore * 10) / 10,
      maxScore: selectionResult.totalMaxScore,
      questions: rubric.questions.map((rubricQuestion) => ({
        score:
          aiByLabel.get(normalizeQuestionLabel(rubricQuestion.questionId))
            ?.question.score ?? 0,
        maxScore: rubricQuestion.maxScore,
        countedInTotal: selectedQuestionIds.has(rubricQuestion.questionId),
        needsReview:
          reviewFlagFor(reviewFlags, rubricQuestion.questionId).needsReview ||
          (shouldAutoFlag &&
            isLowConfidenceCountedAnswer(
              {
                confidence:
                  aiByLabel.get(
                    normalizeQuestionLabel(rubricQuestion.questionId),
                  )?.question.confidence ?? 0,
                countedInTotal: selectedQuestionIds.has(
                  rubricQuestion.questionId,
                ),
              },
              threshold,
            )),
      })),
    });

    // ── SAVE GRADES TO DB ─────────────────────────────────
    // includeReviewFields is false only on the pre-migration retry
    // below. The whole transaction is retried, not just the failing
    // insert: once an insert fails inside a Postgres transaction the
    // transaction is aborted and cannot accept further statements.
    const saveGrades = async (includeReviewFields: boolean): Promise<string> => {
      return prisma.$transaction(async (tx) => {
        // Lock the exam row first (same order as rubric edits):
        // pin re-check, duplicate-matric re-check and the result
        // replacement are then atomic against rubric/instruction
        // edits and concurrent grading of a duplicate script.
        const lockedExam = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "exams"
          WHERE "id" = ${script.examId} AND "createdById" = ${session.userId}
          FOR UPDATE`;
        if (lockedExam.length !== 1) {
          throw new Error(
            "The rubric or exam instruction changed while grading. The previous result is unchanged; please retry.",
          );
        }
        // Claim fence: only the current claim owner may replace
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
        // Pin CAS: rubric content/version/active state and the
        // exam instruction must be exactly what was pinned at
        // claim, otherwise this grade was computed against a
        // rubric that no longer exists.
        const [currentExam, currentRubric] = await Promise.all([
          tx.exam.findFirst({
            where: { id: script.examId, createdById: session.userId },
            select: { parsedInstruction: true, selectionStrategy: true },
          }),
          tx.rubric.findFirst({
            where: { id: rubric.id, createdById: session.userId },
            include: { questions: { include: { points: true } } },
          }),
        ]);
        if (
          !gradingPin ||
          !currentExam ||
          !currentRubric ||
          !gradingPinMatches(gradingPin, {
            rubricId: currentRubric.id,
            rubricVersion: currentRubric.version,
            rubricIsActive: currentRubric.isActive,
            rubricExamId: currentRubric.examId,
            examId: script.examId,
            questions: currentRubric.questions,
            parsedInstruction: currentExam.parsedInstruction,
            selectionStrategy: currentExam.selectionStrategy,
          })
        ) {
          throw new Error(
            "The rubric or exam instruction changed while grading. The previous result is unchanged; please retry.",
          );
        }
        // Previous-result CAS: an override/approval that landed
        // while grading ran must not be silently replaced.
        const currentResult = await tx.result.findFirst({
          where: { scriptId: script.id },
          orderBy: { gradedAt: "desc" },
          select: { id: true, version: true },
        });
        if (
          (previousResult === null) !== (currentResult === null) ||
          (previousResult &&
            currentResult &&
            (previousResult.id !== currentResult.id ||
              previousResult.version !== currentResult.version))
        ) {
          throw new Error(
            "This result changed while grading. The newer result is unchanged; please retry.",
          );
        }
        // Duplicate-matric re-check under the exam lock.
        if (!matricNeedsReview && finalMatric) {
          const duplicate = await tx.script.findFirst({
            where: {
              examId: script.examId,
              studentId: finalMatric,
              id: { not: script.id },
            },
            select: { id: true },
          });
          duplicateMatric = Boolean(duplicate);
          if (duplicateMatric) {
            resultStatus = "PENDING";
            // M4: identity filled during grading created the
            // duplicate; the other script's APPROVED result demotes.
            await demoteApprovedDuplicateResults(tx, {
              examId: script.examId,
              studentId: finalMatric,
              excludeScriptId: script.id,
            });
          }
        }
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
        for (const [rubricIndex, rubricQuestion] of rubric.questions.entries()) {
          const label = normalizeQuestionLabel(rubricQuestion.questionId);
          const aiEntry = aiByLabel.get(label);
          const ai = aiEntry?.question;
          const answerFromSegments = segmentByLabel.get(label) ?? "";
          const segmentationFlag = reviewFlagFor(
            reviewFlags,
            rubricQuestion.questionId,
          );
          const lowConfidence =
            shouldAutoFlag &&
            isLowConfidenceCountedAnswer(
              {
                confidence: ai?.confidence ?? 0,
                countedInTotal: selectedQuestionIds.has(
                  rubricQuestion.questionId,
                ),
              },
              threshold,
            );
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
                ? {
                    // Persist the document order selection used, so
                    // override re-selection (FIRST_N) follows the
                    // script order, not the question-label order.
                    documentOrder: aiEntry
                      ? aiEntry.index
                      : 1000 + rubricIndex,
                    needsReview:
                      segmentationFlag.needsReview || lowConfidence,
                    reviewReason:
                      segmentationFlag.reviewReason ??
                      (lowConfidence
                        ? LOW_CONFIDENCE_REVIEW_REASON
                        : null),
                  }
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

    const needsReview =
      segmentationNeedsReview || isFlagged || matricNeedsReview || duplicateMatric;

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
        matricNeedsReview: matricNeedsReview || duplicateMatric,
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
              duplicateMatric,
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
      "The rubric or exam instruction changed while grading. The previous result is unchanged; please retry.",
      "This result changed while grading. The newer result is unchanged; please retry.",
      "Script file could not be verified against its upload record. Please re-upload the script.",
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
