import { NextRequest, NextResponse } from "next/server";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import {
  clearSessionCookie,
  destroySession,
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
 * Expired-session shared-device cleanup: when the session row is
 * expired/revoked but the sealed cookie still identifies its owner,
 * the endpoint is deleted only if it belongs to that same user.
 */
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.auth);
    if (bodyError) return bodyError;
    const body = (rawBody ?? {}) as Record<string, unknown>;
    const endpoint = body?.pushEndpoint;
    const hasEndpoint = isAllowedPushEndpoint(endpoint);
    const session = await requireAuth(request);

    if (!(session instanceof NextResponse) && session.userId) {
      // Revoke the session first: if push cleanup then fails, the
      // session is still dead and the expired-session path below
      // can retry cleanup. Never leave a live session behind.
      const response = NextResponse.json({
        success: true,
        message: "Logged out successfully",
      });
      await destroySession(request, response);
      if (hasEndpoint) {
        try {
          await deleteOwnedPushSubscription(session.userId, endpoint, { strict: true });
        } catch {
          const failed = NextResponse.json(
            {
              error:
                "You are logged out, but this device's notifications could not be removed. Please retry logout to finish cleanup.",
              code: "PUSH_CLEANUP_FAILED",
              loggedOut: true,
            },
            { status: 503 },
          );
          clearSessionCookie(failed);
          return failed;
        }
      }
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
        const revoked = await revokeSessionById(sealed.sessionId);
        if (!revoked) {
          // Lost a race with another revocation is fine only if
          // the row is now actually revoked; re-read to confirm.
          const confirm = await prisma.authSession.findUnique({
            where: { sessionIdHash: sha256Hex(sealed.sessionId) },
            select: { revokedAt: true },
          });
          if (confirm && !confirm.revokedAt) {
            throw new Error("Session revocation unconfirmed");
          }
        }
      }
      if (hasEndpoint) {
        await deleteOwnedPushSubscription(sealed.userId, endpoint, {
          strict: true,
        });
        cleaned = true;
      }
    }
    const response = NextResponse.json({
      success: true,
      message: "Logged out successfully",
      pushCleaned: cleaned,
    });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    console.error("Logout failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    const response = NextResponse.json(
      {
        error: isAuthUnavailableError(error)
          ? "Logout could not be confirmed until setup is complete. Please retry."
          : "Logout could not be confirmed. Please retry.",
      },
      { status: 503 },
    );
    clearSessionCookie(response);
    return response;
  }
}
