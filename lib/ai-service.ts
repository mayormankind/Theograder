import { isDeployedRuntime } from "@/lib/request-security";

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
export async function aiFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = 60_000,
): Promise<Response> {
  if (!ALLOWED_AI_PATHS.has(path)) throw new AiUnavailableError(500);
  const { baseUrl } = aiServiceConfig();
  const headers = new Headers(init.headers);
  for (const [key, value] of Object.entries(aiHeaders())) headers.set(key, value);
  try {
    return await fetch(`${baseUrl}${path}`, {
      ...init,
      headers,
      redirect: "error",
      signal: init.signal ?? AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof AiUnavailableError) throw error;
    console.warn("[ai] request failed", {
      path,
      error: error instanceof Error ? error.name : "unknown",
    });
    throw new AiUnavailableError();
  }
}

/** Read a JSON body with a byte cap; oversized/invalid bodies fail closed. */
export async function readAiJson<T>(response: Response, maxBytes = 2_000_000): Promise<T> {
  const text = await response.text();
  if (text.length > maxBytes) throw new AiUnavailableError(502);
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
