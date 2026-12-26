import { isValidMatric } from "@/lib/utils/matric";

/**
 * Finalisation gate: a result may be APPROVED only when the matric
 * is canonical, the stored total reconciles with counted question
 * scores, and any needs-review flags have been explicitly
 * acknowledged by the lecturer. Merged/flagged answers are never
 * silently finalised.
 */
export interface FinalisationInput {
  studentId: string | null | undefined;
  totalScore: number;
  questions: Array<{
    score: number;
    countedInTotal: boolean;
    needsReview?: boolean | null;
  }>;
  acknowledgeReview?: boolean;
}

export type FinalisationBlock =
  | "MATRIC_INVALID"
  | "TOTAL_MISMATCH"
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
  const countedTotal = input.questions
    .filter((q) => q.countedInTotal)
    .reduce((sum, q) => sum + q.score, 0);
  if (Math.abs(countedTotal - input.totalScore) > 0.11) {
    return {
      code: "TOTAL_MISMATCH",
      message:
        "The stored total does not match the counted question scores. Re-grade or correct the scores before approving.",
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
