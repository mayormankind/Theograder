import { after, NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { emailService } from '@/lib/services/email-service';
import { createAuthResponse, isAuthUnavailableError } from '@/lib/session';
import { clientIp, requireSameOrigin } from '@/lib/request-security';
import { logActivity, getClientMeta } from '@/lib/services/activity-log';
import {
  DUMMY_PASSWORD_HASH,
  hashOtp,
  normalizeEmail,
  timingSafeEqualHex,
} from '@/lib/auth-tokens';
import { consumeRateLimits, rateLimitedResponse } from '@/lib/rate-limit';
import { canLogin } from '@/lib/auth-flow';

const GENERIC_OTP_MESSAGE = 'If an active account exists for this email, a code has been sent.';

async function limitOrNull(
  action: string,
  email: string,
  ip: string,
  emailLimit: number,
  ipLimit: number,
  windowSeconds: number,
): Promise<NextResponse | null> {
  // IP bucket first, both consumed atomically or neither: an
  // IP-blocked attacker must not burn the victim's email bucket.
  const limited = await consumeRateLimits([
    { action, identifiers: [`ip:${ip}`], limit: ipLimit, windowSeconds },
    { action, identifiers: [`email:${email}`], limit: emailLimit, windowSeconds },
  ]);
  return limited.allowed ? null : rateLimitedResponse(limited);
}

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.auth);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const email = normalizeEmail(body?.email);
    const password = typeof body?.password === 'string' ? body.password : '';
    const useOTP = body?.useOTP === true;
    const rememberMe = body?.rememberMe ?? false;
    if (typeof rememberMe !== 'boolean' || !email || password.length > 128) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 400 });
    }
    const ip = clientIp(request);

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true, email: true, name: true, role: true, avatar: true,
        password: true, isActive: true, deactivatedAt: true, passwordSetAt: true, otpLastSentAt: true,
      },
    });

    if (useOTP) {
      const limited = await limitOrNull('otp-send', email, ip, 5, 20, 24 * 60 * 60);
      if (limited) return limited;
      if (!user || !canLogin(user)) {
        return NextResponse.json({ message: GENERIC_OTP_MESSAGE }, { status: 200 });
      }
      // Atomic 60-second cooldown claim: parallel requests cannot
      // each send a code. Generic response either way.
      const otp = crypto.randomInt(100000, 1000000).toString();
      const hashedOtp = hashOtp(user.id, otp);
      const claimed = await prisma.user.updateMany({
        where: {
          id: user.id,
          OR: [
            { otpLastSentAt: null },
            { otpLastSentAt: { lt: new Date(Date.now() - 60_000) } },
          ],
        },
        data: {
          otpCode: hashedOtp,
          otpExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
          otpAttempts: 0,
          otpLastSentAt: new Date(),
        },
      });
      if (claimed.count !== 1) {
        return NextResponse.json({ message: GENERIC_OTP_MESSAGE }, { status: 200 });
      }
      after(async () => {
        const emailSent = await emailService
          .sendOTPEmail(user.email, user.name, otp)
          .catch(() => false);
        if (!emailSent) {
          await prisma.user.updateMany({
            where: { id: user.id, otpCode: hashedOtp },
            data: { otpCode: null, otpExpiresAt: null },
          }).catch(() => {});
        }
      });
      return NextResponse.json({ message: GENERIC_OTP_MESSAGE }, { status: 200 });
    }

    const limited = await limitOrNull('login-password', email, ip, 10, 30, 15 * 60);
    if (limited) return limited;
    if (!password) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }
    // Dummy compare keeps timing flat when the account does not exist.
    const isPasswordValid = await bcrypt.compare(
      password,
      user?.password ?? DUMMY_PASSWORD_HASH,
    );
    if (!user || !isPasswordValid) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }
    if (!canLogin(user)) {
      return NextResponse.json(
        { error: 'Account is not active. Please verify your email first.' },
        { status: 401 },
      );
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
      select: { id: true },
    });
    const { ipAddress, userAgent } = getClientMeta(request);
    await logActivity({
      userId: user.id, action: 'USER_LOGIN', resource: 'user', resourceId: user.id,
      metadata: { method: 'password' }, ipAddress, userAgent,
    });
    return createAuthResponse(
      request,
      { userId: user.id, email: user.email, name: user.name, role: user.role, avatar: user.avatar || undefined },
      { message: 'Login successful', user: { id: user.id, email: user.email, name: user.name, role: user.role, avatar: user.avatar } },
      200,
      { rememberMe, authMethod: 'password' },
    );
  } catch (error) {
    if (isAuthUnavailableError(error)) {
      return NextResponse.json({ error: 'Sign-in is temporarily unavailable until the session migration is applied.', code: 'AUTH_MIGRATION_REQUIRED' }, { status: 503 });
    }
    console.error('Login failed', { error: error instanceof Error ? error.name : 'unknown' });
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
    const email = normalizeEmail(body?.email);
    const otp = typeof body?.otp === 'string' ? body.otp.trim() : '';
    const rememberMe = body?.rememberMe ?? false;
    if (typeof rememberMe !== 'boolean' || !email || !/^\d{6}$/.test(otp)) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }
    const limited = await limitOrNull('otp-verify', email, clientIp(request), 10, 30, 15 * 60);
    if (limited) return limited;

    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true, email: true, name: true, role: true, avatar: true,
        isActive: true, deactivatedAt: true, passwordSetAt: true, otpCode: true, otpExpiresAt: true, otpAttempts: true,
      },
    });
    if (!user || !canLogin(user) || !user.otpCode || !user.otpExpiresAt) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }
    if (user.otpExpiresAt < new Date() || user.otpAttempts >= 5) {
      await prisma.user.updateMany({
        where: { id: user.id, otpCode: user.otpCode },
        data: { otpCode: null, otpExpiresAt: null, otpAttempts: 0 },
      }).catch(() => {});
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }
    const expected = hashOtp(user.id, otp);
    if (!timingSafeEqualHex(user.otpCode, expected)) {
      // Atomic attempt increment with cap: parallel guesses cannot
      // race past 5 attempts; the conditional update only counts
      // while this exact code is live and under the cap, then burns it.
      const counted = await prisma.user.updateMany({
        where: {
          id: user.id, otpCode: user.otpCode,
          otpExpiresAt: { gt: new Date() }, otpAttempts: { lt: 5 },
        },
        data: { otpAttempts: { increment: 1 } },
      }).catch(() => ({ count: 0 }));
      if (counted.count === 1) {
        const after = await prisma.user.findUnique({
          where: { id: user.id }, select: { otpAttempts: true },
        }).catch(() => null);
        if (after && after.otpAttempts >= 5) {
          await prisma.user.updateMany({
            where: { id: user.id, otpCode: user.otpCode, otpAttempts: { gte: 5 } },
            data: { otpCode: null, otpExpiresAt: null, otpAttempts: 0 },
          }).catch(() => {});
        }
      }
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }
    // Atomic single-use consumption: only one concurrent request wins.
    const consumed = await prisma.user.updateMany({
      where: { id: user.id, otpCode: expected, otpExpiresAt: { gt: new Date() }, otpAttempts: { lt: 5 } },
      data: { otpCode: null, otpExpiresAt: null, otpAttempts: 0, lastLoginAt: new Date() },
    });
    if (consumed.count !== 1) {
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }
    const { ipAddress, userAgent } = getClientMeta(request);
    await logActivity({
      userId: user.id, action: 'USER_LOGIN', resource: 'user', resourceId: user.id,
      metadata: { method: 'otp' }, ipAddress, userAgent,
    });
    return createAuthResponse(
      request,
      { userId: user.id, email: user.email, name: user.name, role: user.role, avatar: user.avatar || undefined },
      { message: 'Login successful', user: { id: user.id, email: user.email, name: user.name, role: user.role, avatar: user.avatar } },
      200,
      { rememberMe, authMethod: 'otp' },
    );
  } catch (error) {
    if (isAuthUnavailableError(error)) {
      return NextResponse.json({ error: 'Sign-in is temporarily unavailable until the session migration is applied.', code: 'AUTH_MIGRATION_REQUIRED' }, { status: 503 });
    }
    console.error('OTP verification failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
