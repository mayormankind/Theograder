import { normalizeQuestionLabel } from "./question-label";

export type InstructionType = 
  | 'ANSWER_ALL'
  | 'OPEN_CHOICE'
  | 'COMPULSORY_PLUS_CHOICE'

export type SelectionStrategy = 'BEST_SCORE' | 'FIRST_N'

export interface ParsedInstruction {
  type: InstructionType
  choiceCount: number        // how many questions to count
  compulsory: string[]       // e.g. ["Q1", "1"] if compulsory
  selectionStrategy: SelectionStrategy
  raw: string                // original instruction text
  fellBack: boolean          // true when the parser could not derive a rule and defaulted to ANSWER_ALL
  warning?: string           // human-readable reason for the fallback, when fellBack is true
}

export function parseExamInstruction(
  instruction: string
): ParsedInstruction {
  if (!instruction || !instruction.trim()) {
    const warning =
      'No exam instruction provided; defaulting to answer-all (all questions count).';
    console.warn('[instruction-parser] ' + warning);
    return {
      type: 'ANSWER_ALL',
      choiceCount: 999,
      compulsory: [],
      selectionStrategy: 'BEST_SCORE',
      raw: instruction || '',
      fellBack: true,
      warning,
    };
  }

  const text = instruction.toLowerCase().trim();

  // Detect number words and digits
  const numberWords: Record<string, number> = {
    'one': 1, 'two': 2, 'three': 3, 'four': 4,
    'five': 5, 'six': 6, 'seven': 7, 'eight': 8,
    'nine': 9, 'ten': 10
  };

  function extractNumber(str: string): number | null {
    // Try digit first
    const digitMatch = str.match(/\b(\d+)\b/);
    if (digitMatch) return parseInt(digitMatch[1]);
    // Try word (whole-word only: "someone" must not read as "one")
    for (const [word, val] of Object.entries(numberWords)) {
      if (new RegExp(`\\b${word}\\b`).test(str)) return val;
    }
    return null;
  }

  function extractCompulsoryQuestions(str: string): string[] {
    // Only the part before "and any ..." names compulsory questions;
    // numbers after it are the choice count, not compulsory labels.
    const head = str.split(/\band\s+any\b/i)[0];
    const labels = new Set<string>();
    for (const m of head.matchAll(/(?:question\s*|q)(\d+[a-z]?)/gi)) {
      labels.add(m[1].toLowerCase());
    }
    // "questions 1 and 2" / "question 1, 2 and 3" list form.
    const list = head.match(/questions?\s+([\d][\d\s,a-z]*)/i);
    if (list) {
      for (const m of list[1].matchAll(/\b(\d+[a-z]?)\b/gi)) {
        labels.add(m[1].toLowerCase());
      }
    }
    return [...new Set([...labels].map((l) => normalizeQuestionLabel(l)))];
  }

  // Pattern: "answer all questions"
  if (
    text.includes('answer all') || 
    text.includes('all questions') ||
    text.includes('attempt all')
  ) {
    return {
      type: 'ANSWER_ALL',
      choiceCount: 999,
      compulsory: [],
      selectionStrategy: 'BEST_SCORE',
      raw: instruction,
      fellBack: false,
    };
  }

  // Pattern: "answer question 1 and any other N"
  // or "answer question 1 and any N other"
  const compulsoryPlusPattern =
    /(?:answer|attempt)\s+questions?\s+[\d][^.;]*?and\s+any\s+(?:other\s+)?(\w+)/i;
  const compulsoryMatch = text.match(compulsoryPlusPattern);

  if (compulsoryMatch) {
    const choiceCount = extractNumber(compulsoryMatch[1]);
    const compulsory = extractCompulsoryQuestions(text);
    if (choiceCount !== null) {
      return {
        type: 'COMPULSORY_PLUS_CHOICE',
        choiceCount,
        compulsory,
        selectionStrategy: 'BEST_SCORE',
        raw: instruction,
        fellBack: false,
      };
    }
  }

  // Pattern: "answer any N questions" / "attempt any N"
  const openChoicePattern = 
    /(?:answer|attempt)\s+any\s+(\w+)\s+(?:of\s+\w+\s+)?questions?/i;
  const openMatch = text.match(openChoicePattern);

  if (openMatch) {
    const choiceCount = extractNumber(openMatch[1]);
    if (choiceCount !== null) {
      return {
        type: 'OPEN_CHOICE',
        choiceCount,
        compulsory: [],
        selectionStrategy: 'BEST_SCORE',
        raw: instruction,
        fellBack: false,
      };
    }
  }

  // Pattern: "answer N questions" (without "any")
  const simplePattern = 
    /(?:answer|attempt)\s+(\w+)\s+questions?/i;
  const simpleMatch = text.match(simplePattern);

  if (simpleMatch) {
    const choiceCount = extractNumber(simpleMatch[1]);
    if (choiceCount !== null && choiceCount < 20) {
      return {
        type: 'OPEN_CHOICE',
        choiceCount,
        compulsory: [],
        selectionStrategy: 'BEST_SCORE',
        raw: instruction,
        fellBack: false,
      };
    }
  }

  // Default: treat as answer all if parsing fails
  const warning =
    'Could not parse the exam instruction; defaulting to answer-all (all questions count).';
  console.warn('[instruction-parser] ' + warning);
  return {
    type: 'ANSWER_ALL',
    choiceCount: 999,
    compulsory: [],
    selectionStrategy: 'BEST_SCORE',
    raw: instruction,
    fellBack: true,
    warning,
  };
}

/**
 * Validate a stored parsedInstruction JSON value before it drives
 * selection. Anything malformed returns null (caller fails closed or
 * treats the exam as answer-all only when that is safe).
 */
export function validateParsedInstruction(
  value: unknown,
): ParsedInstruction | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const type = record.type;
  if (
    type !== "ANSWER_ALL" &&
    type !== "OPEN_CHOICE" &&
    type !== "COMPULSORY_PLUS_CHOICE"
  ) {
    return null;
  }
  const choiceCount = record.choiceCount;
  if (
    typeof choiceCount !== "number" ||
    !Number.isInteger(choiceCount) ||
    choiceCount < 0 ||
    choiceCount > 200
  ) {
    return null;
  }
  if (type !== "ANSWER_ALL" && choiceCount === 0) return null;
  const compulsory = record.compulsory;
  if (
    !Array.isArray(compulsory) ||
    compulsory.length > 50 ||
    compulsory.some(
      (entry) =>
        typeof entry !== "string" ||
        entry.length === 0 ||
        entry.length > 16 ||
        !/^[A-Za-z0-9 ()]+$/.test(entry),
    )
  ) {
    return null;
  }
  // Normalise + dedupe compulsory labels: "Q1", "1" and
  // "Question 1" are the same requirement and must count once,
  // otherwise the required count (and denominator) inflates and
  // extra answers silently count.
  const normalizedCompulsory = [
    ...new Set(
      (compulsory as string[]).map((entry) => normalizeQuestionLabel(entry)),
    ),
  ];
  if (normalizedCompulsory.some((entry) => !/^\d+[a-z]?$/.test(entry))) {
    return null;
  }
  if (type === "COMPULSORY_PLUS_CHOICE" && normalizedCompulsory.length === 0) {
    return null;
  }
  const strategy =
    record.selectionStrategy === "FIRST_N" ? "FIRST_N" : "BEST_SCORE";
  return {
    type,
    choiceCount,
    compulsory: normalizedCompulsory,
    selectionStrategy: strategy,
    raw: typeof record.raw === "string" ? record.raw.slice(0, 5000) : "",
    fellBack: record.fellBack === true,
    warning:
      typeof record.warning === "string"
        ? record.warning.slice(0, 500)
        : undefined,
  };
}
