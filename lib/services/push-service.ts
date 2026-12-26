import { sendNotification, setVapidDetails } from "web-push";
import { prisma } from "@/lib/prisma";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import crypto from "crypto";
import { vapidPairMatches } from "@/lib/vapid";
import { consumeRateLimit } from "@/lib/rate-limit";
import { hashToken, sha256Hex, timingSafeEqualHex } from "@/lib/auth-tokens";
import {
  isAllowedPushEndpoint,
  isExpiredPushSubscriptionStatus,
  isValidP256PublicKey,
  isValidVapidPrivateKey,
  isValidVapidSubject,
  sanitizePushTopic,
  type PushPayload,
} from "@/lib/push-policy";

export interface PushSendResult {
  configured: boolean;
  unavailable?: boolean;
  deduped?: boolean;
  coolingDown?: boolean;
  inProgress?: boolean;
  sent: number;
  failed: number;
  removed: number;
}

export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10;
const QUARANTINE_FAILURE_THRESHOLD = 5;
export const PUSH_SEND_TIMEOUT_MS = 10_000;

export class PushCapError extends Error {}
export class PushOwnershipError extends Error {}

export function getPushConfig(): {
  configured: boolean;
  publicKey: string | null;
} {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  const configured = Boolean(
    publicKey &&
      isValidP256PublicKey(publicKey) &&
      isValidVapidPrivateKey(privateKey) &&
      isValidVapidSubject(subject) &&
      // Public/private must be the same pair, not just well-formed.
      vapidPairMatches(publicKey, privateKey),
  );
  return { configured, publicKey: configured ? publicKey : null };
}

function pushStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const record = error as Record<string, unknown>;
  const value = record.statusCode ?? record.status;
  return typeof value === "number" ? value : undefined;
}

export async function sendPushToUser(input: {
  userId: string;
  payload: PushPayload;
  dedupeKey?: string;
  scriptId?: string;
  examId?: string;
  batchId?: string;
  onlySubscriptionId?: string;
  ttlSeconds?: number;
  claimOnly?: boolean;
}): Promise<PushSendResult> {
  const config = getPushConfig();
  let deliveryId: string | null = null;
  const deliveryClaimToken = crypto.randomUUID();
  let alreadySentIds: string[] = [];
  // Release the dedupe claim so a later retry can actually send when
  // push was unavailable / off / had no device / failed everywhere.
  const releaseClaim = async () => {
    if (!deliveryId) return;
    // FAILED (not deleted): the outbox retry reclaims this row, and
    // the ledger keeps an honest record of the attempt.
    await prisma.pushDelivery.updateMany({
      where: { id: deliveryId, claimToken: deliveryClaimToken },
      data: { status: "FAILED", claimToken: null },
    }).catch(() => {});
    deliveryId = null;
  };
  try {
    // Failure cooldown is atomic: the dedupe key itself is the
    // 15-minute window bucket, so parallel failures claim once.
    let dedupeKey = input.dedupeKey;
    if (input.payload.eventType === "grading_failed" && input.scriptId) {
      const window = Math.floor(Date.now() / (15 * 60 * 1000));
      dedupeKey = `grading-failed:${input.scriptId}:${window}`;
    }
    if (dedupeKey) {
      // Recoverable claim: a fresh CLAIMED row means another worker is
      // sending; SENT is terminal dedupe; FAILED or a stale CLAIMED
      // (crashed worker) is reclaimed atomically so a retry can finish
      // instead of being permanently suppressed.
      const staleBefore = new Date(Date.now() - 5 * 60 * 1000);
      try {
        const delivery = await prisma.pushDelivery.create({
          data: {
            userId: input.userId,
            eventType: input.payload.eventType,
            dedupeKey,
            scriptId: input.scriptId,
            examId: input.examId,
            batchId: input.batchId,
            claimToken: deliveryClaimToken,
            claimedAt: new Date(),
          },
          select: { id: true },
        });
        deliveryId = delivery.id;
      } catch (error) {
        const code =
          error && typeof error === "object"
            ? (error as Record<string, unknown>).code
            : undefined;
        if (code !== "P2002") throw error;
        const existing = await prisma.pushDelivery.findUnique({
          where: { userId_dedupeKey: { userId: input.userId, dedupeKey } },
          select: {
            id: true, status: true, updatedAt: true, claimedAt: true,
            sentSubscriptionIds: true,
          },
        });
        if (!existing || existing.status === "SENT" || existing.status === "SKIPPED") {
          return {
            configured: config.configured,
            deduped: true,
            coolingDown: input.payload.eventType === "grading_failed",
            sent: 0, failed: 0, removed: 0,
          };
        }
        const claimTime = existing.claimedAt ?? existing.updatedAt;
        const reclaimable =
          existing.status === "FAILED" ||
          (existing.status === "CLAIMED" && claimTime < staleBefore) ||
          existing.status === "CLAIMED_NO_PUSH";
        if (!reclaimable) {
          return {
            configured: config.configured,
            deduped: true, inProgress: true,
            coolingDown: input.payload.eventType === "grading_failed",
            sent: 0, failed: 0, removed: 0,
          };
        }
        const reclaimed = await prisma.pushDelivery.updateMany({
          where: {
            id: existing.id,
            status: existing.status,
            updatedAt: existing.updatedAt,
          },
          data: {
            status: "CLAIMED",
            claimToken: deliveryClaimToken,
            claimedAt: new Date(),
            // Resync the counter to recorded per-device successes
            // before incremental increments resume.
            sentCount: (existing.sentSubscriptionIds ?? []).length,
          },
        });
        if (reclaimed.count !== 1) {
          return {
            configured: config.configured, deduped: true, inProgress: true,
            sent: 0, failed: 0, removed: 0,
          };
        }
        deliveryId = existing.id;
        alreadySentIds = existing.sentSubscriptionIds ?? [];
      }
    }

    if (input.claimOnly) {
      if (deliveryId) {
        await prisma.pushDelivery.updateMany({
          where: { id: deliveryId, claimToken: deliveryClaimToken },
          data: { status: "SKIPPED", claimToken: null },
        }).catch(() => {});
      }
      return { configured: config.configured, sent: 0, failed: 0, removed: 0 };
    }
    if (!config.configured || !config.publicKey) {
      await releaseClaim();
      return { configured: false, unavailable: true, sent: 0, failed: 0, removed: 0 };
    }

    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { pushNotif: true },
    });
    if (!user?.pushNotif) {
      await releaseClaim();
      return { configured: true, unavailable: true, sent: 0, failed: 0, removed: 0 };
    }

    const subscriptions = await prisma.pushSubscription.findMany({
      where: {
        userId: input.userId,
        quarantinedAt: null,
        ...(input.onlySubscriptionId ? { id: input.onlySubscriptionId } : {}),
      },
      select: {
        id: true, endpoint: true, p256dh: true, auth: true,
        expirationTime: true, failureCount: true,
      },
      take: MAX_PUSH_SUBSCRIPTIONS_PER_USER,
    });
    // Revalidate stored material: rows written before validation
    // tightened (or corrupted) must never be used as request targets.
    const valid = subscriptions.filter(
      (sub) =>
        isAllowedPushEndpoint(sub.endpoint) &&
        isValidP256PublicKey(sub.p256dh) &&
        typeof sub.auth === "string" &&
        sub.auth.length >= 16,
    );
    const invalid = subscriptions.filter((sub) => !valid.includes(sub));
    if (invalid.length > 0) {
      await prisma.pushSubscription.deleteMany({
        where: { id: { in: invalid.map((sub) => sub.id) } },
      }).catch(() => {});
    }
    const live = valid.filter(
      (sub) =>
        !alreadySentIds.includes(sub.id) &&
        (!sub.expirationTime || sub.expirationTime.getTime() > Date.now()),
    );
    const expired = valid.filter(
      (sub) => sub.expirationTime && sub.expirationTime.getTime() <= Date.now(),
    );
    if (expired.length > 0) {
      await prisma.pushSubscription.deleteMany({
        where: { id: { in: expired.map((sub) => sub.id) } },
      }).catch(() => {});
    }
    if (live.length === 0) {
      if (alreadySentIds.length > 0 && deliveryId) {
        await prisma.pushDelivery.updateMany({
          where: { id: deliveryId, claimToken: deliveryClaimToken },
          data: {
            status: "SENT", sentCount: alreadySentIds.length,
            sentAt: new Date(), claimToken: null,
          },
        }).catch(() => {});
        return { configured: true, sent: alreadySentIds.length, failed: 0, removed: expired.length };
      }
      await releaseClaim();
      return { configured: true, sent: 0, failed: 0, removed: expired.length };
    }

    setVapidDetails(
      process.env.VAPID_SUBJECT!.trim(),
      config.publicKey,
      process.env.VAPID_PRIVATE_KEY!.trim(),
    );

    const sentIds: string[] = [...alreadySentIds];
    let failed = 0;
    let removed = expired.length;
    await Promise.allSettled(
      live.map(async (subscription) => {
        try {
          await sendNotification(
            {
              endpoint: subscription.endpoint,
              expirationTime: subscription.expirationTime?.getTime() ?? null,
              keys: { p256dh: subscription.p256dh, auth: subscription.auth },
            },
            JSON.stringify(input.payload),
            {
              TTL: Math.min(Math.max(input.ttlSeconds ?? 24 * 60 * 60, 60), 7 * 24 * 60 * 60),
              urgency: "normal",
              topic: sanitizePushTopic(input.payload.tag),
              timeout: PUSH_SEND_TIMEOUT_MS,
            },
          );
          sentIds.push(subscription.id);
          if (deliveryId) {
            // Record this device immediately, fenced by the claim
            // token: a crash after this point retries only devices
            // not yet recorded, never re-pushes this one.
            await prisma.pushDelivery.updateMany({
              where: { id: deliveryId, claimToken: deliveryClaimToken },
              data: {
                sentSubscriptionIds: { push: subscription.id },
                sentCount: { increment: 1 },
              },
            }).catch(() => {});
          }
          await prisma.pushSubscription.update({
            where: { id: subscription.id },
            data: {
              lastSuccessAt: new Date(), lastSeenAt: new Date(),
              failureCount: 0, lastFailureAt: null, quarantinedAt: null,
            },
          }).catch(() => {});
        } catch (error) {
          failed += 1;
          const status = pushStatusCode(error);
          console.warn("[push] delivery failed", {
            eventType: input.payload.eventType,
            status: status ?? "unknown",
          });
          if (isExpiredPushSubscriptionStatus(status)) {
            removed += 1;
            await prisma.pushSubscription.delete({
              where: { id: subscription.id },
            }).catch(() => {});
          } else {
            // Atomic increment + quarantine in one statement: the
            // count read before sending is stale under concurrency
            // and a read-modify-write would lose failures (and
            // delay quarantine) when sends race.
            await prisma.$executeRaw`
              UPDATE "push_subscriptions"
              SET "failureCount" = "failureCount" + 1,
                  "lastFailureAt" = CURRENT_TIMESTAMP,
                  "quarantinedAt" = CASE
                    WHEN "failureCount" + 1 >= ${QUARANTINE_FAILURE_THRESHOLD}
                    THEN CURRENT_TIMESTAMP
                    ELSE "quarantinedAt"
                  END,
                  "updatedAt" = CURRENT_TIMESTAMP
              WHERE "id" = ${subscription.id}`.catch(() => {});
          }
        }
      }),
    );

    if (deliveryId) {
      // Partial failure stays FAILED/retryable with delivered device
      // ids recorded, so the outbox retry targets only the rest.
      await prisma.pushDelivery.updateMany({
        where: { id: deliveryId, claimToken: deliveryClaimToken },
        data: {
          status: failed === 0 ? "SENT" : "FAILED",
          failedCount: failed,
          claimToken: null,
          ...(failed === 0 ? { sentAt: new Date() } : {}),
        },
      }).catch(() => {});
    }
    return { configured: true, sent: sentIds.length, failed, removed };
  } catch (error) {
    await releaseClaim();
    if (isMissingMigrationObjectError(error)) {
      return { configured: config.configured, unavailable: true, sent: 0, failed: 0, removed: 0 };
    }
    console.warn("[push] sender unavailable", {
      eventType: input.payload.eventType,
      error: error instanceof Error ? error.name : "unknown",
    });
    return { configured: config.configured, unavailable: true, sent: 0, failed: 1, removed: 0 };
  }
}

export async function deleteAllPushSubscriptions(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.pushSubscription.deleteMany({ where: { userId } });
    await tx.user.update({
      where: { id: userId },
      data: { pushNotif: false },
      select: { id: true },
    });
  });
}

export async function deleteOwnedPushSubscription(
  userId: string,
  endpoint: string,
  options: { strict?: boolean } = {},
): Promise<void> {
  try {
    await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  } catch (error) {
    if (options.strict) throw error;
    if (!isMissingMigrationObjectError(error)) {
      console.warn("[push] device subscription cleanup failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
}

/**
 * Record one challenge guess OUTSIDE any transaction that can roll
 * back. The attempt increment commits immediately, so wrong codes
 * always count toward the cap even though the move itself is refused.
 * Returns true only when the code matches; consumption still happens
 * atomically inside the move transaction.
 */
async function recordPushChallengeAttempt(input: {
  userId: string;
  endpoint: string;
  challengeId?: string;
  challengeCode?: string;
}): Promise<boolean> {
  if (!input.challengeId || !input.challengeCode) return false;
  if (!/^\d{6}$/.test(input.challengeCode)) return false;
  const counted = await prisma.pushReassignmentChallenge.updateMany({
    where: {
      id: input.challengeId,
      userId: input.userId,
      endpointHash: sha256Hex(input.endpoint),
      consumedAt: null,
      expiresAt: { gt: new Date() },
      attempts: { lt: 5 },
    },
    data: { attempts: { increment: 1 } },
  });
  if (counted.count !== 1) return false;
  const challenge = await prisma.pushReassignmentChallenge.findFirst({
    where: { id: input.challengeId, userId: input.userId },
    select: { id: true, codeHash: true },
  });
  if (!challenge) return false;
  const expected = hashToken(
    `push-challenge:${challenge.id}:${input.challengeCode}`,
  );
  return timingSafeEqualHex(challenge.codeHash, expected);
}

type TxClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function consumePushChallenge(
  tx: TxClient,
  input: { userId: string; endpoint: string; challengeId?: string },
): Promise<boolean> {
  if (!input.challengeId) return false;
  const consumed = await tx.pushReassignmentChallenge.updateMany({
    where: {
      id: input.challengeId,
      userId: input.userId,
      endpointHash: sha256Hex(input.endpoint),
      consumedAt: null,
      expiresAt: { gt: new Date() },
      attempts: { lte: 5 },
    },
    data: { consumedAt: new Date() },
  });
  return consumed.count === 1;
}

/**
 * Save a subscription with ownership rules:
 * - Same user: update in place (sync / rotation).
 * - Other user: device-possession proof is always required — a code
 *   pushed to the TARGET endpoint and entered by whoever holds that
 *   device. Explicit enable, knowing the endpoint, or owning a
 *   different (old) endpoint is never proof, including on rotation.
 * - Per-user device cap enforced inside the transaction; rotating an
 *   owned old endpoint frees its slot only after any required proof.
 */
export async function upsertPushSubscription(input: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  expirationTime: number | null;
  deviceLabel?: string;
  userAgent?: string;
  enablePreference?: boolean;
  proofOldEndpoint?: string;
  challengeId?: string;
  challengeCode?: string;
}): Promise<{ id: string }> {
  // Pre-check so a wrong code is recorded persistently before the
  // move transaction (which would roll the increment back).
  const preExisting = await prisma.pushSubscription.findUnique({
    where: { endpoint: input.endpoint },
    select: { userId: true },
  });
  let challengeProven = false;
  if (preExisting && preExisting.userId !== input.userId) {
    challengeProven = await recordPushChallengeAttempt(input);
    if (!challengeProven) throw new PushOwnershipError();
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${input.userId} FOR UPDATE`;
    const existing = await tx.pushSubscription.findUnique({
      where: { endpoint: input.endpoint },
      select: { id: true, userId: true },
    });
    let oldOwned = false;
    if (input.proofOldEndpoint && input.proofOldEndpoint !== input.endpoint) {
      const old = await tx.pushSubscription.findUnique({
        where: { endpoint: input.proofOldEndpoint },
        select: { userId: true },
      });
      oldOwned = old?.userId === input.userId;
      if (old && old.userId !== input.userId) throw new PushOwnershipError();
    }
    if (existing && existing.userId !== input.userId) {
      if (!challengeProven) throw new PushOwnershipError();
      const consumed = await consumePushChallenge(tx, input);
      if (!consumed) throw new PushOwnershipError();
      await tx.pushSubscription.delete({ where: { id: existing.id } });
    }
    if (input.proofOldEndpoint && oldOwned) {
      await tx.pushSubscription.deleteMany({
        where: { userId: input.userId, endpoint: input.proofOldEndpoint },
      });
    }
    if (!existing || existing.userId !== input.userId) {
      const count = await tx.pushSubscription.count({
        where: { userId: input.userId },
      });
      if (count >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) throw new PushCapError();
    }
    const data = {
      p256dh: input.p256dh,
      auth: input.auth,
      expirationTime: input.expirationTime
        ? new Date(input.expirationTime)
        : null,
      deviceLabel: input.deviceLabel,
      userAgent: input.userAgent,
      lastSeenAt: new Date(),
      failureCount: 0,
      lastFailureAt: null,
      quarantinedAt: null,
    };
    const subscription =
      existing && existing.userId === input.userId
        ? await tx.pushSubscription.update({
            where: { id: existing.id },
            data,
            select: { id: true },
          })
        : await tx.pushSubscription.create({
            data: { userId: input.userId, endpoint: input.endpoint, ...data },
            select: { id: true },
          });
    if (input.enablePreference) {
      await tx.user.update({
        where: { id: input.userId },
        data: { pushNotif: true },
        select: { id: true },
      });
    }
    return subscription;
  });
}

export const PUSH_CHALLENGE_MAX_ACTIVE_PER_ENDPOINT = 3;

/**
 * Start a device-possession challenge: push a short code to the
 * subscription currently registered (to another account) and return
 * only the challenge id. Creation is capped per endpoint (across all
 * requesting accounts) with a cooldown, so knowing an endpoint
 * cannot be used to spam its device with codes.
 */
export async function startPushReassignmentChallenge(input: {
  userId: string;
  endpoint: string;
}): Promise<{ challengeId: string } | null> {
  const config = getPushConfig();
  if (!config.configured || !config.publicKey) return null;
  const endpointHash = sha256Hex(input.endpoint);
  const cooldown = await consumeRateLimit({
    action: "push-challenge-endpoint-cooldown",
    identifiers: [`endpoint:${endpointHash}`],
    limit: 1,
    windowSeconds: 60,
  });
  if (!cooldown.allowed) return null;
  const hourly = await consumeRateLimit({
    action: "push-challenge-endpoint",
    identifiers: [`endpoint:${endpointHash}`, `user-endpoint:${input.userId}:${endpointHash}`],
    limit: PUSH_CHALLENGE_MAX_ACTIVE_PER_ENDPOINT,
    windowSeconds: 60 * 60,
  });
  if (!hourly.allowed) return null;
  const existing = await prisma.pushSubscription.findUnique({
    where: { endpoint: input.endpoint },
    select: {
      id: true, userId: true, endpoint: true, p256dh: true, auth: true,
      expirationTime: true,
    },
  });
  if (!existing || existing.userId === input.userId) return null;
  if (
    !isAllowedPushEndpoint(existing.endpoint) ||
    !isValidP256PublicKey(existing.p256dh)
  ) {
    return null;
  }
  // Cap live challenges per endpoint across accounts and retire this
  // user's earlier challenge for the same endpoint.
  await prisma.pushReassignmentChallenge.deleteMany({
    where: { endpointHash, expiresAt: { lte: new Date() } },
  }).catch(() => {});
  const active = await prisma.pushReassignmentChallenge.count({
    where: { endpointHash, consumedAt: null, expiresAt: { gt: new Date() } },
  });
  if (active >= PUSH_CHALLENGE_MAX_ACTIVE_PER_ENDPOINT) return null;
  await prisma.pushReassignmentChallenge.updateMany({
    where: {
      userId: input.userId, endpointHash, consumedAt: null,
      expiresAt: { gt: new Date() },
    },
    data: { expiresAt: new Date() },
  }).catch(() => {});
  const code = String(crypto.randomInt(100000, 1000000));
  const challengeId = crypto.randomUUID();
  const challenge = await prisma.pushReassignmentChallenge.create({
    data: {
      id: challengeId,
      userId: input.userId,
      endpointHash,
      codeHash: hashToken(`push-challenge:${challengeId}:${code}`),
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
    select: { id: true },
  });
  setVapidDetails(
    process.env.VAPID_SUBJECT!.trim(),
    config.publicKey,
    process.env.VAPID_PRIVATE_KEY!.trim(),
  );
  try {
    await sendNotification(
      {
        endpoint: existing.endpoint,
        expirationTime: existing.expirationTime?.getTime() ?? null,
        keys: { p256dh: existing.p256dh, auth: existing.auth },
      },
      JSON.stringify({
        title: "Confirm this device",
        body: `Enter code ${code} in TheoGrader to move notifications on this device to your account. Ignore this if it was not you.`,
        url: "/dashboard/settings",
        tag: "push-challenge",
        eventType: "test",
      }),
      { TTL: 600, urgency: "high", topic: "push-challenge", timeout: PUSH_SEND_TIMEOUT_MS },
    );
  } catch {
    await prisma.pushReassignmentChallenge.delete({
      where: { id: challenge.id },
    }).catch(() => {});
    return null;
  }
  return { challengeId: challenge.id };
}
