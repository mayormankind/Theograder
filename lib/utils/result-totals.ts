// Pure helpers for keeping a result's stored total honest.
//
// Invariant: a result's stored totalScore must equal the sum of the scores
// of the questions marked countedInTotal (within rounding). Questions that
// are not counted (e.g. dropped by an "answer any N" rule) must never add
// to the total, and a lecturer-corrected question must never be hidden
// while its marks are included.

export interface CountableQuestion {
  score: number;
  countedInTotal?: boolean | null;
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Sum of the scores that count toward the total. */
export function sumCountedScores(questions: CountableQuestion[]): number {
  return round2(
    questions
      .filter((q) => q.countedInTotal !== false)
      .reduce((sum, q) => sum + q.score, 0),
  );
}

export interface TotalReconciliation {
  /** Sum of counted question scores. */
  countedSum: number;
  /** storedTotal - countedSum, rounded to 2dp. */
  difference: number;
  /** True when the stored total agrees with the counted answers. */
  matches: boolean;
}

/**
 * Compare the stored total against the counted answers. The default
 * tolerance covers totals stored rounded to 1 decimal place at grading
 * time; anything larger means the two numbers genuinely disagree and the
 * lecturer should be told, not shown two totals as if they agree.
 */
export function reconcileTotal(
  storedTotal: number,
  questions: CountableQuestion[],
  tolerance = 0.05,
): TotalReconciliation {
  const countedSum = sumCountedScores(questions);
  const difference = round2(storedTotal - countedSum);
  return {
    countedSum,
    difference,
    matches: Math.abs(difference) <= tolerance,
  };
}

/**
 * Plain-language reason stored on a question that selection dropped.
 * Written for a lecturer reading the breakdown, not for a log file.
 */
export function selectionExcludedReason(
  strategy: "BEST_SCORE" | "FIRST_N",
  score: number,
  maxScore: number,
): string {
  return strategy === "BEST_SCORE"
    ? `Not counted: only the best answers count toward the total, and this one scored lower (${round2(score)}/${maxScore}).`
    : "Not counted: the student answered more questions than required, and this one came after the limit.";
}

/**
 * Percentage denominator is the result's own maxScore (the selected
 * questions' maximum, e.g. 60 for answer-any-3-of-5), never the exam
 * totalMarks. Returns null when there is no usable denominator.
 */
export function scorePercentage(
  totalScore: number,
  maxScore: number,
): number | null {
  if (!Number.isFinite(totalScore) || !Number.isFinite(maxScore) || maxScore <= 0) {
    return null;
  }
  const pct = (totalScore / maxScore) * 100;
  return Math.min(100, Math.max(0, Math.round(pct * 100) / 100));
}
