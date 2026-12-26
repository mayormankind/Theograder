import { NextResponse } from "next/server";
import { getPushConfig } from "@/lib/services/push-service";

export const runtime = "nodejs";

export async function GET() {
  const config = getPushConfig();
  return NextResponse.json(
    { configured: config.configured, publicKey: config.publicKey },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } },
  );
}
