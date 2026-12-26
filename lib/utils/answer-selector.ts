import { ParsedInstruction } from "./instruction-parser";
import { normalizeQuestionLabel } from "./question-label";

export interface GradedQuestion {
  id: string;
  questionId: string;
  score: number;
  maxScore: number;
  documentOrder: number;
  /** True when an answer segment was found; breaks BEST_SCORE ties. */
  attempted?: boolean;
}

export interface SelectionResult {
  selected: GradedQuestion[];
  excluded: GradedQuestion[];
  totalScore: number;
  /**
   * Required denominator from the full rubric and selection rule,
   * never from only the questions the AI happened to return. Missing
   * answers therefore cannot inflate the percentage.
   */
  totalMaxScore: number;
  selectionApplied: boolean;
  strategy: string;
}

/**
 * Compulsory matching is exact after label normalisation, except a
 * whole-question compulsory label ("1") also covers its lettered
 * parts ("1a", "1b"). It never covers a different question whose
 * label merely starts with the same digits ("1" vs "10").
 */
export function isCompulsoryQuestion(
  questionId: string,
  compulsoryList: string[],
): boolean {
  const norm = normalizeQuestionLabel(questionId);
  return compulsoryList.some((entry) => {
    const compulsory = normalizeQuestionLabel(entry);
    if (!compulsory) return false;
    if (norm === compulsory) return true;
    return (
      /^\d+$/.test(compulsory) &&
      norm.startsWith(compulsory) &&
      /^[a-z]$/.test(norm.slice(compulsory.length))
    );
  });
}

function requiredCounts(instruction: ParsedInstruction): {
  compulsoryCount: number;
  choiceCount: number;
  totalRequired: number;
} {
  const choiceCount = Math.max(0, Math.floor(instruction.choiceCount) || 0);
  const compulsoryCount =
    instruction.type === "COMPULSORY_PLUS_CHOICE"
      ? new Set(instruction.compulsory.map(normalizeQuestionLabel)).size
      : 0;
  return {
    compulsoryCount,
    choiceCount,
    totalRequired:
      instruction.type === "ANSWER_ALL"
        ? Number.POSITIVE_INFINITY
        : compulsoryCount + choiceCount,
  };
}

/**
 * Denominator for a selection rule over the FULL rubric question set:
 * compulsory marks plus the largest choiceCount maxima among the
 * remaining questions (the most a student could attain under the
 * rule). ANSWER_ALL is the whole rubric total.
 */
export function requiredDenominator(
  questions: GradedQuestion[],
  instruction: ParsedInstruction | null,
): number {
  if (!instruction || instruction.type === "ANSWER_ALL") {
    return questions.reduce((sum, q) => sum + q.maxScore, 0);
  }
  const { choiceCount } = requiredCounts(instruction);
  const compulsory =
    instruction.type === "COMPULSORY_PLUS_CHOICE"
      ? questions.filter((q) =>
          isCompulsoryQuestion(q.questionId, instruction.compulsory),
        )
      : [];
  const pool = questions.filter((q) => !compulsory.includes(q));
  const topChoiceMax = [...pool]
    .sort((a, b) => b.maxScore - a.maxScore)
    .slice(0, choiceCount)
    .reduce((sum, q) => sum + q.maxScore, 0);
  return compulsory.reduce((sum, q) => sum + q.maxScore, 0) + topChoiceMax;
}

/**
 * A selection rule is only safe against a rubric when every
 * compulsory label matches at least one rubric question and the
 * choice count fits the remaining pool. An absent compulsory
 * question must fail closed: silently dropping it shrinks the
 * denominator and lets other answers substitute for a required
 * one. Duplicate rubric labels are likewise unsafe.
 */
export function selectionInstructionError(
  questions: GradedQuestion[],
  instruction: ParsedInstruction | null,
): string | null {
  const labels = questions.map((q) => normalizeQuestionLabel(q.questionId));
  if (new Set(labels).size !== labels.length) {
    return "The rubric has duplicate question labels, so answer selection cannot be applied safely.";
  }
  if (!instruction || instruction.type === "ANSWER_ALL") return null;
  if (instruction.type === "COMPULSORY_PLUS_CHOICE") {
    const compulsory = [
      ...new Set(instruction.compulsory.map(normalizeQuestionLabel)),
    ];
    for (const label of compulsory) {
      if (!questions.some((q) => isCompulsoryQuestion(q.questionId, [label]))) {
        return "A compulsory question in the exam instruction is not in the rubric, so the script cannot be graded safely. Fix the instruction or the rubric and retry.";
      }
    }
    const matched = questions.filter((q) =>
      isCompulsoryQuestion(q.questionId, compulsory),
    ).length;
    if (instruction.choiceCount > questions.length - matched) {
      return "The exam instruction asks for more optional answers than the rubric has questions, so the script cannot be graded safely.";
    }
  }
  if (
    instruction.type === "OPEN_CHOICE" &&
    instruction.choiceCount > questions.length
  ) {
    return "The exam instruction asks for more answers than the rubric has questions, so the script cannot be graded safely.";
  }
  return null;
}

export function selectAnswers(
  questions: GradedQuestion[],
  instruction: ParsedInstruction,
  strategy: "BEST_SCORE" | "FIRST_N" = "BEST_SCORE",
): SelectionResult {
  const totalMaxScore = requiredDenominator(questions, instruction);
  const { choiceCount } = requiredCounts(instruction);

  const matchedCompulsory =
    instruction.type === "COMPULSORY_PLUS_CHOICE"
      ? questions.filter((q) =>
          isCompulsoryQuestion(q.questionId, instruction.compulsory),
        ).length
      : 0;
  const effectiveRequired =
    instruction.type === "ANSWER_ALL"
      ? Number.POSITIVE_INFINITY
      : matchedCompulsory + choiceCount;
  if (instruction.type === "ANSWER_ALL" || questions.length <= effectiveRequired) {
    return {
      selected: questions,
      excluded: [],
      totalScore: questions.reduce((s, q) => s + q.score, 0),
      totalMaxScore,
      selectionApplied: instruction.type !== "ANSWER_ALL",
      strategy,
    };
  }

  const selected: GradedQuestion[] = [];
  let pool: GradedQuestion[] = [...questions];

  if (
    instruction.type === "COMPULSORY_PLUS_CHOICE" &&
    instruction.compulsory.length > 0
  ) {
    const compulsoryQs = pool.filter((q) =>
      isCompulsoryQuestion(q.questionId, instruction.compulsory),
    );
    selected.push(...compulsoryQs);
    pool = pool.filter(
      (q) => !isCompulsoryQuestion(q.questionId, instruction.compulsory),
    );
  }

  const remaining =
    instruction.type === "COMPULSORY_PLUS_CHOICE"
      ? choiceCount
      : choiceCount - selected.length;

  if (remaining > 0 && pool.length > 0) {
    if (strategy === "BEST_SCORE") {
      const sorted = [...pool].sort(
        (a, b) =>
          b.score - a.score ||
          Number(b.attempted ?? false) - Number(a.attempted ?? false) ||
          a.documentOrder - b.documentOrder,
      );
      selected.push(...sorted.slice(0, remaining));
    } else {
      const ordered = [...pool].sort(
        (a, b) => a.documentOrder - b.documentOrder,
      );
      selected.push(...ordered.slice(0, remaining));
    }
  }

  const selectedIds = new Set(selected.map((q) => q.id));
  const excluded = questions.filter((q) => !selectedIds.has(q.id));

  return {
    selected,
    excluded,
    totalScore: selected.reduce((s, q) => s + q.score, 0),
    totalMaxScore,
    selectionApplied: true,
    strategy,
  };
}

export interface OverrideSelectionRow {
  id: string;
  questionId: string;
  /** Score AFTER the lecturer override is applied. */
  score: number;
  maxScore: number;
  countedInTotal: boolean;
  /** Persisted document order; null on pre-round-5 rows. */
  documentOrder?: number | null;
  attempted?: boolean;
}

/**
 * Re-selection after a lecturer score override (round 5). This
 * always re-runs selection over the corrected scores, not only
 * when the corrected question was previously excluded:
 * - BEST_SCORE: lowering a counted score below an excluded answer
 *   reselects that excluded answer in and drops the lowered one.
 * - FIRST_N: selection follows document order only; score changes
 *   never move an answer in or out.
 * Legacy rows without a persisted documentOrder fall back to the
 * counted set encoding the original order (counted answers first),
 * which preserves the FIRST_N set exactly and only affects
 * BEST_SCORE tie-breaks.
 */
export function reselectionAfterOverride(
  rows: OverrideSelectionRow[],
  instruction: ParsedInstruction,
  strategy: "BEST_SCORE" | "FIRST_N",
): SelectionResult & { countedIds: Set<string> } {
  const graded: GradedQuestion[] = rows.map((row, index) => ({
    id: row.id,
    questionId: row.questionId,
    score: row.score,
    maxScore: row.maxScore,
    documentOrder:
      typeof row.documentOrder === "number" && Number.isFinite(row.documentOrder)
        ? row.documentOrder
        : row.countedInTotal
          ? index
          : 1000 + index,
    attempted: row.attempted,
  }));
  const selection = selectAnswers(graded, instruction, strategy);
  return {
    ...selection,
    countedIds: new Set(selection.selected.map((q) => q.id)),
  };
}
