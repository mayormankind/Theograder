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

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  if (!getPushConfig().configured) {
    return NextResponse.json({ error: "Push notifications are unavailable." }, { status: 503 });
  }
  const limited = await consumeRateLimit({
    action: "push-rotate", identifiers: [`user:${session.userId}`],
    limit: 30, windowSeconds: 60 * 60,
  });
  if (!limited.allowed) return rateLimitedResponse(limited);
  const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
  if (bodyError) return bodyError;
  const body = (rawBody ?? {}) as Record<string, unknown>;
  const validated = validatePushSubscriptionInput(body?.subscription ?? body);
  if (!validated) {
    return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
  }
  try {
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
    const subscription = await upsertPushSubscription({
      userId: session.userId!,
      endpoint: validated.endpoint,
      p256dh: validated.keys.p256dh,
      auth: validated.keys.auth,
      expirationTime: validated.expirationTime,
      deviceLabel: validated.deviceLabel,
      userAgent: truncatedUserAgent(request),
      proofOldEndpoint: isAllowedPushEndpoint(body?.oldEndpoint)
        ? body.oldEndpoint
        : undefined,
      challengeId: typeof body?.challengeId === "string" ? body.challengeId.slice(0, 64) : undefined,
      challengeCode: typeof body?.challengeCode === "string" ? body.challengeCode.slice(0, 12) : undefined,
    });
    return NextResponse.json({ subscribed: true, subscriptionId: subscription.id });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) {
      return NextResponse.json({ error: "Push notifications are unavailable." }, { status: 503 });
    }
    if (error instanceof PushOwnershipError || error instanceof PushCapError) {
      return NextResponse.json(
        {
          error: "This device could not be moved. Enable notifications again from Settings.",
          code: error instanceof PushOwnershipError ? "PUSH_PROOF_REQUIRED" : undefined,
        },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "Failed to rotate push subscription" }, { status: 500 });
  }
}
