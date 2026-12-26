import { z } from "zod";
import { normalizeQuestionLabel } from "@/lib/utils/question-label";

/**
 * Shared rubric write validation. A rubric that cannot be graded
 * (empty points, zero weights, duplicate labels, point marks that do
 * not add up to the question mark) is rejected at write time instead
 * of producing silent zeros at grading time.
 */

export const rubricPointSchema = z.object({
  id: z.string().max(64).optional(),
  point: z.string().trim().min(1).max(2000),
  weight: z.number().finite().positive().max(100).default(1.0),
  maxScore: z.number().finite().min(0).max(1000),
});

export const rubricQuestionSchema = z.object({
  id: z.string().max(64).optional(),
  questionId: z.string().trim().min(1).max(32).optional(),
  question: z.string().trim().min(1).max(5000),
  maxScore: z.number().int().min(1).max(1000),
  points: z.array(rubricPointSchema).min(1).max(50),
});

export type RubricQuestionInput = z.infer<typeof rubricQuestionSchema>;

export function validateRubricQuestions(
  questions: RubricQuestionInput[],
): string | null {
  if (questions.length === 0) return "A rubric needs at least one question";
  const seen = new Set<string>();
  for (const [index, question] of questions.entries()) {
    const label = normalizeQuestionLabel(question.questionId ?? `Q${index + 1}`);
    if (!label || !/^[0-9a-z]+$/.test(label)) {
      return `Question ${index + 1} has an unusable label`;
    }
    if (seen.has(label)) {
      return `Two rubric questions share the label "${question.questionId ?? label}"`;
    }
    seen.add(label);
    if (
      question.points.length === 0 ||
      question.points.some(
        (point) =>
          !point.point.trim() ||
          !Number.isFinite(point.weight) ||
          point.weight <= 0 ||
          !Number.isFinite(point.maxScore) ||
          point.maxScore < 0,
      )
    ) {
      return `Question "${question.questionId ?? label}" has an invalid marking point`;
    }
    const pointTotal = question.points.reduce(
      (sum, point) => sum + point.maxScore,
      0,
    );
    if (pointTotal <= 0) {
      return `Question "${question.questionId ?? label}" has no positive marking points`;
    }
    // Point marks must not exceed the question mark; a small rounding
    // tolerance covers decimal splits.
    if (pointTotal > question.maxScore + 0.01) {
      return `Marking points for "${question.questionId ?? label}" add up to more than the question mark`;
    }
  }
  return null;
}
