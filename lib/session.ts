// lib/session.ts
import crypto from "crypto";
import { getIronSession, sealData, type IronSession, type SessionOptions } from "iron-session";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import { deviceLabelFromUserAgent, truncatedUserAgent } from "@/lib/request-security";
import {
  REMEMBERED_SESSION_SECONDS,
  createSessionTiming,
  isValidSessionPayload,
  remainingCookieMaxAge,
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

export class AuthUnavailableError extends Error {
  constructor() {
    super("Sign-in is temporarily unavailable until the session migration is applied.");
    this.name = "AuthUnavailableError";
  }
}

export function isAuthUnavailableError(error: unknown): boolean {
  return error instanceof AuthUnavailableError || isMissingMigrationObjectError(error);
}

const sessionPassword =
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

function cookieBase() {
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

async function getRawSession(request: NextRequest): Promise<IronSession<SessionData>> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return getIronSession<SessionData>(request.cookies as any, sessionOptions);
}

export async function getSession(request: NextRequest): Promise<IronSession<SessionData>> {
  return getRawSession(request);
}

export async function getSessionData(request: NextRequest): Promise<SessionData | null> {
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

async function validateServerSession(session: SessionData): Promise<SessionData | null> {
  if (!session.sessionId || !session.userId) return null;
  let row;
  try {
    row = await prisma.authSession.findUnique({
      where: { id: session.sessionId },
      select: {
        id: true,
        userId: true,
        rememberMe: true,
        expiresAt: true,
        revokedAt: true,
        lastSeenAt: true,
        user: {
          select: { email: true, name: true, role: true, avatar: true, isActive: true },
        },
      },
    });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) throw new AuthUnavailableError();
    throw error;
  }
  if (
    !row ||
    row.userId !== session.userId ||
    row.rememberMe !== session.rememberMe ||
    row.revokedAt ||
    row.expiresAt.getTime() <= Date.now() ||
    Math.abs(row.expiresAt.getTime() - (session.expiresAt ?? 0)) > 60_000 ||
    !row.user.isActive
  ) {
    return null;
  }
  if (Date.now() - row.lastSeenAt.getTime() > 15 * 60 * 1000) {
    void prisma.authSession
      .update({ where: { id: row.id }, data: { lastSeenAt: new Date() } })
      .catch(() => {});
  }
  return {
    ...session,
    email: row.user.email,
    name: row.user.name,
    role: row.user.role,
    avatar: row.user.avatar ?? undefined,
  };
}

export async function requireAuth(
  request: NextRequest,
): Promise<SessionData | NextResponse> {
  const session = await getSessionData(request);
  if (!session) {
    const response = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    clearSessionCookie(response);
    return response;
  }
  try {
    const validated = await validateServerSession(session);
    if (!validated) {
      const response = NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      clearSessionCookie(response);
      return response;
    }
    return validated;
  } catch (error) {
    if (isAuthUnavailableError(error)) {
      return NextResponse.json(
        {
          error: "Sign-in is temporarily unavailable until the session migration is applied.",
          code: "AUTH_MIGRATION_REQUIRED",
        },
        { status: 503 },
      );
    }
    console.error("Session validation failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
}

async function sealSession(
  response: NextResponse,
  data: SessionData,
  ttlSeconds: number,
  cookieMaxAge: number | undefined,
): Promise<void> {
  const sealed = await sealData(data, { password: sessionPassword, ttl: ttlSeconds });
  response.cookies.set(sessionOptions.cookieName, sealed, {
    ...cookieBase(),
    ...(cookieMaxAge !== undefined ? { maxAge: cookieMaxAge } : {}),
  });
}

export async function createAuthenticatedSession(
  request: NextRequest,
  response: NextResponse,
  user: { userId: string; email: string; name: string; role: string; avatar?: string },
  options: { rememberMe: boolean; authMethod: AuthMethod },
): Promise<SessionData> {
  const prior = await getSessionData(request);
  const timing = createSessionTiming(options.rememberMe);
  const sessionId = crypto.randomUUID();
  const userAgent = truncatedUserAgent(request);
  try {
    await prisma.$transaction(async (tx) => {
      if (prior?.sessionId) {
        await tx.authSession.updateMany({
          where: { id: prior.sessionId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await tx.authSession.create({
        data: {
          id: sessionId,
          userId: user.userId,
          rememberMe: options.rememberMe,
          authMethod: options.authMethod,
          deviceLabel: deviceLabelFromUserAgent(userAgent),
          userAgent,
          expiresAt: new Date(timing.expiresAt),
          lastSeenAt: new Date(timing.issuedAt),
        },
      });
    });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) throw new AuthUnavailableError();
    throw error;
  }
  const data: SessionData = {
    ...user,
    isLoggedIn: true,
    sessionId,
    rememberMe: options.rememberMe,
    issuedAt: timing.issuedAt,
    authTime: timing.authTime,
    expiresAt: timing.expiresAt,
    authMethod: options.authMethod,
  };
  await sealSession(response, data, timing.ttlSeconds, timing.cookieMaxAge);
  return data;
}

export async function updateSession(
  request: NextRequest,
  response: NextResponse,
  updates: Partial<Pick<SessionData, "name" | "email" | "avatar" | "role">>,
): Promise<void> {
  const session = await getSessionData(request);
  if (!session?.expiresAt || session.rememberMe === undefined) return;
  const updated: SessionData = { ...session, ...updates };
  const remainingSeconds = Math.max(1, Math.ceil((session.expiresAt - Date.now()) / 1000));
  await sealSession(
    response,
    updated,
    remainingSeconds,
    remainingCookieMaxAge(session.rememberMe, session.expiresAt),
  );
}

export async function revokeSessionById(sessionId: string | undefined): Promise<void> {
  if (!sessionId) return;
  try {
    await prisma.authSession.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  } catch (error) {
    if (!isMissingMigrationObjectError(error)) {
      console.warn("Session revocation failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
}

export async function revokeAllSessions(userId: string): Promise<void> {
  try {
    await prisma.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  } catch (error) {
    if (!isMissingMigrationObjectError(error)) {
      console.warn("Revoke-all sessions failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
    }
  }
}

export async function destroySession(
  request: NextRequest,
  response: NextResponse,
): Promise<void> {
  const session = await getSessionData(request);
  await revokeSessionById(session?.sessionId);
  clearSessionCookie(response);
}

export async function requireAuthWithFreshRole(
  request: NextRequest,
): Promise<(SessionData & { role: string }) | NextResponse> {
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  return { ...session, role: session.role ?? "LECTURER" };
}

export async function createAuthResponse(
  request: NextRequest,
  data: { userId: string; email: string; name: string; role: string; avatar?: string },
  responseData: unknown,
  status: number,
  options: { rememberMe: boolean; authMethod: AuthMethod },
): Promise<NextResponse> {
  const response = NextResponse.json(responseData || { success: true }, { status });
  await createAuthenticatedSession(request, response, data, options);
  return response;
}
