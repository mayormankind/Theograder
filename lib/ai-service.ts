import { isDeployedRuntime } from "@/lib/request-security";
import { prisma } from "@/lib/prisma";
import { consumeRateLimit } from "@/lib/rate-limit";
import { isMissingMigrationObjectError } from "@/lib/migration-compat";

/**
 * Server-side-only AI service client.
 * - AI_SERVICE_URL and AI_SERVICE_SHARED_SECRET never leave the server:
 *   no NEXT_PUBLIC_ variant, never returned to lecturers, never logged.
 * - Every request carries `x-theograder-ai-secret`.
 * - On deployed runtimes a missing/short secret or a non-HTTPS URL
 *   fails closed before any request is made.
 */
export class AiUnavailableError extends Error {
  readonly status: number;
  /** 429/504 upstream: safe to retry later. 401/503: configuration. */
  readonly retryable: boolean;
  readonly configError: boolean;
  constructor(status = 503, options?: { retryable?: boolean; configError?: boolean }) {
    super(
      options?.retryable
        ? "The AI service is busy. Please retry shortly; nothing was graded."
        : "The AI service is temporarily unavailable. Please try again shortly.",
    );
    this.name = "AiUnavailableError";
    this.status = status;
    this.retryable = options?.retryable ?? false;
    this.configError = options?.configError ?? status === 503;
  }
}

export function aiServiceConfig(): { baseUrl: string; secret: string } {
  const rawUrl = process.env.AI_SERVICE_URL?.trim();
  const secret = process.env.AI_SERVICE_SHARED_SECRET?.trim() ?? "";
  if (!rawUrl) {
    if (isDeployedRuntime()) throw new AiUnavailableError();
    return { baseUrl: "http://localhost:8000", secret };
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new AiUnavailableError();
  }
  if (url.username || url.password || url.search || url.hash) throw new AiUnavailableError();
  const isLocalhost = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
  if (isDeployedRuntime() && url.protocol !== "https:") throw new AiUnavailableError();
  if (!isDeployedRuntime() && url.protocol !== "https:" && !isLocalhost) {
    throw new AiUnavailableError();
  }
  // Host allowlist: the shared secret is only ever sent to the AI
  // service's own host. Default is Render (where it is deployed);
  // a custom domain must be listed exactly in
  // AI_SERVICE_ALLOWED_HOSTS (platform/env step, comma-separated).
  if (isDeployedRuntime() && !isLocalhost) {
    const configured = (process.env.AI_SERVICE_ALLOWED_HOSTS ?? "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean);
    const allowed =
      configured.length > 0
        ? configured.includes(url.hostname.toLowerCase())
        : url.hostname.toLowerCase().endsWith(".onrender.com");
    const isIpLiteral = /^[0-9.]+$/.test(url.hostname) || url.hostname.includes(":");
    if (!allowed || isIpLiteral) throw new AiUnavailableError();
  }
  if (isDeployedRuntime() && isLocalhost) throw new AiUnavailableError();
  if (isDeployedRuntime() && secret.length < 32) throw new AiUnavailableError();
  return { baseUrl: rawUrl.replace(/\/+$/, ""), secret };
}

export function aiHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const { secret } = aiServiceConfig();
  return {
    ...extra,
    ...(secret ? { "x-theograder-ai-secret": secret } : {}),
  };
}

const ALLOWED_AI_PATHS = new Set([
  "/",
  "/ocr",
  "/segment",
  "/grade",
  "/extract/from-document",
  "/extract/from-text",
  "/extract/health",
  "/extract-identity",
  "/similarity",
]);

/**
 * Fetch an allowlisted AI path with the shared secret, a hard timeout
 * and no redirect following. Upstream bodies are never surfaced to
 * callers as errors; only the status category is preserved.
 */
const EXPENSIVE_AI_PATHS = new Set([
  "/ocr", "/segment", "/grade",
  "/extract/from-document", "/extract/from-text",
  "/extract-identity", "/similarity",
]);
export const AI_GLOBAL_CONCURRENCY = 4;
export const AI_GLOBAL_DAILY_CALLS = 5000;

/**
 * Global AI semaphore: at most AI_GLOBAL_CONCURRENCY expensive calls
 * across every instance, via expiring DB leases claimed in a
 * serializable transaction. Returns a release function, or null when
 * full (caller fails retryable instead of piling onto the service).
 * Pre-migration (no lease table) the semaphore is skipped so today's
 * behaviour is preserved until rollout; daily caps fail closed via
 * the rate-limit table like every other limiter.
 */
async function acquireAiLease(kind: string, ttlMs: number): Promise<(() => Promise<void>) | null> {
  try {
    const lease = await prisma.$transaction(
      async (tx) => {
        await tx.aiLease.deleteMany({ where: { expiresAt: { lt: new Date() } } });
        const active = await tx.aiLease.count({
          where: { expiresAt: { gt: new Date() } },
        });
        if (active >= AI_GLOBAL_CONCURRENCY) return null;
        return tx.aiLease.create({
          data: { kind, expiresAt: new Date(Date.now() + ttlMs + 30_000) },
          select: { id: true },
        });
      },
      { isolationLevel: "Serializable" },
    );
    if (!lease) return null;
    return async () => {
      await prisma.aiLease.delete({ where: { id: lease.id } }).catch(() => {});
    };
  } catch (error) {
    if (isMissingMigrationObjectError(error)) return async () => {};
    // Serialization conflict = contention; treat as busy/retryable.
    return null;
  }
}

export async function aiFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = 60_000,
): Promise<Response> {
  if (!ALLOWED_AI_PATHS.has(path)) throw new AiUnavailableError(500);
  const { baseUrl } = aiServiceConfig();
  const headers = new Headers(init.headers);
  for (const [key, value] of Object.entries(aiHeaders())) headers.set(key, value);

  let release: (() => Promise<void>) | null = null;
  if (EXPENSIVE_AI_PATHS.has(path)) {
    const daily = await consumeRateLimit({
      action: "ai-global-daily", identifiers: ["global"],
      limit: AI_GLOBAL_DAILY_CALLS, windowSeconds: 24 * 60 * 60,
    });
    if (!daily.allowed) throw new AiUnavailableError(429, { retryable: true });
    release = await acquireAiLease(path, timeoutMs);
    if (!release) throw new AiUnavailableError(429, { retryable: true });
  }
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
      redirect: "error",
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (release) void release();
    if (error instanceof AiUnavailableError) throw error;
    console.warn("[ai] request failed", {
      path,
      error: error instanceof Error ? error.name : "unknown",
    });
    throw new AiUnavailableError();
  }
  if (!release) return response;
  if (!response.body) {
    void release();
    return response;
  }
  // Hold the lease until the body is fully consumed or cancelled:
  // upstream generation/streaming counts against concurrency, not
  // just time-to-headers.
  const releaseLease = release;
  let released = false;
  const releaseOnce = () => {
    if (!released) {
      released = true;
      void releaseLease();
    }
  };
  const reader = response.body.getReader();
  const leasedBody = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          releaseOnce();
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        releaseOnce();
        controller.error(error);
      }
    },
    async cancel(reason) {
      releaseOnce();
      await reader.cancel(reason).catch(() => {});
    },
  });
  return new Response(leasedBody, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/** Read a JSON body with a streaming byte cap; oversized/invalid fail closed. */
export async function readAiJson<T>(response: Response, maxBytes = 2_000_000): Promise<T> {
  const { readStreamWithCap } = await import("@/lib/stream-cap");
  let bytes: Uint8Array;
  try {
    bytes = await readStreamWithCap(response.body, maxBytes);
  } catch {
    throw new AiUnavailableError(502);
  }
  const text = new TextDecoder().decode(bytes);
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new AiUnavailableError(502);
  }
}

/**
 * Generic upstream failure: status category only, no upstream detail.
 * 429/504 are retryable later; 401/503 are configuration errors and
 * must never be retried blindly or turned into zero grades.
 */
export function aiUpstreamError(status: number): AiUnavailableError {
  if (status === 422) return new AiUnavailableError(422);
  if (status === 429) return new AiUnavailableError(429, { retryable: true });
  if (status === 504) return new AiUnavailableError(504, { retryable: true });
  if (status === 401 || status === 503) {
    return new AiUnavailableError(503, { configError: true });
  }
  return new AiUnavailableError(503);
}
