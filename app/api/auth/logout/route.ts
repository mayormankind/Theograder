import { NextRequest, NextResponse } from "next/server";
import { clearSessionCookie, destroySession, requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { deleteOwnedPushSubscription } from "@/lib/services/push-service";
import { isAllowedPushEndpoint } from "@/lib/push-policy";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const body = await request.json().catch(() => ({}));
    const endpoint = body?.pushEndpoint;
    // Push cleanup is bound to a server-validated session: an endpoint
    // is only deleted when it belongs to that session's user.
    const session = await requireAuth(request);
    if (!(session instanceof NextResponse) && session.userId && isAllowedPushEndpoint(endpoint)) {
      await deleteOwnedPushSubscription(session.userId, endpoint);
    }
    const response = NextResponse.json({
      success: true,
      message: "Logged out successfully",
    });
    if (session instanceof NextResponse) {
      clearSessionCookie(response);
    } else {
      await destroySession(request, response);
    }
    return response;
  } catch (error) {
    console.error("Logout failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
