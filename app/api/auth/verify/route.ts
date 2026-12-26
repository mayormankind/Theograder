import { after, NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { emailService } from '@/lib/services/email-service';
import { clientIp, requireSameOrigin } from '@/lib/request-security';
import { hashToken, normalizeEmail } from '@/lib/auth-tokens';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import { clearCredentialArtifacts } from '@/lib/credential-change';
import {
  isActiveAfterVerification,
  isUniqueViolation,
  isVerificationPurpose,
  passwordRequiredAtVerification,
} from '@/lib/auth-flow';

/** Verification is POST-only so mail scanners / prefetchers cannot burn tokens. */
export async function GET() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.auth);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as Record<string, unknown>;

    // Token verification (signup or email change).
    if (typeof body?.token === 'string' && body.token) {
      const limited = await consumeRateLimit({
        action: 'verify-token', identifiers: [`ip:${clientIp(request)}`],
        limit: 20, windowSeconds: 15 * 60,
      });
      if (!limited.allowed) return rateLimitedResponse(limited);
      const token = body.token;
      if (token.length > 256) {
        return NextResponse.json({ error: 'Invalid or expired verification token' }, { status: 400 });
      }
      const hashedToken = hashToken(token);
      const record = await prisma.verificationToken.findFirst({
        where: { token: hashedToken, expires: { gt: new Date() } },
        select: { token: true, userId: true, identifier: true, purpose: true },
      });
      if (!record?.userId) {
        return NextResponse.json({ error: 'Invalid or expired verification token' }, { status: 400 });
      }
      if (!isVerificationPurpose(record.purpose)) {
        return NextResponse.json({ error: 'Invalid or expired verification token' }, { status: 400 });
      }
      const isEmailChange = record.purpose === 'EMAIL_CHANGE';
      // First verification sets the password (pre-hijacking defence).
      // Checked before the token is consumed so the owner can retry
      // with a password on the same link.
      const account = await prisma.user.findUnique({
        where: { id: record.userId },
        select: {
          emailVerified: true, deactivatedAt: true, passwordSetAt: true,
          pendingEmail: true, pendingEmailExpiresAt: true,
        },
      });
      if (!account) {
        return NextResponse.json({ error: 'Invalid or expired verification token' }, { status: 400 });
      }
      if (
        isEmailChange &&
        (account.pendingEmail !== record.identifier ||
          (account.pendingEmailExpiresAt &&
            account.pendingEmailExpiresAt.getTime() <= Date.now()))
      ) {
        return NextResponse.json({ error: 'Invalid or expired verification token' }, { status: 400 });
      }
      // Peek never consumes: the page asks the human to confirm, so
      // a scanner/prefetcher rendering the page cannot burn the token.
      if (body.peek === true) {
        return NextResponse.json({
          purpose: record.purpose,
          passwordRequired: passwordRequiredAtVerification(record.purpose, account),
        });
      }
      const newPassword = typeof body?.password === 'string' ? body.password : '';
      if (passwordRequiredAtVerification(record.purpose, account)) {
        if (newPassword.length < 8 || newPassword.length > 128) {
          return NextResponse.json(
            {
              error: 'Choose a password of 8 to 128 characters to finish verifying your email.',
              code: 'PASSWORD_REQUIRED',
            },
            { status: 400 },
          );
        }
      }
      const hashedNewPassword = newPassword && !isEmailChange
        ? await bcrypt.hash(newPassword, 12)
        : null;
      const user = await prisma.$transaction(async (tx) => {
        // Atomic single-use consumption inside the same transaction.
        const consumed = await tx.verificationToken.deleteMany({
          where: { token: hashedToken, expires: { gt: new Date() } },
        });
        if (consumed.count !== 1) throw new Error('TOKEN_CONSUMED');
        const current = await tx.user.findUnique({
          where: { id: record.userId! },
          select: { id: true, email: true, name: true, role: true, pendingEmail: true, pendingEmailExpiresAt: true, emailVerified: true, deactivatedAt: true, passwordSetAt: true },
        });
        if (!current) throw new Error('TOKEN_CONSUMED');
        if (
          isEmailChange &&
          (current.pendingEmail !== record.identifier ||
            (current.pendingEmailExpiresAt &&
              current.pendingEmailExpiresAt.getTime() <= Date.now()))
        ) {
          throw new Error('TOKEN_CONSUMED');
        }
        if (isEmailChange) {
          await clearCredentialArtifacts(tx, current.id, {
            email: record.identifier,
            emailVerified: new Date(),
            // Email change never reactivates a deactivated account.
            isActive: isActiveAfterVerification(current),
          });
        } else {
          await tx.user.update({
            where: { id: current.id },
            data: {
              emailVerified: new Date(),
              isActive: isActiveAfterVerification(current),
              ...(hashedNewPassword
                ? { password: hashedNewPassword, passwordSetAt: new Date() }
                : {}),
            },
            select: { id: true },
          });
          await tx.verificationToken.deleteMany({ where: { userId: current.id } });
        }
        return {
          id: current.id,
          email: isEmailChange ? record.identifier : current.email,
          name: current.name,
          role: current.role,
        };
      }).catch((error) => {
        if (error instanceof Error && error.message === 'TOKEN_CONSUMED') return null;
        if (isUniqueViolation(error)) return null;
        throw error;
      });
      if (!user) {
        return NextResponse.json({ error: 'Invalid or expired verification token' }, { status: 400 });
      }
      if (!isEmailChange) {
        after(async () => {
          await emailService.sendWelcomeEmail(user.email, user.name).catch(() => false);
        });
      }
      return NextResponse.json({
        message: isEmailChange
          ? 'Email changed successfully. Please log in again.'
          : 'Email verified successfully. Your account is now active.',
        user,
      });
    }

    // Resend verification.
    const email = normalizeEmail(body?.email);
    if (!email) {
      return NextResponse.json({ error: 'Email is required' }, { status: 400 });
    }
    const byEmail = await consumeRateLimit({
      action: 'verify-resend', identifiers: [`email:${email}`], limit: 3, windowSeconds: 24 * 60 * 60,
    });
    if (!byEmail.allowed) return rateLimitedResponse(byEmail);
    const byIp = await consumeRateLimit({
      action: 'verify-resend', identifiers: [`ip:${clientIp(request)}`], limit: 10, windowSeconds: 60 * 60,
    });
    if (!byIp.allowed) return rateLimitedResponse(byIp);

    const generic = NextResponse.json({
      message: 'If your email is registered and unverified, a verification link will be sent.',
    });
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, name: true, emailVerified: true },
    });
    if (!user || user.emailVerified) return generic;

    const verificationToken = crypto.randomBytes(32).toString('hex');
    await prisma.$transaction(async (tx) => {
      await tx.verificationToken.deleteMany({
        where: { userId: user.id, purpose: 'EMAIL_VERIFY' },
      });
      await tx.verificationToken.create({
        data: {
          identifier: user.email,
          token: hashToken(verificationToken),
          purpose: 'EMAIL_VERIFY',
          userId: user.id,
          expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
        },
      });
    });
    after(async () => {
      await emailService.sendVerificationEmail(user.email, user.name, verificationToken).catch(() => false);
    });
    return generic;
  } catch (error) {
    console.error('Email verification failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
