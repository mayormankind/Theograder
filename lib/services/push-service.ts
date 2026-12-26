import { sendNotification, setVapidDetails } from "web-push";
import { prisma } from "@/lib/prisma";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import crypto from "crypto";
import { vapidPairMatches } from "@/lib/vapid";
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
  let alreadySentIds: string[] = [];
  // Release the dedupe claim so a later retry can actually send when
  // push was unavailable / off / had no device / failed everywhere.
  const releaseClaim = async () => {
    if (!deliveryId) return;
    // FAILED (not deleted): the outbox retry reclaims this row, and
    // the ledger keeps an honest record of the attempt.
    await prisma.pushDelivery.update({
      where: { id: deliveryId },
      data: { status: "FAILED" },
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
          select: { id: true, status: true, updatedAt: true, sentSubscriptionIds: true },
        });
        if (!existing || existing.status === "SENT" || existing.status === "SKIPPED") {
          return {
            configured: config.configured,
            deduped: true,
            coolingDown: input.payload.eventType === "grading_failed",
            sent: 0, failed: 0, removed: 0,
          };
        }
        const reclaimable =
          existing.status === "FAILED" ||
          (existing.status === "CLAIMED" && existing.updatedAt < staleBefore) ||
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
          data: { status: "CLAIMED" },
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
        await prisma.pushDelivery.update({
          where: { id: deliveryId },
          data: { status: "SKIPPED" },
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
        await prisma.pushDelivery.update({
          where: { id: deliveryId },
          data: { status: "SENT", sentCount: alreadySentIds.length, sentAt: new Date() },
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
            },
          );
          sentIds.push(subscription.id);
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
            const nextFailures = subscription.failureCount + 1;
            await prisma.pushSubscription.update({
              where: { id: subscription.id },
              data: {
                failureCount: nextFailures,
                lastFailureAt: new Date(),
                ...(nextFailures >= QUARANTINE_FAILURE_THRESHOLD
                  ? { quarantinedAt: new Date() }
                  : {}),
              },
            }).catch(() => {});
          }
        }
      }),
    );

    if (deliveryId) {
      // Partial failure stays FAILED/retryable with delivered device
      // ids recorded, so the outbox retry targets only the rest.
      await prisma.pushDelivery.update({
        where: { id: deliveryId },
        data: {
          status: failed === 0 ? "SENT" : "FAILED",
          sentSubscriptionIds: sentIds,
          sentCount: sentIds.length,
          failedCount: failed,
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
 * Save a subscription with ownership rules:
 * - Same user: update in place (sync / rotation).
 * - Other user + explicit enable (or proof via an owned old endpoint):
 *   delete the old row and create a fresh one for this user.
 * - Other user without explicit enablement: refuse, never reassign.
 * - Per-user device cap enforced inside the transaction.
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
  return prisma.$transaction(async (tx) => {
    // Serialise per-user subscription writes so the device cap is
    // atomic under parallel enables.
    await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${input.userId} FOR UPDATE`;
    const existing = await tx.pushSubscription.findUnique({
      where: { endpoint: input.endpoint },
      select: { id: true, userId: true },
    });
    let proofOwned = false;
    if (input.proofOldEndpoint && input.proofOldEndpoint !== input.endpoint) {
      const old = await tx.pushSubscription.findUnique({
        where: { endpoint: input.proofOldEndpoint },
        select: { userId: true },
      });
      proofOwned = old?.userId === input.userId;
      if (old && old.userId !== input.userId) throw new PushOwnershipError();
    }
    if (existing && existing.userId !== input.userId) {
      // Moving another account's device requires device-possession
      // proof: a code pushed to the existing subscription and entered
      // by whoever holds the device. Explicit enable alone, or merely
      // knowing the endpoint, is never enough.
      if (!proofOwned) {
        const proven = await consumePushChallenge(tx, {
          userId: input.userId,
          endpoint: input.endpoint,
          challengeId: input.challengeId,
          challengeCode: input.challengeCode,
        });
        if (!proven) throw new PushOwnershipError();
      }
      await tx.pushSubscription.delete({ where: { id: existing.id } });
    }
    // Rotation at the cap: removing the proven old device first frees
    // its slot, so an existing device can always rotate.
    if (input.proofOldEndpoint && proofOwned) {
      await tx.pushSubscription.deleteMany({
        where: { userId: input.userId, endpoint: input.proofOldEndpoint },
      });
    }
    if (!existing || existing.userId !== input.userId) {
      const count = await tx.pushSubscription.count({ where: { userId: input.userId } });
      if (count >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) throw new PushCapError();
    }
    const data = {
      p256dh: input.p256dh,
      auth: input.auth,
      expirationTime: input.expirationTime ? new Date(input.expirationTime) : null,
      deviceLabel: input.deviceLabel,
      userAgent: input.userAgent,
      lastSeenAt: new Date(),
      failureCount: 0,
      lastFailureAt: null,
      quarantinedAt: null,
    };
    const subscription = existing && existing.userId === input.userId
      ? await tx.pushSubscription.update({
          where: { id: existing.id }, data, select: { id: true },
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


type TxClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function consumePushChallenge(
  tx: TxClient,
  input: {
    userId: string;
    endpoint: string;
    challengeId?: string;
    challengeCode?: string;
  },
): Promise<boolean> {
  if (!input.challengeId || !input.challengeCode) return false;
  const challenge = await tx.pushReassignmentChallenge.findFirst({
    where: {
      id: input.challengeId,
      userId: input.userId,
      endpointHash: sha256Hex(input.endpoint),
      consumedAt: null,
      expiresAt: { gt: new Date() },
      attempts: { lt: 5 },
    },
    select: { id: true, codeHash: true },
  });
  if (!challenge) return false;
  const expected = hashToken(`push-challenge:${challenge.id}:${input.challengeCode}`);
  if (!timingSafeEqualHex(challenge.codeHash, expected)) {
    await tx.pushReassignmentChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { attempts: { increment: 1 } },
    });
    return false;
  }
  const consumed = await tx.pushReassignmentChallenge.updateMany({
    where: { id: challenge.id, consumedAt: null, attempts: { lt: 5 } },
    data: { consumedAt: new Date() },
  });
  return consumed.count === 1;
}

/**
 * Start a device-possession challenge: push a short code to the
 * subscription currently registered (to another account) and return
 * only the challenge id. The code itself goes to the device, never
 * to the requesting client.
 */
export async function startPushReassignmentChallenge(input: {
  userId: string;
  endpoint: string;
}): Promise<{ challengeId: string } | null> {
  const config = getPushConfig();
  if (!config.configured || !config.publicKey) return null;
  const existing = await prisma.pushSubscription.findUnique({
    where: { endpoint: input.endpoint },
    select: {
      id: true, userId: true, endpoint: true, p256dh: true, auth: true,
      expirationTime: true,
    },
  });
  if (!existing || existing.userId === input.userId) return null;
  if (!isAllowedPushEndpoint(existing.endpoint) || !isValidP256PublicKey(existing.p256dh)) {
    return null;
  }
  const code = String(crypto.randomInt(100000, 1000000));
  const challenge = await prisma.pushReassignmentChallenge.create({
    data: {
      userId: input.userId,
      endpointHash: sha256Hex(input.endpoint),
      codeHash: "",
      expiresAt: new Date(Date.now() + 10 * 60 * 1000),
    },
    select: { id: true },
  });
  await prisma.pushReassignmentChallenge.update({
    where: { id: challenge.id },
    data: { codeHash: hashToken(`push-challenge:${challenge.id}:${code}`) },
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
      { TTL: 600, urgency: "high", topic: "push-challenge" },
    );
  } catch {
    await prisma.pushReassignmentChallenge.delete({
      where: { id: challenge.id },
    }).catch(() => {});
    return null;
  }
  return { challengeId: challenge.id };
}
