import { after, NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { requireAuth, updateSession } from '@/lib/session';
import { clientIp, requireSameOrigin } from '@/lib/request-security';
import { emailService } from '@/lib/services/email-service';
import { hashToken, normalizeEmail } from '@/lib/auth-tokens';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import { parseOwnedAvatarUrl } from '@/lib/file-validation';

const updateProfileSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  email: z.string().max(254).optional(),
  avatar: z.string().url().max(500).nullable().optional(),
  currentPassword: z.string().max(128).optional(),
}).strict();

export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: {
        id: true, email: true, name: true, role: true, avatar: true,
        isActive: true, emailVerified: true, lastLoginAt: true, createdAt: true,
      },
    });
    if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });
    return NextResponse.json(user);
  } catch (error) {
    console.warn('[profile] fetch failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json({ error: 'Failed to fetch profile' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;
    const validated = updateProfileSchema.parse(await readJsonWithCap(request, JSON_BODY_CAPS.small).then((r) => { if (r.error) throw Object.assign(new Error('BODY'), { response: r.error }); return r.body; }));
    if (validated.name && /[\u0000-\u001f\u007f]/.test(validated.name)) {
      return NextResponse.json({ error: 'Invalid name' }, { status: 400 });
    }
    if (
      validated.avatar !== undefined &&
      validated.avatar !== null &&
      !parseOwnedAvatarUrl(validated.avatar, session.userId!)
    ) {
      return NextResponse.json({ error: 'Invalid avatar URL' }, { status: 400 });
    }

    const current = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { id: true, email: true, name: true, password: true },
    });
    if (!current) return NextResponse.json({ error: 'User not found' }, { status: 404 });

    const newEmail = validated.email !== undefined ? normalizeEmail(validated.email) : null;
    if (validated.email !== undefined && !newEmail) {
      return NextResponse.json({ error: 'Invalid email format' }, { status: 400 });
    }

    if (newEmail && newEmail !== current.email) {
      // Email change requires reauthentication, then verification of
      // the new address. The old email stays active until verified.
      const limited = await consumeRateLimit({
        action: 'email-change',
        identifiers: [`user:${session.userId}`, `ip:${clientIp(request)}`],
        limit: 5, windowSeconds: 60 * 60,
      });
      if (!limited.allowed) return rateLimitedResponse(limited);
      if (!validated.currentPassword) {
        return NextResponse.json(
          { error: 'Enter your current password to change your email' },
          { status: 400 },
        );
      }
      const valid = await bcrypt.compare(validated.currentPassword, current.password);
      if (!valid) {
        return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 });
      }
      // An expired pending claim no longer squats the address.
      await prisma.user.updateMany({
        where: {
          pendingEmail: newEmail,
          id: { not: current.id },
          pendingEmailExpiresAt: { lte: new Date() },
        },
        data: { pendingEmail: null, pendingEmailExpiresAt: null },
      }).catch(() => {});
      const existing = await prisma.user.findFirst({
        where: {
          OR: [{ email: newEmail }, { pendingEmail: newEmail }],
          id: { not: current.id },
        },
        select: { id: true },
      });
      if (existing) {
        return NextResponse.json({ error: 'Email is already in use' }, { status: 400 });
      }
      const token = crypto.randomBytes(32).toString('hex');
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: current.id },
          data: {
            pendingEmail: newEmail,
            pendingEmailExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
            ...(validated.name ? { name: validated.name } : {}),
            // Clear other credential artifacts so an old reset/OTP
            // cannot race the email change.
            otpCode: null, otpExpiresAt: null, otpAttempts: 0,
            resetToken: null, resetExpiresAt: null,
          },
          select: { id: true },
        });
        await tx.verificationToken.deleteMany({ where: { userId: current.id } });
        await tx.verificationToken.create({
          data: {
            identifier: newEmail,
            token: hashToken(token),
            purpose: 'EMAIL_CHANGE',
            userId: current.id,
            expires: new Date(Date.now() + 60 * 60 * 1000),
          },
        });
      });
      after(async () => {
        await emailService.sendVerificationEmail(newEmail, current.name, token).catch(() => false);
        await emailService.sendEmailChangeNotice(current.email, current.name, newEmail).catch(() => false);
      });
      return NextResponse.json({
        message: 'Verification link sent to your new email. Your current email stays active until you verify.',
        pendingEmail: newEmail,
      });
    }

    const updatedUser = await prisma.user.update({
      where: { id: session.userId },
      data: {
        ...(validated.name ? { name: validated.name } : {}),
        ...(validated.avatar !== undefined ? { avatar: validated.avatar } : {}),
      },
      select: { id: true, email: true, name: true, role: true, avatar: true, isActive: true },
    });
    const response = NextResponse.json({
      message: 'Profile updated successfully',
      user: updatedUser,
    });
    await updateSession(request, response, {
      name: updatedUser.name,
      email: updatedUser.email,
      avatar: updatedUser.avatar ?? undefined,
    });
    return response;
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Validation failed' }, { status: 400 });
    }
    if (error && typeof error === 'object' && (error as Record<string, unknown>).code === 'P2002') {
      return NextResponse.json({ error: 'Email is already in use' }, { status: 400 });
    }
    console.warn('[profile] update failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
  }
}
