import { NextRequest, NextResponse } from "next/server";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin, truncatedUserAgent } from "@/lib/request-security";
import { isAllowedPushEndpoint, validatePushSubscriptionInput } from "@/lib/push-policy";
import { getPushConfig, PushCapError, PushOwnershipError, upsertPushSubscription } from "@/lib/services/push-service";
import { consumeRateLimit, rateLimitedResponse } from "@/lib/rate-limit";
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
  const limited = await consumeRateLimit({
    action: "push-subscribe", identifiers: [`user:${session.userId}`],
    limit: 30, windowSeconds: 60 * 60,
  });
  if (!limited.allowed) return rateLimitedResponse(limited);
  const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
  if (bodyError) return bodyError;
  const body = (rawBody ?? {}) as Record<string, unknown>;
  const validated = validatePushSubscriptionInput(body);
  if (!validated) {
    return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
  }
  try {
    // Background sync never re-enables or reassigns: preference must
    // already be on unless this is an explicit enable action.
    if (body?.enable !== true) {
      const user = await prisma.user.findUnique({
        where: { id: session.userId },
        select: { pushNotif: true },
      });
      if (!user?.pushNotif) {
        return NextResponse.json(
          { error: "Push notifications are not enabled for this account." },
          { status: 409 },
        );
      }
    }
    const subscription = await upsertPushSubscription({
      userId: session.userId!,
      endpoint: validated.endpoint,
      p256dh: validated.keys.p256dh,
      auth: validated.keys.auth,
      expirationTime: validated.expirationTime,
      deviceLabel: validated.deviceLabel,
      userAgent: truncatedUserAgent(request),
      enablePreference: body?.enable === true,
      challengeId: typeof body?.challengeId === "string" ? body.challengeId.slice(0, 64) : undefined,
      challengeCode: typeof body?.challengeCode === "string" ? body.challengeCode.slice(0, 12) : undefined,
    });
    return NextResponse.json({ subscribed: true, subscriptionId: subscription.id });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) return unavailable();
    if (error instanceof PushOwnershipError) {
      return NextResponse.json(
        {
          error: "This device is registered to another account. Confirm the code sent to this device to move it.",
          code: "PUSH_PROOF_REQUIRED",
        },
        { status: 409 },
      );
    }
    if (error instanceof PushCapError) {
      return NextResponse.json(
        { error: "Too many devices registered for notifications." },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "Failed to save push subscription" }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
  if (bodyError) return bodyError;
  const body = (rawBody ?? {}) as Record<string, unknown>;
  const endpoint = body?.endpoint;
  const subscriptionId = body?.subscriptionId;
  if (!isAllowedPushEndpoint(endpoint) && typeof subscriptionId !== "string") {
    return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
  }
  try {
    await prisma.pushSubscription.deleteMany({
      where: {
        userId: session.userId,
        ...(isAllowedPushEndpoint(endpoint) ? { endpoint } : { id: subscriptionId as string }),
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
