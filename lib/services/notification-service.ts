import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { emailService } from "@/lib/services/email-service";
import { NotificationType, type Prisma } from "@prisma/client";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import { buildPushPayload, type PushEventType } from "@/lib/push-policy";
import { sendPushToUser } from "@/lib/services/push-service";
import { escapeHtml } from "@/lib/security-text";
import {
  CHANNEL_FIELDS,
  CLAIM_STALE_MS,
  MAX_CHANNEL_ATTEMPTS,
  retryDelayMs,
  statusAfterFailure,
  type OutboxChannel,
} from "@/lib/outbox-policy";

export interface CreateNotificationParams {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  metadata?: Record<string, unknown>;
  scriptId?: string;
  examId?: string;
  batchId?: string;
  dedupeKey?: string;
  channels?: { inApp?: boolean; email?: boolean; push?: boolean };
  push?: {
    eventType: PushEventType;
    title: string;
    body: string;
    url: string;
    tag: string;
  };
}

function metadataScriptId(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== "object") return undefined;
  const scriptId = (metadata as Record<string, unknown>).scriptId;
  return typeof scriptId === "string" && scriptId.length > 0 ? scriptId : undefined;
}

function parseStoredMetadata(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

function outboxData(params: CreateNotificationParams, dedupeKey: string) {
  const dedupeScriptId = params.scriptId ?? metadataScriptId(params.metadata);
  return {
    userId: params.userId,
    dedupeKey,
    type: params.type,
    title: params.title,
    message: params.message,
    link: params.link,
    metadata: {
      ...(params.metadata ?? {}),
      ...(dedupeScriptId ? { scriptId: dedupeScriptId } : {}),
      dedupeKey,
    } as Prisma.InputJsonValue,
    pushPayload: params.push
      ? (buildPushPayload(params.push) as unknown as Prisma.InputJsonValue)
      : undefined,
    scriptId: dedupeScriptId,
    examId: params.examId,
    batchId: params.batchId,
    inAppStatus: params.channels?.inApp === false ? "SKIPPED" : "PENDING",
    emailStatus: params.channels?.email === false ? "SKIPPED" : "PENDING",
    pushStatus:
      params.channels?.push === false || !params.push ? "SKIPPED" : "PENDING",
  };
}

/**
 * Enqueue inside the caller's transaction (batch close): the batch
 * state flip and the notification claim commit together, so a crash
 * can neither close a batch without its summary nor duplicate it.
 */
export async function enqueueNotification(
  tx: Prisma.TransactionClient,
  params: CreateNotificationParams & { dedupeKey: string },
): Promise<string> {
  const row = await tx.notificationOutbox.upsert({
    where: { userId_dedupeKey: { userId: params.userId, dedupeKey: params.dedupeKey } },
    create: outboxData(params, params.dedupeKey),
    update: {},
    select: { id: true },
  });
  return row.id;
}

class NotificationService {
  async notify(
    params: CreateNotificationParams,
  ): Promise<{ inAppSaved: boolean; emailSent: boolean; pushSent: number }> {
    const dedupeKey = params.dedupeKey ?? `event:${crypto.randomUUID()}`;
    try {
      const row = await prisma.notificationOutbox.upsert({
        where: { userId_dedupeKey: { userId: params.userId, dedupeKey } },
        create: outboxData(params, dedupeKey),
        update: {},
        select: { id: true },
      });
      return await this.dispatchOutbox(row.id);
    } catch (error) {
      if (isMissingMigrationObjectError(error)) {
        // Pre-migration fallback: direct dispatch preserves today's
        // behaviour until the outbox table exists. Batch summaries do
        // not use this path; their close transaction fails closed.
        console.warn("[NotificationService] outbox unavailable, direct dispatch");
        return this.directDispatch(params, dedupeKey);
      }
      console.error("[NotificationService] enqueue failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
      return { inAppSaved: false, emailSent: false, pushSent: 0 };
    }
  }

  async dispatchByDedupe(
    userId: string,
    dedupeKey: string,
  ): Promise<{ inAppSaved: boolean; emailSent: boolean; pushSent: number }> {
    const row = await prisma.notificationOutbox.findUnique({
      where: { userId_dedupeKey: { userId, dedupeKey } },
      select: { id: true },
    });
    if (!row) return { inAppSaved: false, emailSent: false, pushSent: 0 };
    return this.dispatchOutbox(row.id);
  }

  /**
   * Dispatch every claimable channel of one outbox row. Each channel
   * is claimed atomically with its own token (stale claims
   * recoverable) and marked SENT/SKIPPED/FAILED independently.
   * Email/push delivery is at-least-once: a crash after SMTP/push
   * acceptance but before the SENT write can duplicate on retry.
   */
  async dispatchOutbox(
    outboxId: string,
  ): Promise<{ inAppSaved: boolean; emailSent: boolean; pushSent: number }> {
    const result = { inAppSaved: false, emailSent: false, pushSent: 0 };
    const row = await prisma.notificationOutbox.findUnique({ where: { id: outboxId } });
    if (!row) return result;
    const user = await prisma.user.findUnique({
      where: { id: row.userId },
      select: { email: true, name: true, emailNotif: true, systemNotif: true, pushNotif: true },
    }).catch(async (error) => {
      if (!isMissingMigrationObjectError(error)) throw error;
      const fallback = await prisma.user.findUnique({
        where: { id: row.userId },
        select: { email: true, name: true, emailNotif: true, systemNotif: true },
      });
      return fallback ? { ...fallback, pushNotif: false } : null;
    });
    if (!user) return result;
    const metadata = parseStoredMetadata(row.metadata) ?? {};

    for (const channel of ["inApp", "email", "push"] as OutboxChannel[]) {
      const claimed = await this.claimChannel(row.id, channel);
      if (!claimed) continue;
      try {
        if (channel === "inApp") {
          if (!user.systemNotif) {
            await this.finishChannel(row.id, channel, claimed.token, "SKIPPED");
            continue;
          }
          await this.saveInApp(row, metadata);
          result.inAppSaved = true;
          await this.finishChannel(row.id, channel, claimed.token, "SENT");
        } else if (channel === "email") {
          if (!user.emailNotif) {
            await this.finishChannel(row.id, channel, claimed.token, "SKIPPED");
            continue;
          }
          const sent = await this.dispatchEmail(
            user.email, user.name, row.type as NotificationType,
            row.title, row.message, metadata,
          );
          if (!sent) throw new Error("EMAIL_FAILED");
          result.emailSent = true;
          await this.finishChannel(row.id, channel, claimed.token, "SENT");
        } else {
          const pushPayload = parseStoredMetadata(row.pushPayload);
          if (!user.pushNotif || !pushPayload) {
            await this.finishChannel(row.id, channel, claimed.token, "SKIPPED");
            continue;
          }
          const pushResult = await sendPushToUser({
            userId: row.userId,
            payload: pushPayload as never,
            dedupeKey: row.dedupeKey,
            scriptId: row.scriptId ?? undefined,
            examId: row.examId ?? undefined,
            batchId: row.batchId ?? undefined,
          });
          result.pushSent = pushResult.sent;
          if (
            (pushResult.sent > 0 && pushResult.failed === 0) ||
            (pushResult.deduped && !pushResult.inProgress)
          ) {
            await this.finishChannel(row.id, channel, claimed.token, "SENT");
          } else {
            // No device / unavailable / in progress: retryable, never
            // silently suppressed.
            throw new Error("PUSH_NOT_DELIVERED");
          }
        }
      } catch (error) {
        await this.failChannel(row.id, channel, claimed, error);
      }
    }
    return result;
  }

  private async claimChannel(
    outboxId: string,
    channel: OutboxChannel,
  ): Promise<{ attempts: number; token: string } | null> {
    const fields = CHANNEL_FIELDS[channel];
    const now = new Date();
    const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS);
    const token = crypto.randomUUID();
    const claimed = await prisma.notificationOutbox.updateMany({
      where: {
        id: outboxId,
        [fields.attempts]: { lt: MAX_CHANNEL_ATTEMPTS },
        OR: [
          {
            [fields.status]: { in: ["PENDING", "FAILED"] },
            OR: [
              { [fields.nextAttemptAt]: null },
              { [fields.nextAttemptAt]: { lte: now } },
            ],
          },
          {
            [fields.status]: "CLAIMED",
            OR: [
              { [fields.claimedAt]: null },
              { [fields.claimedAt]: { lt: staleBefore } },
            ],
          },
        ],
      },
      data: {
        [fields.status]: "CLAIMED",
        [fields.attempts]: { increment: 1 },
        [fields.claimToken]: token,
        [fields.claimedAt]: now,
        [fields.nextAttemptAt]: null,
      },
    });
    if (claimed.count !== 1) return null;
    const row = await prisma.notificationOutbox.findUnique({
      where: { id: outboxId },
      select: { inAppAttempts: true, emailAttempts: true, pushAttempts: true },
    });
    return { attempts: row ? row[fields.attempts] : 1, token };
  }

  private async finishChannel(
    outboxId: string,
    channel: OutboxChannel,
    token: string,
    status: "SENT" | "SKIPPED",
  ): Promise<void> {
    const fields = CHANNEL_FIELDS[channel];
    // Fenced by this channel's claim token: a stale worker whose
    // claim was taken over cannot mark the new attempt sent.
    await prisma.notificationOutbox.updateMany({
      where: {
        id: outboxId,
        [fields.status]: "CLAIMED",
        [fields.claimToken]: token,
      },
      data: {
        [fields.status]: status,
        [fields.claimToken]: null,
        [fields.nextAttemptAt]: null,
        [fields.lastError]: null,
      },
    });
  }

  private async failChannel(
    outboxId: string,
    channel: OutboxChannel,
    claim: { attempts: number; token: string },
    error: unknown,
  ): Promise<void> {
    const fields = CHANNEL_FIELDS[channel];
    const status = statusAfterFailure(claim.attempts);
    await prisma.notificationOutbox.updateMany({
      where: {
        id: outboxId,
        [fields.status]: "CLAIMED",
        [fields.claimToken]: claim.token,
      },
      data: {
        [fields.status]: status,
        [fields.claimToken]: null,
        [fields.nextAttemptAt]:
          status === "FAILED"
            ? new Date(Date.now() + retryDelayMs(claim.attempts))
            : null,
        [fields.lastError]: error instanceof Error ? error.name : "unknown",
      },
    }).catch(() => {});
  }

  /**
   * Opportunistic/periodic sweep: dispatch due or stale-claimed
   * channels. Called rate-limited from GET /api/notifications and by
   * the internal cron endpoint; each row/channel claim is fenced, so
   * overlapping sweeps cannot double-send a channel claim.
   */
  async sweepDueOutbox(
    options: { userId?: string; limit?: number } = {},
  ): Promise<number> {
    const now = new Date();
    const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS);
    const channelDue = (channel: OutboxChannel) => {
      const fields = CHANNEL_FIELDS[channel];
      return {
        OR: [
          {
            [fields.status]: { in: ["PENDING", "FAILED"] },
            [fields.attempts]: { lt: MAX_CHANNEL_ATTEMPTS },
            OR: [
              { [fields.nextAttemptAt]: null },
              { [fields.nextAttemptAt]: { lte: now } },
            ],
          },
          {
            [fields.status]: "CLAIMED",
            [fields.attempts]: { lt: MAX_CHANNEL_ATTEMPTS },
            OR: [
              { [fields.claimedAt]: null },
              { [fields.claimedAt]: { lt: staleBefore } },
            ],
          },
        ],
      };
    };
    const rows = await prisma.notificationOutbox.findMany({
      where: {
        ...(options.userId ? { userId: options.userId } : {}),
        OR: [channelDue("inApp"), channelDue("email"), channelDue("push")],
      },
      select: { id: true },
      take: Math.min(Math.max(options.limit ?? 20, 1), 100),
      orderBy: { createdAt: "asc" },
    }).catch(() => []);
    for (const row of rows) {
      await this.dispatchOutbox(row.id).catch(() => {});
    }
    return rows.length;
  }

  private async saveInApp(
    row: { userId: string; type: string; title: string; message: string; link: string | null; dedupeKey: string; scriptId: string | null },
    metadata: Record<string, unknown>,
  ): Promise<void> {
    const storedMetadata = JSON.stringify(metadata);
    // Re-grading the same script refreshes its flagged notification
    // instead of stacking duplicates.
    if (row.scriptId) {
      const existing = await prisma.notification.findMany({
        where: { userId: row.userId, type: row.type as NotificationType },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: { id: true, metadata: true, dedupeKey: true },
      });
      const duplicate = existing.find(
        (n) =>
          n.dedupeKey !== row.dedupeKey &&
          metadataScriptId(parseStoredMetadata(n.metadata)) === row.scriptId,
      );
      if (duplicate) {
        await prisma.notification.update({
          where: { id: duplicate.id },
          data: {
            title: row.title, message: row.message, link: row.link,
            metadata: storedMetadata, read: false, dedupeKey: row.dedupeKey,
          },
        });
        return;
      }
    }
    await prisma.notification.upsert({
      where: { userId_dedupeKey: { userId: row.userId, dedupeKey: row.dedupeKey } },
      create: {
        userId: row.userId,
        type: row.type as NotificationType,
        title: row.title,
        message: row.message,
        link: row.link,
        metadata: storedMetadata,
        dedupeKey: row.dedupeKey,
      },
      update: {},
    });
  }

  private async directDispatch(
    params: CreateNotificationParams,
    dedupeKey: string,
  ): Promise<{ inAppSaved: boolean; emailSent: boolean; pushSent: number }> {
    const result = { inAppSaved: false, emailSent: false, pushSent: 0 };
    try {
      const user = await prisma.user.findUnique({
        where: { id: params.userId },
        select: { email: true, name: true, emailNotif: true, systemNotif: true },
      });
      if (!user) return result;
      if (user.systemNotif && params.channels?.inApp !== false) {
        await prisma.notification.create({
          data: {
            userId: params.userId, type: params.type, title: params.title,
            message: params.message, link: params.link,
            metadata: JSON.stringify({ ...(params.metadata ?? {}), dedupeKey }),
          },
        });
        result.inAppSaved = true;
      }
      if (user.emailNotif && params.channels?.email !== false) {
        result.emailSent = await this.dispatchEmail(
          user.email, user.name, params.type, params.title, params.message, params.metadata,
        );
      }
    } catch (error) {
      console.error("[NotificationService] direct dispatch failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
    return result;
  }

  private async dispatchEmail(
    email: string,
    name: string,
    type: NotificationType,
    title: string,
    message: string,
    metadata?: Record<string, unknown>,
  ): Promise<boolean> {
    try {
      switch (type) {
        case NotificationType.GRADING_COMPLETE:
          if (metadata?.examId) {
            const flagged = (metadata.flagged as { studentId: string; reason: string; scriptId?: string }[]) ?? [];
            return await emailService.sendGradingCompleteEmail(email, name, {
              examTitle: String(metadata.examTitle ?? "Exam"),
              examId: String(metadata.examId),
              total: Number(metadata.total ?? 0),
              successful: Number(metadata.successful ?? 0),
              failed: Number(metadata.failed ?? 0),
              flagged,
              firstScriptId: flagged[0]?.scriptId,
            });
          }
          break;
        default:
          return await emailService.sendEmail({
            to: email,
            subject: title,
            html: `
              <div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;background:#f8fafc;">
                <div style="background:#0f1f3d;padding:16px 20px;border-radius:8px;color:white;margin-bottom:20px;">
                  <h2 style="margin:0;font-size:18px;">TheoGrader Notification</h2>
                </div>
                <p style="font-size:15px;color:#334155;line-height:1.5;">Hi ${escapeHtml(name)},</p>
                <p style="font-size:14px;color:#334155;line-height:1.5;font-weight:bold;">${escapeHtml(title)}</p>
                <p style="font-size:14px;color:#475569;line-height:1.5;background:white;padding:16px;border-radius:8px;border:1px solid #e2e8f0;">
                  ${escapeHtml(message)}
                </p>
                <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
                <p style="font-size:12px;color:#94a3b8;text-align:center;margin:0;">
                  You received this email because notification preferences are active in your settings page.
                </p>
              </div>
            `,
          });
      }
    } catch (err) {
      console.error("[NotificationService] Email dispatch failed", {
        error: err instanceof Error ? err.name : "unknown",
      });
    }
    return false;
  }
}

export const notificationService = new NotificationService();
