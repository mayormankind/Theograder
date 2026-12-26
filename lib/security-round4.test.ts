import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { normalizeEmail } from "@/lib/email-address";
import { isSingleParsedRecipient } from "@/lib/services/email-service";
import { finalisationBlock, initialResultStatus } from "@/lib/finalisation";
import {
  requiredDenominator,
  selectAnswers,
  selectionInstructionError,
  type GradedQuestion,
} from "@/lib/utils/answer-selector";
import { validateParsedInstruction } from "@/lib/utils/instruction-parser";
import { clientIpFromHeaders } from "@/lib/request-security";
import { stripSensitiveParams } from "@/lib/token-url";
import { gradingPinMatches, makeGradingPin } from "@/lib/grading-pin";

const root = join(process.cwd());
const read = (path: string) => readFileSync(join(root, path), "utf8");

const q = (
  questionId: string,
  score: number,
  maxScore: number,
  documentOrder = 0,
): GradedQuestion => ({
  id: questionId,
  questionId,
  score,
  maxScore,
  documentOrder,
  attempted: true,
});

const cleanQuestions = [
  { score: 8, maxScore: 10, countedInTotal: true, needsReview: false },
  { score: 9, maxScore: 10, countedInTotal: true, needsReview: false },
];

describe("flagged results are never auto-approved", () => {
  test("merged-answer flag at high confidence stays PENDING", () => {
    expect(
      initialResultStatus({
        lowConfidenceFlagged: false,
        segmentationNeedsReview: true,
        studentId: "IFS/24/9293",
        totalScore: 17,
        maxScore: 20,
        questions: cleanQuestions.map((row, i) =>
          i === 0 ? { ...row, needsReview: true } : row,
        ),
      }),
    ).toBe("PENDING");
  });

  test("invalid matric at high confidence stays PENDING", () => {
    expect(
      initialResultStatus({
        lowConfidenceFlagged: false,
        segmentationNeedsReview: false,
        studentId: "not-a-matric",
        totalScore: 17,
        maxScore: 20,
        questions: cleanQuestions,
      }),
    ).toBe("PENDING");
    expect(
      initialResultStatus({
        lowConfidenceFlagged: false,
        segmentationNeedsReview: false,
        studentId: null,
        totalScore: 17,
        maxScore: 20,
        questions: cleanQuestions,
      }),
    ).toBe("PENDING");
  });

  test("auto-flag off does not disable segmentation/matric gates", () => {
    // lowConfidenceFlagged is already false when auto-flag is off;
    // the other gates must still force PENDING.
    expect(
      initialResultStatus({
        lowConfidenceFlagged: false,
        segmentationNeedsReview: true,
        studentId: "IFS/24/9293",
        totalScore: 17,
        maxScore: 20,
        questions: cleanQuestions,
      }),
    ).toBe("PENDING");
    expect(
      initialResultStatus({
        lowConfidenceFlagged: false,
        segmentationNeedsReview: false,
        studentId: "IFS/24/9293",
        duplicateMatric: true,
        totalScore: 17,
        maxScore: 20,
        questions: cleanQuestions,
      }),
    ).toBe("PENDING");
  });

  test("clean high-confidence result may auto-approve", () => {
    expect(
      initialResultStatus({
        lowConfidenceFlagged: false,
        segmentationNeedsReview: false,
        studentId: "IFS/24/9293",
        totalScore: 17,
        maxScore: 20,
        questions: cleanQuestions,
      }),
    ).toBe("APPROVED");
  });

  test("process route computes review flags before saving", () => {
    const source = read("app/api/scripts/[scriptId]/process/route.ts");
    const flagsAt = source.indexOf("const reviewFlags = extractReviewFlags");
    const statusAt = source.indexOf("let resultStatus = initialResultStatus");
    const saveAt = source.indexOf("newResultId = await saveGrades(true)");
    expect(flagsAt).toBeGreaterThan(-1);
    expect(statusAt).toBeGreaterThan(flagsAt);
    expect(saveAt).toBeGreaterThan(statusAt);
    expect(source).not.toContain(
      'const resultStatus = isFlagged ? "PENDING" : "APPROVED"',
    );
  });

  test("finalisation gate blocks duplicate matric and total over max", () => {
    expect(
      finalisationBlock({
        studentId: "IFS/24/9293",
        duplicateMatric: true,
        totalScore: 17,
        maxScore: 20,
        questions: cleanQuestions,
      })?.code,
    ).toBe("MATRIC_DUPLICATE");
    expect(
      finalisationBlock({
        studentId: "IFS/24/9293",
        totalScore: 25,
        maxScore: 20,
        questions: [
          { score: 15, maxScore: 15, countedInTotal: true },
          { score: 10, maxScore: 10, countedInTotal: true },
        ],
      })?.code,
    ).toBe("TOTAL_EXCEEDS_MAX");
  });
});

describe("strict email validation and recipient assertion", () => {
  test("normalises case and surrounding whitespace", () => {
    expect(normalizeEmail("  Lecturer@Example.COM ")).toBe(
      "lecturer@example.com",
    );
    expect(normalizeEmail("first.last+tag@sub.example.co.uk")).toBe(
      "first.last+tag@sub.example.co.uk",
    );
  });

  test("rejects angle, list, semicolon, quote and parser differentials", () => {
    for (const bad of [
      "Name <lecturer@example.com>",
      "<lecturer@example.com>",
      "lecturer@example.com, other@example.com",
      "lecturer@example.com; other@example.com",
      "lecturer@example.com;other@example.com",
      '"lecturer"@example.com',
      "'lecturer'@example.com",
      "lecturer@[127.0.0.1]",
      "lecturer(comment)@example.com",
      "lecturer@example.com\nBcc: other@example.com",
      "lecturer@@example.com",
      "lecturer@example",
      ".lecturer@example.com",
      "lecturer.@example.com",
      "lec..turer@example.com",
      "lecturer@-example.com",
      "lecturer@example-.com",
      "lecturer@exam_ple.com",
      "lecturer@example.c",
      "lecturer@example.123",
      "üser@example.com",
      "lecturer @example.com",
      "",
      null,
      42,
    ]) {
      expect(normalizeEmail(bad)).toBeNull();
    }
  });

  test("nodemailer parser must see exactly the normalised recipient", () => {
    expect(isSingleParsedRecipient("lecturer@example.com")).toBe(true);
    expect(
      isSingleParsedRecipient("lecturer@example.com, other@example.com"),
    ).toBe(false);
    expect(isSingleParsedRecipient("Name <lecturer@example.com>")).toBe(false);
    expect(isSingleParsedRecipient("Lecturer@Example.com")).toBe(false);
  });

  test("every send asserts the parsed recipient first", () => {
    const source = read("lib/services/email-service.ts");
    expect(source).toContain("isSingleParsedRecipient(recipient)");
    expect(source.indexOf("isSingleParsedRecipient(recipient)")).toBeLessThan(
      source.indexOf("transporter.sendMail"),
    );
  });
});

describe("denominator: duplicate/absent compulsory", () => {
  test("compulsory labels normalise and dedupe", () => {
    const parsed = validateParsedInstruction({
      type: "COMPULSORY_PLUS_CHOICE",
      choiceCount: 1,
      compulsory: ["Q1", "1", "Question 1", "Q2"],
      selectionStrategy: "BEST_SCORE",
      raw: "",
      fellBack: false,
    });
    expect(parsed?.compulsory).toEqual(["1", "2"]);
  });

  test("duplicate compulsory does not inflate selection or denominator", () => {
    const instruction = validateParsedInstruction({
      type: "COMPULSORY_PLUS_CHOICE",
      choiceCount: 1,
      compulsory: ["Q1", "1", "Question 1"],
      selectionStrategy: "BEST_SCORE",
      raw: "",
      fellBack: false,
    })!;
    const questions = [q("1", 10, 10, 0), q("2", 10, 10, 1), q("3", 10, 10, 2)];
    const selection = selectAnswers(questions, instruction);
    expect(selection.selected).toHaveLength(2);
    expect(selection.totalScore).toBe(20);
    expect(selection.totalMaxScore).toBe(20);
    expect(requiredDenominator(questions, instruction)).toBe(20);
  });

  test("absent compulsory question fails closed", () => {
    const instruction = validateParsedInstruction({
      type: "COMPULSORY_PLUS_CHOICE",
      choiceCount: 1,
      compulsory: ["9"],
      selectionStrategy: "BEST_SCORE",
      raw: "",
      fellBack: false,
    })!;
    expect(
      selectionInstructionError([q("1", 0, 10), q("2", 0, 10)], instruction),
    ).toContain("compulsory");
  });

  test("choice count beyond the pool fails closed", () => {
    const instruction = validateParsedInstruction({
      type: "OPEN_CHOICE",
      choiceCount: 5,
      compulsory: [],
      selectionStrategy: "BEST_SCORE",
      raw: "",
      fellBack: false,
    })!;
    expect(
      selectionInstructionError([q("1", 0, 10), q("2", 0, 10)], instruction),
    ).toContain("more answers");
  });
});

describe("grading pin", () => {
  const questions = [
    {
      id: "rq1",
      questionId: "1",
      question: "Q1",
      maxScore: 10,
      points: [{ point: "a", weight: 1, maxScore: 10 }],
    },
  ];
  test("pin matches only the exact rubric and instruction", () => {
    const pin = makeGradingPin({
      rubricId: "r1",
      rubricVersion: 3,
      questions,
      parsedInstruction: { type: "ANSWER_ALL" },
      selectionStrategy: "BEST_SCORE",
    });
    const current = {
      rubricId: "r1",
      rubricVersion: 3,
      rubricIsActive: true,
      rubricExamId: "e1",
      examId: "e1",
      questions,
      parsedInstruction: { type: "ANSWER_ALL" },
      selectionStrategy: "BEST_SCORE",
    };
    expect(gradingPinMatches(pin, current)).toBe(true);
    expect(gradingPinMatches(pin, { ...current, rubricVersion: 4 })).toBe(
      false,
    );
    expect(gradingPinMatches(pin, { ...current, rubricIsActive: false })).toBe(
      false,
    );
    expect(
      gradingPinMatches(pin, {
        ...current,
        parsedInstruction: { type: "OPEN_CHOICE", choiceCount: 1 },
      }),
    ).toBe(false);
    expect(
      gradingPinMatches(pin, {
        ...current,
        questions: [{ ...questions[0], maxScore: 20 }],
      }),
    ).toBe(false);
  });
});

describe("low findings", () => {
  test("client IP never trusts the first forwarded hop", () => {
    expect(
      clientIpFromHeaders({
        realIp: null,
        forwardedFor: "1.2.3.4, 5.6.7.8",
      }),
    ).toBe("5.6.7.8");
    expect(
      clientIpFromHeaders({
        realIp: "9.9.9.9",
        forwardedFor: "1.2.3.4",
      }),
    ).toBe("9.9.9.9");
    expect(
      clientIpFromHeaders({ realIp: "not-an-ip", forwardedFor: "junk" }),
    ).toBe("unknown");
    expect(
      clientIpFromHeaders({ realIp: null, forwardedFor: "999.1.1.1" }),
    ).toBe("unknown");
  });

  test("token and email are stripped from the URL", () => {
    expect(stripSensitiveParams("/auth/verify-email?token=abc&email=a@b.com")).toBe(
      "/auth/verify-email",
    );
    expect(stripSensitiveParams("/auth/reset-password?token=abc&next=/x")).toBe(
      "/auth/reset-password?next=%2Fx",
    );
  });

  test("push sends time out and failure count increments atomically", () => {
    const source = read("lib/services/push-service.ts");
    expect(source).toContain("timeout: PUSH_SEND_TIMEOUT_MS");
    expect(source).toContain('"failureCount" = "failureCount" + 1');
    expect(source).not.toContain("subscription.failureCount + 1");
  });

  test("identity extraction requires confidence and an UPLOADED script", () => {
    const source = read("lib/upload-utils.ts");
    expect(source).toContain("data.confidence === undefined");
    expect(source).toContain("status: 'UPLOADED'");
  });

  test("env example names CRON_SECRET and AI_SERVICE_ALLOWED_HOSTS only", () => {
    const source = read(".env.example");
    expect(source).toContain("\nCRON_SECRET=\n");
    expect(source).toContain("\nAI_SERVICE_ALLOWED_HOSTS=\n");
  });

  test("round-4 migration revokes PUBLIC on views/functions/defaults", () => {
    const source = read(
      "prisma/migrations/20261226230000_security_round4/migration.sql",
    );
    expect(source).toContain("'PUBLIC'");
    expect(source).toContain("'v', 'm'");
    expect(source).toContain("REVOKE ALL ON FUNCTION");
    expect(source).toContain("ALTER DEFAULT PRIVILEGES");
  });
});

describe("round-4 wiring", () => {
  test("rate limits consume IP and email atomically, IP first", () => {
    for (const path of [
      "app/api/auth/login/route.ts",
      "app/api/auth/forgot-password/route.ts",
      "app/api/auth/signup/route.ts",
      "app/api/auth/verify/route.ts",
    ]) {
      const source = read(path);
      expect(source).toContain("consumeRateLimits([");
      expect(source.indexOf("`ip:")).toBeLessThan(source.indexOf("`email:"));
    }
    const limiter = read("lib/rate-limit.ts");
    expect(limiter).toContain("export async function consumeRateLimits");
  });

  test("logout refuses unconfirmed sealed-session revocation", () => {
    const source = read("app/api/auth/logout/route.ts");
    expect(source).toContain("Sealed session owner mismatch");
    expect(source).toContain("Session revocation unconfirmed");
    expect(source).not.toContain(".catch(() => null)");
  });

  test("rubric and result mutations require CAS versions", () => {
    expect(read("app/api/rubrics/[id]/route.ts")).toContain(
      "expectedVersion: z.number().int().min(1),",
    );
    expect(read("app/api/grading/result/[id]/route.ts")).toContain(
      "expectedVersion: z.number().int().min(1),",
    );
    expect(read("app/api/grading/result/[id]/route.ts")).toContain(
      "SCRIPT_PROCESSING",
    );
    expect(read("app/api/results/route.ts")).toContain("expectedVersions");
  });

  test("batch close locks the row and re-reads attempts", () => {
    const source = read("app/api/notifications/grading-complete/route.ts");
    const lockAt = source.indexOf('FROM "grading_batches"');
    const attemptsAt = source.indexOf("tx.gradingBatchAttempt.findMany");
    expect(lockAt).toBeGreaterThan(-1);
    expect(attemptsAt).toBeGreaterThan(lockAt);
    expect(source).toContain("FOR UPDATE");
  });

  test("process verifies contentHash and pins at claim", () => {
    const source = read("app/api/scripts/[scriptId]/process/route.ts");
    expect(source).toContain("script.contentHash !== downloadedHash");
    expect(source).toContain("makeGradingPin({");
    expect(source).toContain("gradingPinMatches(gradingPin,");
  });
});
