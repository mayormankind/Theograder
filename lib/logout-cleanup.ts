import { sealData, unsealData } from "iron-session";
import { NextRequest, NextResponse } from "next/server";
import { isDeployedRuntime } from "@/lib/request-security";
import {
  cookieBase,
  resolveSessionPassword,
} from "@/lib/session-cookie";

/**
 * Dedicated, bounded logout-cleanup identity (round 8).
 *
 * Round 7 retained the sealed *session* cookie while browser push
 * cleanup was pending, but the still-mounted dashboard polls
 * GET /api/notifications every 30s; requireAuth answered 401 for the
 * revoked server session and cleared that cookie, destroying the
 * only identity a logout retry could use to delete the actual push
 * row.
 *
 * Instead, a pending logout now clears the session cookie and sets
 * this separate sealed cookie. It carries only the owner/session
 * ids needed to finish cleanup, expires after 15 minutes, and is
 * accepted nowhere except the logout route, where it authorises
 * exactly two things: confirming that session is revoked and
 * deleting push subscriptions owned by that user. It is not a
 * session payload (no isLoggedIn/rememberMe/authMethod), so it can
 * never authenticate a normal API, and a session token is likewise
 * rejected here (purpose check).
 */
export const LOGOUT_CLEANUP_TTL_SECONDS = 15 * 60;

const PURPOSE = "logout-cleanup";

export interface LogoutCleanupIdentity {
  userId: string;
  sessionId: string;
}

interface LogoutCleanupPayload extends LogoutCleanupIdentity {
  purpose: typeof PURPOSE;
  issuedAt: number;
  expiresAt: number;
}

export function logoutCleanupCookieName(): string {
  return isDeployedRuntime()
    ? "__Host-theograder-logout-cleanup"
    : "theograder-logout-cleanup";
}

function isIdentity(value: unknown): value is LogoutCleanupIdentity {
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.userId === "string" &&
    rec.userId.length > 0 &&
    rec.userId.length <= 200 &&
    typeof rec.sessionId === "string" &&
    rec.sessionId.length >= 32 &&
    rec.sessionId.length <= 200
  );
}

export async function createLogoutCleanupToken(
  identity: LogoutCleanupIdentity,
  now = Date.now(),
): Promise<string> {
  const payload: LogoutCleanupPayload = {
    purpose: PURPOSE,
    userId: identity.userId,
    sessionId: identity.sessionId,
    issuedAt: now,
    expiresAt: now + LOGOUT_CLEANUP_TTL_SECONDS * 1000,
  };
  return sealData(payload, {
    password: resolveSessionPassword(),
    ttl: LOGOUT_CLEANUP_TTL_SECONDS,
  });
}

export async function parseLogoutCleanupToken(
  token: string | undefined | null,
  now = Date.now(),
): Promise<LogoutCleanupIdentity | null> {
  if (!token) return null;
  try {
    const payload = await unsealData<Partial<LogoutCleanupPayload>>(token, {
      password: resolveSessionPassword(),
      ttl: LOGOUT_CLEANUP_TTL_SECONDS,
    });
    if (
      payload.purpose !== PURPOSE ||
      typeof payload.issuedAt !== "number" ||
      typeof payload.expiresAt !== "number" ||
      !Number.isFinite(payload.issuedAt) ||
      !Number.isFinite(payload.expiresAt) ||
      payload.expiresAt <= now ||
      payload.issuedAt > now + 60_000 ||
      payload.expiresAt - payload.issuedAt >
        LOGOUT_CLEANUP_TTL_SECONDS * 1000 + 60_000 ||
      !isIdentity(payload)
    ) {
      return null;
    }
    return { userId: payload.userId, sessionId: payload.sessionId };
  } catch {
    return null;
  }
}

export async function setLogoutCleanupCookie(
  response: NextResponse,
  identity: LogoutCleanupIdentity,
): Promise<void> {
  const token = await createLogoutCleanupToken(identity);
  response.cookies.set(logoutCleanupCookieName(), token, {
    ...cookieBase(),
    maxAge: LOGOUT_CLEANUP_TTL_SECONDS,
  });
}

export function clearLogoutCleanupCookie(response: NextResponse): void {
  // Clear both names so preview-era cookies cannot linger.
  response.cookies.set(logoutCleanupCookieName(), "", {
    ...cookieBase(),
    maxAge: 0,
  });
  response.cookies.set("theograder-logout-cleanup", "", {
    ...cookieBase(),
    maxAge: 0,
  });
}

export async function getLogoutCleanupIdentity(
  request: NextRequest,
): Promise<LogoutCleanupIdentity | null> {
  const primary = request.cookies.get(logoutCleanupCookieName())?.value;
  const identity = await parseLogoutCleanupToken(primary);
  if (identity) return identity;
  if (logoutCleanupCookieName() !== "theograder-logout-cleanup") {
    return parseLogoutCleanupToken(
      request.cookies.get("theograder-logout-cleanup")?.value,
    );
  }
  return null;
}
