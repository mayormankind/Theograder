import { NextRequest, NextResponse } from "next/server";

/**
 * Defence in depth for cookie-authenticated mutations. SameSite=Lax already
 * blocks ordinary cross-site POST cookies; this also rejects a present Origin
 * or Referer that does not match the request host. Requests with neither
 * header (some same-origin clients) are allowed and still need auth.
 */
export function requireSameOrigin(request: NextRequest): NextResponse | null {
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  const candidate = origin || referer;
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    if (!host || url.host !== host) {
      return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
  }
  return null;
}

export function truncatedUserAgent(request: NextRequest): string | undefined {
  return request.headers.get("user-agent")?.slice(0, 240) || undefined;
}

export function deviceLabelFromUserAgent(userAgent: string | undefined): string {
  const ua = userAgent ?? "";
  if (/iPhone|iPad|iPod/i.test(ua)) return "iPhone or iPad";
  if (/Android/i.test(ua)) return "Android device";
  if (/Windows/i.test(ua)) return "Windows computer";
  if (/Macintosh|Mac OS/i.test(ua)) return "Mac";
  if (/Linux/i.test(ua)) return "Linux computer";
  return "This device";
}
