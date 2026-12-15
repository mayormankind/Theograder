import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  extractReviewFlags,
  reviewFlagFor,
  isMissingReviewColumnError,
} from "./segmentation-warnings";

describe("extractReviewFlags", () => {
  test("old AI service sends no warning fields: nothing flagged", () => {
    const flags = extractReviewFlags({ questions: [{ question: "Q1", score: 10 }] });
    assert.equal(reviewFlagFor(flags, "Q1").needsReview, false);
    assert.equal(reviewFlagFor(flags, "Q1").reviewReason, null);
  });

  test("per-question needs_review + review_reason", () => {
    const flags = extractReviewFlags({
      questions: [
        { question: "Q1", needs_review: true, review_reason: "Answer may be merged into Q2." },
        { question: "Q2" },
      ],
    });
    assert.deepEqual(reviewFlagFor(flags, "Q1"), {
      needsReview: true,
      reviewReason: "Answer may be merged into Q2.",
    });
    assert.equal(reviewFlagFor(flags, "Q2").needsReview, false);
  });

  test("top-level segmentation_warnings objects scoped by question", () => {
    const flags = extractReviewFlags({
      questions: [{ question: "Q1" }, { question: "Q2" }],
      segmentation_warnings: [{ question: "2", reason: "Segment boundary unclear." }],
    });
    assert.equal(reviewFlagFor(flags, "Q2").needsReview, true);
    assert.equal(reviewFlagFor(flags, "Q1").needsReview, false);
  });

  test("merged-into label is flagged, clean labels are not", () => {
    const flags = extractReviewFlags({
      questions: [{ question: "Q1" }, { question: "Q2" }, { question: "Q5" }],
      segmentation_warnings: [
        { question: "2", suspected_merged_into: "5", reason: "Heading inside Q5." },
      ],
    });
    assert.equal(reviewFlagFor(flags, "Q2").needsReview, true);
    assert.equal(reviewFlagFor(flags, "Q5").needsReview, true);
    assert.equal(reviewFlagFor(flags, "Q1").needsReview, false);
  });

  test("unscoped top-level warning applies to every question", () => {
    const flags = extractReviewFlags({
      questions: [{ question: "Q1" }],
      segmentation_warnings: ["Page order looked wrong."],
    });
    assert.equal(reviewFlagFor(flags, "Q1").needsReview, true);
    assert.match(reviewFlagFor(flags, "Q1").reviewReason ?? "", /Page order/);
  });

  test("string warning naming a question is scoped to it", () => {
    const flags = extractReviewFlags({
      questions: [{ question: "Q1" }, { question: "Q3" }],
      segmentation_warnings: ["Q1 may have been merged into another answer."],
    });
    assert.equal(reviewFlagFor(flags, "Q1").needsReview, true);
    assert.equal(reviewFlagFor(flags, "Q3").needsReview, false);
  });
});

describe("isMissingReviewColumnError", () => {
  test("Prisma P2022 counts, other errors do not", () => {
    assert.equal(isMissingReviewColumnError({ code: "P2022" }), true);
    assert.equal(
      isMissingReviewColumnError(new Error('column "needs_review" does not exist')),
      true,
    );
    assert.equal(isMissingReviewColumnError(new Error("connection refused")), false);
  });
});
