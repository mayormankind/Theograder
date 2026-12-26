import { after, NextRequest, NextResponse } from 'next/server';
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { emailService } from '@/lib/services/email-service';
import { clientIp, requireSameOrigin } from '@/lib/request-security';
import { hashToken, normalizeEmail } from '@/lib/auth-tokens';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import { isUniqueViolation } from '@/lib/auth-flow';

const GENERIC_MESSAGE =
  'If this email can be registered, a verification link has been sent. Please check your inbox.';

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.auth);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    const email = normalizeEmail(body?.email);
    if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name) || !email) {
      return NextResponse.json({ error: 'Name and a valid email are required' }, { status: 400 });
    }
    // No password is accepted at signup. The mailbox owner sets it
    // during first verification, so pre-registering someone else's
    // email (account pre-hijacking) gives the registrant nothing.
    const byIp = await consumeRateLimit({
      action: 'signup', identifiers: [`ip:${clientIp(request)}`], limit: 5, windowSeconds: 60 * 60,
    });
    if (!byIp.allowed) return rateLimitedResponse(byIp);
    const byEmail = await consumeRateLimit({
      action: 'signup', identifiers: [`email:${email}`], limit: 3, windowSeconds: 24 * 60 * 60,
    });
    if (!byEmail.allowed) return rateLimitedResponse(byEmail);

    // Unusable random password until verification sets a real one.
    // Hashed regardless of existence so timing does not reveal accounts.
    const hashedPassword = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 12);
    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existingUser) {
      return NextResponse.json({ message: GENERIC_MESSAGE }, { status: 201 });
    }

    const verificationToken = crypto.randomBytes(32).toString('hex');
    const user = await prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        verificationTokens: {
          create: {
            identifier: email,
            token: hashToken(verificationToken),
            purpose: 'EMAIL_VERIFY',
            expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        },
      },
      select: { id: true, email: true, name: true },
    });
    after(async () => {
      await emailService.sendVerificationEmail(user.email, user.name, verificationToken).catch(() => false);
    });
    return NextResponse.json({ message: GENERIC_MESSAGE }, { status: 201 });
  } catch (error) {
    // Concurrent signup for the same email: generic response, no
    // existence leak from the unique violation.
    if (isUniqueViolation(error)) {
      return NextResponse.json({ message: GENERIC_MESSAGE }, { status: 201 });
    }
    console.error('Signup failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
