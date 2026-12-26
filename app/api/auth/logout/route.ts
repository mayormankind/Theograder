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
import {
  clearLogoutCleanupCookie,
  getLogoutCleanupIdentity,
  setLogoutCleanupCookie,
  type LogoutCleanupIdentity,
} from "@/lib/logout-cleanup";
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
 * while browser unsubscribe is unconfirmed.
 *
 * Round 8: retaining the sealed *session* cookie in that state was
 * not enough, because the still-mounted dashboard polls
 * /api/notifications and the resulting 401 cleared it before a
 * retry. A pending (or failed) logout now clears the session
 * cookie and sets a dedicated, 15-minute sealed cleanup cookie
 * (lib/logout-cleanup) that only this route accepts, only to
 * confirm revocation and delete push rows owned by that user. The
 * confirm call (browserCleanupPending=false) clears both cookies.
 * If sealing the cleanup cookie itself fails, the session cookie
 * is retained as the fallback identity instead.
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

/**
 * Apply the cookie state for a logout outcome. Pending cleanup:
 * dedicated cleanup cookie in, session cookie out, so intervening
 * app polling (401s) cannot destroy the retry identity. Confirmed
 * cleanup: both cookies out.
 */
async function applyLogoutCookies(
  response: NextResponse,
  identity: LogoutCleanupIdentity | null,
  pending: boolean,
): Promise<void> {
  if (pending && identity) {
    try {
      await setLogoutCleanupCookie(response, identity);
      clearSessionCookie(response);
    } catch {
      // Sealing failed (e.g. SESSION_PASSWORD): retain whatever
      // identity cookie the browser already holds for the retry.
    }
    return;
  }
  if (!pending) {
    clearSessionCookie(response);
    clearLogoutCleanupCookie(response);
  }
  // Pending with no identity: nothing to retain or clear. The
  // client still attempts browser unsubscribe and its confirm
  // call clears the stored endpoint; an owned row whose owner can
  // no longer be proven is left to expired-endpoint cleanup rather
  // than deleted on endpoint knowledge alone.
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
    // Identity proven so far, for the failure path: once known, a
    // 503 still hands the browser the bounded cleanup cookie so a
    // retry survives intervening app polling.
    let provenIdentity: LogoutCleanupIdentity | null = null;
    try {
    const session = await requireAuth(request);

    if (!(session instanceof NextResponse) && session.userId && session.sessionId) {
      provenIdentity = { userId: session.userId, sessionId: session.sessionId };
      // Revocation first: if push cleanup then fails, the session
      // is dead and the response carries the bounded cleanup
      // cookie, so a retry can finish cleanup even after the
      // dashboard polls and gets 401s in between.
      await confirmRevoked(session.sessionId);
      if (endpoints.length > 0) {
        try {
          for (const endpoint of endpoints) {
            await deleteOwnedPushSubscription(session.userId, endpoint, {
              strict: true,
            });
          }
        } catch {
          const failure = NextResponse.json(
            {
              error:
                "You are logged out, but this device's notifications could not be removed. Please retry logout to finish cleanup.",
              code: "PUSH_CLEANUP_FAILED",
              loggedOut: true,
            },
            { status: 503 },
          );
          await applyLogoutCookies(failure, provenIdentity, true);
          return failure;
        }
      }
      const response = NextResponse.json({
        success: true,
        message: "Logged out successfully",
        loggedOut: true,
        pushCleanupPending: browserCleanupPending,
      });
      await applyLogoutCookies(
        response,
        provenIdentity,
        browserCleanupPending,
      );
      return response;
    }

    const sealed = await getSessionData(request, { allowExpired: true });
    // Round 8 retry identity: the dedicated cleanup cookie left by
    // a pending logout whose session cookie is already gone (the
    // dashboard poll between attempts must not strand cleanup).
    const cleanupIdentity = await getLogoutCleanupIdentity(request);
    const identity: LogoutCleanupIdentity | null =
      sealed?.sessionId && sealed?.userId
        ? { userId: sealed.userId, sessionId: sealed.sessionId }
        : cleanupIdentity;
    let cleaned = false;
    if (sealed?.sessionId || sealed?.userId || identity) {
      // A sealed cookie exists: logout is only confirmed once the
      // server session is proven dead. A missing row is proof (it
      // can never authenticate); a lookup failure, a mismatched
      // owner, or an incomplete sealed payload is NOT, and must
      // surface as 503 so the client retries instead of believing
      // a shared device is signed out.
      if (!identity) {
        throw new Error("Sealed session is incomplete");
      }
      const row = await prisma.authSession.findUnique({
        where: { sessionIdHash: sha256Hex(identity.sessionId) },
        select: { userId: true, revokedAt: true },
      });
      if (row && row.userId !== identity.userId) {
        throw new Error("Sealed session owner mismatch");
      }
      // Owner proven against the server row (or the row is gone
      // and can never authenticate): safe to hand back the bounded
      // cleanup cookie if a later step fails.
      provenIdentity = identity;
      if (row && !row.revokedAt) {
        await confirmRevoked(identity.sessionId);
      }
      // Push deletion only after revocation is confirmed above.
      for (const endpoint of endpoints) {
        await deleteOwnedPushSubscription(identity.userId, endpoint, {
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
    await applyLogoutCookies(response, provenIdentity, browserCleanupPending);
    return response;
    } catch (error) {
      console.error("Logout failed", {
        error: error instanceof Error ? error.name : "unknown",
      });
      const failure = NextResponse.json(
        {
          error: isAuthUnavailableError(error)
            ? "Logout could not be confirmed until setup is complete. Please retry."
            : "Logout could not be confirmed. Please retry.",
        },
        { status: 503 },
      );
      // With a proven identity, hand back the bounded cleanup
      // cookie (and clear the session cookie) so polling between
      // attempts cannot destroy the retry identity. Without one,
      // preserve whatever cookie the browser holds: clearing it
      // could destroy the only identity a retry can use.
      if (provenIdentity) {
        await applyLogoutCookies(failure, provenIdentity, true);
      }
      return failure;
    }
  } catch (error) {
    console.error("Logout failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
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
