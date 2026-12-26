import { after, NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { notificationService } from "@/lib/services/notification-service";
import { requireSameOrigin } from "@/lib/request-security";
import { batchSummaryDedupeKey, summarizeBatchAttempts } from "@/lib/push-policy";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const body = await request.json().catch(() => ({}));
    const examId = typeof body.examId === "string" ? body.examId : "";
    const batchId = typeof body.batchId === "string" ? body.batchId : "";
    const scriptIds: string[] = Array.isArray(body.scriptIds)
      ? [...new Set<string>(body.scriptIds.filter((id: unknown): id is string => typeof id === "string"))]
      : [];

    if (!examId || !/^[A-Za-z0-9_-]{8,100}$/.test(batchId) || scriptIds.length === 0 || scriptIds.length > 200) {
      return NextResponse.json(
        { error: "examId, batchId and scriptIds are required" },
        { status: 400 },
      );
    }

    const exam = await prisma.exam.findFirst({
      where: { id: examId, createdById: session.userId },
      select: { id: true, title: true },
    });
    if (!exam) {
      return NextResponse.json({ error: "Exam not found" }, { status: 404 });
    }

    const scripts = await prisma.script.findMany({
      where: { id: { in: scriptIds }, examId },
      select: { id: true, studentId: true },
    });
    if (scripts.length !== scriptIds.length) {
      return NextResponse.json(
        { error: "One or more scripts do not belong to this exam" },
        { status: 400 },
      );
    }

    let attempts: Array<{ scriptId: string; status: string; needsReview: boolean }> = [];
    try {
      attempts = await prisma.gradingBatchAttempt.findMany({
        where: {
          userId: session.userId,
          examId,
          batchId,
          scriptId: { in: scriptIds },
        },
        select: { scriptId: true, status: true, needsReview: true },
      });
    } catch (error) {
      if (!isMissingMigrationObjectError(error)) throw error;
      // Pre-migration preview: do not trust client counts. Report the batch
      // as recorded only in-app/email with zero server-verified successes.
      attempts = [];
    }

    const summary = summarizeBatchAttempts(scriptIds.length, attempts);
    const flaggedIds = new Set(
      attempts
        .filter((attempt) => attempt.status === "SUCCESS" && attempt.needsReview)
        .map((attempt) => attempt.scriptId),
    );
    const flagged = scripts
      .filter((script) => flaggedIds.has(script.id))
      .map((script) => ({
        scriptId: script.id,
        studentId: script.studentId || "Unknown",
        reason: "Flagged for manual review",
      }));
    const firstFlaggedId = flagged[0]?.scriptId;
    const link = firstFlaggedId
      ? `/dashboard/results?scriptId=${firstFlaggedId}`
      : "/dashboard/results";

    const notify = () =>
      notificationService.notify({
        userId: session.userId!,
        type: "GRADING_COMPLETE",
        title: "Batch Grading Complete",
        message: `Batch grading for ${exam.title} finished. Processed: ${summary.total}, Succeeded: ${summary.successful}, Failed: ${summary.failed}. Flagged scripts: ${summary.needsReview}.`,
        link,
        examId,
        batchId,
        dedupeKey: batchSummaryDedupeKey(batchId),
        channels: { inApp: true, email: true, push: true },
        push: {
          eventType: "batch_summary",
          title: "Batch grading finished",
          body: `${summary.successful} graded, ${summary.failed} failed, ${summary.needsReview} need review.`,
          url: link,
          tag: `batch:${batchId}`,
        },
        metadata: {
          examId,
          examTitle: exam.title,
          batchId,
          total: summary.total,
          successful: summary.successful,
          failed: summary.failed,
          flagged,
        },
      });

    // The dedupe claim inside notify makes a retried summary safe. Run it
    // after the response so push/email latency does not hold the batch UI.
    after(async () => {
      await notify().catch(() => {});
    });

    return NextResponse.json({ success: true, summary });
  } catch (error) {
    console.error("Batch summary notification failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Failed to process" }, { status: 500 });
  }
}
