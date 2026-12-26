import crypto from "crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hashRateLimitKey } from "@/lib/auth-tokens";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  unavailable?: boolean;
}

export function windowStartFor(now: number, windowSeconds: number): number {
  const windowMs = windowSeconds * 1000;
  return Math.floor(now / windowMs) * windowMs;
}

/**
 * Durable fixed-window limiter. Each identifier gets its own bucket;
 * the request is allowed only if every bucket is within the limit.
 *
 * The increment is conditional (count + amount <= limit) in one
 * atomic upsert: blocked requests do NOT keep incrementing the
 * bucket, so an attacker cannot extend a victim's lockout or inflate
 * counters, and parallel instances cannot race past the limit.
 * Fails closed (unavailable) when the table is not migrated yet.
 * Expired buckets are cleaned opportunistically.
 */
export async function consumeRateLimit(input: {
  action: string;
  identifiers: string[];
  limit: number;
  windowSeconds: number;
  /** Units consumed (e.g. megabytes for byte caps). Default 1. */
  amount?: number;
}): Promise<RateLimitResult> {
  const amount = Math.max(1, Math.floor(input.amount ?? 1));
  if (amount > input.limit) {
    return { allowed: false, retryAfterSeconds: input.windowSeconds };
  }
  const now = Date.now();
  const windowStart = new Date(windowStartFor(now, input.windowSeconds));
  const expiresAt = new Date(windowStart.getTime() + input.windowSeconds * 1000);
  const retryAfterSeconds = Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000));
  try {
    for (const identifier of input.identifiers) {
      const keyHash = hashRateLimitKey(input.action, identifier);
      const rows = await prisma.$queryRaw<Array<{ count: number }>>`
        INSERT INTO "rate_limit_buckets"
          ("id", "action", "keyHash", "windowStart", "count", "expiresAt", "createdAt", "updatedAt")
        VALUES
          (${crypto.randomUUID()}, ${input.action}, ${keyHash}, ${windowStart},
           ${amount}, ${expiresAt}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        ON CONFLICT ("action", "keyHash", "windowStart") DO UPDATE
          SET "count" = "rate_limit_buckets"."count" + ${amount},
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE "rate_limit_buckets"."count" + ${amount} <= ${input.limit}
        RETURNING "count"`;
      if (rows.length === 0) {
        return { allowed: false, retryAfterSeconds };
      }
    }
    // Opportunistic cleanup of expired buckets (sampled, indexed).
    if (Math.random() < 0.02) {
      void prisma.rateLimitBucket
        .deleteMany({ where: { expiresAt: { lt: new Date(now) } } })
        .catch(() => {});
    }
    return { allowed: true, retryAfterSeconds: 0 };
  } catch (error) {
    if (isMissingMigrationObjectError(error)) {
      return { allowed: false, retryAfterSeconds: 60, unavailable: true };
    }
    console.warn("[rate-limit] unavailable", {
      action: input.action,
      error: error instanceof Error ? error.name : "unknown",
    });
    return { allowed: false, retryAfterSeconds: 60, unavailable: true };
  }
}

export function rateLimitedResponse(result: RateLimitResult): NextResponse {
  if (result.unavailable) {
    return NextResponse.json(
      { error: "This action is temporarily unavailable. Please try again shortly." },
      { status: 503, headers: { "Retry-After": String(result.retryAfterSeconds) } },
    );
  }
  return NextResponse.json(
    { error: "Too many requests. Please try again later." },
    { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
  );
}
