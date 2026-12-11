// Invariant checks for result totals. No test runner is configured in
// this repo yet; these use node:test so they run with no extra install:
//   bun test lib/utils/result-totals.test.ts
// (or any runner that understands node:test once one is added.)
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { reconcileTotal, sumCountedScores } from "./result-totals";
import { selectAnswers } from "./answer-selector";
import type { ParsedInstruction } from "./instruction-parser";

const answerAnyThree: ParsedInstruction = {
  type: "OPEN_CHOICE",
  choiceCount: 3,
  compulsory: [],
  selectionStrategy: "BEST_SCORE",
  raw: "Answer any 3 questions",
  fellBack: false,
};

// Mirrors the pilot script that exposed the bug: Q1's answer was absorbed
// into another question during segmentation, so it scored 0 and was not
// counted; the lecturer later credited it 19 by hand.
const pilotQuestions = [
  { id: "q1", questionId: "Q1", score: 0, maxScore: 20, documentOrder: 0 },
  { id: "q2", questionId: "Q2", score: 0, maxScore: 20, documentOrder: 1 },
  { id: "q3", questionId: "Q3", score: 8.77, maxScore: 20, documentOrder: 2 },
  { id: "q4", questionId: "Q4", score: 12.82, maxScore: 20, documentOrder: 3 },
  { id: "q5", questionId: "Q5", score: 0, maxScore: 20, documentOrder: 4 },
];

describe("sumCountedScores", () => {
  it("only adds up counted questions", () => {
    assert.equal(
      sumCountedScores([
        { score: 19, countedInTotal: true },
        { score: 0, countedInTotal: false },
        { score: 8.77, countedInTotal: true },
        { score: 12.82, countedInTotal: true },
        { score: 0, countedInTotal: false },
      ]),
      40.59,
    );
  });
});

describe("reconcileTotal", () => {
  it("flags a stored total that includes a hidden not-counted score", () => {
    // Stored total was the sum of every row (40.59) while the counted
    // answers only added up to 21.59: a 19-mark difference.
    const check = reconcileTotal(40.59, [
      { score: 19, countedInTotal: false },
      { score: 0, countedInTotal: true },
      { score: 8.77, countedInTotal: true },
      { score: 12.82, countedInTotal: true },
      { score: 0, countedInTotal: false },
    ]);
    assert.equal(check.countedSum, 21.59);
    assert.equal(check.difference, 19);
    assert.equal(check.matches, false);
  });

  it("accepts totals stored rounded to 1 decimal place", () => {
    const check = reconcileTotal(40.6, [
      { score: 19, countedInTotal: true },
      { score: 8.77, countedInTotal: true },
      { score: 12.82, countedInTotal: true },
    ]);
    assert.equal(check.matches, true);
  });
});

describe("overriding a not-counted question re-runs selection", () => {
  it("counts the corrected question and drops the lowest counted one", () => {
    const corrected = pilotQuestions.map((q) =>
      q.questionId === "Q1" ? { ...q, score: 19 } : q,
    );
    const selection = selectAnswers(corrected, answerAnyThree, "BEST_SCORE");
    assert.deepEqual(
      selection.selected.map((q) => q.questionId).sort(),
      ["Q1", "Q3", "Q4"],
    );
    assert.equal(Math.round(selection.totalScore * 100) / 100, 40.59);

    // Invariant: stored total = sum of counted scores after the swap.
    const rows = corrected.map((q) => ({
      score: q.score,
      countedInTotal: selection.selected.some((s) => s.id === q.id),
    }));
    assert.equal(reconcileTotal(selection.totalScore, rows).matches, true);
  });

  it("leaves a corrected question out if it still does not earn a place", () => {
    const corrected = pilotQuestions.map((q) =>
      q.questionId === "Q5" ? { ...q, score: 5 } : q,
    );
    const withQ1Credited = corrected.map((q) =>
      q.questionId === "Q1" ? { ...q, score: 19 } : q,
    );
    const selection = selectAnswers(withQ1Credited, answerAnyThree, "BEST_SCORE");
    assert.deepEqual(
      selection.selected.map((q) => q.questionId).sort(),
      ["Q1", "Q3", "Q4"],
    );
  });
});
