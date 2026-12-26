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

export const runtime = "nodejs";

/**
 * Close a server-issued batch and notify exactly once per channel.
 * The OPEN -> CLOSED flip and the notification outbox row commit in
 * one transaction. Retrying a closed batch dispatches any channel
 * that never finished (crash/failure recovery) without duplicating
 * channels that already sent. Counts derive from recorded attempts.
 */
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const body = await request.json().catch(() => ({}));
    const batchId = typeof body.batchId === "string" ? body.batchId : "";
    if (!isUuid(batchId)) {
      return NextResponse.json({ error: "A valid batchId is required" }, { status: 400 });
    }
    const batch = await prisma.gradingBatch.findFirst({
      where: { id: batchId, userId: session.userId },
    });
    if (!batch) return NextResponse.json({ error: "Batch not found" }, { status: 404 });
    if (body.examId !== undefined && body.examId !== batch.examId) {
      return NextResponse.json({ error: "Batch does not match this exam" }, { status: 400 });
    }
    const expected = batch.expectedScriptIds;
    let attempts = await prisma.gradingBatchAttempt.findMany({
      where: { userId: session.userId, examId: batch.examId, batchId, scriptId: { in: expected } },
      select: { scriptId: true, status: true, needsReview: true, updatedAt: true },
    });
    // Stuck PROCESSING recovery: an attempt older than the function
    // limit + buffer cannot still be running; mark it FAILED so the
    // batch can close honestly instead of hanging forever.
    const staleIds = attempts
      .filter((a) => a.status === "PROCESSING" && isStaleProcessing(a.updatedAt))
      .map((a) => a.scriptId);
    if (staleIds.length > 0 && batch.state === "OPEN") {
      await prisma.gradingBatchAttempt.updateMany({
        where: {
          userId: session.userId, batchId, scriptId: { in: staleIds },
          status: "PROCESSING",
          updatedAt: { lt: new Date(Date.now() - 6 * 60 * 1000) },
        },
        data: { status: "FAILED" },
      });
      attempts = attempts.map((a) =>
        staleIds.includes(a.scriptId) ? { ...a, status: "FAILED" } : a,
      );
    }
    const terminal = attempts.filter(
      (attempt) => attempt.status === "SUCCESS" || attempt.status === "FAILED",
    );
    const summary = summarizeBatchAttempts(expected.length, terminal);
    const expired = batch.expiresAt.getTime() <= Date.now();
    if (batch.state !== "CLOSED" && terminal.length < expected.length && !expired) {
      return NextResponse.json(
        { success: false, summary, pending: expected.length - terminal.length },
        { status: 409 },
      );
    }

    const exam = await prisma.exam.findFirst({
      where: { id: batch.examId, createdById: session.userId },
      select: { id: true, title: true },
    });
    if (!exam) return NextResponse.json({ success: true, summary });
    const flaggedIds = new Set(
      terminal
        .filter((attempt) => attempt.status === "SUCCESS" && attempt.needsReview)
        .map((attempt) => attempt.scriptId),
    );
    const flaggedScripts = flaggedIds.size
      ? await prisma.script.findMany({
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
    const dedupeKey = `batch:${session.userId}:${batchId}:summary`;
    const params: CreateNotificationParams & { dedupeKey: string } = {
      userId: session.userId!,
      type: "GRADING_COMPLETE",
      title: "Batch Grading Complete",
      message: `Batch grading for ${exam.title} finished. Processed: ${summary.total}, Succeeded: ${summary.successful}, Failed: ${summary.failed}. Flagged scripts: ${summary.needsReview}.`,
      link,
      examId: batch.examId,
      batchId,
      dedupeKey,
      channels: { inApp: true, email: true, push: true },
      push: {
        eventType: "batch_summary",
        title: "Batch grading finished",
        body: `${summary.successful} graded, ${summary.failed} failed, ${summary.needsReview} need review.`,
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

    let outboxId: string;
    try {
      outboxId = await prisma.$transaction(async (tx) => {
        if (batch.state !== "CLOSED") {
          const closed = await tx.gradingBatch.updateMany({
            where: { id: batchId, userId: session.userId, state: "OPEN" },
            data: { state: "CLOSED", closedAt: new Date() },
          });
          if (closed.count !== 1) {
            // Another caller closed it; enqueue is idempotent below.
            const current = await tx.gradingBatch.findFirst({
              where: { id: batchId, userId: session.userId },
              select: { state: true },
            });
            if (current?.state !== "CLOSED") throw new Error("BATCH_CLOSE_RACE");
          }
        }
        return enqueueNotification(tx, params);
      });
    } catch (error) {
      if (isMissingMigrationObjectError(error)) {
        return NextResponse.json(
          {
            error: "Batch summary is unavailable until the database migration is applied. The batch stays open and can be retried.",
            code: "MIGRATION_REQUIRED",
            summary,
          },
          { status: 503 },
        );
      }
      throw error;
    }

    // Dispatch after the response; a retry of this endpoint (closed
    // batch) re-dispatches only unfinished channels.
    after(async () => {
      await notificationService.dispatchOutbox(outboxId).catch(() => {});
    });
    return NextResponse.json({
      success: true,
      summary,
      deduped: batch.state === "CLOSED",
    });
  } catch (error) {
    console.warn("[batch] summary failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Failed to process" }, { status: 500 });
  }
}
