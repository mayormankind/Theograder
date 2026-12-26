import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { z } from 'zod';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireSameOrigin } from '@/lib/request-security';
import { deleteFileFromSupabase, supabase } from '@/lib/supabase';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import {
  SCRIPT_MAX_BYTES,
  extensionForMime,
  normalizeScriptMime,
  uploadsBucket,
} from '@/lib/file-validation';

const presignSchema = z.object({
  examId: z.string().min(1).max(64),
  files: z.array(
    z.object({
      name: z.string().min(1).max(255),
      size: z.number().int().positive().max(SCRIPT_MAX_BYTES),
      type: z.string().min(1).max(100),
    }),
  ).min(1).max(20),
});

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const { examId, files } = presignSchema.parse(await readJsonWithCap(request, JSON_BODY_CAPS.small).then((r) => { if (r.error) throw Object.assign(new Error('BODY'), { response: r.error }); return r.body; }));

    const exam = await prisma.exam.findFirst({
      where: { id: examId, createdById: session.userId },
      select: { id: true },
    });
    if (!exam) {
      return NextResponse.json({ error: 'Exam not found or access denied' }, { status: 404 });
    }

    const validated = files.map((file) => {
      const mime = normalizeScriptMime(file.type, file.name);
      if (!mime) return null;
      return { ...file, mime };
    });
    if (validated.some((file) => file === null)) {
      return NextResponse.json(
        { error: 'Only PDF, JPG and PNG scripts up to 20MB are supported' },
        { status: 400 },
      );
    }

    const hourly = await consumeRateLimit({
      action: 'upload-presign', identifiers: [`user:${session.userId}`],
      limit: 60, windowSeconds: 60 * 60,
    });
    if (!hourly.allowed) return rateLimitedResponse(hourly);
    // Daily file + byte caps (bytes counted in whole megabytes).
    const dailyFiles = await consumeRateLimit({
      action: 'upload-files-daily', identifiers: [`user:${session.userId}`],
      limit: 200, windowSeconds: 24 * 60 * 60, amount: files.length,
    });
    if (!dailyFiles.allowed) return rateLimitedResponse(dailyFiles);
    const totalMb = Math.ceil(files.reduce((sum, f) => sum + f.size, 0) / (1024 * 1024));
    const dailyBytes = await consumeRateLimit({
      action: 'upload-bytes-daily', identifiers: [`user:${session.userId}`],
      limit: 1024, windowSeconds: 24 * 60 * 60, amount: totalMb,
    });
    if (!dailyBytes.allowed) return rateLimitedResponse(dailyBytes);
    const expiredPaths: string[] = [];
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const intents = await prisma.$transaction(async (tx) => {
      // Serialise intent creation per user so the outstanding cap
      // cannot be raced past.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${session.userId} FOR UPDATE`;
      // Opportunistic cleanup of this user's expired intents.
      const expiredIntents = await tx.uploadIntent.findMany({
        where: {
          userId: session.userId, consumedAt: null,
          expiresAt: { lte: new Date() },
        },
        select: { id: true, storagePath: true },
        take: 40,
      });
      if (expiredIntents.length > 0) {
        await tx.uploadIntent.deleteMany({
          where: { id: { in: expiredIntents.map((i) => i.id) } },
        });
        // Storage objects for expired intents are removed after the
        // transaction commits (best effort; schedule is platform).
        expiredPaths.push(...expiredIntents.map((i) => i.storagePath));
      }
      const outstanding = await tx.uploadIntent.count({
        where: {
          userId: session.userId, consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (outstanding + validated.length > 40) {
        throw new Error('OUTSTANDING_CAP');
      }
      const created = [];
      for (const file of validated) {
        const storagePath = `${session.userId}/${examId}/${crypto.randomUUID()}${extensionForMime(file!.mime)}`;
        created.push(
          await tx.uploadIntent.create({
            data: {
              userId: session.userId!,
              examId,
              storagePath,
              originalName: file!.name.slice(0, 255),
              fileSize: file!.size,
              mimeType: file!.mime,
              expiresAt,
            },
            select: { id: true, storagePath: true, originalName: true, fileSize: true, mimeType: true },
          }),
        );
      }
      return created;
    }).catch((error) => {
      if (error instanceof Error && error.message === 'OUTSTANDING_CAP') return null;
      throw error;
    });
    for (const path of expiredPaths) {
      void deleteFileFromSupabase(uploadsBucket(), path).catch(() => {});
    }
    if (!intents) {
      return NextResponse.json(
        { error: 'Too many uploads in progress. Finish or wait for them to expire.' },
        { status: 429 },
      );
    }

    const presignedFiles = [];
    for (const intent of intents) {
      const { data, error } = await supabase.storage
        .from(uploadsBucket())
        .createSignedUploadUrl(intent.storagePath);
      if (error || !data) {
        // Revoke every intent from this request: no confirmable upload
        // may exist without a signed URL we issued for it.
        await prisma.uploadIntent.deleteMany({
          where: { id: { in: intents.map((item) => item.id) } },
        }).catch(() => {});
        console.warn('[upload] presign failed', { status: 'storage-error' });
        return NextResponse.json({ error: 'Failed to create upload URL' }, { status: 500 });
      }
      presignedFiles.push({
        intentId: intent.id,
        originalName: intent.originalName,
        fileSize: intent.fileSize,
        mimeType: intent.mimeType,
        storagePath: intent.storagePath,
        signedUrl: data.signedUrl,
        token: data.token,
        expiresAt: expiresAt.toISOString(),
      });
    }
    return NextResponse.json({ presignedFiles });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Validation failed' }, { status: 400 });
    }
    console.warn('[upload] presign unavailable', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'Failed to generate upload URLs' }, { status: 500 });
  }
}
