import { after, NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { notificationService } from "@/lib/services/notification-service";
import { requireSameOrigin } from "@/lib/request-security";
import { summarizeBatchAttempts } from "@/lib/push-policy";
import { isUuid } from "@/lib/file-validation";

export const runtime = "nodejs";

/**
 * Close a server-issued batch and send its summary exactly once.
 * Counts derive from recorded attempts for the expected script set;
 * client-supplied counts/scripts are never trusted. A batch with
 * non-terminal attempts stays open (409) until they finish or it
 * expires.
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
    const attempts = await prisma.gradingBatchAttempt.findMany({
      where: {
        userId: session.userId,
        examId: batch.examId,
        batchId,
        scriptId: { in: expected },
      },
      select: { scriptId: true, status: true, needsReview: true },
    });
    const terminal = attempts.filter(
      (attempt) => attempt.status === "SUCCESS" || attempt.status === "FAILED",
    );
    const summary = summarizeBatchAttempts(expected.length, terminal);
    const expired = batch.expiresAt.getTime() <= Date.now();
    if (batch.state === "CLOSED") {
      return NextResponse.json({ success: true, summary, deduped: true });
    }
    if (terminal.length < expected.length && !expired) {
      return NextResponse.json(
        { success: false, summary, pending: expected.length - terminal.length },
        { status: 409 },
      );
    }
    // Atomic close: only the caller that flips OPEN -> CLOSED notifies.
    const closed = await prisma.gradingBatch.updateMany({
      where: { id: batchId, userId: session.userId, state: "OPEN" },
      data: { state: "CLOSED", closedAt: new Date() },
    });
    if (closed.count !== 1) {
      return NextResponse.json({ success: true, summary, deduped: true });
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
    after(async () => {
      await notificationService.notify({
        userId: session.userId!,
        type: "GRADING_COMPLETE",
        title: "Batch Grading Complete",
        message: `Batch grading for ${exam.title} finished. Processed: ${summary.total}, Succeeded: ${summary.successful}, Failed: ${summary.failed}. Flagged scripts: ${summary.needsReview}.`,
        link,
        examId: batch.examId,
        batchId,
        dedupeKey: `batch:${session.userId}:${batchId}:summary`,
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
      }).catch(() => {});
    });
    return NextResponse.json({ success: true, summary });
  } catch (error) {
    console.warn("[batch] summary failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Failed to process" }, { status: 500 });
  }
}
