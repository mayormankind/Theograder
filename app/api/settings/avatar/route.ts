import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import sharp from 'sharp';
import { prisma } from '@/lib/prisma';
import { requireAuth, updateSession } from '@/lib/session';
import { requireMultipartWithinLimit, requireSameOrigin } from '@/lib/request-security';
import {
  deleteFileFromSupabase,
  getPublicUrl,
  uploadFileToSupabase,
} from '@/lib/supabase';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import {
  AVATAR_MAX_BYTES,
  avatarsBucket,
  parseOwnedAvatarUrl,
  sniffMime,
} from '@/lib/file-validation';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const limited = await consumeRateLimit({
      action: 'avatar-upload', identifiers: [`user:${session.userId}`],
      limit: 10, windowSeconds: 60 * 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);

    const tooLarge = requireMultipartWithinLimit(request, AVATAR_MAX_BYTES + 64 * 1024);
    if (tooLarge) return tooLarge;
    const formData = await request.formData();
    const file = formData.get('avatar');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    if (file.size === 0 || file.size > AVATAR_MAX_BYTES) {
      return NextResponse.json({ error: 'File size too large. Max 2MB allowed.' }, { status: 400 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sniffed = sniffMime(bytes);
    if (sniffed !== 'image/jpeg' && sniffed !== 'image/png' && sniffed !== 'image/webp') {
      return NextResponse.json(
        { error: 'Invalid file type. Only JPG, PNG and WebP are allowed.' },
        { status: 400 },
      );
    }
    if (file.type && file.type !== sniffed && !(sniffed === 'image/jpeg' && file.type === 'image/jpg')) {
      return NextResponse.json({ error: 'File content does not match its type' }, { status: 400 });
    }

    // Decode and re-encode: strips metadata/polyglot payloads and
    // bounds dimensions. Animated/multi-page inputs are flattened.
    let encoded: Buffer;
    try {
      const image = sharp(Buffer.from(bytes), { limitInputPixels: 16_000_000 });
      const metadata = await image.metadata();
      if (!metadata.width || !metadata.height || metadata.width > 4096 || metadata.height > 4096) {
        return NextResponse.json({ error: 'Image dimensions are too large' }, { status: 400 });
      }
      encoded = await image
        .rotate()
        .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 85 })
        .toBuffer();
    } catch {
      return NextResponse.json({ error: 'Could not read this image' }, { status: 400 });
    }

    const current = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { avatar: true },
    });
    const storagePath = `${session.userId}/${crypto.randomUUID()}.webp`;
    await uploadFileToSupabase(encoded, avatarsBucket(), storagePath, 'image/webp');
    const publicUrl = getPublicUrl(avatarsBucket(), storagePath);
    let updatedUser;
    try {
      updatedUser = await prisma.user.update({
        where: { id: session.userId },
        data: { avatar: publicUrl },
        select: { id: true, email: true, name: true, role: true, avatar: true },
      });
    } catch (error) {
      await deleteFileFromSupabase(avatarsBucket(), storagePath).catch(() => {});
      throw error;
    }
    // Delete the replaced avatar object (owned paths only).
    const previous = parseOwnedAvatarUrl(current?.avatar, session.userId!);
    if (previous) {
      await deleteFileFromSupabase(previous.bucket, previous.path).catch(() => {});
    }
    const response = NextResponse.json({
      message: 'Avatar updated successfully',
      avatarUrl: publicUrl,
      user: updatedUser,
    });
    await updateSession(request, response, { avatar: publicUrl });
    return response;
  } catch (error) {
    console.warn('[avatar] upload failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'Failed to upload avatar' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const current = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { avatar: true },
    });
    await prisma.user.update({
      where: { id: session.userId },
      data: { avatar: null },
      select: { id: true },
    });
    const owned = parseOwnedAvatarUrl(current?.avatar, session.userId!);
    if (owned) {
      await deleteFileFromSupabase(owned.bucket, owned.path).catch(() => {});
    }
    const response = NextResponse.json({ message: 'Avatar removed' });
    await updateSession(request, response, { avatar: undefined });
    return response;
  } catch (error) {
    console.warn('[avatar] remove failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'Failed to remove avatar' }, { status: 500 });
  }
}
