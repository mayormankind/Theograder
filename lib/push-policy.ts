export type PushEventType =
  | "batch_summary"
  | "script_needs_review"
  | "grading_failed"
  | "test";

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  eventType: PushEventType;
}

export interface ValidatedPushSubscription {
  endpoint: string;
  expirationTime: number | null;
  keys: { p256dh: string; auth: string };
  deviceLabel?: string;
}

const PUSH_HOST_SUFFIXES = [
  ".push.services.mozilla.com",
  ".notify.windows.com",
] as const;

const PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
]);

function isIpLiteral(hostname: string): boolean {
  return (
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) ||
    hostname.includes(":") ||
    /^\[[0-9a-f:]+\]$/i.test(hostname)
  );
}

export function isAllowedPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  const hostname = url.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    isIpLiteral(hostname)
  ) {
    return false;
  }
  return (
    PUSH_HOSTS.has(hostname) ||
    PUSH_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
  );
}

export function base64UrlByteLength(value: unknown): number | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) {
    return null;
  }
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    return atob(padded).length;
  } catch {
    return null;
  }
}

export function validatePushSubscriptionInput(
  input: unknown,
): ValidatedPushSubscription | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const subscription =
    record.subscription && typeof record.subscription === "object"
      ? (record.subscription as Record<string, unknown>)
      : record;
  const keys =
    subscription.keys && typeof subscription.keys === "object"
      ? (subscription.keys as Record<string, unknown>)
      : null;
  if (!isAllowedPushEndpoint(subscription.endpoint) || !keys) return null;
  const p256dhLength = base64UrlByteLength(keys.p256dh);
  const authLength = base64UrlByteLength(keys.auth);
  if (p256dhLength !== 65 || authLength === null || authLength < 12 || authLength > 32) {
    return null;
  }
  const expirationTime =
    typeof subscription.expirationTime === "number" &&
    Number.isFinite(subscription.expirationTime)
      ? subscription.expirationTime
      : null;
  const rawLabel =
    typeof record.deviceLabel === "string" ? record.deviceLabel : undefined;
  return {
    endpoint: subscription.endpoint,
    expirationTime,
    keys: {
      p256dh: keys.p256dh as string,
      auth: keys.auth as string,
    },
    deviceLabel: rawLabel?.trim().slice(0, 80) || undefined,
  };
}

const ALLOWED_PUSH_PATHS = new Set([
  "/dashboard",
  "/dashboard/scripts",
  "/dashboard/results",
  "/dashboard/settings",
]);

export function validatePushDeepLink(value: unknown): string {
  if (typeof value !== "string" || value.length > 300) return "/dashboard";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return "/dashboard";
  }
  let url: URL;
  try {
    url = new URL(value, "https://theograder.invalid");
  } catch {
    return "/dashboard";
  }
  if (url.origin !== "https://theograder.invalid") return "/dashboard";
  if (!ALLOWED_PUSH_PATHS.has(url.pathname)) return "/dashboard";
  const allowedParams = new Set(["scriptId", "examId", "tab"]);
  for (const key of url.searchParams.keys()) {
    if (!allowedParams.has(key)) return url.pathname;
  }
  return `${url.pathname}${url.search}`;
}

export function buildPushPayload(input: {
  eventType: PushEventType;
  title: string;
  body: string;
  url: string;
  tag: string;
}): PushPayload {
  return {
    eventType: input.eventType,
    title: input.title.slice(0, 80),
    body: input.body.slice(0, 180),
    url: validatePushDeepLink(input.url),
    tag: input.tag.replace(/[^A-Za-z0-9:_-]/g, "-").slice(0, 120),
  };
}

export function batchSummaryDedupeKey(batchId: string): string {
  return `batch:${batchId}:summary`;
}

export function scriptReviewDedupeKey(scriptId: string, resultId: string): string {
  return `script:${scriptId}:result:${resultId}:needs-review`;
}

export function gradingFailureDedupeKey(scriptId: string, attemptId: string): string {
  return `script:${scriptId}:attempt:${attemptId}:failed`;
}

export function shouldPushSingleGrade(input: {
  batchId?: string | null;
  needsReview: boolean;
  lowConfidence: boolean;
  matricNeedsReview: boolean;
}): boolean {
  if (input.batchId) return false;
  return input.needsReview || input.lowConfidence || input.matricNeedsReview;
}

export function isExpiredPushSubscriptionStatus(status: number | undefined): boolean {
  return status === 404 || status === 410;
}

export interface BatchAttemptOutcome {
  status: string;
  needsReview: boolean;
}

export function summarizeBatchAttempts(
  total: number,
  attempts: BatchAttemptOutcome[],
): { total: number; successful: number; failed: number; needsReview: number } {
  const successful = attempts.filter((attempt) => attempt.status === "SUCCESS").length;
  const needsReview = attempts.filter(
    (attempt) => attempt.status === "SUCCESS" && attempt.needsReview,
  ).length;
  return {
    total,
    successful,
    failed: Math.max(0, total - successful),
    needsReview,
  };
}

export function isFailurePushCoolingDown(
  lastFailurePushAt: Date | null | undefined,
  now = Date.now(),
  cooldownMs = 15 * 60 * 1000,
): boolean {
  return Boolean(lastFailurePushAt && now - lastFailurePushAt.getTime() < cooldownMs);
}
