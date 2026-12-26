import { NextRequest, NextResponse } from "next/server";

/** True on Vercel Preview/Production or any production Node runtime. */
export function isDeployedRuntime(): boolean {
  return (
    process.env.VERCEL_ENV === "preview" ||
    process.env.VERCEL_ENV === "production" ||
    process.env.NODE_ENV === "production"
  );
}

/** Pure predicate behind requireSameOrigin, unit-tested directly. */
export function isExactSameOrigin(input: {
  origin: string | null;
  host: string | null;
  deployed: boolean;
  fetchSite?: string | null;
}): boolean {
  const { origin, host, deployed, fetchSite } = input;
  if (!origin || !host) return false;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    return false;
  }
  if (url.host !== host) return false;
  if (deployed ? url.protocol !== "https:" : url.protocol !== "https:" && url.protocol !== "http:") {
    return false;
  }
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return false;
  return true;
}

/**
 * Exact same-origin check for every cookie-authenticated (and every
 * credential-accepting) mutation. Origin is required: browsers always
 * send it on same-origin POST/PUT/PATCH/DELETE fetches. On deployed
 * runtimes the Origin must be HTTPS and its host must equal the Host
 * header exactly. Localhost HTTP is allowed only outside deployed
 * runtimes.
 */
export function requireSameOrigin(request: NextRequest): NextResponse | null {
  const ok = isExactSameOrigin({
    origin: request.headers.get("origin"),
    host: request.headers.get("host"),
    deployed: isDeployedRuntime(),
    fetchSite: request.headers.get("sec-fetch-site"),
  });
  return ok
    ? null
    : NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403 });
}

function isIpLiteral(value: string): boolean {
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(value)) {
    return value.split(".").every((part) => Number(part) <= 255);
  }
  // IPv6 literal (no zone id, no brackets): hex groups and colons,
  // at least one colon, no triple colon.
  return (
    value.length <= 45 &&
    value.includes(":") &&
    !value.includes(":::") &&
    /^[0-9a-fA-F:]+$/.test(value)
  );
}

/**
 * Client IP for rate limiting, with minimal header trust. The
 * first X-Forwarded-For entry is client-supplied on many setups
 * (an attacker prepends a fresh one per request and rotates
 * buckets), so it is never used. The platform-set x-real-ip wins;
 * otherwise the LAST forwarded hop (appended by the nearest
 * trusted proxy) is used. Anything unparseable buckets together
 * as "unknown" rather than minting a fresh bucket per request.
 */
export function clientIpFromHeaders(headers: {
  realIp: string | null;
  forwardedFor: string | null;
}): string {
  const realIp = headers.realIp?.trim() ?? "";
  if (isIpLiteral(realIp)) return realIp.toLowerCase();
  const hops = (headers.forwardedFor ?? "")
    .split(",")
    .map((hop) => hop.trim())
    .filter(Boolean);
  const last = hops[hops.length - 1] ?? "";
  return isIpLiteral(last) ? last.toLowerCase() : "unknown";
}

export function clientIp(request: NextRequest): string {
  return clientIpFromHeaders({
    realIp: request.headers.get("x-real-ip"),
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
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

/** Private, no-store cache headers for authenticated API/export responses. */
export const PRIVATE_NO_STORE = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
} as const;

export function privateJson(
  data: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): NextResponse {
  return NextResponse.json(data, {
    status: init.status ?? 200,
    headers: { ...PRIVATE_NO_STORE, ...(init.headers ?? {}) },
  });
}

/**
 * Reject oversized multipart bodies BEFORE formData() parses (and
 * buffers) them. Browsers always send Content-Length for FormData;
 * a missing/chunked length on these routes is refused.
 */
export function requireMultipartWithinLimit(
  request: NextRequest,
  maxBytes: number,
): NextResponse | null {
  const raw = request.headers.get("content-length");
  if (!raw || !/^\d+$/.test(raw.trim())) {
    return NextResponse.json(
      { error: "Content-Length is required for uploads" },
      { status: 411 },
    );
  }
  if (Number(raw) > maxBytes) {
    return NextResponse.json(
      { error: "Upload is too large" },
      { status: 413 },
    );
  }
  return null;
}
