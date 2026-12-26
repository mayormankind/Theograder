/**
 * Per-channel notification outbox state machine (pure, unit-tested).
 *
 * Each channel (in-app / email / push) moves independently:
 *   PENDING -> CLAIMED -> SENT | SKIPPED | FAILED -> CLAIMED -> ...
 * A CLAIMED channel whose claim is stale (worker crashed) becomes
 * claimable again; SENT/SKIPPED are terminal, so a retry of a closed
 * batch completes only the channels that never finished, exactly once
 * per channel. Attempts are capped; after the cap a channel is DEAD
 * (terminal) instead of retrying forever.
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
    // Crash recovery: only a stale claim may be taken over.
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
  claimedAt: Date | null;
  nextAttemptAt: Date | null;
}

export function pendingChannels(
  row: OutboxRowLike,
  now = Date.now(),
): OutboxChannel[] {
  const byChannel: Record<OutboxChannel, { status: string; attempts: number }> = {
    inApp: { status: row.inAppStatus, attempts: row.inAppAttempts },
    email: { status: row.emailStatus, attempts: row.emailAttempts },
    push: { status: row.pushStatus, attempts: row.pushAttempts },
  };
  return OUTBOX_CHANNELS.filter((channel) =>
    channelClaimable({
      ...byChannel[channel],
      claimedAt: row.claimedAt,
      nextAttemptAt: row.nextAttemptAt,
      now,
    }),
  );
}

export function outboxComplete(row: OutboxRowLike): boolean {
  return (
    isTerminalChannel(row.inAppStatus) &&
    isTerminalChannel(row.emailStatus) &&
    isTerminalChannel(row.pushStatus)
  );
}
