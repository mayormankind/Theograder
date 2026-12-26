import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin, truncatedUserAgent } from "@/lib/request-security";
import { isAllowedPushEndpoint, validatePushSubscriptionInput } from "@/lib/push-policy";
import { getPushConfig, upsertPushSubscription } from "@/lib/services/push-service";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";

export const runtime = "nodejs";

function unavailable() {
  return NextResponse.json(
    { error: "Push notifications are unavailable until setup is complete." },
    { status: 503 },
  );
}

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  if (!getPushConfig().configured) return unavailable();
  const body = await request.json().catch(() => null);
  const validated = validatePushSubscriptionInput(body);
  if (!validated) {
    return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
  }
  try {
    const subscription = await upsertPushSubscription({
      userId: session.userId!,
      endpoint: validated.endpoint,
      p256dh: validated.keys.p256dh,
      auth: validated.keys.auth,
      expirationTime: validated.expirationTime,
      deviceLabel: validated.deviceLabel,
      userAgent: truncatedUserAgent(request),
      enablePreference: body?.enable === true,
    });
    return NextResponse.json({ subscribed: true, subscriptionId: subscription.id });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) return unavailable();
    return NextResponse.json({ error: "Failed to save push subscription" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  const body = await request.json().catch(() => ({}));
  const endpoint = body?.endpoint;
  const subscriptionId = body?.subscriptionId;
  if (!isAllowedPushEndpoint(endpoint) && typeof subscriptionId !== "string") {
    return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
  }
  try {
    await prisma.pushSubscription.deleteMany({
      where: {
        userId: session.userId,
        ...(isAllowedPushEndpoint(endpoint) ? { endpoint } : { id: subscriptionId }),
      },
    });
    const remaining = await prisma.pushSubscription.count({
      where: { userId: session.userId },
    });
    if (remaining === 0) {
      await prisma.user.update({
        where: { id: session.userId },
        data: { pushNotif: false },
        select: { id: true },
      });
    }
    return NextResponse.json({ subscribed: false, remaining });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) return unavailable();
    return NextResponse.json({ error: "Failed to remove push subscription" }, { status: 500 });
  }
}
