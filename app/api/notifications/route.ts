import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { notificationService } from "@/lib/services/notification-service";
import { after } from "next/server";

export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const url = new URL(request.url);
    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "10") || 10, 1), 100);
    const page = Math.min(Math.max(parseInt(url.searchParams.get("page") || "1") || 1, 1), 1000);
    const unreadOnly = url.searchParams.get("unreadOnly") === "true";

    const whereClause: Prisma.NotificationWhereInput = { userId: session.userId };
    if (unreadOnly) {
      whereClause.read = false;
    }

    // Opportunistic outbox recovery: dispatch due unfinished channels
    // for this user after responding.
    after(async () => {
      const due = await prisma.notificationOutbox.findMany({
        where: {
          userId: session.userId,
          OR: [
            { inAppStatus: { in: ["PENDING", "FAILED"] } },
            { emailStatus: { in: ["PENDING", "FAILED"] } },
            { pushStatus: { in: ["PENDING", "FAILED"] } },
          ],
          AND: [
            { OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: new Date() } }] },
          ],
        },
        select: { id: true },
        take: 5,
        orderBy: { createdAt: "asc" },
      }).catch(() => []);
      for (const row of due) {
        await notificationService.dispatchOutbox(row.id).catch(() => {});
      }
    });

    const [notifications, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: whereClause,
        orderBy: { createdAt: "desc" },
        take: limit,
        skip: (page - 1) * limit,
      }),
      prisma.notification.count({ where: whereClause }),
      prisma.notification.count({ where: { userId: session.userId, read: false } }),
    ]);

    return NextResponse.json({
      notifications,
      unreadCount,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.warn("[notifications] fetch failed", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json(
      { error: "Failed to fetch notifications" },
      { status: 500 },
    );
  }
}

// Bulk mark as read
export async function PATCH(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const body = await request.json().catch(() => null);
    const markAll = body?.markAll === true;
    const notificationIds: string[] = Array.isArray(body?.notificationIds)
      ? [...new Set<string>(body.notificationIds.filter((id: unknown): id is string =>
          typeof id === "string" && id.length <= 64))].slice(0, 200)
      : [];

    if (markAll) {
      await prisma.notification.updateMany({
        where: { userId: session.userId, read: false },
        data: { read: true },
      });
    } else if (notificationIds.length > 0) {
      await prisma.notification.updateMany({
        where: {
          id: { in: notificationIds },
          userId: session.userId,
        },
        data: { read: true },
      });
    } else {
      return NextResponse.json(
        { error: "Invalid parameters" },
        { status: 400 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.warn("[notifications] update failed", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json(
      { error: "Failed to update notifications" },
      { status: 500 },
    );
  }
}
