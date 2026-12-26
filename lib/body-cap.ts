import { NextRequest, NextResponse } from "next/server";
import { readStreamWithCap, OversizedObjectError } from "@/lib/stream-cap";

export const JSON_BODY_CAPS = {
  auth: 16 * 1024,
  small: 64 * 1024,
  rubric: 1024 * 1024,
  exam: 128 * 1024,
} as const;

/**
 * Read a JSON request body with a streaming byte cap. Content-Length
 * alone is not a cap (chunked bodies omit it), so the stream itself
 * is bounded before JSON.parse buffers anything.
 * Returns { body } or { error } (a ready 400/413 response).
 */
export async function readJsonWithCap(
  request: NextRequest,
  maxBytes: number,
): Promise<{ body: unknown; error: null } | { body: null; error: NextResponse }> {
  const declared = request.headers.get("content-length");
  if (declared && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) {
    return {
      body: null,
      error: NextResponse.json({ error: "Request body too large" }, { status: 413 }),
    };
  }
  let bytes: Uint8Array;
  try {
    bytes = await readStreamWithCap(request.body, maxBytes);
  } catch (error) {
    if (error instanceof OversizedObjectError) {
      return {
        body: null,
        error: NextResponse.json({ error: "Request body too large" }, { status: 413 }),
      };
    }
    return {
      body: null,
      error: NextResponse.json({ error: "Invalid request body" }, { status: 400 }),
    };
  }
  if (bytes.length === 0) return { body: null, error: null };
  try {
    return { body: JSON.parse(new TextDecoder().decode(bytes)) as unknown, error: null };
  } catch {
    return {
      body: null,
      error: NextResponse.json({ error: "Invalid request body" }, { status: 400 }),
    };
  }
}
