import { after, NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { emailService } from '@/lib/services/email-service';
import { logActivity, getClientMeta } from '@/lib/services/activity-log';
import { clientIp, requireSameOrigin } from '@/lib/request-security';
import { hashToken, normalizeEmail } from '@/lib/auth-tokens';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import { clearCredentialArtifacts } from '@/lib/credential-change';

const GENERIC_MESSAGE = 'If an account with this email exists, a password reset link has been sent.';

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.auth);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(body?.email);
    if (!email) {
      return NextResponse.json({ message: GENERIC_MESSAGE }, { status: 200 });
    }
    const byEmail = await consumeRateLimit({
      action: 'password-reset-request', identifiers: [`email:${email}`],
      limit: 3, windowSeconds: 60 * 60,
    });
    if (!byEmail.allowed) return rateLimitedResponse(byEmail);
    const byIp = await consumeRateLimit({
      action: 'password-reset-request', identifiers: [`ip:${clientIp(request)}`],
      limit: 10, windowSeconds: 60 * 60,
    });
    if (!byIp.allowed) return rateLimitedResponse(byIp);

    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, name: true },
    });
    if (!user) return NextResponse.json({ message: GENERIC_MESSAGE }, { status: 200 });

    const resetToken = crypto.randomBytes(32).toString('hex');
    const hashed = hashToken(resetToken);
    await prisma.user.update({
      where: { id: user.id },
      data: { resetToken: hashed, resetExpiresAt: new Date(Date.now() + 30 * 60 * 1000) },
      select: { id: true },
    });
    // SMTP runs after the generic response: awaiting it only for
    // existing accounts would enumerate emails by timing.
    after(async () => {
      const emailSent = await emailService
        .sendPasswordResetEmail(user.email, user.name, resetToken)
        .catch(() => false);
      if (!emailSent) {
        await prisma.user.updateMany({
          where: { id: user.id, resetToken: hashed },
          data: { resetToken: null, resetExpiresAt: null },
        }).catch(() => {});
      }
    });
    return NextResponse.json({ message: GENERIC_MESSAGE }, { status: 200 });
  } catch (error) {
    console.error('Forgot password failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.auth);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const token = typeof body?.token === 'string' ? body.token : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
    if (!token || token.length > 256 || newPassword.length < 8 || newPassword.length > 128) {
      return NextResponse.json(
        { error: 'A valid reset token and a password of 8 to 128 characters are required' },
        { status: 400 },
      );
    }
    const limited = await consumeRateLimit({
      action: 'password-reset-confirm', identifiers: [`ip:${clientIp(request)}`],
      limit: 10, windowSeconds: 15 * 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);

    const hashed = hashToken(token);
    const user = await prisma.user.findFirst({
      where: { resetToken: hashed, resetExpiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (!user) {
      return NextResponse.json({ error: 'Invalid or expired reset token' }, { status: 400 });
    }
    const hashedPassword = await bcrypt.hash(newPassword, 12);
    // Atomic: token consumption (conditional update), password change,
    // artifact clearing, session revocation and push deletion either
    // all commit or none do. Failure is reported, never swallowed.
    const done = await prisma.$transaction(async (tx) => {
      const consumed = await tx.user.updateMany({
        where: { id: user.id, resetToken: hashed, resetExpiresAt: { gt: new Date() } },
        data: { resetToken: null, resetExpiresAt: null },
      });
      if (consumed.count !== 1) return false;
      await clearCredentialArtifacts(tx, user.id, { password: hashedPassword, passwordSetAt: new Date() });
      return true;
    });
    if (!done) {
      return NextResponse.json({ error: 'Invalid or expired reset token' }, { status: 400 });
    }
    const { ipAddress, userAgent } = getClientMeta(request);
    await logActivity({
      userId: user.id, action: 'PASSWORD_RESET', resource: 'user', resourceId: user.id,
      ipAddress, userAgent,
    });
    return NextResponse.json({ message: 'Password reset successfully' }, { status: 200 });
  } catch (error) {
    console.error('Reset password failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
