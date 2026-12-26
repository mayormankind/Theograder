import { NextRequest, NextResponse } from "next/server";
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
    const body = await request.json().catch(() => ({}));
    const endpoint = body?.pushEndpoint;
    const hasEndpoint = isAllowedPushEndpoint(endpoint);
    const session = await requireAuth(request);

    if (!(session instanceof NextResponse) && session.userId) {
      if (hasEndpoint) {
        await deleteOwnedPushSubscription(session.userId, endpoint, { strict: true });
      }
      const response = NextResponse.json({
        success: true,
        message: "Logged out successfully",
      });
      await destroySession(request, response);
      return response;
    }

    const sealed = await getSessionData(request, { allowExpired: true });
    let cleaned = false;
    if (sealed?.sessionId && sealed.userId && hasEndpoint) {
      const row = await prisma.authSession.findUnique({
        where: { sessionIdHash: sha256Hex(sealed.sessionId) },
        select: { userId: true },
      }).catch(() => null);
      if (row && row.userId === sealed.userId) {
        await deleteOwnedPushSubscription(sealed.userId, endpoint, { strict: true });
        await revokeSessionById(sealed.sessionId);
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
