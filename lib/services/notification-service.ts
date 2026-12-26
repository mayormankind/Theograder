import { prisma } from '@/lib/prisma';
import { emailService } from '@/lib/services/email-service';
import { NotificationType } from '@prisma/client';
import { isMissingMigrationObjectError } from '@/lib/migration-compat';
import { buildPushPayload, type PushEventType } from '@/lib/push-policy';
import { sendPushToUser } from '@/lib/services/push-service';
import { escapeHtml } from '@/lib/security-text';

export interface CreateNotificationParams {
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  metadata?: Record<string, unknown>;
  /**
   * Dedupe key: when set (or present as metadata.scriptId), a notification
   * of the same type for the same script updates the existing row instead of
   * inserting a duplicate (e.g. re-grading must not re-fire SCRIPT_FLAGGED).
   */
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
  if (!metadata || typeof metadata !== 'object') return undefined;
  const scriptId = (metadata as Record<string, unknown>).scriptId;
  return typeof scriptId === 'string' && scriptId.length > 0 ? scriptId : undefined;
}

function parseStoredMetadata(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object') return raw as Record<string, unknown>;
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

class NotificationService {
  /**
   * Primary interface to dispatch a notification. Checks database preferences
   * to decide whether to send an email, save an in-app database record, or both.
   */
  async notify(params: CreateNotificationParams): Promise<{ inAppSaved: boolean; emailSent: boolean; pushSent: number }> {
    const { userId, type, title, message, link, metadata } = params;
    let inAppSaved = false;
    let emailSent = false;
    let pushSent = 0;

    try {
      // 1. Fetch user notifications configuration
      let user;
      try {
        user = await prisma.user.findUnique({
          where: { id: userId },
          select: { email: true, name: true, emailNotif: true, systemNotif: true, pushNotif: true }
        });
      } catch (error) {
        if (!isMissingMigrationObjectError(error)) throw error;
        const fallback = await prisma.user.findUnique({
          where: { id: userId },
          select: { email: true, name: true, emailNotif: true, systemNotif: true }
        });
        user = fallback ? { ...fallback, pushNotif: false } : null;
      }

      if (!user) {
        console.error('[NotificationService] User not found.');
        return { inAppSaved, emailSent, pushSent };
      }

      // Dedupe key: prefer the explicit scriptId, fall back to metadata.scriptId
      // (existing callers such as the script grading flow pass it in metadata).
      const dedupeScriptId = params.scriptId ?? metadataScriptId(metadata);
      const storedMetadata = {
        ...(metadata ?? {}),
        ...(dedupeScriptId ? { scriptId: dedupeScriptId } : {}),
        ...(params.dedupeKey ? { dedupeKey: params.dedupeKey } : {}),
      };

      // Claim the durable dedupe key before any channel fires. This makes
      // a retried batch summary or a cooled-down failure safe across
      // in-app, email and push together.
      if (params.dedupeKey && params.push) {
        const claim = await sendPushToUser({
          userId,
          payload: buildPushPayload(params.push),
          dedupeKey: params.dedupeKey,
          scriptId: params.scriptId,
          examId: params.examId,
          batchId: params.batchId,
          claimOnly: !(params.channels?.push && user.pushNotif),
        });
        pushSent = claim.sent;
        if (claim.deduped || claim.coolingDown) {
          return { inAppSaved, emailSent, pushSent };
        }
      }

      // 2. If system (In-App) notifications are enabled, create database log
      if (user.systemNotif && params.channels?.inApp !== false) {
        if (dedupeScriptId) {
          // Upsert by (scriptId, type): re-grading the same script refreshes
          // the existing notification instead of inserting a duplicate row.
          const existing = await prisma.notification.findMany({
            where: { userId, type },
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: { id: true, metadata: true },
          });
          const duplicate = existing.find(
            (n) => metadataScriptId(parseStoredMetadata(n.metadata)) === dedupeScriptId
          );

          if (duplicate) {
            await prisma.notification.update({
              where: { id: duplicate.id },
              data: {
                title,
                message,
                link,
                metadata: JSON.stringify(storedMetadata),
                read: false,
              },
            });
            inAppSaved = true;
          }
        }

        if (!inAppSaved) {
          await prisma.notification.create({
            data: {
              userId,
              type,
              title,
              message,
              link,
              metadata: Object.keys(storedMetadata).length > 0
                ? JSON.stringify(storedMetadata)
                : undefined,
            },
          });
          inAppSaved = true;
        }
      }

      // 3. If email notifications are enabled, dispatch relevant email templates
      if (user.emailNotif && params.channels?.email !== false) {
        emailSent = await this.dispatchEmail(user.email, user.name, type, title, message, metadata);
      }

      if (!params.dedupeKey && params.channels?.push && params.push && user.pushNotif) {
        const result = await sendPushToUser({
          userId,
          payload: buildPushPayload(params.push),
          scriptId: params.scriptId,
          examId: params.examId,
          batchId: params.batchId,
        });
        pushSent = result.sent;
      }
    } catch (error) {
      console.error('[NotificationService] Error executing dispatch:', {
        error: error instanceof Error ? error.name : 'unknown',
      });
    }

    return { inAppSaved, emailSent, pushSent };
  }

  /**
   * Internal router to format emails based on notification type.
   */
  private async dispatchEmail(
    email: string,
    name: string,
    type: NotificationType,
    title: string,
    message: string,
    metadata?: Record<string, unknown>
  ): Promise<boolean> {
    try {
      switch (type) {
        case NotificationType.GRADING_COMPLETE:
          if (metadata?.examId) {
            const flagged = (metadata.flagged as { studentId: string; reason: string; scriptId?: string }[]) ?? [];
            return await emailService.sendGradingCompleteEmail(email, name, {
              examTitle: String(metadata.examTitle ?? 'Exam'),
              examId: String(metadata.examId),
              total: Number(metadata.total ?? 0),
              successful: Number(metadata.successful ?? 0),
              failed: Number(metadata.failed ?? 0),
              flagged,
              firstScriptId: flagged[0]?.scriptId,
            });
          }
          break;

        // Fallback email dispatch for general/system alerts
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
                <p style="font-size:14px;color:#334155;line-height:1.5;font-weight:bold;">${title}</p>
                <p style="font-size:14px;color:#475569;line-height:1.5;background:white;padding:16px;border-radius:8px;border:1px solid #e2e8f0;">
                  ${escapeHtml(message)}
                </p>
                <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
                <p style="font-size:12px;color:#94a3b8;text-align:center;margin:0;">
                  You received this email because notification preferences are active in your settings page.
                </p>
              </div>
            `
          });
      }
    } catch (err) {
      console.error('[NotificationService] Email dispatch failed', { error: err instanceof Error ? err.name : 'unknown' });
    }
    return false;
  }
}

export const notificationService = new NotificationService();
