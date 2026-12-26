export const SHORT_SESSION_SECONDS = 12 * 60 * 60;
export const REMEMBERED_SESSION_SECONDS = 30 * 24 * 60 * 60;

export type AuthMethod = "password" | "otp";

export interface SessionTiming {
  rememberMe: boolean;
  issuedAt: number;
  authTime: number;
  expiresAt: number;
  ttlSeconds: number;
  cookieMaxAge: number | undefined;
}

export interface SessionPayloadShape {
  userId?: unknown;
  sessionId?: unknown;
  rememberMe?: unknown;
  issuedAt?: unknown;
  authTime?: unknown;
  expiresAt?: unknown;
  authMethod?: unknown;
  isLoggedIn?: unknown;
}

export function createSessionTiming(
  rememberMe: boolean,
  now = Date.now(),
): SessionTiming {
  const ttlSeconds = rememberMe
    ? REMEMBERED_SESSION_SECONDS
    : SHORT_SESSION_SECONDS;
  return {
    rememberMe,
    issuedAt: now,
    authTime: now,
    expiresAt: now + ttlSeconds * 1000,
    ttlSeconds,
    // Leave a small margin so the browser cookie never outlives the seal.
    cookieMaxAge: rememberMe ? ttlSeconds - 60 : undefined,
  };
}

export function remainingCookieMaxAge(
  rememberMe: boolean,
  expiresAt: number,
  now = Date.now(),
): number | undefined {
  if (!rememberMe) return undefined;
  return Math.max(0, Math.floor((expiresAt - now) / 1000) - 60);
}

export function isValidSessionPayload(
  payload: SessionPayloadShape | null | undefined,
  now = Date.now(),
  options: { allowExpired?: boolean } = {},
): boolean {
  if (!payload || payload.isLoggedIn !== true) return false;
  if (typeof payload.userId !== "string" || payload.userId.length === 0) {
    return false;
  }
  if (typeof payload.sessionId !== "string" || payload.sessionId.length < 32) {
    return false;
  }
  if (typeof payload.rememberMe !== "boolean") return false;
  if (payload.authMethod !== "password" && payload.authMethod !== "otp") {
    return false;
  }
  if (
    typeof payload.issuedAt !== "number" ||
    typeof payload.authTime !== "number" ||
    typeof payload.expiresAt !== "number" ||
    !Number.isFinite(payload.issuedAt) ||
    !Number.isFinite(payload.authTime) ||
    !Number.isFinite(payload.expiresAt)
  ) {
    return false;
  }
  const expectedLifetime =
    (payload.rememberMe
      ? REMEMBERED_SESSION_SECONDS
      : SHORT_SESSION_SECONDS) * 1000;
  // Allow one minute of clock/serialization tolerance, but reject a payload
  // whose stated lifetime does not match the lecturer's remember-me choice.
  if (Math.abs(payload.expiresAt - payload.issuedAt - expectedLifetime) > 60_000) {
    return false;
  }
  return (options.allowExpired === true || payload.expiresAt > now) && payload.issuedAt <= now + 60_000;
}
