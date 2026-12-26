// app/api/scripts/[scriptId]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { normalizeMatric, isValidMatric } from '@/lib/utils/matric';

// GET /api/scripts/[scriptId] - Get a single script
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ scriptId: string }> }
) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    
    const { scriptId } = await params;

    const script = await prisma.script.findFirst({
      where: {
        id: scriptId,
        exam: {
          createdById: session.userId,
        },
      },
      select: {
        id: true, filename: true, originalName: true, fileSize: true,
        mimeType: true, studentId: true, studentName: true, status: true,
        examId: true, createdAt: true, updatedAt: true,
        exam: { select: { title: true, totalMarks: true } },
        results: {
          orderBy: { gradedAt: 'desc' },
          take: 1,
          select: {
            id: true, totalScore: true, maxScore: true, confidence: true,
            status: true, gradedAt: true,
          },
        },
      },
    });

    if (!script) {
      return NextResponse.json(
        { error: 'Script not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(script);
  } catch (error) {
    console.warn('[scripts] fetch failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to fetch script' },
      { status: 500 }
    );
  }
}

// PATCH /api/scripts/[scriptId] - Update editable script fields (e.g. matric number)
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ scriptId: string }> }
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const { scriptId } = await params;
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const rawStudentId = body?.studentId;

    if (typeof rawStudentId !== 'string' || rawStudentId.trim().length === 0 || rawStudentId.length > 64) {
      return NextResponse.json(
        { error: 'A valid matric number is required' },
        { status: 400 }
      );
    }

    // Normalise with the canonical rule (lib/utils/matric.ts, twin of the
    // AI service's app/utils/matric.py). Accepts the canonical DEPT/YY/NNNN
    // form and common variants that normalise cleanly (e.g. "IFS12419279",
    // "1FS/24/9293"); anything else is rejected so a malformed value can
    // never be saved as a matric number.
    const studentId = normalizeMatric(rawStudentId);
    if (!studentId || !isValidMatric(studentId)) {
      return NextResponse.json(
        {
          error:
            'Matric number must look like DEPT/YY/NNNN, e.g. IFS/24/9293',
        },
        { status: 400 }
      );
    }

    // Ensure the script exists and belongs to one of the lecturer's exams
    const script = await prisma.script.findFirst({
      where: {
        id: scriptId,
        exam: {
          createdById: session.userId,
        },
      },
      select: { id: true, studentId: true },
    });

    if (!script) {
      return NextResponse.json(
        { error: 'Script not found' },
        { status: 404 }
      );
    }

    const oldStudentId = script.studentId ?? null;

    const updated = await prisma.script.update({
      where: { id: scriptId, exam: { createdById: session.userId } },
      data: { studentId },
      select: { id: true, studentId: true },
    });

    // Best-effort audit log; never block the response on it
    await prisma.activityLog.create({
      data: {
        userId: session.userId,
        action: 'UPDATE',
        resource: 'SCRIPT',
        resourceId: scriptId,
        // Matric values themselves are never written to the log.
        metadata: { field: 'studentId', corrected: oldStudentId !== studentId },
      },
    }).catch((err) => console.warn('[scripts] matric log failed', { error: err instanceof Error ? err.name : 'unknown' }));

    // A corrected matric supersedes any flag raised for this script's
    // identity: mark its SCRIPT_FLAGGED notification resolved and rewrite
    // its message to the corrected value, so the lecturer is not still
    // chased about a problem that has been fixed.
    await prisma.notification
      .updateMany({
        where: {
          userId: session.userId,
          type: 'SCRIPT_FLAGGED',
          resolved: false,
          link: { contains: scriptId },
        },
        data: {
          resolved: true,
          message: `Matric corrected to "${studentId}" for this script.`,
        },
      })
      .catch((err) =>
        console.warn('[scripts] notification resolve failed', { error: err instanceof Error ? err.name : 'unknown' })
      );

    return NextResponse.json(updated);
  } catch (error) {
    console.warn('[scripts] update failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to update script' },
      { status: 500 }
    );
  }
}

