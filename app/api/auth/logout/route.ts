import { NextRequest, NextResponse } from "next/server";
import { destroySession, getSessionData } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";
import { deleteOwnedPushSubscription } from "@/lib/services/push-service";
import { isAllowedPushEndpoint } from "@/lib/push-policy";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await getSessionData(request);
    const body = await request.json().catch(() => ({}));
    const endpoint = body?.pushEndpoint;
    if (session?.userId && isAllowedPushEndpoint(endpoint)) {
      await deleteOwnedPushSubscription(session.userId, endpoint);
    }
    const response = NextResponse.json({
      success: true,
      message: "Logged out successfully",
    });
    await destroySession(request, response);
    return response;
  } catch (error) {
    console.error("Logout error", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
