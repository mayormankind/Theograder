/**
 * Canonical OCR warning contract shared with the AI service
 * (AI PR #6 head 19f54ec). Only these five codes may be sent to
 * /grade; anything else is rejected there with 422. The frontend
 * therefore canonicalises every warning it knows about locally:
 * unknown codes become ocr_low_quality (the flag is preserved,
 * provider/caller text is never echoed), pages are clamped, and
 * reasons are the canonical server text for the code/page.
 */
export interface CanonicalOcrWarning {
  code: string;
  page: number | null;
  reason: string;
}

const REASON_TEMPLATES: Record<string, string> = {
  ocr_page_failed:
    "OCR failed for {where}; that page was not transcribed and any answer on it is ungraded.",
  ocr_page_truncated:
    "OCR output for {where} was truncated; part of the page may be missing from the transcript.",
  ocr_page_incomplete:
    "OCR output for {where} was incomplete; the provider did not finish the page and part of it may be missing or refused.",
  ocr_low_quality:
    "OCR quality was flagged for lecturer review ({where}); the transcript may not faithfully represent the script.",
  ocr_text_truncated:
    "The OCR transcript exceeded the processing limit and was truncated; later answers may be missing.",
};

export const OCR_WARNING_CODES = Object.keys(REASON_TEMPLATES);

function canonicalPage(page: unknown): number | null {
  return typeof page === "number" &&
    Number.isInteger(page) &&
    page > 0 &&
    page <= 1000
    ? page
    : null;
}

export function canonicalOcrWarning(input: {
  code?: unknown;
  page?: unknown;
}): CanonicalOcrWarning {
  // Object.hasOwn, not `in`: prototype keys such as "toString" or
  // "constructor" must canonicalise to ocr_low_quality, never pass
  // through as a code the AI service would reject (or worse, echo).
  const code =
    typeof input.code === "string" && Object.hasOwn(REASON_TEMPLATES, input.code)
      ? input.code
      : "ocr_low_quality";
  const page = canonicalPage(input.page);
  const where = page ? `page ${page}` : "at least one page";
  return { code, page, reason: REASON_TEMPLATES[code].replace("{where}", where) };
}

/** Canonicalise, dedupe and cap a warning list from any source. */
export function canonicalOcrWarnings(value: unknown): CanonicalOcrWarning[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const warnings: CanonicalOcrWarning[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const warning = canonicalOcrWarning(entry as Record<string, unknown>);
    const key = `${warning.code}:${warning.page ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    warnings.push(warning);
    if (warnings.length >= 100) break;
  }
  return warnings;
}

/**
 * Parse the persisted warning state. `null` means unknown (legacy
 * cached OCR from before warnings were persisted, or malformed
 * state): the caller must re-OCR once to establish the truth
 * instead of grading cached text as if it were clean. An array
 * (possibly empty) is known state and may be reused.
 */
export function parsePersistedOcrWarnings(
  value: unknown,
): CanonicalOcrWarning[] | null {
  if (!Array.isArray(value)) return null;
  // A persisted array containing non-object entries is malformed
  // state, not known-clean: canonicalising would silently drop
  // them and could parse as [] (clean). Treat as unknown so the
  // caller re-OCRs once instead of grading cached text as clean.
  if (
    value.some(
      (entry) => !entry || typeof entry !== "object" || Array.isArray(entry),
    )
  ) {
    return null;
  }
  return canonicalOcrWarnings(value);
}

/** Merge local + echoed warnings; local knowledge is never dropped. */
export function mergeOcrWarnings(
  ...lists: Array<readonly CanonicalOcrWarning[] | undefined>
): CanonicalOcrWarning[] {
  return canonicalOcrWarnings(lists.flatMap((list) => [...(list ?? [])]));
}
