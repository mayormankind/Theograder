import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { buildPushPayload, isAllowedPushEndpoint } from "@/lib/push-policy";
import { getPushConfig, sendPushToUser } from "@/lib/services/push-service";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";

export const runtime = "nodejs";

const lastTestByUserDevice = new Map<string, number>();

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  if (!getPushConfig().configured) {
    return NextResponse.json({ error: "Push notifications are unavailable." }, { status: 503 });
  }
  const body = await request.json().catch(() => ({}));
  if (!isAllowedPushEndpoint(body?.endpoint)) {
    return NextResponse.json({ error: "Enable push on this device first." }, { status: 400 });
  }
  try {
    const [user, subscription] = await Promise.all([
      prisma.user.findUnique({
        where: { id: session.userId },
        select: { pushNotif: true },
      }),
      prisma.pushSubscription.findFirst({
        where: { userId: session.userId, endpoint: body.endpoint },
        select: { id: true },
      }),
    ]);
    if (!user?.pushNotif || !subscription) {
      return NextResponse.json({ error: "Enable push on this device first." }, { status: 409 });
    }
    const rateKey = `${session.userId}:${subscription.id}`;
    const last = lastTestByUserDevice.get(rateKey) ?? 0;
    if (Date.now() - last < 60_000) {
      return NextResponse.json(
        { error: "Please wait a minute before sending another test." },
        { status: 429, headers: { "Retry-After": "60" } },
      );
    }
    lastTestByUserDevice.set(rateKey, Date.now());
    const result = await sendPushToUser({
      userId: session.userId!,
      onlySubscriptionId: subscription.id,
      payload: buildPushPayload({
        eventType: "test",
        title: "TheoGrader notifications are on",
        body: "You will be notified when a batch finishes, a script needs review, or grading fails.",
        url: "/dashboard/settings?tab=notifications",
        tag: "theograder-test",
      }),
      ttlSeconds: 60 * 60,
    });
    return NextResponse.json({ sent: result.sent, failed: result.failed });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) {
      return NextResponse.json({ error: "Push notifications are unavailable." }, { status: 503 });
    }
    return NextResponse.json({ error: "Failed to send test notification" }, { status: 500 });
  }
}
