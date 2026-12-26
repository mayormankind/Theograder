import { getIronSession, type IronSession, type SessionOptions } from "iron-session";
import { NextRequest, NextResponse } from "next/server";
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

export function getSessionOptions(): SessionOptions {
  return {
    password: resolveSessionPassword(),
    cookieName: "theograder-session",
    ttl: REMEMBERED_SESSION_SECONDS,
    cookieOptions: {
      secure: process.env.NODE_ENV === "production",
      httpOnly: true,
      sameSite: "lax" as const,
      path: "/",
    },
  };
}

export function cookieBase() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
  };
}

export function clearSessionCookie(response: NextResponse): void {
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
    return isValidSessionPayload(data) ? data : null;
  } catch {
    return null;
  }
}
