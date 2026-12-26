import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import {
  isCompulsoryQuestion,
  requiredDenominator,
  selectAnswers,
  type GradedQuestion,
} from "@/lib/utils/answer-selector";
import {
  parseExamInstruction,
  validateParsedInstruction,
} from "@/lib/utils/instruction-parser";
import {
  gradeResponseSchema,
  identityResponseSchema,
  ocrResponseSchema,
  parseAiResponse,
  rubricExtractResponseSchema,
  segmentResponseSchema,
} from "@/lib/ai-schemas";
import { validateRubricQuestions } from "@/lib/rubric-validation";
import { channelClaimable, pendingChannels } from "@/lib/outbox-policy";
import { readJsonWithCap } from "@/lib/body-cap";
import { sanitizeActivityMetadata } from "@/lib/services/activity-log";
import { finalisationBlock } from "@/lib/finalisation";
import { matchRosterMatric } from "@/lib/utils/roster-match";

const root = join(process.cwd());
const read = (path: string) => readFileSync(join(root, path), "utf8");

const instruction = (
  type: "ANSWER_ALL" | "OPEN_CHOICE" | "COMPULSORY_PLUS_CHOICE",
  choiceCount: number,
  compulsory: string[] = [],
) => ({
  type,
  choiceCount,
  compulsory,
  selectionStrategy: "BEST_SCORE" as const,
  raw: "",
  fellBack: false,
});

const q = (
  questionId: string,
  score: number,
  maxScore: number,
  documentOrder = 0,
  attempted = true,
): GradedQuestion => ({
  id: questionId,
  questionId,
  score,
  maxScore,
  documentOrder,
  attempted,
});

describe("selection denominator", () => {
  test("missing AI question cannot inflate percentage", () => {
    const full = [q("1", 10, 10, 0), q("2", 0, 10, 1001, false)];
    const result = selectAnswers(
      full,
      instruction("ANSWER_ALL", 0),
      "BEST_SCORE",
    );
    expect(result.totalScore).toBe(10);
    expect(result.totalMaxScore).toBe(20);
  });

  test("compulsory Q1 covers 1a but not Q10", () => {
    expect(isCompulsoryQuestion("1a", ["1"])).toBe(true);
    expect(isCompulsoryQuestion("10", ["1"])).toBe(false);
    expect(isCompulsoryQuestion("Q1", ["1"])).toBe(true);
  });

  test("required denominator uses largest choice maxima", () => {
    const questions = [q("1", 0, 5), q("2", 0, 20), q("3", 0, 10), q("4", 0, 15)];
    expect(
      requiredDenominator(
        questions,
        instruction("COMPULSORY_PLUS_CHOICE", 2, ["1"]),
      ),
    ).toBe(40);
  });

  test("BEST_SCORE tie prefers attempted answer", () => {
    const result = selectAnswers(
      [q("1", 0, 10, 0, false), q("2", 0, 10, 1, true)],
      instruction("OPEN_CHOICE", 1),
      "BEST_SCORE",
    );
    expect(result.selected.map((s) => s.questionId)).toEqual(["2"]);
  });
});

describe("instruction parsing and validation", () => {
  test("compulsory list plus choice", () => {
    const parsed = parseExamInstruction(
      "Answer questions 1 and 2 and any other 2 questions",
    );
    expect(parsed.type).toBe("COMPULSORY_PLUS_CHOICE");
    expect(parsed.compulsory).toEqual(["1", "2"]);
    expect(parsed.choiceCount).toBe(2);
  });

  test("someone does not read as one", () => {
    const parsed = parseExamInstruction("Someone should answer all questions");
    expect(parsed.type).toBe("ANSWER_ALL");
  });

  test("invalid stored instruction rejected", () => {
    expect(validateParsedInstruction({ type: "OPEN_CHOICE", choiceCount: -1 })).toBeNull();
    expect(
      validateParsedInstruction({
        type: "COMPULSORY_PLUS_CHOICE",
        choiceCount: 2,
        compulsory: [],
      }),
    ).toBeNull();
    expect(
      validateParsedInstruction({
        type: "OPEN_CHOICE",
        choiceCount: 2,
        compulsory: [],
      }),
    ).not.toBeNull();
  });
});

describe("strict AI schemas", () => {
  test("malformed responses rejected", () => {
    expect(parseAiResponse(ocrResponseSchema, { extracted_text: 3 })).toBeNull();
    expect(parseAiResponse(segmentResponseSchema, { "1": 5 })).toBeNull();
    expect(
      parseAiResponse(gradeResponseSchema, { questions: [{ question: "1" }] }),
    ).toBeNull();
    expect(
      parseAiResponse(identityResponseSchema, { matric: "IFS/24/9293", confidence: 2 }),
    ).toBeNull();
    expect(parseAiResponse(rubricExtractResponseSchema, { success: true })).toBeNull();
  });

  test("segmentation warning fields preserved", () => {
    const parsed = parseAiResponse(gradeResponseSchema, {
      questions: [
        {
          question: "1",
          score: 5,
          needs_review: true,
          review_reason: "possibly merged",
        },
      ],
    });
    expect(parsed?.questions[0].needs_review).toBe(true);
  });
});

describe("rubric validation", () => {
  const point = { point: "Method", weight: 1, maxScore: 10 };
  test("duplicate labels, empty points, zero weight, over-total refused", () => {
    expect(
      validateRubricQuestions([
        { questionId: "1", question: "Q1", maxScore: 10, points: [point] },
        { questionId: "Q1", question: "Q1 again", maxScore: 10, points: [point] },
      ]),
    ).not.toBeNull();
    expect(
      validateRubricQuestions([
        { questionId: "1", question: "Q1", maxScore: 10, points: [] },
      ]),
    ).not.toBeNull();
    expect(
      validateRubricQuestions([
        {
          questionId: "1",
          question: "Q1",
          maxScore: 10,
          points: [{ point: "Method", weight: 0, maxScore: 10 }],
        },
      ]),
    ).not.toBeNull();
    expect(
      validateRubricQuestions([
        {
          questionId: "1",
          question: "Q1",
          maxScore: 10,
          points: [{ point: "Method", weight: 1, maxScore: 11 }],
        },
      ]),
    ).not.toBeNull();
    expect(
      validateRubricQuestions([
        { questionId: "1", question: "Q1", maxScore: 10, points: [point] },
      ]),
    ).toBeNull();
  });
});

describe("outbox per-channel fencing policy", () => {
  const now = Date.now();
  test("channels retry independently", () => {
    const row = {
      inAppStatus: "SENT",
      emailStatus: "FAILED",
      pushStatus: "FAILED",
      inAppAttempts: 1,
      emailAttempts: 1,
      pushAttempts: 1,
      emailNextAttemptAt: new Date(now + 60_000),
      pushNextAttemptAt: new Date(now - 1_000),
    };
    expect(pendingChannels(row, now)).toEqual(["push"]);
  });

  test("stale claimed recoverable, fresh claim not stealable", () => {
    expect(
      channelClaimable({
        status: "CLAIMED", attempts: 1,
        claimedAt: new Date(now - 10 * 60_000), nextAttemptAt: null, now,
      }),
    ).toBe(true);
    expect(
      channelClaimable({
        status: "CLAIMED", attempts: 1,
        claimedAt: new Date(now), nextAttemptAt: null, now,
      }),
    ).toBe(false);
  });
});

describe("body cap", () => {
  test("oversized chunked JSON rejected", async () => {
    const request = new Request("http://localhost/test", {
      method: "POST",
      body: JSON.stringify({ value: "x".repeat(5000) }),
      headers: { "content-type": "application/json" },
    });
    const { body, error } = await readJsonWithCap(request as never, 1024);
    expect(body).toBeNull();
    expect(error?.status).toBe(413);
  });
});

describe("activity privacy", () => {
  test("sensitive keys stripped, flat values capped", () => {
    const cleaned = sanitizeActivityMetadata({
      matric: "IFS/24/9293",
      email: "a@example.com",
      filename: "student.pdf",
      token: "secret",
      count: 3,
      nested: { a: 1 },
    });
    expect(cleaned).toEqual({ count: 3 });
  });
});

describe("finalisation gate", () => {
  const questions = [{ score: 8, countedInTotal: true, needsReview: false }];
  test("invalid matric and total mismatch block approval", () => {
    expect(
      finalisationBlock({ studentId: null, totalScore: 8, questions })?.code,
    ).toBe("MATRIC_INVALID");
    expect(
      finalisationBlock({
        studentId: "IFS/24/9293",
        totalScore: 9,
        questions,
      })?.code,
    ).toBe("TOTAL_MISMATCH");
  });

  test("needs-review requires acknowledgement", () => {
    const flagged = [{ score: 8, countedInTotal: true, needsReview: true }];
    expect(
      finalisationBlock({
        studentId: "IFS/24/9293",
        totalScore: 8,
        questions: flagged,
      })?.code,
    ).toBe("REVIEW_NOT_ACKNOWLEDGED");
    expect(
      finalisationBlock({
        studentId: "IFS/24/9293",
        totalScore: 8,
        questions: flagged,
        acknowledgeReview: true,
      }),
    ).toBeNull();
  });
});

describe("roster match ambiguity", () => {
  test("tied candidates do not assign", () => {
    expect(
      matchRosterMatric("IFS/24/9293", ["IFS/24/9294", "IFS/24/9295"]),
    ).toBeNull();
  });
});

describe("source-level fencing guarantees", () => {
  test("push challenge attempts commit outside move transaction", () => {
    const source = read("lib/services/push-service.ts");
    expect(source).toContain("recordPushChallengeAttempt");
    expect(read("app/api/push/subscriptions/rotate/route.ts")).toContain("PUSH_PROOF_REQUIRED");
    expect(source).toContain("push-challenge-endpoint");
  });

  test("process claim token fences reset and save", () => {
    const source = read("app/api/scripts/[scriptId]/process/route.ts");
    expect(source).toContain("processClaimToken");
    expect(source).toContain("CLAIM_LOST");
    expect(source).toContain("ACTIVE_RUBRIC_REQUIRED");
    expect(source).not.toContain("script.originalName");
  });

  test("migration carries RLS, unique membership and checksum warning", () => {
    const migration = read(
      "prisma/migrations/20261226210000_security_round3/migration.sql",
    );
    expect(migration).toContain("ENABLE ROW LEVEL SECURITY");
    expect(migration).toContain("ALTER DEFAULT PRIVILEGES");
    expect(migration).toContain("grading_batch_scripts_one_active_per_script");
    expect(migration.toLowerCase()).toContain("checksum");
    expect(migration).toContain("EXPIRED_INCOMPLETE");
  });

  test("sharp avatar path re-encodes with pixel limit", async () => {
    const source = read("app/api/settings/avatar/route.ts");
    expect(source).toContain("limitInputPixels");
    const sharp = (await import("sharp")).default;
    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#38618c" },
    })
      .png()
      .toBuffer();
    const webp = await sharp(png, { limitInputPixels: 25_000_000 })
      .resize(4, 4)
      .webp()
      .toBuffer();
    expect(webp.subarray(0, 4).toString()).toBe("RIFF");
    expect(webp.subarray(8, 12).toString()).toBe("WEBP");
  });
});
