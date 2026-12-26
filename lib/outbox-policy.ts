/**
 * Per-channel notification outbox state machine (pure, unit-tested).
 *
 * Each channel (in-app / email / push) moves independently:
 *   PENDING -> CLAIMED -> SENT | SKIPPED | FAILED -> CLAIMED -> ...
 * Every channel owns its claim token, claim time, next-attempt time
 * and last error, so one channel's retry schedule or stale claim can
 * neither block nor be finished by another channel's worker. A stale
 * CLAIMED channel (worker crashed) becomes claimable again; the new
 * claim replaces the token, which fences the old worker out of
 * finish/fail updates. SENT/SKIPPED are terminal. Attempts are
 * capped; after the cap a channel is DEAD instead of retrying forever.
 *
 * Delivery semantics are at-least-once per channel: SMTP and Web Push
 * cannot promise exactly-once, so a crash after the provider accepts
 * a message but before the SENT write can produce one duplicate on
 * retry. In-app delivery is deduplicated by (userId, dedupeKey).
 */

export type ChannelStatus =
  | "PENDING"
  | "CLAIMED"
  | "SENT"
  | "SKIPPED"
  | "FAILED"
  | "DEAD";

export const OUTBOX_CHANNELS = ["inApp", "email", "push"] as const;
export type OutboxChannel = (typeof OUTBOX_CHANNELS)[number];

export const MAX_CHANNEL_ATTEMPTS = 5;
export const CLAIM_STALE_MS = 5 * 60 * 1000;

export const CHANNEL_FIELDS = {
  inApp: {
    status: "inAppStatus",
    attempts: "inAppAttempts",
    claimToken: "inAppClaimToken",
    claimedAt: "inAppClaimedAt",
    nextAttemptAt: "inAppNextAttemptAt",
    lastError: "inAppLastError",
  },
  email: {
    status: "emailStatus",
    attempts: "emailAttempts",
    claimToken: "emailClaimToken",
    claimedAt: "emailClaimedAt",
    nextAttemptAt: "emailNextAttemptAt",
    lastError: "emailLastError",
  },
  push: {
    status: "pushStatus",
    attempts: "pushAttempts",
    claimToken: "pushClaimToken",
    claimedAt: "pushClaimedAt",
    nextAttemptAt: "pushNextAttemptAt",
    lastError: "pushLastError",
  },
} as const;

export function isTerminalChannel(status: string): boolean {
  return status === "SENT" || status === "SKIPPED" || status === "DEAD";
}

export function channelClaimable(input: {
  status: string;
  attempts: number;
  claimedAt: Date | null;
  nextAttemptAt: Date | null;
  now?: number;
}): boolean {
  const now = input.now ?? Date.now();
  if (isTerminalChannel(input.status)) return false;
  if (input.attempts >= MAX_CHANNEL_ATTEMPTS) return false;
  if (input.nextAttemptAt && input.nextAttemptAt.getTime() > now) return false;
  if (input.status === "PENDING" || input.status === "FAILED") return true;
  if (input.status === "CLAIMED") {
    return Boolean(
      input.claimedAt && now - input.claimedAt.getTime() > CLAIM_STALE_MS,
    );
  }
  return false;
}

/** Exponential backoff after a failed attempt (1m, 2m, 4m, 8m, capped). */
export function retryDelayMs(attempts: number): number {
  const exponent = Math.min(Math.max(attempts - 1, 0), 5);
  return Math.min(60_000 * 2 ** exponent, 30 * 60 * 1000);
}

export function statusAfterFailure(attempts: number): ChannelStatus {
  return attempts >= MAX_CHANNEL_ATTEMPTS ? "DEAD" : "FAILED";
}

export interface OutboxRowLike {
  inAppStatus: string;
  emailStatus: string;
  pushStatus: string;
  inAppAttempts: number;
  emailAttempts: number;
  pushAttempts: number;
  inAppClaimedAt?: Date | null;
  emailClaimedAt?: Date | null;
  pushClaimedAt?: Date | null;
  inAppNextAttemptAt?: Date | null;
  emailNextAttemptAt?: Date | null;
  pushNextAttemptAt?: Date | null;
  // Legacy shared fields, read only as a fallback for rows written
  // before the per-channel migration backfill.
  claimedAt?: Date | null;
  nextAttemptAt?: Date | null;
}

export function channelState(
  row: OutboxRowLike,
  channel: OutboxChannel,
): { status: string; attempts: number; claimedAt: Date | null; nextAttemptAt: Date | null } {
  const fields = CHANNEL_FIELDS[channel];
  const record = row as unknown as Record<string, unknown>;
  return {
    status: record[fields.status] as string,
    attempts: record[fields.attempts] as number,
    claimedAt:
      (record[fields.claimedAt] as Date | null | undefined) ?? row.claimedAt ?? null,
    nextAttemptAt:
      (record[fields.nextAttemptAt] as Date | null | undefined) ??
      row.nextAttemptAt ??
      null,
  };
}

export function pendingChannels(
  row: OutboxRowLike,
  now = Date.now(),
): OutboxChannel[] {
  return OUTBOX_CHANNELS.filter((channel) =>
    channelClaimable({ ...channelState(row, channel), now }),
  );
}

export function outboxComplete(row: OutboxRowLike): boolean {
  return (
    isTerminalChannel(row.inAppStatus) &&
    isTerminalChannel(row.emailStatus) &&
    isTerminalChannel(row.pushStatus)
  );
}
