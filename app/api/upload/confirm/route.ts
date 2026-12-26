import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { z } from 'zod';
import crypto from 'crypto';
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
import { lockExamRow } from '@/lib/exam-lock';
import {
  findLegacyDuplicateScript,
  isContentHashUniqueViolation,
} from '@/lib/upload-duplicate';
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
    const body = confirmSchema.parse(await readJsonWithCap(request, JSON_BODY_CAPS.small).then((r) => { if (r.error) throw Object.assign(new Error('BODY'), { response: r.error }); return r.body; }));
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
    let provenMismatch = false;
    try {
      verified = await downloadObjectForVerification(
        uploadsBucket(), intent.storagePath, SCRIPT_MAX_BYTES, intent.fileSize,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      provenMismatch =
        message.includes('size does not match') ||
        (error instanceof Error && error.name === 'OversizedObjectError');
      if (!provenMismatch) {
        // Transient storage failure: intent and object stay intact
        // so the lecturer can simply retry confirmation.
        return NextResponse.json(
          { error: 'Storage is temporarily unavailable. Please retry confirming this upload.', retryable: true },
          { status: 503 },
        );
      }
      verified = null;
    }
    if (!verified && !provenMismatch) {
      // Object not there yet: do not burn the intent; the signed
      // upload may still land before expiry.
      return NextResponse.json(
        { error: 'Uploaded file was not found in storage yet. Please retry, or upload again if it expired.', retryable: true },
        { status: 409 },
      );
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

    const contentHash = crypto
      .createHash('sha256')
      .update(verified.bytes)
      .digest('hex');
    // Fast-fail duplicate pre-check; the authoritative check is
    // repeated under the exam lock in the create transaction
    // below. A lookup failure fails closed instead of waving a
    // possible duplicate through.
    const duplicate =
      (await prisma.script.findFirst({
        where: { examId: intent.examId, contentHash },
        select: { id: true },
      })) ??
      (await findLegacyDuplicateScript({
        examId: intent.examId,
        userId: session.userId!,
        contentHash,
        fileSize: intent.fileSize,
        mimeType: intent.mimeType,
      }));
    if (duplicate) {
      await prisma.uploadIntent.updateMany({
        where: { id: intent.id, consumedAt: null },
        data: { consumedAt: new Date(), contentHash },
      }).catch(() => {});
      await deleteFileFromSupabase(uploadsBucket(), intent.storagePath).catch(() => {});
      return NextResponse.json(
        { error: 'This exact file has already been uploaded to this exam.', code: 'DUPLICATE_CONTENT', scriptId: duplicate.id },
        { status: 409 },
      );
    }

    const filename = intent.storagePath.split('/').pop()!;
    const script = await prisma.$transaction(async (tx) => {
      if (!(await lockExamRow(tx, intent.examId, session.userId!))) {
        throw new Error('EXAM_NOT_FOUND');
      }
      const racedDuplicate = await tx.script.findFirst({
        where: { examId: intent.examId, contentHash },
        select: { id: true },
      });
      if (racedDuplicate) {
        throw Object.assign(new Error('DUPLICATE_CONTENT'), {
          scriptId: racedDuplicate.id,
        });
      }
      // Expiry is rechecked inside the claim transaction: an
      // intent that expired while the object was downloading
      // cannot be confirmed.
      const claimed = await tx.uploadIntent.updateMany({
        where: {
          id: intent.id,
          userId: session.userId,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { consumedAt: new Date(), contentHash },
      });
      if (claimed.count !== 1) throw new Error('INTENT_CONSUMED_OR_EXPIRED');
      const created = await tx.script.create({
        data: {
          filename,
          originalName: intent.originalName,
          fileSize: intent.fileSize,
          mimeType: intent.mimeType,
          filePath: intent.storagePath,
          examId: intent.examId,
          contentHash,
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
    }).catch(async (error) => {
      if (error instanceof Error && error.message === 'INTENT_CONSUMED_OR_EXPIRED') return null;
      const isDuplicate =
        (error instanceof Error && error.message === 'DUPLICATE_CONTENT') ||
        isContentHashUniqueViolation(error);
      if (isDuplicate) {
        // Concurrent identical upload won the exam lock: burn
        // this intent and remove its object, exactly like the
        // pre-check duplicate path.
        await prisma.uploadIntent.updateMany({
          where: { id: intent.id, consumedAt: null },
          data: { consumedAt: new Date(), contentHash },
        }).catch(() => {});
        await deleteFileFromSupabase(uploadsBucket(), intent.storagePath).catch(() => {});
        const existing = await prisma.script
          .findFirst({
            where: { examId: intent.examId, contentHash },
            select: { id: true },
          })
          .catch(() => null);
        throw Object.assign(new Error('DUPLICATE_CONTENT_RESPONSE'), {
          scriptId: existing?.id,
        });
      }
      throw error;
    }).catch((error) => {
      if (
        error instanceof Error &&
        error.message === 'DUPLICATE_CONTENT_RESPONSE'
      ) {
        return { duplicateScriptId: (error as { scriptId?: string }).scriptId };
      }
      throw error;
    });
    if (!script) {
      return NextResponse.json({ error: 'Upload intent already used or expired. Please upload again.' }, { status: 409 });
    }
    if ('duplicateScriptId' in script) {
      return NextResponse.json(
        {
          error: 'This exact file has already been uploaded to this exam.',
          code: 'DUPLICATE_CONTENT',
          scriptId: script.duplicateScriptId,
        },
        { status: 409 },
      );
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
