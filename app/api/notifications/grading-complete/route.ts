import { after, NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import {
  enqueueNotification,
  notificationService,
  type CreateNotificationParams,
} from "@/lib/services/notification-service";
import { requireSameOrigin } from "@/lib/request-security";
import { summarizeBatchAttempts } from "@/lib/push-policy";
import { isUuid } from "@/lib/file-validation";
import { isStaleProcessing } from "@/lib/ai-budget";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import { consumeRateLimit, rateLimitedResponse } from "@/lib/rate-limit";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";

export const runtime = "nodejs";

/**
 * Close a server-issued batch and enqueue its summary notification.
 * The state flip, membership release and outbox row commit in one
 * transaction. Delivery is at-least-once for email/push (SMTP and
 * push services cannot join our transaction); the in-app copy is
 * deduplicated. Retrying a closed batch re-dispatches only
 * unfinished channels. Expired batches close as EXPIRED_INCOMPLETE
 * with honest wording; a deleted exam closes the batch too.
 */
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const limited = await consumeRateLimit({
      action: "batch-summary", identifiers: [`user:${session.userId}`],
      limit: 60, windowSeconds: 60 * 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as { batchId?: unknown; examId?: unknown };
    const batchId = typeof body.batchId === "string" ? body.batchId : "";
    if (!isUuid(batchId)) {
      return NextResponse.json({ error: "A valid batchId is required" }, { status: 400 });
    }
    // Everything that decides the summary happens in ONE
    // transaction under the batch row lock (the same lock attempt
    // claim/completion take): lock the row, re-read attempts,
    // recover stale claims, recompute the summary, then flip the
    // state, release memberships and enqueue the outbox row. A
    // worker completing concurrently either lands before the
    // lock (and is counted) or after close (and is fenced out),
    // never in between with a stale summary.
    type CloseOutcome =
      | { kind: "NOT_FOUND" }
      | { kind: "EXAM_MISMATCH" }
      | {
          kind: "PENDING";
          summary: ReturnType<typeof summarizeBatchAttempts>;
          pending: number;
        }
      | {
          kind: "EXAM_DELETED";
          summary: ReturnType<typeof summarizeBatchAttempts>;
        }
      | {
          kind: "CLOSED";
          outboxId: string;
          summary: ReturnType<typeof summarizeBatchAttempts>;
          state: string;
          deduped: boolean;
        };
    let outcome: CloseOutcome;
    try {
      outcome = await prisma.$transaction(async (tx): Promise<CloseOutcome> => {
        const locked = await tx.$queryRaw<Array<{ id: string }>>`
          SELECT "id" FROM "grading_batches"
          WHERE "id" = ${batchId} AND "userId" = ${session.userId}
          FOR UPDATE`;
        if (locked.length !== 1) return { kind: "NOT_FOUND" };
        const batch = await tx.gradingBatch.findFirst({
          where: { id: batchId, userId: session.userId },
        });
        if (!batch) return { kind: "NOT_FOUND" };
        if (body.examId !== undefined && body.examId !== batch.examId) {
          return { kind: "EXAM_MISMATCH" };
        }
        const expected = batch.expectedScriptIds;
        let attempts = await tx.gradingBatchAttempt.findMany({
          where: {
            userId: session.userId, examId: batch.examId, batchId,
            scriptId: { in: expected },
          },
          select: {
            scriptId: true, status: true, needsReview: true,
            updatedAt: true, claimedAt: true, claimToken: true,
          },
        });
        // Stuck PROCESSING recovery, fenced by exact claim token.
        if (batch.state === "OPEN") {
          for (const stale of attempts.filter(
            (a) =>
              a.status === "PROCESSING" &&
              isStaleProcessing(a.claimedAt ?? a.updatedAt),
          )) {
            const recovered = await tx.gradingBatchAttempt.updateMany({
              where: {
                userId: session.userId, batchId, scriptId: stale.scriptId,
                status: "PROCESSING", claimToken: stale.claimToken,
              },
              data: { status: "FAILED", claimToken: null, claimedAt: null },
            });
            if (recovered.count === 1) {
              attempts = attempts.map((a) =>
                a.scriptId === stale.scriptId
                  ? { ...a, status: "FAILED" }
                  : a,
              );
            }
          }
        }
        const terminal = attempts.filter(
          (attempt) =>
            attempt.status === "SUCCESS" || attempt.status === "FAILED",
        );
        const summary = summarizeBatchAttempts(expected.length, terminal);
        const expired = batch.expiresAt.getTime() <= Date.now();
        if (batch.state === "OPEN" && terminal.length < expected.length && !expired) {
          return {
            kind: "PENDING",
            summary,
            pending: expected.length - terminal.length,
          };
        }
        const exam = await tx.exam.findFirst({
          where: { id: batch.examId, createdById: session.userId },
          select: { id: true, title: true },
        });
        if (!exam) {
          if (batch.state === "OPEN") {
            await tx.gradingBatch.updateMany({
              where: { id: batchId, userId: session.userId, state: "OPEN" },
              data: { state: "CLOSED_EXAM_DELETED", closedAt: new Date() },
            });
            await tx.gradingBatchScript.updateMany({
              where: { batchId, active: true },
              data: { active: false },
            });
          }
          return { kind: "EXAM_DELETED", summary };
        }
        const incompleteBatch =
          summary.incomplete > 0 || batch.state === "EXPIRED_INCOMPLETE";
        const finalState = incompleteBatch ? "EXPIRED_INCOMPLETE" : "CLOSED";
        const flaggedIds = new Set(
          terminal
            .filter(
              (attempt) => attempt.status === "SUCCESS" && attempt.needsReview,
            )
            .map((attempt) => attempt.scriptId),
        );
        const flaggedScripts = flaggedIds.size
          ? await tx.script.findMany({
              where: { id: { in: [...flaggedIds] }, examId: batch.examId },
              select: { id: true, studentId: true },
            })
          : [];
        const flagged = flaggedScripts.map((script) => ({
          scriptId: script.id,
          studentId: script.studentId || "Unknown",
          reason: "Flagged for manual review",
        }));
        const link = flagged[0]
          ? `/dashboard/results?scriptId=${flagged[0].scriptId}`
          : "/dashboard/results";
        const params: CreateNotificationParams & { dedupeKey: string } = {
          userId: session.userId!,
          type: "GRADING_COMPLETE",
          title: incompleteBatch
            ? "Batch Grading Ended Incomplete"
            : "Batch Grading Complete",
          message: incompleteBatch
            ? `Batch grading for ${exam.title} ended incomplete. Succeeded: ${summary.successful}, Failed: ${summary.failed}, Not graded: ${summary.incomplete}. Flagged scripts: ${summary.needsReview}.`
            : `Batch grading for ${exam.title} finished. Processed: ${summary.total}, Succeeded: ${summary.successful}, Failed: ${summary.failed}. Flagged scripts: ${summary.needsReview}.`,
          link,
          examId: batch.examId,
          batchId,
          dedupeKey: `batch:${session.userId}:${batchId}:summary`,
          channels: { inApp: true, email: true, push: true },
          push: {
            eventType: "batch_summary",
            title: incompleteBatch
              ? "Batch grading ended incomplete"
              : "Batch grading finished",
            body: incompleteBatch
              ? `${summary.successful} graded, ${summary.failed} failed, ${summary.incomplete} not graded.`
              : `${summary.successful} graded, ${summary.failed} failed, ${summary.needsReview} need review.`,
            url: link,
            tag: `batch:${batchId}`,
          },
          metadata: {
            examId: batch.examId,
            examTitle: exam.title,
            batchId,
            total: summary.total,
            successful: summary.successful,
            failed: summary.failed,
            flagged,
          },
        };
        if (batch.state === "OPEN") {
          const closed = await tx.gradingBatch.updateMany({
            where: { id: batchId, userId: session.userId, state: "OPEN" },
            data: { state: finalState, closedAt: new Date() },
          });
          if (closed.count !== 1) throw new Error("BATCH_CLOSE_RACE");
          await tx.gradingBatchScript.updateMany({
            where: { batchId, active: true },
            data: { active: false },
          });
        }
        const outboxId = await enqueueNotification(tx, params);
        return {
          kind: "CLOSED",
          outboxId,
          summary,
          state: batch.state === "OPEN" ? finalState : batch.state,
          deduped: batch.state !== "OPEN",
        };
      });
    } catch (error) {
      if (isMissingMigrationObjectError(error)) {
        return NextResponse.json(
          {
            error: "Batch summary is unavailable until the database migration is applied. The batch stays open and can be retried.",
            code: "MIGRATION_REQUIRED",
          },
          { status: 503 },
        );
      }
      throw error;
    }
    if (outcome.kind === "NOT_FOUND") {
      return NextResponse.json({ error: "Batch not found" }, { status: 404 });
    }
    if (outcome.kind === "EXAM_MISMATCH") {
      return NextResponse.json(
        { error: "Batch does not match this exam" },
        { status: 400 },
      );
    }
    if (outcome.kind === "PENDING") {
      return NextResponse.json(
        { success: false, summary: outcome.summary, pending: outcome.pending },
        { status: 409 },
      );
    }
    if (outcome.kind === "EXAM_DELETED") {
      return NextResponse.json({
        success: true, summary: outcome.summary, state: "CLOSED_EXAM_DELETED",
      });
    }
    const closedOutcome = outcome;
    after(async () => {
      await notificationService
        .dispatchOutbox(closedOutcome.outboxId)
        .catch(() => {});
    });
    return NextResponse.json({
      success: true,
      summary: closedOutcome.summary,
      state: closedOutcome.state,
      deduped: closedOutcome.deduped,
    });
  } catch (error) {
    console.warn("[batch] summary failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Failed to process" }, { status: 500 });
  }
}
