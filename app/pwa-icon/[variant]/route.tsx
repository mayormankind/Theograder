import { ImageResponse } from "next/og";
import { PWA_BACKGROUND_COLOR, PWA_THEME_COLOR } from "@/lib/pwa";

/**
 * PWA icons generated from the real TheoGrader logo (public/logo.png) so the
 * installed app carries the same owl shield as the site and PDF exports.
 *
 * Variants:
 * - 192 / 512          standard install icons ("any" purpose)
 * - 512-maskable       logo kept inside the maskable safe zone on a
 *                      full-bleed green-black background
 * - 180                Apple touch icon (iOS applies its own corner mask)
 */

const VARIANTS = {
  "192": { size: 192, maskable: false },
  "512": { size: 512, maskable: false },
  "512-maskable": { size: 512, maskable: true },
  "180": { size: 180, maskable: false },
} as const;

type Variant = keyof typeof VARIANTS;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ variant: string }> },
) {
  const { variant } = await params;
  if (!(variant in VARIANTS)) {
    return new Response("Unknown icon variant", { status: 404 });
  }
  const { size, maskable } = VARIANTS[variant as Variant];

  // Load the logo from this deployment so preview and production icons match
  // the logo each one ships.
  const logoUrl = new URL("/logo.png", request.url);
  const logoResponse = await fetch(logoUrl);
  if (!logoResponse.ok) {
    return new Response("Logo unavailable", { status: 502 });
  }
  const logoBase64 = Buffer.from(await logoResponse.arrayBuffer()).toString(
    "base64",
  );
  const logoSrc = `data:image/png;base64,${logoBase64}`;

  // Maskable icons get cropped to circles/squircles by Android, so the logo
  // sits smaller, centred in the safe zone, on the green-black brand colour.
  // Standard icons use a cream tile with a green-black frame, echoing the
  // logo tile in the PDF report headers.
  const logoBox = maskable ? Math.round(size * 0.72) : Math.round(size * 0.86);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: maskable ? PWA_THEME_COLOR : PWA_BACKGROUND_COLOR,
          border: maskable
            ? "none"
            : `${Math.max(4, Math.round(size * 0.035))}px solid ${PWA_THEME_COLOR}`,
          boxSizing: "border-box",
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={logoSrc}
          alt=""
          width={logoBox}
          height={logoBox}
          style={{ objectFit: "contain" }}
        />
      </div>
    ),
    {
      width: size,
      height: size,
      headers: {
        "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      },
    },
  );
}
