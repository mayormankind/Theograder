import { NextRequest, NextResponse } from "next/server";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { buildPushPayload, isAllowedPushEndpoint } from "@/lib/push-policy";
import { getPushConfig, sendPushToUser } from "@/lib/services/push-service";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import { consumeRateLimit, rateLimitedResponse } from "@/lib/rate-limit";

export const runtime = "nodejs";


export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  if (!getPushConfig().configured) {
    return NextResponse.json({ error: "Push notifications are unavailable." }, { status: 503 });
  }
  const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
  if (bodyError) return bodyError;
  const body = (rawBody ?? {}) as Record<string, unknown>;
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
    const limited = await consumeRateLimit({
      action: "push-test",
      identifiers: [`user:${session.userId}`, `device:${subscription.id}`],
      limit: 1, windowSeconds: 60,
    });
    if (!limited.allowed) return rateLimitedResponse(limited);
    const daily = await consumeRateLimit({
      action: "push-test-daily", identifiers: [`user:${session.userId}`],
      limit: 10, windowSeconds: 24 * 60 * 60,
    });
    if (!daily.allowed) return rateLimitedResponse(daily);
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
