import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { clearSessionCookie, requireAuth, revokeAllSessions } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { deleteAllPushSubscriptions } from "@/lib/services/push-service";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";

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
        rememberMe: true,
        authMethod: true,
        deviceLabel: true,
        createdAt: true,
        lastSeenAt: true,
        expiresAt: true,
      },
    });
    return NextResponse.json({
      sessions: sessions.map((item) => ({
        ...item,
        current: item.id === session.sessionId,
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
  await deleteAllPushSubscriptions(session.userId!);
  await revokeAllSessions(session.userId!);
  const response = NextResponse.json({
    success: true,
    message: "Signed out on all devices",
  });
  clearSessionCookie(response);
  return response;
}
