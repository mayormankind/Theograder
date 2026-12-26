import { sendNotification, setVapidDetails } from "web-push";
import { prisma } from "@/lib/prisma";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import {
  isExpiredPushSubscriptionStatus,
  isFailurePushCoolingDown,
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

export function getPushConfig(): {
  configured: boolean;
  publicKey: string | null;
} {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  return {
    configured: Boolean(publicKey && privateKey && subject),
    publicKey,
  };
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
  try {
    if (input.dedupeKey) {
      if (input.payload.eventType === "grading_failed" && input.scriptId) {
        const recent = await prisma.pushDelivery.findFirst({
          where: {
            userId: input.userId,
            scriptId: input.scriptId,
            eventType: "grading_failed",
          },
          orderBy: { createdAt: "desc" },
          select: { createdAt: true },
        });
        if (isFailurePushCoolingDown(recent?.createdAt)) {
          return {
            configured: true,
            coolingDown: true,
            sent: 0,
            failed: 0,
            removed: 0,
          };
        }
      }
      try {
        const delivery = await prisma.pushDelivery.create({
          data: {
            userId: input.userId,
            eventType: input.payload.eventType,
            dedupeKey: input.dedupeKey,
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
          return { configured: true, deduped: true, sent: 0, failed: 0, removed: 0 };
        }
        throw error;
      }
    }

    if (input.claimOnly || !config.configured || !config.publicKey) {
      if (deliveryId) {
        await prisma.pushDelivery
          .update({
            where: { id: deliveryId },
            data: { status: input.claimOnly ? "CLAIMED_NO_PUSH" : "UNAVAILABLE" },
          })
          .catch(() => {});
      }
      return {
        configured: config.configured,
        unavailable: !config.configured,
        sent: 0,
        failed: 0,
        removed: 0,
      };
    }

    const subscriptions = await prisma.pushSubscription.findMany({
      where: {
        userId: input.userId,
        ...(input.onlySubscriptionId ? { id: input.onlySubscriptionId } : {}),
      },
      select: {
        id: true,
        endpoint: true,
        p256dh: true,
        auth: true,
        expirationTime: true,
      },
    });

    if (subscriptions.length === 0) {
      if (deliveryId) {
        await prisma.pushDelivery
          .update({ where: { id: deliveryId }, data: { status: "NO_SUBSCRIPTIONS" } })
          .catch(() => {});
      }
      return { configured: true, sent: 0, failed: 0, removed: 0 };
    }

    setVapidDetails(
      process.env.VAPID_SUBJECT!.trim(),
      config.publicKey,
      process.env.VAPID_PRIVATE_KEY!.trim(),
    );

    let sent = 0;
    let failed = 0;
    let removed = 0;
    const results = await Promise.allSettled(
      subscriptions.map(async (subscription) => {
        try {
          await sendNotification(
            {
              endpoint: subscription.endpoint,
              expirationTime: subscription.expirationTime?.getTime() ?? null,
              keys: { p256dh: subscription.p256dh, auth: subscription.auth },
            },
            JSON.stringify(input.payload),
            {
              TTL: input.ttlSeconds ?? 24 * 60 * 60,
              urgency: "normal",
              topic: input.payload.tag.slice(0, 32),
            },
          );
          sent += 1;
          await prisma.pushSubscription
            .update({
              where: { id: subscription.id },
              data: { lastSuccessAt: new Date(), lastSeenAt: new Date(), failureCount: 0 },
            })
            .catch(() => {});
        } catch (error) {
          failed += 1;
          const status = pushStatusCode(error);
          console.warn("[push] delivery failed", {
            eventType: input.payload.eventType,
            subscriptionId: subscription.id,
            status: status ?? "unknown",
          });
          if (isExpiredPushSubscriptionStatus(status)) {
            removed += 1;
            await prisma.pushSubscription
              .delete({ where: { id: subscription.id } })
              .catch(() => {});
          } else {
            await prisma.pushSubscription
              .update({
                where: { id: subscription.id },
                data: { failureCount: { increment: 1 } },
              })
              .catch(() => {});
          }
        }
      }),
    );
    void results;

    if (deliveryId) {
      await prisma.pushDelivery
        .update({
          where: { id: deliveryId },
          data: {
            status: sent > 0 ? "SENT" : "FAILED",
            sentCount: sent,
            failedCount: failed,
            sentAt: sent > 0 ? new Date() : null,
          },
        })
        .catch(() => {});
    }
    return { configured: true, sent, failed, removed };
  } catch (error) {
    if (isMissingMigrationObjectError(error)) {
      return { configured: true, unavailable: true, sent: 0, failed: 0, removed: 0 };
    }
    console.warn("[push] sender unavailable", {
      eventType: input.payload.eventType,
      error: error instanceof Error ? error.name : "unknown",
    });
    return { configured: true, unavailable: true, sent: 0, failed: 1, removed: 0 };
  }
}

export async function deleteAllPushSubscriptions(userId: string): Promise<void> {
  try {
    await prisma.pushSubscription.deleteMany({ where: { userId } });
    await prisma.user
      .update({ where: { id: userId }, data: { pushNotif: false }, select: { id: true } })
      .catch(() => {});
  } catch (error) {
    if (!isMissingMigrationObjectError(error)) {
      console.warn("[push] subscription cleanup failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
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

export async function upsertPushSubscription(input: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  expirationTime: number | null;
  deviceLabel?: string;
  userAgent?: string;
  enablePreference?: boolean;
}): Promise<{ id: string }> {
  const subscription = await prisma.pushSubscription.upsert({
    where: { endpoint: input.endpoint },
    create: {
      userId: input.userId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      expirationTime: input.expirationTime ? new Date(input.expirationTime) : null,
      deviceLabel: input.deviceLabel,
      userAgent: input.userAgent,
      lastSeenAt: new Date(),
    },
    update: {
      userId: input.userId,
      p256dh: input.p256dh,
      auth: input.auth,
      expirationTime: input.expirationTime ? new Date(input.expirationTime) : null,
      deviceLabel: input.deviceLabel,
      userAgent: input.userAgent,
      lastSeenAt: new Date(),
      failureCount: 0,
    },
    select: { id: true },
  });
  if (input.enablePreference) {
    await prisma.user.update({
      where: { id: input.userId },
      data: { pushNotif: true },
      select: { id: true },
    });
  }
  return subscription;
}
