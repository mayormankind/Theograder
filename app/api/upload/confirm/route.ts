import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import {
  deleteFileFromSupabase,
  downloadObjectForVerification,
} from '@/lib/supabase';
import { extractAndSaveIdentity } from '@/lib/upload-utils';
import { logActivity } from '@/lib/services/activity-log';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import {
  SCRIPT_MAX_BYTES,
  isCanonicalScriptPath,
  isUuid,
  sniffMime,
  uploadsBucket,
} from '@/lib/file-validation';

const confirmSchema = z.object({
  intentId: z.string().min(1).max(64),
  // Legacy echo fields are accepted only to verify they match the
  // intent; the intent row is the authority for every value.
  examId: z.string().max(64).optional(),
  originalName: z.string().max(255).optional(),
  fileSize: z.number().int().positive().optional(),
  mimeType: z.string().max(100).optional(),
  storagePath: z.string().max(300).optional(),
});

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const body = confirmSchema.parse(await request.json());
    if (!isUuid(body.intentId)) {
      return NextResponse.json({ error: 'Invalid upload intent' }, { status: 400 });
    }
    const limited = await consumeRateLimit({
      action: 'upload-confirm', identifiers: [`user:${session.userId}`],
      limit: 120, windowSeconds: 60 * 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);

    const intent = await prisma.uploadIntent.findFirst({
      where: { id: body.intentId, userId: session.userId },
    });
    if (
      !intent ||
      intent.consumedAt ||
      intent.expiresAt.getTime() <= Date.now() ||
      !isCanonicalScriptPath(intent.storagePath, session.userId!, intent.examId) ||
      (body.examId !== undefined && body.examId !== intent.examId) ||
      (body.storagePath !== undefined && body.storagePath !== intent.storagePath) ||
      (body.fileSize !== undefined && body.fileSize !== intent.fileSize) ||
      (body.mimeType !== undefined && body.mimeType !== intent.mimeType) ||
      (body.originalName !== undefined && body.originalName !== intent.originalName)
    ) {
      return NextResponse.json({ error: 'Invalid or expired upload intent' }, { status: 400 });
    }
    const exam = await prisma.exam.findFirst({
      where: { id: intent.examId, createdById: session.userId },
      select: { id: true },
    });
    if (!exam) {
      return NextResponse.json({ error: 'Exam not found or access denied' }, { status: 404 });
    }

    // Verify the stored object itself: exact size, magic bytes and
    // (when storage reports it) content type must match the intent.
    let verified: { bytes: Uint8Array; contentType: string | null } | null = null;
    try {
      verified = await downloadObjectForVerification(
        uploadsBucket(), intent.storagePath, SCRIPT_MAX_BYTES, intent.fileSize,
      );
    } catch {
      verified = null;
    }
    const contentTypeOk =
      !verified?.contentType ||
      verified.contentType === intent.mimeType ||
      (intent.mimeType === 'image/jpeg' && verified.contentType === 'image/jpg');
    if (
      !verified ||
      verified.bytes.length !== intent.fileSize ||
      sniffMime(verified.bytes) !== intent.mimeType ||
      !contentTypeOk
    ) {
      // Issued path, wrong object: remove it and burn the intent so
      // the signed URL cannot be retried with different content.
      await prisma.uploadIntent.updateMany({
        where: { id: intent.id, consumedAt: null },
        data: { consumedAt: new Date() },
      }).catch(() => {});
      await deleteFileFromSupabase(uploadsBucket(), intent.storagePath).catch(() => {});
      return NextResponse.json(
        { error: 'Uploaded file does not match the authorised upload' },
        { status: 400 },
      );
    }

    const filename = intent.storagePath.split('/').pop()!;
    const script = await prisma.$transaction(async (tx) => {
      const claimed = await tx.uploadIntent.updateMany({
        where: { id: intent.id, userId: session.userId, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      if (claimed.count !== 1) throw new Error('INTENT_CONSUMED');
      const created = await tx.script.create({
        data: {
          filename,
          originalName: intent.originalName,
          fileSize: intent.fileSize,
          mimeType: intent.mimeType,
          filePath: intent.storagePath,
          examId: intent.examId,
          status: 'UPLOADED',
        },
        select: {
          id: true, filename: true, originalName: true, fileSize: true,
          mimeType: true, status: true, examId: true, createdAt: true,
        },
      });
      await tx.uploadIntent.update({
        where: { id: intent.id },
        data: { scriptId: created.id },
        select: { id: true },
      });
      return created;
    }).catch((error) => {
      if (error instanceof Error && error.message === 'INTENT_CONSUMED') return null;
      throw error;
    });
    if (!script) {
      return NextResponse.json({ error: 'Upload intent already used' }, { status: 409 });
    }

    void extractAndSaveIdentity(script.id, {
      bytes: verified.bytes,
      mimeType: intent.mimeType,
      filename: filename,
    });
    void logActivity({
      userId: session.userId,
      action: 'SCRIPT_UPLOADED',
      resource: 'SCRIPT',
      resourceId: intent.examId,
      metadata: { examId: intent.examId, count: 1 },
    });
    return NextResponse.json(
      { message: 'File confirmed successfully', script },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Validation failed' }, { status: 400 });
    }
    console.warn('[upload] confirm failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'Failed to confirm upload' }, { status: 500 });
  }
}
