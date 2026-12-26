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

export interface RateLimitSpec {
  action: string;
  identifiers: string[];
  limit: number;
  windowSeconds: number;
  /** Units consumed (e.g. megabytes for byte caps). Default 1. */
  amount?: number;
}

/**
 * Durable fixed-window limiter over one or more bucket specs.
 * Every bucket in every spec is consumed atomically or none are:
 * a request blocked by the IP bucket must not burn the victim's
 * email bucket (and vice versa), otherwise an attacker can lock
 * out an account with requests that were never allowed. Callers
 * list the IP spec first; the transaction locks rows in sorted
 * order and checks all buckets before incrementing any.
 * Blocked requests never increment, so lockouts cannot be
 * extended. Fails closed when the table is not migrated yet.
 */
export async function consumeRateLimits(
  specs: RateLimitSpec[],
): Promise<RateLimitResult> {
  const now = Date.now();
  interface Bucket {
    action: string;
    keyHash: string;
    windowStart: Date;
    expiresAt: Date;
    limit: number;
    amount: number;
    retryAfterSeconds: number;
  }
  const buckets: Bucket[] = [];
  for (const spec of specs) {
    const amount = Math.max(1, Math.floor(spec.amount ?? 1));
    if (amount > spec.limit) {
      return { allowed: false, retryAfterSeconds: spec.windowSeconds };
    }
    const windowStart = new Date(windowStartFor(now, spec.windowSeconds));
    const expiresAt = new Date(
      windowStart.getTime() + spec.windowSeconds * 1000,
    );
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((expiresAt.getTime() - now) / 1000),
    );
    const keyHashes = [
      ...new Set(
        spec.identifiers.map((identifier) =>
          hashRateLimitKey(spec.action, identifier),
        ),
      ),
    ];
    for (const keyHash of keyHashes) {
      buckets.push({
        action: spec.action,
        keyHash,
        windowStart,
        expiresAt,
        limit: spec.limit,
        amount,
        retryAfterSeconds,
      });
    }
  }
  if (buckets.length === 0) return { allowed: true, retryAfterSeconds: 0 };
  // Deterministic lock order across specs avoids deadlocks.
  buckets.sort((a, b) =>
    `${a.action}:${a.keyHash}:${a.windowStart.getTime()}`.localeCompare(
      `${b.action}:${b.keyHash}:${b.windowStart.getTime()}`,
    ),
  );
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      for (const bucket of buckets) {
        await tx.$executeRaw`
          INSERT INTO "rate_limit_buckets"
            ("id", "action", "keyHash", "windowStart", "count", "expiresAt", "createdAt", "updatedAt")
          VALUES
            (${crypto.randomUUID()}, ${bucket.action}, ${bucket.keyHash},
             ${bucket.windowStart}, 0, ${bucket.expiresAt},
             CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          ON CONFLICT ("action", "keyHash", "windowStart") DO NOTHING`;
      }
      let retryAfterSeconds = 0;
      for (const bucket of buckets) {
        const rows = await tx.$queryRaw<Array<{ count: number }>>`
          SELECT "count" FROM "rate_limit_buckets"
          WHERE "action" = ${bucket.action}
            AND "keyHash" = ${bucket.keyHash}
            AND "windowStart" = ${bucket.windowStart}
          FOR UPDATE`;
        if (rows.length !== 1 || rows[0].count + bucket.amount > bucket.limit) {
          retryAfterSeconds = Math.max(
            retryAfterSeconds,
            bucket.retryAfterSeconds,
          );
        }
      }
      if (retryAfterSeconds > 0) return { allowed: false, retryAfterSeconds };
      for (const bucket of buckets) {
        await tx.$executeRaw`
          UPDATE "rate_limit_buckets"
          SET "count" = "count" + ${bucket.amount},
              "updatedAt" = CURRENT_TIMESTAMP
          WHERE "action" = ${bucket.action}
            AND "keyHash" = ${bucket.keyHash}
            AND "windowStart" = ${bucket.windowStart}`;
      }
      return { allowed: true, retryAfterSeconds: 0 };
    });
    if (!outcome.allowed) return outcome;
    if (Math.random() < 0.02) {
      void prisma.rateLimitBucket
        .deleteMany({ where: { expiresAt: { lt: new Date(now) } } })
        .catch(() => {});
    }
    return { allowed: true, retryAfterSeconds: 0 };
  } catch (error) {
    if (!isMissingMigrationObjectError(error)) {
      console.warn("[rate-limit] unavailable", {
        actions: specs.map((spec) => spec.action),
        error: error instanceof Error ? error.name : "unknown",
      });
    }
    return { allowed: false, retryAfterSeconds: 60, unavailable: true };
  }
}

export async function consumeRateLimit(
  input: RateLimitSpec,
): Promise<RateLimitResult> {
  return consumeRateLimits([input]);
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
