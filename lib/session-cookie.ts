import { getIronSession, type IronSession, type SessionOptions } from "iron-session";
import { NextRequest, NextResponse } from "next/server";
import { isDeployedRuntime } from "@/lib/request-security";
import {
  REMEMBERED_SESSION_SECONDS,
  isValidSessionPayload,
  type AuthMethod,
} from "@/lib/session-policy";

export interface SessionData {
  userId?: string;
  email?: string;
  name?: string;
  role?: string;
  avatar?: string;
  isLoggedIn?: boolean;
  sessionId?: string;
  rememberMe?: boolean;
  issuedAt?: number;
  authTime?: number;
  expiresAt?: number;
  authMethod?: AuthMethod;
}

/**
 * No fallback secret on deployed runtimes. Preview/Production with a
 * missing or short SESSION_PASSWORD fails closed: unsealing returns
 * no session and sealing throws, instead of using a known string.
 * The placeholder below is reachable only outside deployed runtimes.
 */
export function resolveSessionPassword(): string {
  const value = process.env.SESSION_PASSWORD?.trim() ?? "";
  const deployed =
    process.env.VERCEL_ENV === "preview" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.NODE_ENV === "production";
  if (deployed) {
    if (value.length < 32) throw new Error("SESSION_PASSWORD is missing or too short");
    return value;
  }
  return value.length >= 32 ? value : "dev-only-session-password-at-least-32-chars";
}

/**
 * Deployed runtimes use the __Host- prefix: Secure, Path=/ and no
 * Domain are then enforced by the browser, so a subdomain cannot
 * plant or overwrite the session cookie. Local dev (HTTP) keeps the
 * plain name because __Host- requires Secure.
 */
export function sessionCookieName(): string {
  return isDeployedRuntime()
    ? "__Host-theograder-session"
    : "theograder-session";
}

export function getSessionOptions(): SessionOptions {
  return {
    password: resolveSessionPassword(),
    cookieName: sessionCookieName(),
    ttl: REMEMBERED_SESSION_SECONDS,
    cookieOptions: {
      secure: isDeployedRuntime(),
      httpOnly: true,
      sameSite: "lax" as const,
      path: "/",
    },
  };
}

export function cookieBase() {
  return {
    httpOnly: true,
    secure: isDeployedRuntime(),
    sameSite: "lax" as const,
    path: "/",
  };
}

export function clearSessionCookie(response: NextResponse): void {
  // Clear both names so preview-era cookies cannot linger.
  response.cookies.set(sessionCookieName(), "", { ...cookieBase(), maxAge: 0 });
  response.cookies.set("theograder-session", "", { ...cookieBase(), maxAge: 0 });
}

export async function getRawSession(
  request: NextRequest,
): Promise<IronSession<SessionData>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return getIronSession<SessionData>(request.cookies as any, getSessionOptions());
}

export async function getSession(
  request: NextRequest,
): Promise<IronSession<SessionData>> {
  return getRawSession(request);
}

export async function getSessionData(
  request: NextRequest,
  options: { allowExpired?: boolean } = {},
): Promise<SessionData | null> {
  try {
    const session = await getRawSession(request);
    const data: SessionData = {
      userId: session.userId,
      email: session.email,
      name: session.name,
      role: session.role,
      avatar: session.avatar,
      isLoggedIn: session.isLoggedIn,
      sessionId: session.sessionId,
      rememberMe: session.rememberMe,
      issuedAt: session.issuedAt,
      authTime: session.authTime,
      expiresAt: session.expiresAt,
      authMethod: session.authMethod,
    };
    return isValidSessionPayload(data, Date.now(), options) ? data : null;
  } catch {
    return null;
  }
}
