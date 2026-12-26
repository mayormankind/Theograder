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

export const sessionPassword =
  process.env.SESSION_PASSWORD ||
  "complex_password_at_least_32_characters_long_for_dev";

export const sessionOptions: SessionOptions = {
  password: sessionPassword,
  cookieName: "theograder-session",
  ttl: REMEMBERED_SESSION_SECONDS,
  cookieOptions: {
    secure: process.env.NODE_ENV === "production",
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
  },
};

export function cookieBase() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
  };
}

export function clearSessionCookie(response: NextResponse): void {
  response.cookies.set(sessionOptions.cookieName, "", { ...cookieBase(), maxAge: 0 });
}

export async function getRawSession(
  request: NextRequest,
): Promise<IronSession<SessionData>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return getIronSession<SessionData>(request.cookies as any, sessionOptions);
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
