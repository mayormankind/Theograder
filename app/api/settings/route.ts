import { NextRequest, NextResponse } from "next/server";
import { readJsonWithCap, JSON_BODY_CAPS } from "@/lib/body-cap";
import { prisma } from "@/lib/prisma";
import { requireAuth } from "@/lib/session";
import { z } from "zod";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";
import { requireSameOrigin } from "@/lib/request-security";
import { normalizeConfidenceThreshold } from "@/lib/finalisation";

const updateSettingsSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(80),
  lastName: z.string().trim().max(80).optional().default(""),
  title: z.string().trim().max(30).optional().default(""),
  staffId: z.string().trim().max(60).optional().default(""),
  department: z.string().trim().max(120).optional().default(""),
  faculty: z.string().trim().max(120).optional().default(""),
  confidenceThreshold: z.coerce.number().int().min(50).max(95),
  batchSize: z.coerce.number().int().refine((v) => [5, 10, 20, 50].includes(v), "Batch size must be 5, 10, 20 or 50"),
  autoFlag: z.boolean(),
  emailNotif: z.boolean(),
  systemNotif: z.boolean(),
  pushNotif: z.boolean().optional().default(false),
});

// GET /api/settings - Fetch all user settings
export async function GET(request: NextRequest) {
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const baseSelect = {
      id: true,
      email: true,
      name: true,
      role: true,
      avatar: true,
      title: true,
      staffId: true,
      department: true,
      faculty: true,
      confidenceThreshold: true,
      batchSize: true,
      autoFlag: true,
      emailNotif: true,
      systemNotif: true,
    } as const;
    let user;
    let pushAvailable = true;
    try {
      user = await prisma.user.findUnique({
        where: { id: session.userId },
        select: { ...baseSelect, pushNotif: true },
      });
    } catch (error) {
      if (!isMissingMigrationObjectError(error)) throw error;
      pushAvailable = false;
      const fallback = await prisma.user.findUnique({
        where: { id: session.userId },
        select: baseSelect,
      });
      user = fallback ? { ...fallback, pushNotif: false } : null;
    }

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Split name into first and last name
    const nameParts = user.name.split(" ");
    const firstName = nameParts[0] || "";
    const lastName = nameParts.slice(1).join(" ") || "";

    // Aggregate settings using database fields
    const settings = {
      firstName,
      lastName,
      title: user.title || "Dr.",
      email: user.email,
      staffId: user.staffId || "",
      department: user.department || "",
      faculty: user.faculty || "",
      avatar: user.avatar,
      confidenceThreshold: normalizeConfidenceThreshold(user.confidenceThreshold),
      batchSize: user.batchSize,
      autoFlag: user.autoFlag,
      emailNotif: user.emailNotif,
      systemNotif: user.systemNotif,
      pushNotif: user.pushNotif,
      pushAvailable,
      role: user.role,
    };

    return NextResponse.json({ settings });
  } catch (error) {
    console.warn("[settings] fetch failed", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json(
      { error: "Failed to fetch settings" },
      { status: 500 },
    );
  }
}

// POST /api/settings - Update user settings
export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  try {
    const session = await requireAuth(request);
    if (session instanceof NextResponse) return session;

    const { body, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.small);

    if (bodyError) return bodyError;
    const parsed = updateSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid settings" },
        { status: 400 },
      );
    }
    const {
      firstName,
      lastName,
      title,
      staffId,
      department,
      faculty,
      confidenceThreshold,
      batchSize,
      autoFlag,
      emailNotif,
      systemNotif,
      pushNotif,
    } = parsed.data;

    const data = {
      name: `${firstName} ${lastName}`.trim(),
      title: title || null,
      staffId: staffId || null,
      department: department || null,
      faculty: faculty || null,
      confidenceThreshold,
      batchSize,
      autoFlag,
      emailNotif,
      systemNotif,
    };
    let pushAvailable = true;
    // Push preference can only be on with a registered device;
    // enabling happens explicitly per device in Settings.
    let effectivePushNotif = pushNotif;
    if (pushNotif) {
      const devices = await prisma.pushSubscription.count({
        where: { userId: session.userId, quarantinedAt: null },
      }).catch(() => 0);
      if (devices === 0) effectivePushNotif = false;
    }
    try {
      await prisma.user.update({
        where: { id: session.userId },
        data: { ...data, pushNotif: effectivePushNotif },
        select: { id: true },
      });
    } catch (error) {
      if (!isMissingMigrationObjectError(error)) throw error;
      pushAvailable = false;
      await prisma.user.update({
        where: { id: session.userId },
        data,
        select: { id: true },
      });
    }

    return NextResponse.json({
      message: "Settings updated successfully",
      pushAvailable,
      ...(pushAvailable
        ? {}
        : { warning: "Push notifications are unavailable until the migration is applied." }),
    });
  } catch (error) {
    console.warn("[settings] save failed", { error: error instanceof Error ? error.name : "unknown" });
    return NextResponse.json(
      { error: "Failed to save settings" },
      { status: 500 },
    );
  }
}

