import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { deleteFileFromSupabase } from "@/lib/supabase";
import { isSafeOwnedScriptPath, uploadsBucket } from "@/lib/file-validation";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ scriptId: string }> },
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const { scriptId } = await params;
    const script = await prisma.script.findFirst({
      where: { id: scriptId, exam: { createdById: session.userId } },
      select: {
        id: true, filename: true, originalName: true, fileSize: true,
        mimeType: true, studentId: true, studentName: true, status: true,
        examId: true, createdAt: true, updatedAt: true,
        exam: { select: { id: true, title: true } },
        results: {
          select: {
            id: true, status: true, totalScore: true, confidence: true, gradedAt: true,
          },
        },
      },
    });
    if (!script) {
      return NextResponse.json({ error: "Script not found" }, { status: 404 });
    }
    return NextResponse.json(script);
  } catch (error) {
    console.warn("[upload] status failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Failed to fetch script status" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ scriptId: string }> },
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const { scriptId } = await params;
    const script = await prisma.script.findFirst({
      where: { id: scriptId, exam: { createdById: session.userId } },
      select: { id: true, filePath: true, examId: true, status: true },
    });
    if (!script) {
      return NextResponse.json({ error: "Script not found" }, { status: 404 });
    }
    // Fence re-grading: a PROCESSING script cannot be deleted
    // under its grading claim.
    const deleted = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT "status" FROM "scripts" WHERE "id" = ${scriptId} FOR UPDATE`;
      if (locked.length !== 1 || locked[0].status === 'PROCESSING') return 0;
      await tx.result.deleteMany({ where: { scriptId } });
      const removed = await tx.script.deleteMany({
        where: {
          id: scriptId, exam: { createdById: session.userId },
          status: { not: 'PROCESSING' },
        },
      });
      return removed.count;
    });
    if (deleted !== 1) {
      return NextResponse.json(
        { error: 'This script is being graded. Wait for grading to finish before deleting it.', code: 'SCRIPT_PROCESSING' },
        { status: 409 },
      );
    }
    if (isSafeOwnedScriptPath(script.filePath, session.userId!, script.examId)) {
      await deleteFileFromSupabase(uploadsBucket(), script.filePath).catch(() => {});
    }
    return NextResponse.json({ message: "Script deleted successfully" });
  } catch (error) {
    console.warn("[upload] delete failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Failed to delete script" }, { status: 500 });
  }
}
