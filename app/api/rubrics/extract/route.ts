import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/session';
import { requireMultipartWithinLimit, requireSameOrigin } from '@/lib/request-security';
import { aiFetch, AiUnavailableError, aiUpstreamError, readAiJson } from '@/lib/ai-service';
import { consumeRateLimit, rateLimitedResponse } from '@/lib/rate-limit';
import { normalizeRubricMime, sniffMime } from '@/lib/file-validation';
import { rubricExtractResponseSchema, parseAiResponse } from '@/lib/ai-schemas';
import { readJsonWithCap, JSON_BODY_CAPS } from '@/lib/body-cap';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_CHARS = 100_000;
export const maxDuration = 180;

async function limited(userId: string): Promise<NextResponse | null> {
  const result = await consumeRateLimit({
    action: 'ai-rubric-extract', identifiers: [`user:${userId}`],
    limit: 20, windowSeconds: 60 * 60,
  });
  if (!result.allowed) return rateLimitedResponse(result);
  const daily = await consumeRateLimit({
    action: 'ai-rubric-extract-daily', identifiers: [`user:${userId}`],
    limit: 60, windowSeconds: 24 * 60 * 60,
  });
  return daily.allowed ? null : rateLimitedResponse(daily);
}

function genericFailure(error: unknown): NextResponse {
  const status = error instanceof AiUnavailableError ? error.status : 503;
  const retryable = error instanceof AiUnavailableError && error.retryable;
  return NextResponse.json(
    {
      success: false,
      retryable,
      error: retryable
        ? 'Rubric extraction is busy. Please retry shortly.'
        : 'Rubric extraction is temporarily unavailable. Please try again shortly.',
    },
    { status: status === 422 ? 422 : retryable ? 503 : 503 },
  );
}

export async function POST(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  const limitResponse = await limited(session.userId!);
  if (limitResponse) return limitResponse;
  try {
    const tooLarge = requireMultipartWithinLimit(request, MAX_FILE_BYTES + 64 * 1024);
    if (tooLarge) return tooLarge;
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: 'File too large. Maximum size is 10MB' }, { status: 400 });
    }
    const mime = normalizeRubricMime(file.type, file.name);
    if (!mime) {
      return NextResponse.json(
        { error: 'Invalid file type. Only PDF, JPEG, PNG and WebP files are allowed' },
        { status: 400 },
      );
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (sniffMime(bytes) !== mime) {
      return NextResponse.json({ error: 'File content does not match its type' }, { status: 400 });
    }
    const aiFormData = new FormData();
    aiFormData.append('file', new Blob([bytes], { type: mime }), 'rubric-upload');
    const response = await aiFetch(
      '/extract/from-document',
      { method: 'POST', body: aiFormData },
      120_000,
    );
    if (!response.ok) {
      console.warn('[ai] rubric document extraction failed', { status: response.status });
      return genericFailure(aiUpstreamError(response.status));
    }
    const result = parseAiResponse(
      rubricExtractResponseSchema,
      await readAiJson<unknown>(response),
    );
    if (!result?.success || !result.rubric) {
      return NextResponse.json(
        { success: false, error: 'Could not extract a rubric from this document.' },
        { status: 422 },
      );
    }
    return NextResponse.json({
      success: true,
      rubric: result.rubric,
      confidence: result.confidence ?? null,
    });
  } catch (error) {
    console.warn('[ai] rubric document extraction unavailable', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return genericFailure(error);
  }
}

export async function PUT(request: NextRequest) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  const limitResponse = await limited(session.userId!);
  if (limitResponse) return limitResponse;
  try {
    const { body: rawBody, error: bodyError } = await readJsonWithCap(request, JSON_BODY_CAPS.rubric);
    if (bodyError) return bodyError;
    const body = rawBody as { text?: unknown } | null;
    const text = typeof body?.text === 'string' ? body.text : '';
    if (!text.trim()) {
      return NextResponse.json({ error: 'No text provided' }, { status: 400 });
    }
    if (text.length > MAX_TEXT_CHARS) {
      return NextResponse.json({ error: 'Text is too long to extract from.' }, { status: 400 });
    }
    const aiFormData = new FormData();
    aiFormData.append('text', text);
    const response = await aiFetch(
      '/extract/from-text',
      { method: 'POST', body: aiFormData },
      60_000,
    );
    if (!response.ok) {
      console.warn('[ai] rubric text extraction failed', { status: response.status });
      return genericFailure(aiUpstreamError(response.status));
    }
    const result = parseAiResponse(
      rubricExtractResponseSchema,
      await readAiJson<unknown>(response),
    );
    if (!result?.success || !result.rubric) {
      return NextResponse.json(
        { success: false, error: 'Could not extract a rubric from this text.' },
        { status: 422 },
      );
    }
    return NextResponse.json({
      success: true,
      rubric: result.rubric,
      confidence: result.confidence ?? null,
    });
  } catch (error) {
    console.warn('[ai] rubric text extraction unavailable', {
      error: error instanceof Error ? error.name : 'unknown',
    });
    return genericFailure(error);
  }
}

/** Status only. The AI URL and secret are never disclosed. */
export async function GET(request: NextRequest) {
  const session = await requireAuth(request);
  if (session instanceof NextResponse) return session;
  const healthLimit = await consumeRateLimit({
    action: 'ai-health', identifiers: [`user:${session.userId}`, 'global'],
    limit: 30, windowSeconds: 60,
  });
  if (!healthLimit.allowed) return rateLimitedResponse(healthLimit);
  try {
    const response = await aiFetch('/', { method: 'GET' }, 5_000);
    return NextResponse.json(
      { status: response.ok ? 'healthy' : 'unhealthy' },
      { status: response.ok ? 200 : 503 },
    );
  } catch {
    return NextResponse.json({ status: 'unhealthy' }, { status: 503 });
  }
}
