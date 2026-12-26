import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin, truncatedUserAgent } from "@/lib/request-security";
import { isAllowedPushEndpoint, validatePushSubscriptionInput } from "@/lib/push-policy";
import { getPushConfig, upsertPushSubscription } from "@/lib/services/push-service";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  if (!getPushConfig().configured) {
    return NextResponse.json({ error: "Push notifications are unavailable." }, { status: 503 });
  }
  const body = await request.json().catch(() => null);
  const validated = validatePushSubscriptionInput(body?.subscription ?? body);
  if (!validated) {
    return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
  }
  try {
    if (isAllowedPushEndpoint(body?.oldEndpoint) && body.oldEndpoint !== validated.endpoint) {
      await prisma.pushSubscription.deleteMany({
        where: { userId: session.userId, endpoint: body.oldEndpoint },
      });
    }
    const subscription = await upsertPushSubscription({
      userId: session.userId!,
      endpoint: validated.endpoint,
      p256dh: validated.keys.p256dh,
      auth: validated.keys.auth,
      expirationTime: validated.expirationTime,
      deviceLabel: validated.deviceLabel,
      userAgent: truncatedUserAgent(request),
    });
    return NextResponse.json({ subscribed: true, subscriptionId: subscription.id });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) {
      return NextResponse.json({ error: "Push notifications are unavailable." }, { status: 503 });
    }
    return NextResponse.json({ error: "Failed to rotate push subscription" }, { status: 500 });
  }
}
