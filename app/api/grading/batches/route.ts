import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { consumeRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";

/**
 * Create a server-issued grading batch. The expected script set is
 * fixed here; process/summary calls can only act on this batch.
 */
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const limited = await consumeRateLimit({
      action: "grading-batch-create", identifiers: [`user:${session.userId}`],
      limit: 30, windowSeconds: 60 * 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);
    const body = await request.json().catch(() => null);
    const examId = typeof body?.examId === "string" ? body.examId : "";
    const scriptIds: string[] = Array.isArray(body?.scriptIds)
      ? [...new Set<string>(body.scriptIds.filter((id: unknown): id is string =>
          typeof id === "string" && id.length <= 64))]
      : [];
    if (!examId || examId.length > 64 || scriptIds.length === 0 || scriptIds.length > 200) {
      return NextResponse.json(
        { error: "examId and between 1 and 200 scriptIds are required" },
        { status: 400 },
      );
    }
    const exam = await prisma.exam.findFirst({
      where: { id: examId, createdById: session.userId },
      select: { id: true },
    });
    if (!exam) return NextResponse.json({ error: "Exam not found" }, { status: 404 });
    const scripts = await prisma.script.findMany({
      where: { id: { in: scriptIds }, examId, exam: { createdById: session.userId } },
      select: { id: true },
    });
    if (scripts.length !== scriptIds.length) {
      return NextResponse.json(
        { error: "One or more scripts do not belong to this exam" },
        { status: 400 },
      );
    }
    // No overlapping open batches over the same scripts: a script in
    // two batches would double-notify and race its own processing.
    const overlapping = await prisma.gradingBatch.findFirst({
      where: {
        userId: session.userId,
        state: "OPEN",
        expiresAt: { gt: new Date() },
        expectedScriptIds: { hasSome: scriptIds },
      },
      select: { id: true },
    });
    if (overlapping) {
      return NextResponse.json(
        { error: "One or more scripts are already in an open grading batch" },
        { status: 409 },
      );
    }
    const batch = await prisma.gradingBatch.create({
      data: {
        userId: session.userId!,
        examId,
        expectedScriptIds: scriptIds,
        state: "OPEN",
        expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
      },
      select: { id: true, examId: true, expiresAt: true },
    });
    return NextResponse.json(
      { batchId: batch.id, examId: batch.examId, total: scriptIds.length, expiresAt: batch.expiresAt },
      { status: 201 },
    );
  } catch (error) {
    console.warn("[batch] create failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Failed to create grading batch" }, { status: 500 });
  }
}
