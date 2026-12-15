// Guardrail checks for the regrade-wipe root cause: segmentation
// falling back to "Uncategorized" graded every question 0 and the
// process route persisted it over the previous result.
// Run: bun test lib/utils/grading-guardrails.test.ts
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  validateRubric,
  validateSegments,
  validateGrade,
  type RubricQuestionLike,
} from "./grading-guardrails";

const LONG = "This answer explains the concept in real detail. ".repeat(20);

const rubric: RubricQuestionLike[] = [
  {
    questionId: "Q1",
    maxScore: 20,
    points: [{ point: "Defines the concept", weight: 1, maxScore: 10 }],
  },
  {
    questionId: "Q2",
    maxScore: 20,
    points: [{ point: "Gives an example", weight: 2, maxScore: 10 }],
  },
];

describe("validateRubric", () => {
  test("valid rubric passes", () => {
    assert.equal(validateRubric(rubric), null);
  });

  test("question with no points is refused (it could only score 0)", () => {
    const bad = [{ questionId: "Q1", maxScore: 20, points: [] }];
    assert.equal(validateRubric(bad)?.code, "RUBRIC_POINTS_MISSING");
    assert.equal(validateRubric(bad)?.status, 422);
  });

  test("non-positive weight and max are refused", () => {
    const badWeight = [
      {
        questionId: "Q1",
        maxScore: 20,
        points: [{ point: "x", weight: 0, maxScore: 10 }],
      },
    ];
    assert.equal(validateRubric(badWeight)?.code, "RUBRIC_WEIGHT_INVALID");
    const badMax = [
      {
        questionId: "Q1",
        maxScore: 0,
        points: [{ point: "x", weight: 1, maxScore: 10 }],
      },
    ];
    assert.equal(validateRubric(badMax)?.code, "RUBRIC_MAX_INVALID");
  });

  test("duplicate and unusable labels are refused", () => {
    const dup = [rubric[0], { ...rubric[1], questionId: "1" }];
    assert.equal(validateRubric(dup)?.code, "RUBRIC_LABEL_DUPLICATE");
    const blank = [{ ...rubric[0], questionId: "  " }];
    assert.equal(validateRubric(blank)?.code, "RUBRIC_LABEL_INVALID");
  });
});

describe("validateSegments", () => {
  test("Uncategorized blob is never valid", () => {
    const failure = validateSegments(
      { Uncategorized: LONG },
      ["Q1", "Q2"],
      LONG,
    );
    assert.equal(failure?.code, "SEGMENTATION_UNCATEGORIZED");
    assert.equal(failure?.status, 503);
    assert.equal(failure?.transient, true);
  });

  test("substantial text with no recognised answer is refused", () => {
    const failure = validateSegments({ "9": LONG }, ["Q1", "Q2"], LONG);
    assert.equal(failure?.code, "SEGMENTATION_NO_RECOGNISED_ANSWERS");
  });

  test("recognised non-empty segments pass", () => {
    assert.equal(
      validateSegments({ "1": LONG, "2": LONG }, ["Q1", "Q2"], LONG),
      null,
    );
  });

  test("short script with no segments is not blocked here", () => {
    assert.equal(validateSegments({}, ["Q1"], "Q1"), null);
  });
});

describe("validateGrade", () => {
  const segments = { "1": LONG, "2": LONG };
  const good = [
    { question: "Q1", score: 15, confidence: 0.9, answer_found: true },
    { question: "Q2", score: 12, confidence: 0.8, answer_found: true },
  ];

  test("normal grade passes, including over a previous result", () => {
    assert.equal(
      validateGrade({
        questions: good,
        rubric,
        segments,
        extractedText: LONG,
        newTotal: 27,
        previous: { totalScore: 25, maxScore: 40 },
      }),
      null,
    );
  });

  test("all-zero with substantial answers is refused (the wipe shape)", () => {
    const zeros = good.map((q) => ({ ...q, score: 0 }));
    const failure = validateGrade({
      questions: zeros,
      rubric,
      segments,
      extractedText: LONG,
      newTotal: 0,
      previous: { totalScore: 25, maxScore: 40 },
    });
    assert.equal(failure?.code, "GRADE_ALL_ZERO_SUBSTANTIAL");
    assert.equal(failure?.status, 503);
  });

  test("no answer_found on substantial text is refused", () => {
    const missing = good.map((q) => ({
      ...q,
      score: 0,
      answer_found: false,
    }));
    const failure = validateGrade({
      questions: missing,
      rubric,
      segments: {},
      extractedText: LONG,
      newTotal: 0,
      previous: null,
    });
    assert.equal(failure?.code, "GRADE_NO_ANSWERS_FOUND");
  });

  test("catastrophic drop is refused, force overrides only that check", () => {
    const dropped = [
      { question: "Q1", score: 2, confidence: 0.9, answer_found: true },
      { question: "Q2", score: 1, confidence: 0.8, answer_found: true },
    ];
    const args = {
      questions: dropped,
      rubric,
      segments,
      extractedText: LONG,
      newTotal: 3,
      previous: { totalScore: 32, maxScore: 40 },
    };
    assert.equal(validateGrade(args)?.code, "CATASTROPHIC_SCORE_DROP");
    assert.equal(validateGrade(args)?.status, 422);
    assert.equal(validateGrade({ ...args, force: true }), null);
  });

  test("moderate drop and small previous scores are allowed", () => {
    const moderate = [
      { question: "Q1", score: 9, answer_found: true },
      { question: "Q2", score: 8, answer_found: true },
    ];
    assert.equal(
      validateGrade({
        questions: moderate,
        rubric,
        segments,
        extractedText: LONG,
        newTotal: 17,
        previous: { totalScore: 32, maxScore: 40 },
      }),
      null,
    );
    assert.equal(
      validateGrade({
        questions: moderate.map((q) => ({ ...q, score: 0.5 })),
        rubric,
        segments: { "1": "short", "2": "short" },
        extractedText: "short script",
        newTotal: 1,
        previous: { totalScore: 6, maxScore: 40 },
      }),
      null,
    );
  });

  test("unknown question and out-of-range score are refused", () => {
    assert.equal(
      validateGrade({
        questions: [{ question: "Q9", score: 5, answer_found: true }],
        rubric,
        segments,
        extractedText: LONG,
        newTotal: 5,
        previous: null,
      })?.code,
      "GRADE_UNKNOWN_QUESTION",
    );
    assert.equal(
      validateGrade({
        questions: [{ question: "Q1", score: 99, answer_found: true }],
        rubric,
        segments,
        extractedText: LONG,
        newTotal: 99,
        previous: null,
      })?.code,
      "GRADE_SCORE_OUT_OF_RANGE",
    );
  });
});
