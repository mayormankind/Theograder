import crypto from "crypto";

/**
 * Pin of everything that determines a grade, taken at claim time
 * and re-checked inside the save transaction. If the rubric or
 * the exam instruction changed while grading ran, the save is
 * refused (previous result preserved) instead of persisting a
 * grade computed against a rubric/instruction that no longer
 * exists.
 */
export interface GradingPin {
  rubricId: string;
  rubricVersion: number;
  rubricHash: string;
  instructionJson: string;
  selectionStrategy: string;
}

interface RubricQuestionLike {
  id: string;
  questionId: string;
  question: string;
  maxScore: number;
  points: Array<{ point: string; weight: number; maxScore: number }>;
}

export function rubricContentHash(questions: RubricQuestionLike[]): string {
  const canonical = [...questions]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((q) => ({
      id: q.id,
      questionId: q.questionId,
      question: q.question,
      maxScore: q.maxScore,
      points: q.points.map((p) => ({
        point: p.point,
        weight: p.weight,
        maxScore: p.maxScore,
      })),
    }));
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");
}

export function makeGradingPin(input: {
  rubricId: string;
  rubricVersion: number;
  questions: RubricQuestionLike[];
  parsedInstruction: unknown;
  selectionStrategy: string;
}): GradingPin {
  return {
    rubricId: input.rubricId,
    rubricVersion: input.rubricVersion,
    rubricHash: rubricContentHash(input.questions),
    instructionJson: JSON.stringify(input.parsedInstruction ?? null),
    selectionStrategy: input.selectionStrategy,
  };
}

export function gradingPinMatches(
  pin: GradingPin,
  current: {
    rubricId: string;
    rubricVersion: number;
    rubricIsActive: boolean;
    rubricExamId: string | null;
    examId: string;
    questions: RubricQuestionLike[];
      parsedInstruction: unknown;
    selectionStrategy: string;
  },
): boolean {
  return (
    current.rubricId === pin.rubricId &&
    current.rubricVersion === pin.rubricVersion &&
    current.rubricIsActive &&
    current.rubricExamId === current.examId &&
    rubricContentHash(current.questions) === pin.rubricHash &&
    JSON.stringify(current.parsedInstruction ?? null) ===
      pin.instructionJson &&
    current.selectionStrategy === pin.selectionStrategy
  );
}
