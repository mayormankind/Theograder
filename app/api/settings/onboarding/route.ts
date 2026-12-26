import { NextRequest, NextResponse } from "next/server";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { requireSameOrigin } from "@/lib/request-security";

// GET /api/settings/onboarding - whether the user has dismissed the
// first-time onboarding tour. The tour only auto-opens when this is false.
export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const user = await prisma.user.findUnique({
      where: { id: session.userId },
      select: { onboardingDismissed: true },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json({ dismissed: user.onboardingDismissed });
  } catch (error) {
    // Pre-migration database: column not applied yet. Fail closed so the
    // tour stays hidden instead of erroring the dashboard.
    if (
      error instanceof Error &&
      (error.message.includes("onboardingDismissed") ||
        error.message.includes("P2022"))
    ) {
      return NextResponse.json({ dismissed: true, persisted: false });
    }
    console.warn("[onboarding] fetch failed", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json(
      { error: "Failed to fetch onboarding state" },
      { status: 500 },
    );
  }
}

// POST /api/settings/onboarding - save whether the user has dismissed the
// tour. Body: { dismissed: boolean }. Pass false to show the tour again.
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { body, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);

    if (bodyError) return bodyError;
    const dismissed = (body as { dismissed?: unknown } | null)?.dismissed === true;

    await prisma.user.update({
      where: { id: session.userId },
      data: { onboardingDismissed: dismissed },
      select: { id: true },
    });

    return NextResponse.json({ dismissed });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes("onboardingDismissed") ||
        error.message.includes("P2022"))
    ) {
      return NextResponse.json({ dismissed: true, persisted: false });
    }
    console.warn("[onboarding] save failed", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json(
      { error: "Failed to save onboarding state" },
      { status: 500 },
    );
  }
}
