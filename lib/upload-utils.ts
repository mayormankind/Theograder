import { prisma } from '@/lib/prisma';
import { matchRosterMatric } from '@/lib/utils/roster-match';
import { aiFetch, readAiJson } from '@/lib/ai-service';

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
      file.filename ?? 'script-upload',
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
    const data = await readAiJson<{ matric?: string; confidence?: number }>(
      response, 100_000,
    );
    if (data.matric && data.matric !== 'UNKNOWN' && data.matric.length <= 64) {
      let studentId: string = data.matric;
      if (options?.roster && options.roster.length > 0) {
        const rosterHit = matchRosterMatric(data.matric, options.roster);
        if (rosterHit) studentId = rosterHit.match;
      }
      await prisma.script.update({
        where: { id: scriptId },
        data: { studentId },
        select: { id: true },
      });
    }
  } catch (error) {
    console.warn('[identity] extraction failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
  }
}
