import { prisma } from '@/lib/prisma';
import { matchRosterMatric } from '@/lib/utils/roster-match';
import { aiFetch, readAiJson } from '@/lib/ai-service';
import { identityResponseSchema, parseAiResponse } from '@/lib/ai-schemas';
import { isValidMatric, normalizeMatric } from '@/lib/utils/matric';
import { demoteApprovedDuplicateResults, lockExamRow } from '@/lib/exam-lock';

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
    // Truncated/incomplete identity OCR never becomes identity.
    if (data?.needs_review || data?.truncated) return;
    if (!data?.matric || data.matric === 'UNKNOWN') return;
    // Incomplete identity is left for the lecturer, never saved as
    // fact: a matric without a confidence, or below the confidence
    // floor, does not become the script's identity.
    if (data.confidence === undefined || data.confidence < 0.7) return;
    const normalised = normalizeMatric(data.matric);
    if (!normalised || !isValidMatric(normalised)) return;
    let studentId: string = normalised;
    if (options?.roster && options.roster.length > 0) {
      const rosterHit = matchRosterMatric(normalised, options.roster);
      if (rosterHit) studentId = rosterHit.match;
    }
    // Never overwrite a lecturer-confirmed matric, and never change
    // identity once grading has started or finished: only fill an
    // empty/placeholder value on a still-UPLOADED script. A late
    // extraction landing after approval would otherwise rewrite
    // who an approved result belongs to.
    // Under the exam lock (round 5) so this identity write
    // serialises against approval/override/matric-correction
    // duplicate checks in the same exam.
    const owner = await prisma.script.findFirst({
      where: { id: scriptId },
      select: { examId: true, exam: { select: { createdById: true } } },
    });
    if (!owner) return;
    await prisma.$transaction(async (tx) => {
      if (!(await lockExamRow(tx, owner.examId, owner.exam.createdById))) {
        return;
      }
      const filled = await tx.script.updateMany({
        where: {
          id: scriptId,
          status: 'UPLOADED',
          OR: [
            { studentId: null },
            { studentId: '' },
            { studentId: 'UNKNOWN' },
            { studentId: 'Not extracted' },
          ],
        },
        data: { studentId },
      });
      if (filled.count === 1) {
        // Identity changed: bump any existing result version and
        // demote a previously approved duplicate on another script.
        await tx.result.updateMany({
          where: { scriptId },
          data: { version: { increment: 1 } },
        });
        await demoteApprovedDuplicateResults(tx, {
          examId: owner.examId,
          studentId,
          excludeScriptId: scriptId,
        });
      }
    });
  } catch (error) {
    console.warn('[identity] extraction failed', {
      error: error instanceof Error ? error.name : 'unknown',
    });
  }
}
