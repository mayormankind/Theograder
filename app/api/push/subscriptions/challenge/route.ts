import { NextRequest, NextResponse } from "next/server";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { isAllowedPushEndpoint } from "@/lib/push-policy";
import { startPushReassignmentChallenge } from "@/lib/services/push-service";
import { consumeRateLimit, rateLimitedResponse } from "@/lib/rate-limit";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";

export const runtime = "nodejs";

/**
 * Device-possession challenge for moving a subscription registered to
 * another account. The code is pushed to the device; only the
 * challenge id returns to the client.
 */
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  const limited = await consumeRateLimit({
    action: "push-challenge", identifiers: [`user:${session.userId}`],
    limit: 5, windowSeconds: 60 * 60,
  });
  if (!limited.allowed) return rateLimitedResponse(limited);
  const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);
  if (bodyError) return bodyError;
  const body = (rawBody ?? {}) as Record<string, unknown>;
  if (!isAllowedPushEndpoint(body?.endpoint)) {
    return NextResponse.json({ error: "Invalid push subscription" }, { status: 400 });
  }
  try {
    const challenge = await startPushReassignmentChallenge({
      userId: session.userId!,
      endpoint: body.endpoint,
    });
    if (!challenge) {
      return NextResponse.json(
        { error: "A confirmation code could not be sent to this device." },
        { status: 409 },
      );
    }
    return NextResponse.json({ challengeId: challenge.challengeId });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) {
      return NextResponse.json(
        { error: "Push notifications are unavailable until setup is complete." },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: "Failed to start device confirmation" }, { status: 500 });
  }
}
