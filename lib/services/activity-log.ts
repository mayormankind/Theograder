import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hashRateLimitKey } from "@/lib/auth-tokens";
import { clientIp, deviceLabelFromUserAgent } from "@/lib/request-security";

export type ActivityAction =
  | "USER_LOGIN"
  | "USER_LOGOUT"
  | "USER_SIGNUP"
  | "PASSWORD_RESET_REQUESTED"
  | "PASSWORD_RESET"
  | "EXAM_CREATED"
  | "EXAM_UPDATED"
  | "EXAM_DELETED"
  | "RUBRIC_CREATED"
  | "RUBRIC_EXTRACTED"
  | "SCRIPT_UPLOADED"
  | "GRADING_STARTED"
  | "GRADING_COMPLETED"
  | "RESULT_OVERRIDDEN"
  | "SETTINGS_UPDATED"
  | string;

interface LogActivityOptions {
  userId?: string;
  action: ActivityAction;
  resource?: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

const SENSITIVE_KEY =
  /password|token|secret|otp|cookie|endpoint|p256dh|auth|email|matric|student|filename|originalname|answer|extracted/i;

/** Strip sensitive values and bound sizes before anything is stored. */
export function sanitizeActivityMetadata(
  metadata: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!metadata) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(metadata).slice(0, 30)) {
    if (SENSITIVE_KEY.test(key)) continue;
    if (typeof value === "string") out[key] = value.slice(0, 500);
    else if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      out[key] = value;
    } else if (Array.isArray(value)) {
      out[key] = value
        .slice(0, 20)
        .map((entry) =>
          typeof entry === "string" ? entry.slice(0, 200) : entry,
        )
        .filter(
          (entry) =>
            typeof entry === "string" ||
            typeof entry === "number" ||
            typeof entry === "boolean",
        );
    }
    // Nested objects are dropped: audit metadata is flat by design.
  }
  return out;
}

export async function logActivity(opts: LogActivityOptions): Promise<void> {
  try {
    const metadata = sanitizeActivityMetadata(opts.metadata);
    await prisma.activityLog.create({
      data: {
        userId: opts.userId ?? null,
        action: opts.action.slice(0, 64),
        resource: opts.resource?.slice(0, 64) ?? null,
        resourceId: opts.resourceId?.slice(0, 128) ?? null,
        metadata:
          metadata !== undefined
            ? (metadata as Prisma.InputJsonValue)
            : Prisma.DbNull,
        // Store an HMAC of the IP, never the raw address, and only a
        // coarse device label instead of the full user-agent string.
        ipAddress: opts.ipAddress
          ? hashRateLimitKey("activity-ip", opts.ipAddress)
          : null,
        userAgent: opts.userAgent
          ? deviceLabelFromUserAgent(opts.userAgent)
          : null,
      },
    });
  } catch (err) {
    console.warn("[activity] log failed", {
      error: err instanceof Error ? err.name : "unknown",
    });
  }
}

export function getClientMeta(request: Request): {
  ipAddress: string | undefined;
  userAgent: string | undefined;
} {
  const headers = request instanceof Request ? request.headers : new Headers();
  return {
    ipAddress: clientIp(request as never),
    userAgent: headers.get("user-agent")?.slice(0, 240) ?? undefined,
  };
}
