// app/api/scripts/[scriptId]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { normalizeMatric, isValidMatric } from '@/lib/utils/matric';
import { demoteApprovedDuplicateResults, duplicateMatricExists, lockExamRow } from '@/lib/exam-lock';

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
      select: { id: true, studentId: true, status: true, examId: true },
    });

    if (!script) {
      return NextResponse.json(
        { error: 'Script not found' },
        { status: 404 }
      );
    }

    const oldStudentId = script.studentId ?? null;
    if (script.status === 'PROCESSING') {
      return NextResponse.json(
        {
          error: 'This script is being graded. Wait for grading to finish before correcting the matric number.',
          code: 'SCRIPT_PROCESSING',
        },
        { status: 409 },
      );
    }

    // Round 5: exam lock first, then the script lock, and the
    // duplicate check inside the same transaction as the write.
    // A concurrent approval/override/correction in this exam
    // serialises against this correction instead of racing a
    // stale duplicate pre-check. Duplicate matric warns plainly
    // (the correction may be the true identity), but approval
    // stays blocked until the duplicate is resolved.
    const updated = await prisma.$transaction(async (tx) => {
      if (!(await lockExamRow(tx, script.examId, session.userId!))) {
        throw new Error('SCRIPT_NOT_FOUND');
      }
      const locked = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT "status" FROM "scripts"
        WHERE "id" = ${scriptId}
        FOR UPDATE`;
      if (locked.length !== 1) throw new Error('SCRIPT_NOT_FOUND');
      if (locked[0].status === 'PROCESSING') {
        throw new Error('SCRIPT_PROCESSING');
      }
      // CAS on the identity/status the lecturer read.
      const cas = await tx.script.updateMany({
        where: {
          id: scriptId,
          exam: { createdById: session.userId },
          studentId: oldStudentId,
          status: { not: 'PROCESSING' },
        },
        data: { studentId },
      });
      if (cas.count !== 1) throw new Error('SCRIPT_VERSION_CONFLICT');
      // Identity change re-gates approval: an APPROVED result for
      // the old matric must not silently become an approved
      // result for the new one.
      if (oldStudentId !== studentId) {
        // Any identity change bumps the result version (round 6):
        // a pending result read under the old matric must not be
        // approved under the new one on a stale CAS token.
        await tx.result.updateMany({
          where: { scriptId },
          data: { version: { increment: 1 } },
        });
        await tx.result.updateMany({
          where: { scriptId, status: 'APPROVED' },
          data: {
            status: 'PENDING',
            reviewAcknowledgedAt: null,
          },
        });
        await tx.script.updateMany({
          where: { id: scriptId, status: 'GRADED' },
          data: { status: 'PROCESSED' },
        });
      }
      const duplicate = await duplicateMatricExists(tx, {
        examId: script.examId,
        studentId,
        excludeScriptId: scriptId,
      });
      if (duplicate && oldStudentId !== studentId) {
        // M4: this correction created the duplicate, so the other
        // script's previously APPROVED result demotes too.
        await demoteApprovedDuplicateResults(tx, {
          examId: script.examId,
          studentId,
          excludeScriptId: scriptId,
        });
      }
      return { id: scriptId, studentId, duplicate };
    }).catch((error: unknown) => {
      if (
        error instanceof Error &&
        (error.message === 'SCRIPT_PROCESSING' ||
          error.message === 'SCRIPT_VERSION_CONFLICT')
      ) {
        return null;
      }
      throw error;
    });
    if (!updated) {
      return NextResponse.json(
        {
          error: 'This script changed since you opened it. Reload and try again.',
          code: 'SCRIPT_VERSION_CONFLICT',
        },
        { status: 409 },
      );
    }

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
    // identity. The matric value itself is not written into the
    // notification (it is student identity data).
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
          message: 'Matric corrected for this script.',
        },
      })
      .catch((err) =>
        console.warn('[scripts] notification resolve failed', { error: err instanceof Error ? err.name : 'unknown' })
      );

    const { duplicate, ...updatedScript } = updated;
    return NextResponse.json({
      ...updatedScript,
      duplicateMatric: duplicate,
      ...(duplicate
        ? {
            warning:
              'Another script in this exam has the same matric number. Approval is blocked until the duplicate is resolved.',
          }
        : {}),
    });
  } catch (error) {
    console.warn('[scripts] update failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json(
      { error: 'Failed to update script' },
      { status: 500 }
    );
  }
}

