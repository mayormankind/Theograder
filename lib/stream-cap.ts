/**
 * Read a web stream with a hard byte cap, aborting as soon as the cap
 * is exceeded instead of buffering the whole object first. Used for
 * signed-upload verification and script downloads so an oversized
 * stored object can never exhaust function memory.
 */
export class OversizedObjectError extends Error {
  constructor() {
    super("Stored object exceeds the authorised size");
    this.name = "OversizedObjectError";
  }
}

export async function readStreamWithCap(
  stream: ReadableStream<Uint8Array> | null,
  maxBytes: number,
): Promise<Uint8Array> {
  if (!stream) throw new Error("Empty response body");
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        // Stop the transfer immediately; do not buffer the rest.
        await reader.cancel().catch(() => {});
        throw new OversizedObjectError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/** Parse a Content-Length header; null when absent/invalid. */
export function contentLengthOf(headers: Headers): number | null {
  const raw = headers.get("content-length");
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}
