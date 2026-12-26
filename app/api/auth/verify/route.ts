import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { emailService } from '@/lib/services/email-service';
import { requireSameOrigin } from '@/lib/request-security';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token');

    if (!token) {
      return NextResponse.json(
        { error: 'Verification token is required' },
        { status: 400 }
      );
    }

    // Hash the incoming token — only the hashed value is stored in the DB
    const hashedToken = crypto.createHash('sha256').update(token).digest('hex');

    // Find verification token
    const verificationToken = await prisma.verificationToken.findFirst({
      where: {
        token: hashedToken,
        expires: {
          gt: new Date()
        }
      },
      select: { token: true, userId: true }
    });

    if (!verificationToken) {
      return NextResponse.json(
        { error: 'Invalid or expired verification token' },
        { status: 400 }
      );
    }

    // Update user as verified and active
    const user = await prisma.user.update({
      where: { id: verificationToken.userId! },
      data: {
        emailVerified: new Date(),
        isActive: true
      },
      select: { id: true, email: true, name: true, role: true }
    });

    // Delete verification token
    await prisma.verificationToken.delete({
      where: { token: verificationToken.token }
    });

    // Send welcome email
    await emailService.sendWelcomeEmail(user.email, user.name);

    return NextResponse.json(
      { 
        message: 'Email verified successfully. Your account is now active.',
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role
        }
      },
      { status: 200 }
    );

  } catch (error) {
    console.error('Email verification error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const { email } = await request.json();

    if (!email) {
      return NextResponse.json(
        { error: 'Email is required' },
        { status: 400 }
      );
    }

    // Find user
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      select: { id: true, email: true, name: true, emailVerified: true }
    });

    if (!user || user.emailVerified) {
      return NextResponse.json(
        { message: 'If your email is registered and unverified, a verification link will be sent.' },
        { status: 200 }
      );
    }

    // Delete any existing verification tokens
    await prisma.verificationToken.deleteMany({
      where: { userId: user.id }
    });

    // Generate new verification token — plain text goes in the email link, hashed version is stored
    const verificationToken = crypto.randomBytes(32).toString('hex');
    const hashedVerificationToken = crypto.createHash('sha256').update(verificationToken).digest('hex');

    // Create new verification token
    await prisma.verificationToken.create({
      data: {
        identifier: user.email,
        token: hashedVerificationToken,
        userId: user.id,
        expires: new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 hours
      }
    });

    // Send verification email
    const emailSent = await emailService.sendVerificationEmail(
      user.email,
      user.name,
      verificationToken
    );

    if (!emailSent) {
      return NextResponse.json(
        { error: 'Failed to send verification email. Please try again later.' },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { message: 'Verification email sent successfully' },
      { status: 200 }
    );

  } catch (error) {
    console.error('Resend verification error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
