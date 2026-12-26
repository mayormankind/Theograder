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
  getSessionData,
  resolveSessionPassword,
  type SessionData,
} from "@/lib/session-cookie";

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

const sessionSelect = {
  id: true,
  sessionIdHash: true,
  userId: true,
  rememberMe: true,
  expiresAt: true,
  revokedAt: true,
  lastSeenAt: true,
  user: {
    select: { email: true, name: true, role: true, avatar: true, isActive: true },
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
    if (!row) {
      // Legacy rows created before hashing stored the raw id as the PK.
      // Accept once, then rotate the PK and store only the hash.
      const legacy = await prisma.authSession.findUnique({
        where: { id: session.sessionId },
        select: sessionSelect,
      });
      if (legacy && !legacy.sessionIdHash) {
        row = legacy;
        if (
          legacy.userId === session.userId &&
          !legacy.revokedAt &&
          legacy.expiresAt.getTime() > Date.now()
        ) {
          await prisma.authSession
            .update({
              where: { id: legacy.id },
              data: { id: crypto.randomUUID(), sessionIdHash: hash },
              select: { id: true },
            })
            .catch(() => {});
        }
      }
    }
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
  const sealed = await sealData(data, {
    password: resolveSessionPassword(),
    ttl: ttlSeconds,
  });
  response.cookies.set("theograder-session", sealed, {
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
      if (prior?.sessionId) {
        await tx.authSession.updateMany({
          where: {
            OR: [{ sessionIdHash: sha256Hex(prior.sessionId) }, { id: prior.sessionId }],
            revokedAt: null,
          },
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

export async function revokeSessionById(sessionId: string | undefined): Promise<void> {
  if (!sessionId) return;
  try {
    await prisma.authSession.updateMany({
      where: {
        OR: [{ sessionIdHash: sha256Hex(sessionId) }, { id: sessionId }],
        revokedAt: null,
      },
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
