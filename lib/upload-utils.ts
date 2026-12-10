import { prisma } from '@/lib/prisma';
import { matchRosterMatric } from '@/lib/utils/roster-match';

/**
 * Fire-and-forget helper: calls the AI service to extract a student's
 * matric number from an uploaded script, then persists the result.
 *
 * Extracted here from both /api/upload/route.ts and /api/upload/confirm/route.ts
 * to keep the logic in one place.
 *
 * Options:
 * - roster: an optional class list of expected matric numbers. When
 *   supplied, the extracted matric is fuzzy-matched against it and the
 *   roster spelling wins when it matches exactly or within 2 edits, which
 *   corrects OCR slips against a known-good list. No roster is plumbed
 *   through the upload flow today (there is no class-list upload UI), so
 *   callers omit it and extraction behaves as before; a future class-list
 *   upload only needs to pass its list here.
 */
export async function extractAndSaveIdentity(
  scriptId: string,
  fileUrl: string,
  aiServiceUrl: string,
  options?: { roster?: string[] },
): Promise<void> {
  try {
    const response = await fetch(`${aiServiceUrl}/extract-identity`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: fileUrl }),
    });

    if (!response.ok) return;

    const data = await response.json();

    if (data.matric && data.matric !== 'UNKNOWN') {
      let studentId: string = data.matric;

      if (options?.roster && options.roster.length > 0) {
        const rosterHit = matchRosterMatric(data.matric, options.roster);
        if (rosterHit) {
          console.log(
            `[Identity] Roster match for script ${scriptId}:`,
            `${data.matric} -> ${rosterHit.match}`,
            `(confidence ${rosterHit.confidence.toFixed(2)})`,
          );
          studentId = rosterHit.match;
        }
      }

      await prisma.script.update({
        where: { id: scriptId },
        data: {
          studentId,
        },
      });
      console.log(`[Identity] Extracted for script ${scriptId}:`, studentId);
    }
  } catch (err) {
    console.error('[Identity] extractAndSaveIdentity error:', err);
  }
}
