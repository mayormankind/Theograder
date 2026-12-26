import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/session";

export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  return NextResponse.json({
    user: {
      id: session.userId,
      email: session.email,
      name: session.name,
      role: session.role,
      avatar: session.avatar ?? null,
    },
    session: {
      rememberMe: session.rememberMe,
      expiresAt: session.expiresAt ? new Date(session.expiresAt).toISOString() : null,
    },
  });
}
