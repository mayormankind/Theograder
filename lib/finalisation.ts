import { isValidMatric } from "@/lib/utils/matric";

/**
 * Finalisation gate: a result may be APPROVED only when the matric
 * is canonical and not duplicated on another script in the exam,
 * the stored total reconciles with counted question scores and
 * does not exceed the denominator, and any needs-review flags
 * have been explicitly acknowledged by the lecturer.
 * Merged/flagged answers are never silently finalised.
 */
export interface FinalisationInput {
  studentId: string | null | undefined;
  totalScore: number;
  /** Denominator the total is out of, when known. */
  maxScore?: number | null;
  /** Another script in the same exam carries the same matric. */
  duplicateMatric?: boolean;
  questions: Array<{
    score: number;
    maxScore?: number;
    countedInTotal: boolean;
    needsReview?: boolean | null;
  }>;
  acknowledgeReview?: boolean;
}

export type FinalisationBlock =
  | "MATRIC_INVALID"
  | "MATRIC_DUPLICATE"
  | "TOTAL_MISMATCH"
  | "TOTAL_EXCEEDS_MAX"
  | "REVIEW_NOT_ACKNOWLEDGED";

export function finalisationBlock(
  input: FinalisationInput,
): { code: FinalisationBlock; message: string } | null {
  if (!input.studentId || !isValidMatric(input.studentId)) {
    return {
      code: "MATRIC_INVALID",
      message:
        "This script has no valid matric number yet. Correct the matric before approving.",
    };
  }
  if (input.duplicateMatric) {
    return {
      code: "MATRIC_DUPLICATE",
      message:
        "Another script in this exam has the same matric number. Resolve the duplicate before approving.",
    };
  }
  const counted = input.questions.filter((q) => q.countedInTotal);
  const countedTotal = counted.reduce((sum, q) => sum + q.score, 0);
  if (Math.abs(countedTotal - input.totalScore) > 0.11) {
    return {
      code: "TOTAL_MISMATCH",
      message:
        "The stored total does not match the counted question scores. Re-grade or correct the scores before approving.",
    };
  }
  const countedMax = counted.reduce(
    (sum, q) => sum + (typeof q.maxScore === "number" ? q.maxScore : 0),
    0,
  );
  const denominator =
    typeof input.maxScore === "number" && input.maxScore > 0
      ? input.maxScore
      : countedMax > 0
        ? countedMax
        : null;
  if (denominator !== null && input.totalScore > denominator + 0.11) {
    return {
      code: "TOTAL_EXCEEDS_MAX",
      message:
        "The total is higher than the maximum marks for the counted answers. Correct the scores before approving.",
    };
  }
  if (
    input.questions.some((q) => q.needsReview) &&
    input.acknowledgeReview !== true
  ) {
    return {
      code: "REVIEW_NOT_ACKNOWLEDGED",
      message:
        "Some answers are flagged for review (possibly merged). Review them and confirm acknowledgement before approving.",
    };
  }
  return null;
}

/**
 * Per-counted-answer confidence gate (round 5): ANY counted answer
 * below the lecturer's threshold needs review. An average must
 * never mask one low-confidence counted answer (e.g. 0.99 + 0.41
 * averaging over a 70% threshold). Excluded answers do not gate:
 * they do not contribute to the total. A counted answer with no
 * confidence at all counts as below threshold.
 */
export function isLowConfidenceCountedAnswer(
  question: { confidence?: number | null; countedInTotal: boolean },
  thresholdPct: number,
): boolean {
  if (!question.countedInTotal) return false;
  const confidence = question.confidence;
  if (typeof confidence !== "number" || !Number.isFinite(confidence)) {
    return true;
  }
  return confidence * 100 < thresholdPct;
}

export function hasLowConfidenceCountedAnswer(
  questions: Array<{ confidence?: number | null; countedInTotal: boolean }>,
  thresholdPct: number,
): boolean {
  return questions.some((q) => isLowConfidenceCountedAnswer(q, thresholdPct));
}

/**
 * Status for a freshly graded result. Auto-approval is allowed
 * only when nothing is flagged: low confidence (when auto-flag is
 * on), segmentation/needs-review flags and an invalid or duplicate
 * matric all force PENDING, however confident the grading was.
 * The full finalisation gate must also pass unacknowledged.
 */
export function initialResultStatus(input: {
  lowConfidenceFlagged: boolean;
  segmentationNeedsReview: boolean;
  studentId: string | null | undefined;
  duplicateMatric?: boolean;
  totalScore: number;
  maxScore: number;
  questions: FinalisationInput["questions"];
}): "PENDING" | "APPROVED" {
  if (input.lowConfidenceFlagged || input.segmentationNeedsReview) {
    return "PENDING";
  }
  const block = finalisationBlock({
    studentId: input.studentId,
    duplicateMatric: input.duplicateMatric,
    totalScore: input.totalScore,
    maxScore: input.maxScore,
    questions: input.questions,
    acknowledgeReview: false,
  });
  return block ? "PENDING" : "APPROVED";
}
