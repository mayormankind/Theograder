import { sendNotification, setVapidDetails } from "web-push";
import { prisma } from "@/lib/prisma";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import {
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
      isValidVapidSubject(subject),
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
  // Release the dedupe claim so a later retry can actually send when
  // push was unavailable / off / had no device / failed everywhere.
  const releaseClaim = async () => {
    if (!deliveryId) return;
    await prisma.pushDelivery.delete({ where: { id: deliveryId } }).catch(() => {});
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
        if (code === "P2002") {
          return {
            configured: config.configured,
            deduped: true,
            coolingDown: input.payload.eventType === "grading_failed",
            sent: 0, failed: 0, removed: 0,
          };
        }
        throw error;
      }
    }

    if (input.claimOnly) {
      if (deliveryId) {
        await prisma.pushDelivery.update({
          where: { id: deliveryId },
          data: { status: "CLAIMED_NO_PUSH" },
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
    const live = subscriptions.filter(
      (sub) => !sub.expirationTime || sub.expirationTime.getTime() > Date.now(),
    );
    const expired = subscriptions.filter(
      (sub) => sub.expirationTime && sub.expirationTime.getTime() <= Date.now(),
    );
    if (expired.length > 0) {
      await prisma.pushSubscription.deleteMany({
        where: { id: { in: expired.map((sub) => sub.id) } },
      }).catch(() => {});
    }
    if (live.length === 0) {
      await releaseClaim();
      return { configured: true, sent: 0, failed: 0, removed: expired.length };
    }

    setVapidDetails(
      process.env.VAPID_SUBJECT!.trim(),
      config.publicKey,
      process.env.VAPID_PRIVATE_KEY!.trim(),
    );

    let sent = 0;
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
          sent += 1;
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

    if (sent === 0) {
      await releaseClaim();
    } else if (deliveryId) {
      await prisma.pushDelivery.update({
        where: { id: deliveryId },
        data: { status: "SENT", sentCount: sent, failedCount: failed, sentAt: new Date() },
      }).catch(() => {});
    }
    return { configured: true, sent, failed, removed };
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
): Promise<void> {
  try {
    await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  } catch (error) {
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
}): Promise<{ id: string }> {
  return prisma.$transaction(async (tx) => {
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
      if (!input.enablePreference && !proofOwned) throw new PushOwnershipError();
      await tx.pushSubscription.delete({ where: { id: existing.id } });
    }
    if (!existing || existing.userId !== input.userId) {
      const count = await tx.pushSubscription.count({ where: { userId: input.userId } });
      if (count >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) throw new PushCapError();
    }
    if (input.proofOldEndpoint && proofOwned) {
      await tx.pushSubscription.deleteMany({
        where: { userId: input.userId, endpoint: input.proofOldEndpoint },
      });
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
