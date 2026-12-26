import { prisma } from '@/lib/prisma';
import { matchRosterMatric } from '@/lib/utils/roster-match';
import { aiFetch, readAiJson } from '@/lib/ai-service';
import { identityResponseSchema, parseAiResponse } from '@/lib/ai-schemas';
import { isValidMatric, normalizeMatric } from '@/lib/utils/matric';

/**
 * Fire-and-forget identity extraction. The verified file bytes are
 * sent to the AI service as multipart form data, server-side with
 * the shared secret; no signed URL is shared and the AI URL/secret
 * never reach the browser. Response contract is exactly
 * { matric, confidence }. Extracted matric values are not logged.
 * 429/504 are retryable later (left for a later pass); 401/503 are
 * configuration errors and are not retried.
 */
export async function extractAndSaveIdentity(
  scriptId: string,
  file: { bytes: Uint8Array; mimeType: string; filename?: string },
  options?: { roster?: string[] },
): Promise<void> {
  try {
    const formData = new FormData();
    formData.append(
      'file',
      new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }),
      // Generic name always: original filenames may carry identity.
      'script-upload',
    );
    const response = await aiFetch(
      '/extract-identity',
      { method: 'POST', body: formData },
      45_000,
    );
    if (!response.ok) {
      console.warn('[identity] extraction unavailable', { status: response.status });
      return;
    }
    const data = parseAiResponse(
      identityResponseSchema,
      await readAiJson<unknown>(response, 100_000),
    );
    if (!data?.matric || data.matric === 'UNKNOWN') return;
    // Low-confidence identity is left for the lecturer, never saved
    // as fact. Without a confidence, only a canonical matric saves.
    if (data.confidence !== undefined && data.confidence < 0.7) return;
    const normalised = normalizeMatric(data.matric);
    if (!normalised || !isValidMatric(normalised)) return;
    let studentId: string = normalised;
    if (options?.roster && options.roster.length > 0) {
      const rosterHit = matchRosterMatric(normalised, options.roster);
      if (rosterHit) studentId = rosterHit.match;
    }
    // Never overwrite a lecturer-confirmed matric: only fill an
    // empty/placeholder value.
    await prisma.script.updateMany({
      where: {
        id: scriptId,
        OR: [
          { studentId: null },
          { studentId: '' },
          { studentId: 'UNKNOWN' },
          { studentId: 'Not extracted' },
        ],
      },
      data: { studentId },
    });
  } catch (error) {
    console.warn('[identity] extraction failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
  }
}
