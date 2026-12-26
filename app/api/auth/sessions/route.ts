import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { clearSessionCookie, requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import { sha256Hex } from "@/lib/auth-tokens";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  try {
    const sessions = await prisma.authSession.findMany({
      where: {
        userId: session.userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { lastSeenAt: "desc" },
      take: 20,
      select: {
        id: true,
        sessionIdHash: true,
        rememberMe: true,
        authMethod: true,
        deviceLabel: true,
        createdAt: true,
        lastSeenAt: true,
        expiresAt: true,
      },
    });
    const currentHash = session.sessionId ? sha256Hex(session.sessionId) : null;
    return NextResponse.json({
      // Raw session ids are never returned; `id` is a display-only
      // fingerprint derived from the stored hash / row id.
      sessions: sessions.map((item) => ({
        id: sha256Hex(item.sessionIdHash ?? item.id).slice(0, 16),
        current:
          (currentHash !== null && item.sessionIdHash === currentHash) ||
          item.id === session.sessionId,
        rememberMe: item.rememberMe,
        authMethod: item.authMethod,
        deviceLabel: item.deviceLabel,
        createdAt: item.createdAt,
        lastSeenAt: item.lastSeenAt,
        expiresAt: item.expiresAt,
      })),
    });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) {
      return NextResponse.json(
        { error: "Sessions are unavailable until the migration is applied." },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: "Failed to load sessions" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  try {
    // Atomic and confirmed: push deletion + revocation commit together
    // or the request fails instead of claiming sign-out everywhere.
    await prisma.$transaction(async (tx) => {
      await tx.pushSubscription.deleteMany({ where: { userId: session.userId } });
      await tx.user.update({
        where: { id: session.userId },
        data: { pushNotif: false },
        select: { id: true },
      });
      await tx.authSession.updateMany({
        where: { userId: session.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) {
      return NextResponse.json(
        { error: "Sessions are unavailable until the migration is applied." },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: "Failed to sign out on all devices" }, { status: 500 });
  }
  const response = NextResponse.json({
    success: true,
    message: "Signed out on all devices",
  });
  clearSessionCookie(response);
  return response;
}
