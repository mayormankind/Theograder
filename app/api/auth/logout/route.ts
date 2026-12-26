import { NextRequest, NextResponse } from "next/server";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import {
  clearSessionCookie,
  getSessionData,
  isAuthUnavailableError,
  requireAuth,
  revokeSessionById,
} from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { deleteOwnedPushSubscription } from "@/lib/services/push-service";
import { isAllowedPushEndpoint } from "@/lib/push-policy";
import { prisma } from "@/lib/prisma";
import { sha256Hex } from "@/lib/auth-tokens";

export const runtime = "nodejs";

/**
 * Logout confirms server-side revocation and this device's push
 * cleanup before reporting success. If either cannot be confirmed the
 * client gets an error so it can retry, instead of a false
 * "logged out" on a shared device.
 *
 * Round 5 ordering: a failure NEVER clears the session cookie and
 * never deletes the push subscription before revocation is
 * confirmed. The cookie is cleared only on confirmed success, so a
 * retry still carries the sealed session identity the
 * expired-session path below needs to finish push cleanup.
 *
 * Expired-session shared-device cleanup: when the session row is
 * expired/revoked but the sealed cookie still identifies its owner,
 * the endpoints are deleted only if they belong to that same user.
 *
 * Round 7: the client sends BOTH the current browser endpoint and
 * any distinct stored endpoint, and sets browserCleanupPending
 * while browser unsubscribe is unconfirmed. In that state the
 * session is revoked and both owned rows are deleted, but the
 * sealed cookie is retained so a retry can still identify the
 * owner and delete the actual row; the confirm call
 * (browserCleanupPending=false) clears the cookie.
 */
async function confirmRevoked(sessionId: string): Promise<void> {
  const revoked = await revokeSessionById(sessionId);
  if (revoked) return;
  // Lost a race with another revocation is fine only if the row is
  // now actually revoked (or gone: a missing row can never
  // authenticate); anything else is unconfirmed.
  const row = await prisma.authSession.findUnique({
    where: { sessionIdHash: sha256Hex(sessionId) },
    select: { revokedAt: true },
  });
  if (row && !row.revokedAt) {
    throw new Error("Session revocation unconfirmed");
  }
}

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.auth);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const rawEndpoints = [
      ...(Array.isArray(body?.pushEndpoints) ? body.pushEndpoints : []),
      body?.pushEndpoint,
    ];
    const endpoints = [
      ...new Set(rawEndpoints.filter(isAllowedPushEndpoint)),
    ].slice(0, 4);
    const browserCleanupPending = body?.browserCleanupPending === true;
    const session = await requireAuth(request);

    if (!(session instanceof NextResponse) && session.userId && session.sessionId) {
      // Revocation first, cookie preserved: if push cleanup then
      // fails, the session is dead but the sealed cookie still
      // identifies its owner, so a retry reaches the
      // expired-session path below and can finish cleanup. The
      // cookie is cleared only once everything is confirmed.
      await confirmRevoked(session.sessionId);
      if (endpoints.length > 0) {
        try {
          for (const endpoint of endpoints) {
            await deleteOwnedPushSubscription(session.userId, endpoint, {
              strict: true,
            });
          }
        } catch {
          return NextResponse.json(
            {
              error:
                "You are logged out, but this device's notifications could not be removed. Please retry logout to finish cleanup.",
              code: "PUSH_CLEANUP_FAILED",
              loggedOut: true,
            },
            { status: 503 },
          );
        }
      }
      const response = NextResponse.json({
        success: true,
        message: "Logged out successfully",
        loggedOut: true,
        pushCleanupPending: browserCleanupPending,
      });
      // Retain the sealed identity until the client confirms
      // browser cleanup; clearing it here would strand the actual
      // push row if unsubscribe then fails.
      if (!browserCleanupPending) clearSessionCookie(response);
      return response;
    }

    const sealed = await getSessionData(request, { allowExpired: true });
    let cleaned = false;
    if (sealed?.sessionId || sealed?.userId) {
      // A sealed cookie exists: logout is only confirmed once the
      // server session is proven dead. A missing row is proof (it
      // can never authenticate); a lookup failure, a mismatched
      // owner, or an incomplete sealed payload is NOT, and must
      // surface as 503 so the client retries instead of believing
      // a shared device is signed out.
      if (!sealed.sessionId || !sealed.userId) {
        throw new Error("Sealed session is incomplete");
      }
      const row = await prisma.authSession.findUnique({
        where: { sessionIdHash: sha256Hex(sealed.sessionId) },
        select: { userId: true, revokedAt: true },
      });
      if (row && row.userId !== sealed.userId) {
        throw new Error("Sealed session owner mismatch");
      }
      if (row && !row.revokedAt) {
        await confirmRevoked(sealed.sessionId);
      }
      // Push deletion only after revocation is confirmed above.
      for (const endpoint of endpoints) {
        await deleteOwnedPushSubscription(sealed.userId, endpoint, {
          strict: true,
        });
        cleaned = true;
      }
    }
    const response = NextResponse.json({
      success: true,
      message: "Logged out successfully",
      loggedOut: true,
      pushCleaned: cleaned,
      pushCleanupPending: browserCleanupPending,
    });
    if (!browserCleanupPending) clearSessionCookie(response);
    return response;
  } catch (error) {
    console.error("Logout failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    // Preserve the cookie on failure: clearing it here would
    // destroy the only identity a retry can use to confirm
    // revocation and finish push cleanup.
    return NextResponse.json(
      {
        error: isAuthUnavailableError(error)
          ? "Logout could not be confirmed until setup is complete. Please retry."
          : "Logout could not be confirmed. Please retry.",
      },
      { status: 503 },
    );
  }
}
