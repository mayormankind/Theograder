import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { notificationService } from "@/lib/services/notification-service";

export const runtime = "nodejs";

/**
 * Periodic outbox sweep for a scheduler (e.g. Vercel Cron every
 * 5 minutes). Requires CRON_SECRET as a bearer token; without the
 * secret configured the endpoint fails closed. Scheduling itself is
 * a platform step (see docs/SECURITY_ROLLOUT.md) — this endpoint
 * existing does not mean a cron is configured.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  const ok =
    secret.length >= 32 &&
    presented.length === secret.length &&
    crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(secret));
  if (!ok) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const swept = await notificationService.sweepDueOutbox({ limit: 50 });
  return NextResponse.json({ swept });
}
