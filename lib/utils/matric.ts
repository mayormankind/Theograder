// lib/utils/matric.ts
// Canonical matric-number normalisation — TypeScript twin of
// Theo-ai-service app/utils/matric.py. Keep the two in sync; both implement
// the same rule below, and both must change together.
//
// Canonical form: DEPT/YY/NNNN
//   (department letters / 2-digit year / 3-5 digit serial, slash-separated)
//   e.g. IFS/24/9293
//
// Rule:
//   1. If the input carries a label (Matric / ID / No. / Candidate's Number),
//      take the text after the label, up to the end of the line.
//   2. Uppercase; collapse spaces around slashes; drop remaining spaces and
//      dashes (a dash in the serial is just a separator, e.g. "92-93" -> "9293").
//   3. Slash form: split on "/". The department part is letter-normalised
//      (step 4); the year keeps its last 2 digits; the serial keeps its digits.
//   4. Department letter normalisation — applied ONLY to the department part:
//      "1" -> "I", "5" -> "S", "0" -> "O" (classic OCR confusions).
//      Nothing else is guessed: a "J" stays a "J", so "JF5/24/9315"
//      normalises to "JFS/24/9315", NOT to "IFS/24/9315" (an earlier comment
//      overclaimed that J -> I; that never happened).
//   5. Concatenated form (no slashes, e.g. "IFS12419279"): the leading run of
//      letters/digit-confusions is the department; the remaining digits are
//      year (first 2) + serial (rest, 3-5 digits). A leading "1" on an
//      8-digit run is dropped first — OCR commonly misreads "/" as "1", so
//      "IFS12419279" is "IFS" + "1" (slash) + "24" + "19279".
//   6. Anything that does not parse cleanly returns undefined. The normaliser
//      never invents a matric that the text does not support; callers decide
//      what to do with undefined (leave blank, keep the raw text for a lecturer
//      to edit, or flag for review).

// OCR digit confusions, applied to the department (letter) part only.
const LETTER_FIXES: Record<string, string> = { "1": "I", "5": "S", "0": "O" };

const LABEL_RE =
  /(?:candidate'?s?\s+number|matric(?:ulation)?(?:\s+(?:no\.?|number))?|id|no\.?)\s*[:\-]?\s*([^\n]+)/i;

const CANONICAL_RE = /^[A-Z]{2,5}\/\d{2}\/\d{3,5}$/;

// A slash-form matric appearing anywhere in free text.
const SLASH_TOKEN_RE = /[A-Z0-9]{2,5}\/\d{2,4}\/[A-Z0-9]*\d{3,6}/g;
// A concatenated matric appearing anywhere in free text.
const CONCAT_TOKEN_RE = /\b[0-9]?[A-Z]{2,5}[0-9]{5,8}\b/g;

/** True only for the canonical DEPT/YY/NNNN form. */
export function isValidMatric(value: string | null | undefined): boolean {
  return !!value && CANONICAL_RE.test(value.trim());
}

/** Letter-normalise a department part: 1->I, 5->S, 0->O; drop the rest. */
function normaliseDept(rawDept: string): string {
  const cleaned = rawDept.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const fixed = [...cleaned].map((c) => LETTER_FIXES[c] ?? c).join("");
  return fixed.replace(/[^A-Z]/g, "");
}

/** Split a concatenated digit run into [year, serial], or null. */
function splitConcatenatedDigits(digits: string): [string, string] | null {
  if (digits.length === 8 && digits.startsWith("1")) {
    // OCR misread a "/" as "1" between dept and year.
    digits = digits.slice(1);
  }
  if (digits.length >= 5 && digits.length <= 7) {
    return [digits.slice(0, 2), digits.slice(2)];
  }
  return null;
}

/**
 * Normalise one matric candidate (or labelled free text) to DEPT/YY/NNNN.
 * Returns undefined when the text does not support a clean matric.
 */
export function normalizeMatric(raw: string): string | undefined {
  if (!raw) return undefined;

  // 1. Find the matric area near a label, else use the whole input.
  const m = raw.match(LABEL_RE);
  const candidate = m ? m[1].trim() : raw.trim();

  // 2. Collapse spaces around slashes; drop remaining spaces and dashes.
  const cleaned = candidate
    .replace(/\s*\/\s*/g, "/")
    .replace(/[\s-]+/g, "")
    .toUpperCase();

  // 3. Slash-separated form.
  const parts = cleaned.split("/");
  if (parts.length >= 3) {
    const dept = normaliseDept(parts[0]);
    const year = parts[1].replace(/\D/g, "").slice(-2);
    const serial = parts.slice(2).join("").replace(/\D/g, "");
    if (
      dept &&
      dept.length >= 2 &&
      dept.length <= 5 &&
      year.length === 2 &&
      serial.length >= 3 &&
      serial.length <= 5
    ) {
      return `${dept}/${year}/${serial}`;
    }
    return undefined;
  }

  // 5. Concatenated form: leading letters/digit-confusions, then digits.
  const m2 = cleaned.match(/^([A-Z105]{2,5})(\d{5,8})$/);
  if (m2) {
    const deptRaw = m2[1];
    const digits = m2[2];
    // A trailing "1" on the dept run is far more likely a "/" OCR
    // misread as "1" (the usual separator) than a dept ending in "I",
    // so try that split first: "IFS12419279" -> IFS + 1 + 24 + 19279.
    if (deptRaw.endsWith("1") && deptRaw.length > 2) {
      const alt = splitConcatenatedDigits("1" + digits);
      if (alt) {
        const dept = normaliseDept(deptRaw.slice(0, -1));
        if (dept && dept.length >= 2 && dept.length <= 5) {
          return `${dept}/${alt[0]}/${alt[1]}`;
        }
      }
    }
    const dept = normaliseDept(deptRaw);
    const split = splitConcatenatedDigits(digits);
    if (dept && dept.length >= 2 && dept.length <= 5 && split) {
      return `${dept}/${split[0]}/${split[1]}`;
    }
  }

  return undefined;
}

/**
 * Find and normalise a matric number anywhere in free (OCR) text.
 * Returns undefined when no clean matric is present.
 */
export function extractMatric(text: string): string | undefined {
  if (!text) return undefined;

  // Labelled form first ("Matric No: IFS/24/9293").
  const found = normalizeMatric(text);
  if (found) return found;

  const upper = text.toUpperCase();
  // Slash-form token anywhere in the text.
  for (const token of upper.match(SLASH_TOKEN_RE) ?? []) {
    const hit = normalizeMatric(token);
    if (hit) return hit;
  }
  // Concatenated token anywhere in the text.
  for (const token of upper.match(CONCAT_TOKEN_RE) ?? []) {
    const hit = normalizeMatric(token);
    if (hit) return hit;
  }

  return undefined;
}
