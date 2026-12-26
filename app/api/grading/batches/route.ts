import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { consumeRateLimit, rateLimitedResponse } from "@/lib/rate-limit";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";

export const runtime = "nodejs";

/**
 * Create a server-issued grading batch. The expected script set is
 * fixed here; process/summary calls can only act on this batch.
 * Creation is serialised on the exam row and membership rows carry
 * a partial unique index (one active batch per script), so two
 * concurrent creations cannot overlap over the same script.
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
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
    if (bodyError) return bodyError;
    const body = rawBody as { examId?: unknown; scriptIds?: unknown } | null;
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
    const result = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "exams"
        WHERE "id" = ${examId} AND "createdById" = ${session.userId}
        FOR UPDATE`;
      if (locked.length !== 1) return { status: 404 as const, batch: null };
      const scripts = await tx.script.findMany({
        where: { id: { in: scriptIds }, examId, exam: { createdById: session.userId } },
        select: { id: true },
      });
      if (scripts.length !== scriptIds.length) return { status: 400 as const, batch: null };
      const now = new Date();
      const expired = await tx.gradingBatch.findMany({
        where: {
          userId: session.userId, state: "OPEN",
          expiresAt: { lte: now },
          expectedScriptIds: { hasSome: scriptIds },
        },
        select: { id: true },
      });
      if (expired.length > 0) {
        await tx.gradingBatch.updateMany({
          where: { id: { in: expired.map((b) => b.id) }, state: "OPEN" },
          data: { state: "EXPIRED_INCOMPLETE", closedAt: now },
        });
        await tx.gradingBatchScript.updateMany({
          where: { batchId: { in: expired.map((b) => b.id) }, active: true },
          data: { active: false },
        });
      }
      const overlapping = await tx.gradingBatchScript.findFirst({
        where: { scriptId: { in: scriptIds }, active: true },
        select: { id: true },
      });
      if (overlapping) return { status: 409 as const, batch: null };
      const legacy = await tx.gradingBatch.findFirst({
        where: {
          userId: session.userId, state: "OPEN",
          expiresAt: { gt: now },
          expectedScriptIds: { hasSome: scriptIds },
        },
        select: { id: true },
      });
      if (legacy) return { status: 409 as const, batch: null };
      const batch = await tx.gradingBatch.create({
        data: {
          userId: session.userId!,
          examId,
          expectedScriptIds: scriptIds,
          state: "OPEN",
          expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
          batchScripts: {
            create: scriptIds.map((scriptId) => ({ scriptId, active: true })),
          },
        },
        select: { id: true, examId: true, expiresAt: true },
      });
      return { status: 201 as const, batch };
    });
    if (result.status === 404) {
      return NextResponse.json({ error: "Exam not found" }, { status: 404 });
    }
    if (result.status === 400) {
      return NextResponse.json(
        { error: "One or more scripts do not belong to this exam" },
        { status: 400 },
      );
    }
    if (result.status === 409 || !result.batch) {
      return NextResponse.json(
        { error: "One or more scripts are already in an open grading batch" },
        { status: 409 },
      );
    }
    return NextResponse.json(
      {
        batchId: result.batch.id,
        examId: result.batch.examId,
        total: scriptIds.length,
        expiresAt: result.batch.expiresAt,
      },
      { status: 201 },
    );
  } catch (error) {
    if ((error as { code?: unknown })?.code === "P2002") {
      return NextResponse.json(
        { error: "One or more scripts are already in an open grading batch" },
        { status: 409 },
      );
    }
    console.warn("[batch] create failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Failed to create grading batch" }, { status: 500 });
  }
}
