import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { requireAuth } from '@/lib/session';
import { requireMultipartWithinLimit, requireSameOrigin } from '@/lib/request-security';
import {
  deleteFileFromSupabase,
  uploadFileToSupabase,
} from '@/lib/supabase';
import { extractAndSaveIdentity } from '@/lib/upload-utils';
import { logActivity } from '@/lib/services/activity-log';
import { consumeRateLimits, rateLimitedResponse } from '@/lib/rate-limit';
import { lockExamRow } from '@/lib/exam-lock';
import {
  findLegacyDuplicateScript,
  isContentHashUniqueViolation,
} from '@/lib/upload-duplicate';
import {
  SCRIPT_MAX_BYTES,
  extensionForMime,
  isSafeOwnedScriptPath,
  normalizeScriptMime,
  sniffMime,
  uploadsBucket,
} from '@/lib/file-validation';

const MAX_FILES_PER_REQUEST = 10;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const SCRIPT_STATUSES = new Set(['UPLOADED', 'PROCESSING', 'PROCESSED', 'FAILED', 'GRADED', 'ARCHIVED']);

// POST /api/upload - Direct upload (server-issued intent per file)
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const tooLarge = requireMultipartWithinLimit(request, MAX_TOTAL_BYTES + 1024 * 1024);
    if (tooLarge) return tooLarge;

    // Round 5: the hourly direct-upload cap is consumed BEFORE
    // formData() buffers up to 41MB, so a capped user cannot make
    // the server parse/buffer oversized multipart bodies for free.
    // Daily file/byte caps follow atomically once file metadata
    // is known, before any file bytes are read.
    const hourly = await consumeRateLimits([
      {
        action: 'upload-direct', identifiers: [`user:${session.userId}`],
        limit: 30, windowSeconds: 60 * 60,
      },
    ]);
    if (!hourly.allowed) return rateLimitedResponse(hourly);

    const formData = await request.formData();
    let files = formData.getAll('files').filter((f): f is File => f instanceof File);
    const singleFile = formData.get('file');
    if (files.length === 0 && singleFile instanceof File) files = [singleFile];
    const examId = formData.get('examId');
    if (typeof examId !== 'string' || !examId || examId.length > 64) {
      return NextResponse.json({ error: 'Exam ID is required' }, { status: 400 });
    }
    if (files.length === 0 || files.length > MAX_FILES_PER_REQUEST) {
      return NextResponse.json(
        { error: `Provide between 1 and ${MAX_FILES_PER_REQUEST} files` },
        { status: 400 },
      );
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) {
      return NextResponse.json({ error: 'Total upload size is too large' }, { status: 400 });
    }
    const exam = await prisma.exam.findFirst({
      where: { id: examId, createdById: session.userId },
      select: { id: true },
    });
    if (!exam) {
      return NextResponse.json({ error: 'Exam not found or access denied' }, { status: 404 });
    }

    // Validate metadata for every file, consume the daily
    // file/byte caps atomically, and only then read file bytes:
    // a capped or invalid request never buffers file content and
    // a bad file cannot leave partial uploads.
    const metadata = [];
    for (const file of files) {
      const mime = normalizeScriptMime(file.type, file.name);
      if (!mime || file.size === 0 || file.size > SCRIPT_MAX_BYTES) {
        return NextResponse.json(
          { error: 'Only PDF, JPG and PNG scripts up to 20MB are supported' },
          { status: 400 },
        );
      }
      metadata.push({ file, mime });
    }
    const daily = await consumeRateLimits([
      {
        action: 'upload-files-daily', identifiers: [`user:${session.userId}`],
        limit: 200, windowSeconds: 24 * 60 * 60, amount: files.length,
      },
      {
        action: 'upload-bytes-daily', identifiers: [`user:${session.userId}`],
        limit: 1024, windowSeconds: 24 * 60 * 60,
        amount: Math.ceil(files.reduce((sum, f) => sum + f.size, 0) / (1024 * 1024)),
      },
    ]);
    if (!daily.allowed) return rateLimitedResponse(daily);

    const prepared = [];
    const seenHashes = new Set<string>();
    for (const { file, mime } of metadata) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.length !== file.size || sniffMime(bytes) !== mime) {
        return NextResponse.json(
          { error: 'File content does not match its type' },
          { status: 400 },
        );
      }
      const contentHash = crypto.createHash('sha256').update(bytes).digest('hex');
      // The same exact file twice in one request is a duplicate
      // before anything is stored, not a partial upload + 409.
      if (seenHashes.has(contentHash)) {
        return NextResponse.json(
          {
            error: 'This exact file has already been uploaded to this exam.',
            code: 'DUPLICATE_CONTENT',
            uploaded: 0,
          },
          { status: 409 },
        );
      }
      seenHashes.add(contentHash);
      prepared.push({ file, mime, bytes, contentHash });
    }

    // Round 6: duplicate pre-check for EVERY file (including
    // legacy pre-hash scripts, verified by same-size download)
    // before anything is stored, then all objects upload, then
    // all scripts are created in ONE exam-locked transaction.
    // A later duplicate or failure therefore leaves no partial
    // batch behind: uploaded is always 0 or the full set.
    for (const { file, mime, contentHash } of prepared) {
      const duplicate =
        (await prisma.script.findFirst({
          where: { examId, contentHash },
          select: { id: true },
        })) ??
        (await findLegacyDuplicateScript({
          examId,
          userId: session.userId!,
          contentHash,
          fileSize: file.size,
          mimeType: mime,
        }));
      if (duplicate) {
        return NextResponse.json(
          {
            error: 'This exact file has already been uploaded to this exam.',
            code: 'DUPLICATE_CONTENT',
            scriptId: duplicate.id,
            uploaded: 0,
          },
          { status: 409 },
        );
      }
    }

    const staged: Array<{
      file: File;
      mime: string;
      bytes: Uint8Array;
      contentHash: string;
      storagePath: string;
      intentId: string;
    }> = [];
    const cleanupStaged = async () => {
      for (const item of staged) {
        await deleteFileFromSupabase(uploadsBucket(), item.storagePath).catch(() => {});
        await prisma.uploadIntent.delete({ where: { id: item.intentId } }).catch(() => {});
      }
    };
    let uploadedScripts;
    try {
      for (const { file, mime, bytes, contentHash } of prepared) {
        const storagePath = `${session.userId}/${examId}/${crypto.randomUUID()}${extensionForMime(mime)}`;
        const intent = await prisma.uploadIntent.create({
          data: {
            userId: session.userId!,
            examId,
            storagePath,
            originalName: file.name.slice(0, 255),
            fileSize: file.size,
            mimeType: mime,
            contentHash,
            expiresAt: new Date(Date.now() + 15 * 60 * 1000),
          },
          select: { id: true },
        });
        staged.push({ file, mime, bytes, contentHash, storagePath, intentId: intent.id });
        await uploadFileToSupabase(
          Buffer.from(bytes), uploadsBucket(), storagePath, mime,
        );
      }
      uploadedScripts = await prisma.$transaction(async (tx) => {
        if (!(await lockExamRow(tx, examId, session.userId!))) {
          throw new Error('EXAM_NOT_FOUND');
        }
        const createdScripts = [];
        for (const item of staged) {
          const racedDuplicate = await tx.script.findFirst({
            where: { examId, contentHash: item.contentHash },
            select: { id: true },
          });
          if (racedDuplicate) {
            throw Object.assign(new Error('DUPLICATE_CONTENT'), {
              scriptId: racedDuplicate.id,
              contentHash: item.contentHash,
            });
          }
          const claimed = await tx.uploadIntent.updateMany({
            where: {
              id: item.intentId,
              consumedAt: null,
              expiresAt: { gt: new Date() },
            },
            data: { consumedAt: new Date(), contentHash: item.contentHash },
          });
          if (claimed.count !== 1) throw new Error('INTENT_CONSUMED');
          const created = await tx.script.create({
            data: {
              filename: item.storagePath.split('/').pop()!,
              originalName: item.file.name.slice(0, 255),
              fileSize: item.file.size,
              mimeType: item.mime,
              filePath: item.storagePath,
              examId,
              contentHash: item.contentHash,
              status: 'UPLOADED',
            },
            select: {
              id: true, filename: true, originalName: true, fileSize: true,
              mimeType: true, status: true, examId: true, createdAt: true,
            },
          });
          await tx.uploadIntent.update({
            where: { id: item.intentId },
            data: { scriptId: created.id },
            select: { id: true },
          });
          createdScripts.push(created);
        }
        return createdScripts;
      });
    } catch (error) {
      await cleanupStaged();
      const isDuplicate =
        (error instanceof Error && error.message === 'DUPLICATE_CONTENT') ||
        isContentHashUniqueViolation(error);
      if (isDuplicate) {
        const hash = (error as { contentHash?: string })?.contentHash;
        const existing = hash
          ? await prisma.script
              .findFirst({ where: { examId, contentHash: hash }, select: { id: true } })
              .catch(() => null)
          : null;
        return NextResponse.json(
          {
            error: 'This exact file has already been uploaded to this exam.',
            code: 'DUPLICATE_CONTENT',
            scriptId:
              (error as { scriptId?: string })?.scriptId ?? existing?.id,
            uploaded: 0,
          },
          { status: 409 },
        );
      }
      console.warn('[upload] direct upload failed', {
        error: error instanceof Error ? error.name : 'unknown',
      });
      return NextResponse.json(
        { error: 'Failed to upload file to storage', uploaded: 0 },
        { status: 500 },
      );
    }
    for (const [index, script] of uploadedScripts.entries()) {
      void extractAndSaveIdentity(script.id, {
        bytes: staged[index].bytes,
        mimeType: staged[index].mime,
        filename: 'script-upload',
      });
    }

    void logActivity({
      userId: session.userId,
      action: 'UPLOAD',
      resource: 'SCRIPT',
      resourceId: examId,
      metadata: { examId, count: files.length },
    });

    return NextResponse.json(
      { message: 'Files uploaded successfully', scripts: uploadedScripts },
      { status: 201 },
    );
  } catch (error) {
    console.warn('[upload] direct upload unavailable', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'Failed to upload files' }, { status: 500 });
  }
}

// GET /api/upload - List uploaded scripts (no file paths / extracted text)
export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const { searchParams } = new URL(request.url);
    const examId = searchParams.get('examId');
    const page = Math.min(Math.max(parseInt(searchParams.get('page') || '1') || 1, 1), 1000);
    const limit = Math.min(Math.max(parseInt(searchParams.get('limit') || '50') || 50, 1), 100);
    const status = searchParams.get('status');
    if (status && status !== 'ALL' && !SCRIPT_STATUSES.has(status)) {
      return NextResponse.json({ error: 'Invalid status' }, { status: 400 });
    }
    const skip = (page - 1) * limit;
    const where: Record<string, unknown> = {};
    if (examId) {
      const exam = await prisma.exam.findFirst({
        where: { id: examId, createdById: session.userId },
        select: { id: true },
      });
      if (!exam) {
        return NextResponse.json({ error: 'Exam not found or access denied' }, { status: 404 });
      }
      where.examId = examId;
    } else {
      where.exam = { createdById: session.userId };
    }
    if (status && status !== 'ALL') where.status = status;

    const [scriptsData, total] = await Promise.all([
      prisma.script.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, originalName: true, studentId: true, examId: true,
          status: true, createdAt: true,
          exam: { select: { title: true, totalMarks: true } },
          results: {
            orderBy: { gradedAt: 'desc' },
            take: 1,
            select: { totalScore: true, maxScore: true, confidence: true, status: true },
          },
        },
      }),
      prisma.script.count({ where }),
    ]);

    const scripts = scriptsData.map((s) => {
      const result = s.results[0];
      let frontendStatus: 'UPLOADED' | 'PROCESSING' | 'PENDING_REVIEW' | 'GRADED' = 'UPLOADED';
      if (result) {
        frontendStatus = result.status === 'PENDING' ? 'PENDING_REVIEW' : 'GRADED';
      } else if (s.status === 'PROCESSING') {
        frontendStatus = 'PROCESSING';
      }
      return {
        id: s.id,
        fileName: s.originalName,
        studentId: s.studentId || 'Not extracted',
        examId: s.examId,
        examTitle: s.exam.title,
        status: frontendStatus,
        uploadedAt: s.createdAt.toLocaleDateString(),
        score: result?.totalScore,
        totalMarks: result?.maxScore || s.exam.totalMarks,
        confidence: result ? Math.round(result.confidence * 100) : undefined,
      };
    });

    return NextResponse.json({
      scripts,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (error) {
    console.warn('[upload] list failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'Failed to fetch uploaded files' }, { status: 500 });
  }
}

// DELETE /api/upload - Bulk delete owned scripts
export async function DELETE(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const scriptIds: string[] = Array.isArray(body?.scriptIds)
      ? [...new Set<string>(body.scriptIds.filter((id: unknown): id is string =>
          typeof id === 'string' && id.length <= 64))]
      : [];
    if (scriptIds.length === 0 || scriptIds.length > 100) {
      return NextResponse.json(
        { error: 'Provide between 1 and 100 script IDs' },
        { status: 400 },
      );
    }
    const scripts = await prisma.script.findMany({
      where: { id: { in: scriptIds }, exam: { createdById: session.userId } },
      select: { id: true, filePath: true, examId: true, status: true },
    });
    if (scripts.length === 0) {
      return NextResponse.json({ error: 'No scripts found or access denied' }, { status: 404 });
    }
    // Fence re-grading: PROCESSING scripts are skipped and
    // reported, never deleted under their grading claim.
    const deletable = scripts.filter((s) => s.status !== 'PROCESSING');
    const blockedIds = scripts
      .filter((s) => s.status === 'PROCESSING')
      .map((s) => s.id);
    const foundIds = deletable.map((s) => s.id);
    if (foundIds.length > 0) {
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "scripts"
          WHERE "id" = ANY(${foundIds}) ORDER BY "id" FOR UPDATE`;
        await tx.result.deleteMany({ where: { scriptId: { in: foundIds } } });
        await tx.script.deleteMany({
          where: {
            id: { in: foundIds },
            exam: { createdById: session.userId },
            status: { not: 'PROCESSING' },
          },
        });
      });
    }
    // Storage cleanup after DB commit, canonical issued paths only.
    for (const script of deletable) {
      if (isSafeOwnedScriptPath(script.filePath, session.userId!, script.examId)) {
        await deleteFileFromSupabase(uploadsBucket(), script.filePath).catch(() => {});
      }
    }
    return NextResponse.json({
      message: `Successfully deleted ${foundIds.length} scripts`,
      deletedCount: foundIds.length,
      blockedIds,
    });
  } catch (error) {
    console.warn('[upload] bulk delete failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'Failed to delete scripts' }, { status: 500 });
  }
}
