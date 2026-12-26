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
    // All identifiers are consumed atomically or none are: a request
    // blocked by the IP bucket must not burn the account bucket (and
    // vice versa), otherwise an attacker can extend a victim's
    // lockout with requests that were never allowed. Bucket rows are
    // locked in sorted key order to avoid deadlocks.
    const keyHashes = [
      ...new Set(
        input.identifiers.map((identifier) =>
          hashRateLimitKey(input.action, identifier),
        ),
      ),
    ].sort();
    const allowed = await prisma.$transaction(async (tx) => {
      for (const keyHash of keyHashes) {
        await tx.$executeRaw`
          INSERT INTO "rate_limit_buckets"
            ("id", "action", "keyHash", "windowStart", "count", "expiresAt", "createdAt", "updatedAt")
          VALUES
            (${crypto.randomUUID()}, ${input.action}, ${keyHash}, ${windowStart},
             0, ${expiresAt}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          ON CONFLICT ("action", "keyHash", "windowStart") DO NOTHING`;
      }
      const rows = await tx.$queryRaw<Array<{ keyHash: string; count: number }>>`
        SELECT "keyHash", "count" FROM "rate_limit_buckets"
        WHERE "action" = ${input.action}
          AND "windowStart" = ${windowStart}
          AND "keyHash" = ANY(${keyHashes})
        ORDER BY "keyHash"
        FOR UPDATE`;
      if (rows.length !== keyHashes.length) return false;
      if (rows.some((row) => row.count + amount > input.limit)) return false;
      for (const keyHash of keyHashes) {
        await tx.$executeRaw`
          UPDATE "rate_limit_buckets"
          SET "count" = "count" + ${amount}, "updatedAt" = CURRENT_TIMESTAMP
          WHERE "action" = ${input.action}
            AND "keyHash" = ${keyHash}
            AND "windowStart" = ${windowStart}`;
      }
      return true;
    });
    if (!allowed) {
      return { allowed: false, retryAfterSeconds };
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
