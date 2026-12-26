import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { id } = await params;
    const body = await request.json().catch(() => null);
    const read = body?.read !== false;

    const result = await prisma.notification.updateMany({
      where: { id, userId: session.userId },
      data: { read },
    });
    if (result.count !== 1) {
      return NextResponse.json({ error: "Notification not found" }, { status: 404 });
    }
    const updated = await prisma.notification.findFirst({
      where: { id, userId: session.userId },
    });

    return NextResponse.json({ success: true, notification: updated });
  } catch (error) {
    console.warn("[notifications] update failed", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json(
      { error: "Failed to update notification" },
      { status: 500 },
    );
  }
}
