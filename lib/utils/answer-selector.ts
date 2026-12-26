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
      ? instruction.compulsory.length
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

export function selectAnswers(
  questions: GradedQuestion[],
  instruction: ParsedInstruction,
  strategy: "BEST_SCORE" | "FIRST_N" = "BEST_SCORE",
): SelectionResult {
  const totalMaxScore = requiredDenominator(questions, instruction);
  const { choiceCount, totalRequired } = requiredCounts(instruction);

  if (instruction.type === "ANSWER_ALL" || questions.length <= totalRequired) {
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
