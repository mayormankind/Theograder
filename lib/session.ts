// lib/session.ts
import crypto from "crypto";
import { sealData } from "iron-session";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import { deviceLabelFromUserAgent, truncatedUserAgent } from "@/lib/request-security";
import { sha256Hex } from "@/lib/auth-tokens";
import {
  createSessionTiming,
  remainingCookieMaxAge,
  type AuthMethod,
} from "@/lib/session-policy";
import {
  clearSessionCookie,
  cookieBase,
  sessionCookieName,
  getSessionData,
  resolveSessionPassword,
  type SessionData,
} from "@/lib/session-cookie";
import { clearLogoutCleanupCookie } from "@/lib/logout-cleanup";

export {
  clearSessionCookie,
  getSession,
  getSessionData,
  resolveSessionPassword,
  type SessionData,
} from "@/lib/session-cookie";

export class AuthUnavailableError extends Error {
  constructor() {
    super("Sign-in is temporarily unavailable until the session migration is applied.");
    this.name = "AuthUnavailableError";
  }
}

export function isAuthUnavailableError(error: unknown): boolean {
  return error instanceof AuthUnavailableError || isMissingMigrationObjectError(error);
}

export const MAX_ACTIVE_SESSIONS_PER_USER = 10;

const sessionSelect = {
  id: true,
  sessionIdHash: true,
  userId: true,
  rememberMe: true,
  expiresAt: true,
  revokedAt: true,
  lastSeenAt: true,
  user: {
    select: { email: true, name: true, role: true, avatar: true, isActive: true, deactivatedAt: true },
  },
} as const;

async function validateServerSession(session: SessionData): Promise<SessionData | null> {
  if (!session.sessionId || !session.userId) return null;
  const hash = sha256Hex(session.sessionId);
  let row;
  try {
    row = await prisma.authSession.findUnique({
      where: { sessionIdHash: hash },
      select: sessionSelect,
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
    !row.user.isActive ||
    row.user.deactivatedAt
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
      // Round 8: do NOT clear a validly sealed cookie here. The
      // server session is revoked/expired so this still 401s every
      // normal API, but clearing it on an intervening dashboard
      // poll destroyed the identity a pending logout retry needs
      // to delete the actual push row. The sealed payload alone
      // authorises nothing except that logout cleanup path (and
      // the dedicated cleanup cookie is the primary retry
      // identity); it dies with its seal expiry or on logout/login.
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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
  const sealed = await sealData(data, {
    password: resolveSessionPassword(),
    ttl: ttlSeconds,
  });
  response.cookies.set(sessionCookieName(), sealed, {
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
  // Raw id lives only in the sealed cookie; the DB stores its SHA-256.
  const sessionId = crypto.randomBytes(32).toString("base64url");
  const userAgent = truncatedUserAgent(request);
  try {
    await prisma.$transaction(async (tx) => {
      // Serialise session creation per user so the cap is atomic.
      await tx.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${user.userId} FOR UPDATE`;
      if (prior?.sessionId) {
        await tx.authSession.updateMany({
          where: {
            sessionIdHash: sha256Hex(prior.sessionId),
            revokedAt: null,
          },
          data: { revokedAt: new Date() },
        });
      }
      // Cap live sessions: revoke expired rows and the oldest live
      // sessions beyond the cap, so a stolen-cookie farm or runaway
      // client cannot accumulate unbounded valid sessions.
      const live = await tx.authSession.findMany({
        where: {
          userId: user.userId,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: [{ lastSeenAt: "asc" }, { createdAt: "asc" }],
        select: { id: true },
      });
      const excess = live.slice(
        0,
        Math.max(0, live.length - (MAX_ACTIVE_SESSIONS_PER_USER - 1)),
      );
      if (excess.length > 0) {
        await tx.authSession.updateMany({
          where: { id: { in: excess.map((row) => row.id) } },
          data: { revokedAt: new Date() },
        });
      }
      await tx.authSession.create({
        data: {
          sessionIdHash: sha256Hex(sessionId),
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

/**
 * Revoke one session by its raw cookie id (hash lookup only; legacy
 * raw-id rows are never accepted). Throws when revocation cannot be
 * confirmed so logout reports an error instead of false success.
 * Returns true when a live session was revoked.
 */
export async function revokeSessionById(
  sessionId: string | undefined,
): Promise<boolean> {
  if (!sessionId) return false;
  try {
    const revoked = await prisma.authSession.updateMany({
      where: { sessionIdHash: sha256Hex(sessionId), revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return revoked.count === 1;
  } catch (error) {
    if (isMissingMigrationObjectError(error)) throw new AuthUnavailableError();
    throw error;
  }
}

/**
 * Revoke every session. Throws when revocation cannot be confirmed so
 * credential changes fail instead of reporting success while old
 * sessions stay alive. Pass a transaction client to make the
 * credential update + revocation atomic.
 */
export async function revokeAllSessions(
  userId: string,
  tx?: Pick<typeof prisma, "authSession">,
): Promise<void> {
  const client = tx ?? prisma;
  try {
    await client.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  } catch (error) {
    if (isMissingMigrationObjectError(error)) throw new AuthUnavailableError();
    throw error;
  }
}

export async function destroySession(
  request: NextRequest,
  response: NextResponse,
): Promise<boolean> {
  const session = await getSessionData(request, { allowExpired: true });
  if (session?.sessionId) {
    const revoked = await revokeSessionById(session.sessionId);
    if (!revoked) {
      const row = await prisma.authSession.findUnique({
        where: { sessionIdHash: sha256Hex(session.sessionId) },
        select: { revokedAt: true },
      });
      if (row && !row.revokedAt) {
        throw new Error("Session revocation unconfirmed");
      }
    }
    clearSessionCookie(response);
    return true;
  }
  clearSessionCookie(response);
  return false;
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
  // A fresh sign-in supersedes any pending logout cleanup left on
  // this browser; it must not outlive into the new session.
  clearLogoutCleanupCookie(response);
  return response;
}
