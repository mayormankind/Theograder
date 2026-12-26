// Segmentation-warning parsing for the grading pipeline.
//
// The AI service may flag individual answers it is unsure it segmented
// correctly (for example an answer absorbed into another question).
// Grading still completes; the flag is persisted per question so the
// Results page can show "Needs review" and require the lecturer to
// acknowledge it before finalising.
//
// Tolerated shapes (older AI service versions send none of these):
//   per question:  needs_review / needsReview (bool),
//                  review_reason / reviewReason (string),
//                  segmentation_warning / segmentation_warnings
//                  (string or string[])
//   top level:     segmentation_warnings: array of strings, or objects
//                  like { question: "Q1", reason: "..." } /
//                  { question_id, message } / { label, warning }.
// A top-level warning with no question label applies to every question,
// so it is never silently dropped.

import { normalizeQuestionLabel } from "./question-label";

export interface ReviewFlag {
  needsReview: boolean;
  reviewReason: string | null;
}

export const NO_REVIEW: ReviewFlag = { needsReview: false, reviewReason: null };

function asReason(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    const parts = value
      .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());
    return parts.length ? parts.join(" ") : null;
  }
  return null;
}

function flagFromRecord(rec: Record<string, unknown>): ReviewFlag {
  const reason =
    asReason(rec.review_reason) ??
    asReason(rec.reviewReason) ??
    asReason(rec.segmentation_warning) ??
    asReason(rec.segmentation_warnings) ??
    asReason(rec.warning) ??
    asReason(rec.message) ??
    asReason(rec.reason);
  const flagged =
    rec.needs_review === true ||
    rec.needsReview === true ||
    rec.suspected_merged_answer === true ||
    rec.suspectedMergedAnswer === true ||
    reason !== null;
  return flagged
    ? {
        needsReview: true,
        reviewReason:
          reason ??
          "This answer may not have been read correctly. Please check it against the original script.",
      }
    : NO_REVIEW;
}

function merge(a: ReviewFlag, b: ReviewFlag): ReviewFlag {
  if (!a.needsReview) return b;
  if (!b.needsReview) return a;
  const reasons = [a.reviewReason, b.reviewReason].filter(
    (r, i, all): r is string => !!r && all.indexOf(r) === i,
  );
  return { needsReview: true, reviewReason: reasons.join(" ") || null };
}

/**
 * Build review flags keyed by normalised question label, plus a flag
 * that applies to every question (unscoped top-level warnings).
 */
export function extractReviewFlags(gradeData: {
  questions?: unknown;
  segmentation_warnings?: unknown;
  segmentationWarnings?: unknown;
  ocr_warnings?: unknown;
  ocrWarnings?: unknown;
  needs_review?: unknown;
  needsReview?: unknown;
}): { byLabel: Map<string, ReviewFlag>; forAll: ReviewFlag } {
  const byLabel = new Map<string, ReviewFlag>();
  let forAll: ReviewFlag = NO_REVIEW;

  const add = (label: unknown, flag: ReviewFlag) => {
    if (!flag.needsReview) return;
    if (typeof label === "string" && label.trim()) {
      const key = normalizeQuestionLabel(label);
      byLabel.set(key, merge(byLabel.get(key) ?? NO_REVIEW, flag));
    } else {
      forAll = merge(forAll, flag);
    }
  };

  if (Array.isArray(gradeData.questions)) {
    for (const q of gradeData.questions) {
      if (q && typeof q === "object") {
        const rec = q as Record<string, unknown>;
        add(rec.question ?? rec.question_id ?? rec.label, flagFromRecord(rec));
      }
    }
  }

  const topLevel = gradeData.segmentation_warnings ?? gradeData.segmentationWarnings;
  if (Array.isArray(topLevel)) {
    for (const warning of topLevel) {
      if (typeof warning === "string") {
        // e.g. "Q1 may have been merged into Q2" — scope it if a label
        // is named, otherwise it applies to the whole script.
        const named = warning.match(/\bQ\s?(\d+(?:\s?\([a-z]\))?)/i);
        add(named ? `Q${named[1].replace(/\s/g, "")}` : null, {
          needsReview: true,
          reviewReason: warning.trim(),
        });
      } else if (warning && typeof warning === "object") {
        const rec = warning as Record<string, unknown>;
        // A warning object is itself a flag even without needs_review.
        const flag = flagFromRecord(rec);
        const scopedFlag = flag.needsReview
          ? flag
          : {
              needsReview: true,
              reviewReason:
                "This answer may not have been read correctly. Please check it against the original script.",
            };
        add(
          rec.question ?? rec.question_id ?? rec.questionId ?? rec.label,
          scopedFlag,
        );
        // The answer another question may be merged into is uncertain too,
        // but only that answer: scoped warnings never flag the whole script.
        const mergedInto =
          rec.suspected_merged_into ?? rec.suspectedMergedInto;
        if (typeof mergedInto === "string" && mergedInto.trim()) {
          add(mergedInto, scopedFlag);
        }
      }
    }
  } else if (typeof topLevel === "string" && topLevel.trim()) {
    add(null, { needsReview: true, reviewReason: topLevel.trim() });
  }

  // Round 6: OCR warnings have no page-to-question mapping, so
  // they flag every question. A top-level needs_review with no
  // scoped flag is likewise never dropped.
  const ocrWarnings = gradeData.ocr_warnings ?? gradeData.ocrWarnings;
  if (Array.isArray(ocrWarnings)) {
    for (const warning of ocrWarnings) {
      if (typeof warning === "string" && warning.trim()) {
        add(null, { needsReview: true, reviewReason: warning.trim() });
      } else if (warning && typeof warning === "object") {
        const rec = warning as Record<string, unknown>;
        const reason =
          asReason(rec.reason) ?? asReason(rec.message) ?? asReason(rec.warning);
        add(null, {
          needsReview: true,
          reviewReason:
            reason ??
            "Part of this script may not have been read completely. Please check it against the original script.",
        });
      }
    }
  } else if (typeof ocrWarnings === "string" && ocrWarnings.trim()) {
    add(null, { needsReview: true, reviewReason: ocrWarnings.trim() });
  }
  if (
    (gradeData.needs_review === true || gradeData.needsReview === true) &&
    !forAll.needsReview &&
    ![...byLabel.values()].some((flag) => flag.needsReview)
  ) {
    add(null, {
      needsReview: true,
      reviewReason:
        "This script needs lecturer review before finalising. Please check it against the original script.",
    });
  }

  return { byLabel, forAll };
}

/** Flag for one question label, combining scoped and unscoped warnings. */
export function reviewFlagFor(
  flags: { byLabel: Map<string, ReviewFlag>; forAll: ReviewFlag },
  label: string,
): ReviewFlag {
  return merge(flags.forAll, flags.byLabel.get(normalizeQuestionLabel(label)) ?? NO_REVIEW);
}

/**
 * True when Prisma failed because the needs_review / review_reason
 * columns do not exist yet (migration not applied). Callers retry
 * without those fields so grading and results keep working in the
 * window between deploy and `prisma migrate deploy`.
 */
export function isMissingReviewColumnError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  const message = error instanceof Error ? error.message : String(error ?? "");
  return (
    code === "P2022" ||
    /needs_review|review_reason|needsReview|reviewReason/.test(message) &&
      /does not exist|not exist|unknown column|column/i.test(message)
  );
}
