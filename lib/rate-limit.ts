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
 * Increments are atomic upserts, so parallel serverless instances
 * cannot race past the limit. Fails closed (unavailable) when the
 * rate-limit table has not been migrated yet.
 */
export async function consumeRateLimit(input: {
  action: string;
  identifiers: string[];
  limit: number;
  windowSeconds: number;
}): Promise<RateLimitResult> {
  const now = Date.now();
  const windowStart = new Date(windowStartFor(now, input.windowSeconds));
  const expiresAt = new Date(windowStart.getTime() + input.windowSeconds * 1000);
  const retryAfterSeconds = Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000));
  try {
    for (const identifier of input.identifiers) {
      const keyHash = hashRateLimitKey(input.action, identifier);
      const bucket = await prisma.rateLimitBucket.upsert({
        where: {
          action_keyHash_windowStart: {
            action: input.action,
            keyHash,
            windowStart,
          },
        },
        create: { action: input.action, keyHash, windowStart, count: 1, expiresAt },
        update: { count: { increment: 1 } },
        select: { count: true },
      });
      if (bucket.count > input.limit) {
        return { allowed: false, retryAfterSeconds };
      }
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
