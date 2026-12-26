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
  if (url.port && url.port !== "443") return false;
  if (url.pathname.length < 2 || url.pathname.includes("..")) return false;
  const hostname = url.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    isIpLiteral(hostname)
  ) {
    return false;
  }
  const knownHost =
    PUSH_HOSTS.has(hostname) ||
    PUSH_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
  if (!knownHost) return false;
  // Provider path shapes, so an allowlisted host cannot be used as a
  // generic HTTPS request target.
  if (hostname === "fcm.googleapis.com" || hostname === "android.googleapis.com") {
    return url.pathname.startsWith("/fcm/send/");
  }
  if (hostname.endsWith("push.services.mozilla.com")) {
    return url.pathname.startsWith("/wpush/");
  }
  if (hostname.endsWith(".notify.windows.com")) {
    return url.pathname.length > 8;
  }
  if (hostname === "web.push.apple.com") {
    return url.pathname.length > 8;
  }
  return false;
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


function base64UrlBytes(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return null;
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const binary = atob(padded);
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}

const P256_P = BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff");
const P256_B = BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b");

function bytesToBigInt(bytes: Uint8Array): bigint {
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value;
}

/** Uncompressed P-256 point on the curve (not just 65 random bytes). */
export function isValidP256PublicKey(value: unknown): boolean {
  const bytes = base64UrlBytes(value);
  if (!bytes || bytes.length !== 65 || bytes[0] !== 0x04) return false;
  const x = bytesToBigInt(bytes.slice(1, 33));
  const y = bytesToBigInt(bytes.slice(33, 65));
  if (x >= P256_P || y >= P256_P) return false;
  const left = (y * y) % P256_P;
  const right = (x * x * x - 3n * x + P256_B) % P256_P;
  return left === ((right + P256_P) % P256_P);
}

export function isValidVapidPrivateKey(value: unknown): boolean {
  const bytes = base64UrlBytes(value);
  return Boolean(bytes && bytes.length === 32 && bytes.some((byte) => byte !== 0));
}

export function isValidVapidSubject(value: unknown): boolean {
  if (typeof value !== "string" || value.length > 256) return false;
  if (value.startsWith("mailto:")) {
    return /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Web Push topic: <=32 chars from the RFC 8030 token alphabet. */
export function sanitizePushTopic(tag: string): string {
  const cleaned = tag.replace(/[^A-Za-z0-9_-]/g, "-").replace(/^-+|-+$/g, "");
  return (cleaned || "theograder").slice(0, 32);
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
  if (!isValidP256PublicKey(keys.p256dh)) return null;
  const authLength = base64UrlByteLength(keys.auth);
  if (authLength !== 16) return null;
  let expirationTime: number | null = null;
  if (subscription.expirationTime !== null && subscription.expirationTime !== undefined) {
    if (
      typeof subscription.expirationTime !== "number" ||
      !Number.isFinite(subscription.expirationTime)
    ) {
      return null;
    }
    const now = Date.now();
    if (
      subscription.expirationTime <= now ||
      subscription.expirationTime > now + 366 * 24 * 60 * 60 * 1000
    ) {
      return null;
    }
    expirationTime = subscription.expirationTime;
  }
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
  const clean = new URLSearchParams();
  for (const [key, paramValue] of url.searchParams.entries()) {
    if (!allowedParams.has(key)) return url.pathname;
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(paramValue)) return url.pathname;
    clean.set(key, paramValue);
  }
  const query = clean.toString();
  return query ? `${url.pathname}?${query}` : url.pathname;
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
): {
  total: number;
  successful: number;
  failed: number;
  incomplete: number;
  needsReview: number;
} {
  const successful = attempts.filter((attempt) => attempt.status === "SUCCESS").length;
  const failed = attempts.filter((attempt) => attempt.status === "FAILED").length;
  const needsReview = attempts.filter(
    (attempt) => attempt.status === "SUCCESS" && attempt.needsReview,
  ).length;
  return {
    total,
    successful,
    failed,
    // Never-attempted / still-processing scripts are incomplete,
    // not failed: the batch ended before they were graded.
    incomplete: Math.max(0, total - successful - failed),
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
