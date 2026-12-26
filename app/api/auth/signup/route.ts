import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { emailService } from '@/lib/services/email-service';
import { clientIp, requireSameOrigin } from '@/lib/request-security';
import { hashToken, normalizeEmail } from '@/lib/auth-tokens';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';

const GENERIC_MESSAGE =
  'If this email can be registered, a verification link has been sent. Please check your inbox.';

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const body = await request.json().catch(() => null);
    const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    const email = normalizeEmail(body?.email);
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name) || !email) {
      return NextResponse.json({ error: 'Name and a valid email are required' }, { status: 400 });
    }
    if (password.length < 8 || password.length > 128) {
      return NextResponse.json(
        { error: 'Password must be between 8 and 128 characters long' },
        { status: 400 },
      );
    }
    const byIp = await consumeRateLimit({
      action: 'signup', identifiers: [`ip:${clientIp(request)}`], limit: 5, windowSeconds: 60 * 60,
    });
    if (!byIp.allowed) return rateLimitedResponse(byIp);
    const byEmail = await consumeRateLimit({
      action: 'signup', identifiers: [`email:${email}`], limit: 3, windowSeconds: 24 * 60 * 60,
    });
    if (!byEmail.allowed) return rateLimitedResponse(byEmail);

    // Hash regardless of existence so timing does not reveal accounts.
    const hashedPassword = await bcrypt.hash(password, 12);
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
    await emailService.sendVerificationEmail(user.email, user.name, verificationToken);
    return NextResponse.json({ message: GENERIC_MESSAGE }, { status: 201 });
  } catch (error) {
    console.error('Signup failed', { error: error instanceof Error ? error.name : 'unknown' });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
