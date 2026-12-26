import { NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { clearSessionCookie, requireAuth } from '@/lib/session';
import { clientIp, requireSameOrigin } from '@/lib/request-security';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import { clearCredentialArtifacts } from '@/lib/credential-change';

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(8).max(128),
  confirmPassword: z.string().min(1).max(128),
}).refine((data) => data.newPassword === data.confirmPassword, {
  message: 'Passwords do not match',
  path: ['confirmPassword'],
});

export async function PUT(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const limited = await consumeRateLimit({
      action: 'password-change',
      identifiers: [`user:${session.userId}`, `ip:${clientIp(request)}`],
      limit: 5, windowSeconds: 15 * 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);
    const validated = changePasswordSchema.parse(await readJsonWithCap(request, JSON_BODY_CAPS.auth).then((r) => { if (r.error) throw Object.assign(new Error('BODY'), { response: r.error }); return r.body; }));
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { password: true },
    });
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });
    const valid = await bcrypt.compare(validated.currentPassword, user.password);
    if (!valid) {
      return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 });
    }
    const hashed = await bcrypt.hash(validated.newPassword, 12);
    // Atomic: password + artifact clearing + session revocation +
    // push deletion commit together or the change fails.
    await prisma.$transaction(async (tx) => {
      await clearCredentialArtifacts(tx, session.userId!, { password: hashed, passwordSetAt: new Date() });
    });
    const response = NextResponse.json({
      message: 'Password changed successfully. Please log in again.',
    });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Validation failed' }, { status: 400 });
    }
    console.warn('[password] change failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json({ error: 'Failed to change password' }, { status: 500 });
  }
}
