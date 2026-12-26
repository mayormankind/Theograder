import { normalizeQuestionLabel } from "./question-label";

/**
 * Guardrails for the grading pipeline (app/api/scripts/[scriptId]/process).
 *
 * Root cause these exist for: when AI segmentation fell back to a single
 * "Uncategorized" blob, no rubric label matched it, every question came
 * back answer_found=false with score 0, and the process route persisted
 * that all-zero result after deleting the previous one. A regrade could
 * therefore wipe a real score and replace it with 0.
 *
 * Every check here runs BEFORE the delete-and-replace transaction, so a
 * failed check preserves the previous result exactly as it was. The
 * route turns a failure into 422 (bad rubric / catastrophic drop, the
 * lecturer must act) or 503 (AI service output unusable, retry).
 */

/** OCR text at least this long is a real script, not a blank/header. */
export const SUBSTANTIAL_TEXT_CHARS = 200;

/** Recognised answer text at least this long cannot plausibly score 0
 *  on every question; all-zero then means the pipeline failed. */
export const SUBSTANTIAL_ANSWER_CHARS = 400;

export interface RubricQuestionLike {
  questionId: string;
  maxScore: number;
  points: { point: string; weight: number; maxScore: number }[];
}

export interface GuardrailFailure {
  code: string;
  message: string;
  /** 422 = fix the input / decide; 503 = transient AI-service failure. */
  status: 409 | 422 | 503;
  transient: boolean;
}

function fail(
  code: string,
  message: string,
  status: 422 | 503,
): GuardrailFailure {
  return { code, message, status, transient: status === 503 };
}

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/**
 * The rubric sent to the AI service must be gradeable: every question
 * has a unique recognisable label, a positive max, and at least one
 * marking point with text, a positive weight and a sane point max.
 * A rubric that fails here would otherwise grade as silent zeros
 * (the AI service emits 0 for a question with no points).
 */
export function validateRubric(
  questions: RubricQuestionLike[],
): GuardrailFailure | null {
  if (!questions.length) {
    return fail(
      "RUBRIC_EMPTY",
      "No rubric questions found for this exam. Add questions to the rubric before grading.",
      422,
    );
  }
  const seen = new Set<string>();
  for (const q of questions) {
    const label = normalizeQuestionLabel(q.questionId ?? "");
    if (!label) {
      return fail(
        "RUBRIC_LABEL_INVALID",
        `A rubric question has an unusable label ("${q.questionId}"). Rename it (for example "Q1") before grading. The script was NOT graded and any previous result is unchanged.`,
        422,
      );
    }
    if (seen.has(label)) {
      return fail(
        "RUBRIC_LABEL_DUPLICATE",
        `The rubric has two questions labelled "${q.questionId}". Labels must be unique before grading. The script was NOT graded and any previous result is unchanged.`,
        422,
      );
    }
    seen.add(label);
    if (!isFiniteNumber(q.maxScore) || q.maxScore <= 0) {
      return fail(
        "RUBRIC_MAX_INVALID",
        `Rubric question "${q.questionId}" has no positive maximum mark. Fix the rubric before grading. The script was NOT graded and any previous result is unchanged.`,
        422,
      );
    }
    if (!q.points?.length) {
      return fail(
        "RUBRIC_POINTS_MISSING",
        `Rubric question "${q.questionId}" has no marking points, so it can only score 0. Add marking points before grading. The script was NOT graded and any previous result is unchanged.`,
        422,
      );
    }
    for (const point of q.points) {
      if (!point.point?.trim()) {
        return fail(
          "RUBRIC_POINT_EMPTY",
          `A marking point on rubric question "${q.questionId}" is empty. Fix the rubric before grading. The script was NOT graded and any previous result is unchanged.`,
          422,
        );
      }
      if (!isFiniteNumber(point.weight) || point.weight <= 0) {
        return fail(
          "RUBRIC_WEIGHT_INVALID",
          `A marking point on rubric question "${q.questionId}" has an invalid weight. Weights must be positive numbers. The script was NOT graded and any previous result is unchanged.`,
          422,
        );
      }
      if (!isFiniteNumber(point.maxScore) || point.maxScore < 0) {
        return fail(
          "RUBRIC_POINT_MAX_INVALID",
          `A marking point on rubric question "${q.questionId}" has an invalid maximum mark. The script was NOT graded and any previous result is unchanged.`,
          422,
        );
      }
    }
  }
  return null;
}

export interface SegmentCoverage {
  recognisedLabels: string[];
  recognisedChars: number;
  unrecognisedLabels: string[];
  unrecognisedChars: number;
}

export function segmentCoverage(
  segments: Record<string, unknown>,
  expectedLabels: string[],
): SegmentCoverage {
  const expected = new Set(expectedLabels.map(normalizeQuestionLabel));
  const coverage: SegmentCoverage = {
    recognisedLabels: [],
    recognisedChars: 0,
    unrecognisedLabels: [],
    unrecognisedChars: 0,
  };
  for (const [key, value] of Object.entries(segments ?? {})) {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text) continue;
    if (expected.has(normalizeQuestionLabel(key))) {
      coverage.recognisedLabels.push(key);
      coverage.recognisedChars += text.length;
    } else {
      coverage.unrecognisedLabels.push(key);
      coverage.unrecognisedChars += text.length;
    }
  }
  return coverage;
}

/**
 * Segmentation output must contain at least one recognised, non-empty
 * answer when the script has substantial text. An "Uncategorized" blob
 * (the AI service's old fallback shape) is never a valid segment: it
 * matches no rubric question and grades everything 0.
 */
export function validateSegments(
  segments: Record<string, unknown>,
  expectedLabels: string[],
  extractedText: string,
): GuardrailFailure | null {
  const coverage = segmentCoverage(segments, expectedLabels);
  const substantial = (extractedText ?? "").trim().length >= SUBSTANTIAL_TEXT_CHARS;

  const uncategorised = coverage.unrecognisedLabels.some(
    (label) => label.trim().toLowerCase() === "uncategorized",
  );
  if (uncategorised && coverage.unrecognisedChars > 20) {
    return fail(
      "SEGMENTATION_UNCATEGORIZED",
      "The AI service could not separate this script into answers, so it was NOT graded and any previous result is unchanged. Please retry; if it keeps happening, check the script headings.",
      503,
    );
  }
  if (substantial && coverage.recognisedLabels.length === 0) {
    return fail(
      "SEGMENTATION_NO_RECOGNISED_ANSWERS",
      "No answers could be matched to the rubric questions in this script, so it was NOT graded and any previous result is unchanged. Please retry; if it keeps happening, check the script headings.",
      503,
    );
  }
  return null;
}

export interface GradedQuestionLike {
  question: string;
  score: number;
  confidence?: number;
  answer_found?: boolean;
  answer?: string;
}

/**
 * The grade response must be internally consistent and must not be an
 * all-zero wipe of a substantial script. `newTotal` is the selected
 * total the route would persist; `previous` is the current stored
 * result, if any. A catastrophic drop is refused unless the lecturer
 * explicitly forces it (route-level `force` flag), because the common
 * cause is a pipeline failure, not a student suddenly scoring ~0.
 */
export function validateGrade(args: {
  questions: GradedQuestionLike[];
  rubric: RubricQuestionLike[];
  segments: Record<string, unknown>;
  extractedText: string;
  newTotal: number;
  /** Max of the selected (counted) questions; total must not exceed it. */
  newMax?: number;
  previous: { totalScore: number; maxScore: number } | null;
  force?: boolean;
}): GuardrailFailure | null {
  const { questions, rubric, segments, extractedText, newTotal, previous } =
    args;
  const rubricByLabel = new Map(
    rubric.map((q) => [normalizeQuestionLabel(q.questionId), q]),
  );
  const coverage = segmentCoverage(
    segments,
    rubric.map((q) => q.questionId),
  );
  const substantialText =
    (extractedText ?? "").trim().length >= SUBSTANTIAL_TEXT_CHARS;

  // Exactly one entry per rubric label: duplicates would double-count
  // a question, unknown labels are rejected below, and a missing label
  // is only acceptable when the answer genuinely was not attempted /
  // not found (the route then writes an explicit zero row). A missing
  // label whose segment exists means grading silently dropped an
  // attempted answer.
  const seenLabels = new Set<string>();
  for (const q of questions) {
    const label = normalizeQuestionLabel(q.question ?? "");
    if (seenLabels.has(label)) {
      return fail(
        "GRADE_DUPLICATE_QUESTION",
        `The AI service returned two results for question "${q.question}". The script was NOT graded and any previous result is unchanged. Please retry.`,
        503,
      );
    }
    if (!rubricByLabel.has(label)) {
      return fail(
        "GRADE_UNKNOWN_QUESTION",
        `The AI service returned a result for unknown question "${q.question}". The script was NOT graded and any previous result is unchanged. Please retry.`,
        503,
      );
    }
    seenLabels.add(label);
  }
  if (!isFiniteNumber(newTotal) || newTotal < 0) {
    return fail(
      "GRADE_TOTAL_INVALID",
      "The AI service returned an impossible total. The script was NOT graded and any previous result is unchanged. Please retry.",
      503,
    );
  }
  if (
    args.newMax !== undefined &&
    (!isFiniteNumber(args.newMax) || args.newMax <= 0 || newTotal > args.newMax + 0.01)
  ) {
    return fail(
      "GRADE_TOTAL_EXCEEDS_MAX",
      "The graded total exceeds the maximum available marks. The script was NOT graded and any previous result is unchanged. Please retry.",
      503,
    );
  }

  let answerFoundCount = 0;
  for (const q of questions) {
    const rubricQ = rubricByLabel.get(normalizeQuestionLabel(q.question ?? ""));
    if (!rubricQ) {
      return fail(
        "GRADE_UNKNOWN_QUESTION",
        `The AI service returned a result for unknown question "${q.question}". The script was NOT graded and any previous result is unchanged. Please retry.`,
        503,
      );
    }
    if (!isFiniteNumber(q.score) || q.score < 0 || q.score > rubricQ.maxScore + 0.01) {
      return fail(
        "GRADE_SCORE_OUT_OF_RANGE",
        `The AI service returned an impossible score for question "${q.question}". The script was NOT graded and any previous result is unchanged. Please retry.`,
        503,
      );
    }
    if (
      q.confidence !== undefined &&
      (!isFiniteNumber(q.confidence) || q.confidence < 0 || q.confidence > 1)
    ) {
      return fail(
        "GRADE_CONFIDENCE_OUT_OF_RANGE",
        `The AI service returned an impossible confidence for question "${q.question}". The script was NOT graded and any previous result is unchanged. Please retry.`,
        503,
      );
    }
    // answer_found is authoritative when the service sends it; older
    // services omit it, so fall back to a non-empty answer/segment.
    const found =
      q.answer_found ??
      Boolean(
        q.answer?.trim() ||
          Object.entries(segments).some(
            ([k, v]) =>
              normalizeQuestionLabel(k) ===
                normalizeQuestionLabel(q.question) &&
              typeof v === "string" &&
              v.trim(),
          ),
      );
    if (found) answerFoundCount += 1;
  }

  const segmentLabels = new Set(
    Object.entries(segments)
      .filter(([, v]) => typeof v === "string" && v.trim())
      .map(([k]) => normalizeQuestionLabel(k)),
  );
  for (const rubricQ of rubric) {
    const label = normalizeQuestionLabel(rubricQ.questionId);
    if (!seenLabels.has(label) && segmentLabels.has(label)) {
      return fail(
        "GRADE_MISSING_QUESTION",
        `The AI service returned no result for question "${rubricQ.questionId}" even though an answer was found for it. The script was NOT graded and any previous result is unchanged. Please retry.`,
        503,
      );
    }
  }

  if (substantialText && answerFoundCount === 0) {
    return fail(
      "GRADE_NO_ANSWERS_FOUND",
      "The AI service found no answers in a script that has substantial text, so it was NOT graded and any previous result is unchanged. Please retry; if it keeps happening, check the script headings.",
      503,
    );
  }

  const allZero = questions.length > 0 && questions.every((q) => q.score === 0);
  if (
    allZero &&
    substantialText &&
    coverage.recognisedChars >= SUBSTANTIAL_ANSWER_CHARS
  ) {
    return fail(
      "GRADE_ALL_ZERO_SUBSTANTIAL",
      "Every question scored 0 even though substantial answers were found, which points to a grading failure rather than the student's work. The script was NOT graded and any previous result is unchanged. Please retry.",
      503,
    );
  }

  // Near-zero FIRST grade on a substantial script: with no previous
  // result the catastrophic-drop guard cannot fire, so a pipeline
  // failure would persist as a genuine-looking near-zero. Refuse
  // (lecturer may force after checking the script) when recognised
  // answers are substantial but the total is a tiny fraction of max.
  const rubricMax = rubric.reduce((sum, q) => sum + q.maxScore, 0);
  if (
    !args.force &&
    !previous &&
    substantialText &&
    coverage.recognisedChars >= SUBSTANTIAL_ANSWER_CHARS &&
    rubricMax > 0 &&
    newTotal <= Math.max(1, rubricMax * 0.02)
  ) {
    return fail(
      "GRADE_NEAR_ZERO_FIRST",
      `This script has substantial answers but graded near zero (${Math.round(newTotal * 10) / 10}/${rubricMax}), which points to a grading failure rather than the student's work. It was NOT graded. Retry, or replace anyway if the score is correct.`,
      422,
    );
  }

  if (
    !args.force &&
    previous &&
    previous.totalScore >= 10 &&
    newTotal <= Math.max(1, previous.totalScore * 0.25)
  ) {
    return fail(
      "CATASTROPHIC_SCORE_DROP",
      `This regrade would drop the score from ${previous.totalScore}/${previous.maxScore} to ${Math.round(newTotal * 10) / 10}, so the previous result was kept unchanged. Retry the regrade, or replace it anyway if the new score is correct.`,
      422,
    );
  }

  return null;
}
