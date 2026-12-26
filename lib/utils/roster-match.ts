// lib/utils/roster-match.ts
// Fuzzy-match an OCR matric string against a class list / roster of expected
// matric numbers.
//
// Both sides are normalised with the canonical rule first
// (lib/utils/matric.ts), then matched exactly, then by close edit distance.
// Returns the roster matric and a confidence, or null when nothing is close
// enough — it never invents a matric that is not on the roster.
//
// NOTE: no roster is plumbed through the upload flow today (there is no
// class-list upload UI and no roster stored per exam). The helper is wired
// into extractAndSaveIdentity() behind an optional `roster` parameter so a
// future class-list upload can pass its list straight in. Until then, callers
// simply omit the parameter and identity extraction behaves as before.
import { normalizeMatric } from "./matric";

export interface RosterMatch {
  /** The roster matric, in canonical DEPT/YY/NNNN form. */
  match: string;
  /** 1 for an exact match, lower for an edit-distance match. */
  confidence: number;
  /** Levenshtein distance between the normalised OCR and roster strings. */
  distance: number;
}

// Accept a close match only when it is at most 2 edits away and at least
// 80% similar — tight enough that a genuinely different matric (different
// serial digits) is not silently swapped for a classmate's.
const MAX_DISTANCE = 2;
const MIN_CONFIDENCE = 0.8;

function levenshtein(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(
        prev[j] + 1,
        prev[j - 1] + 1,
        diag + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diag = tmp;
    }
  }
  return prev[b.length];
}

/**
 * Match an OCR matric string against a roster of expected matric numbers.
 * Returns null when the OCR string cannot be normalised, the roster is
 * empty, or no roster entry is close enough.
 */
export function matchRosterMatric(
  ocrMatric: string,
  roster: string[],
): RosterMatch | null {
  const normalisedOcr = normalizeMatric(ocrMatric);
  if (!normalisedOcr || roster.length === 0) return null;

  const normalisedRoster = roster
    .map((entry) => normalizeMatric(entry))
    .filter((entry): entry is string => !!entry);

  // Exact match first.
  const exact = normalisedRoster.find((entry) => entry === normalisedOcr);
  if (exact) return { match: exact, confidence: 1, distance: 0 };

  // Closest edit-distance match.
  let best: RosterMatch | null = null;
  let tied = false;
  for (const candidate of normalisedRoster) {
    const distance = levenshtein(normalisedOcr, candidate);
    if (best && distance === best.distance && candidate !== best.match) tied = true;
    if (!best || distance < best.distance) {
      tied = false;
      const maxLen = Math.max(normalisedOcr.length, candidate.length);
      best = {
        match: candidate,
        confidence: 1 - distance / maxLen,
        distance,
      };
    }
  }

  if (
    best &&
    !tied &&
    best.distance <= MAX_DISTANCE &&
    best.confidence >= MIN_CONFIDENCE
  ) {
    return best;
  }
  return null;
}
