import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { performLogoutCleanup } from "@/lib/push-client";
import {
  finalisationBlock,
  newlyCountedLowConfidenceIds,
  normalizeConfidenceThreshold,
} from "@/lib/finalisation";
import {
  gradeResponseSchema,
  identityResponseSchema,
  ocrResponseSchema,
  parseAiResponse,
} from "@/lib/ai-schemas";
import { extractReviewFlags, reviewFlagFor } from "@/lib/utils/segmentation-warnings";
import { isSafeOwnedScriptPath } from "@/lib/file-validation";
import {
  isContentHashUniqueViolation,
  isValidContentHash,
} from "@/lib/upload-duplicate";

const root = join(process.cwd());
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("M1 override newly counted low-confidence", () => {
  const rows = [
    { id: "q1", questionId: "Q1", confidence: 0.99, countedBefore: true, countedAfter: true },
    { id: "q2", questionId: "Q2", confidence: 0.99, countedBefore: true, countedAfter: false },
    { id: "q3", questionId: "Q3", confidence: 0.1, countedBefore: false, countedAfter: true },
  ];
  test("swap-in low confidence flags; auto-flag off does not", () => {
    expect([...newlyCountedLowConfidenceIds(rows, { thresholdPct: 70, autoFlag: true })]).toEqual(["q3"]);
    expect(newlyCountedLowConfidenceIds(rows, { thresholdPct: 70, autoFlag: false }).size).toBe(0);
    // Already-counted low answers are not "newly" counted.
    expect(
      newlyCountedLowConfidenceIds(
        [{ id: "x", questionId: "Q1", confidence: 0.1, countedBefore: true, countedAfter: true }],
        { thresholdPct: 70, autoFlag: true },
      ).size,
    ).toBe(0);
  });
  test("flagged swap-in blocks approval without acknowledgement", () => {
    const block = finalisationBlock({
      studentId: "IFS/24/9293",
      totalScore: 16,
      maxScore: 20,
      questions: [
        { score: 9, maxScore: 10, countedInTotal: true, needsReview: false },
        { score: 7, maxScore: 10, countedInTotal: true, needsReview: true },
      ],
      acknowledgeReview: false,
    });
    expect(block?.code).toBe("REVIEW_NOT_ACKNOWLEDGED");
  });
  test("override route persists, notes and gates the flag", () => {
    const source = read("app/api/grading/result/[id]/route.ts");
    expect(source).toContain("newlyCountedLowConfidenceIds(");
    expect(source).toContain("prospectiveNeedsReview(q)");
    expect(source).toContain("flagged for review");
    expect(source).toContain("LOW_CONFIDENCE_REVIEW_REASON");
    expect(source).toContain("EXAM_INSTRUCTION_CHANGED");
  });
});

describe("M2 logout stored-endpoint fallback and unsubscribe failure", () => {
  test("getSubscription throws: stored endpoint sent, evidence preserved, 503", async () => {
    const calls = { cleared: 0, endpoints: [] as unknown[] };
    const response = await performLogoutCleanup({
      getSubscription: async () => { throw new Error("sw gone"); },
      getStoredEndpoint: () => "https://push.example/stored",
      fetchLogout: async (options) => {
        calls.endpoints.push(options);
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
      clearStoredEndpoint: () => { calls.cleared += 1; },
    });
    expect(response.ok).toBe(false);
    expect(response.status).toBe(503);
    expect(calls.endpoints).toEqual([
      { pushEndpoints: ["https://push.example/stored"], browserCleanupPending: true },
    ]);
    expect(calls.cleared).toBe(0);
    const data = await response.json();
    expect(data.code).toBe("PUSH_CLEANUP_INCOMPLETE");
  });
  test("no subscription: stored endpoint sent and cleared on success", async () => {
    const calls = { cleared: 0, endpoints: [] as unknown[] };
    const response = await performLogoutCleanup({
      getSubscription: async () => null,
      getStoredEndpoint: () => "https://push.example/stored",
      fetchLogout: async (options) => {
        calls.endpoints.push(options);
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
      clearStoredEndpoint: () => { calls.cleared += 1; },
    });
    expect(response.ok).toBe(true);
    expect(calls.endpoints).toEqual([
      { pushEndpoints: ["https://push.example/stored"], browserCleanupPending: false },
    ]);
    expect(calls.cleared).toBe(1);
  });
  test("unsubscribe false/throw preserves stored endpoint and surfaces retry", async () => {
    for (const unsubscribe of [
      async () => false,
      async () => { throw new Error("nope"); },
    ]) {
      const calls = { cleared: 0 };
      const response = await performLogoutCleanup({
        getSubscription: async () => ({
          endpoint: "https://push.example/sub",
          unsubscribe,
        }),
        getStoredEndpoint: () => "https://push.example/sub",
        fetchLogout: async () =>
          new Response(JSON.stringify({ success: true }), { status: 200 }),
        clearStoredEndpoint: () => { calls.cleared += 1; },
      });
      expect(response.ok).toBe(false);
      expect(calls.cleared).toBe(0);
      const data = await response.json();
      expect(data.code).toBe("PUSH_UNSUBSCRIBE_FAILED");
      expect(data.loggedOut).toBe(true);
    }
  });
});

describe("M3 legacy confidence threshold", () => {
  test("clamps into 50-95 and defaults invalid values", () => {
    expect(normalizeConfidenceThreshold(0)).toBe(50);
    expect(normalizeConfidenceThreshold(-5)).toBe(50);
    expect(normalizeConfidenceThreshold(7)).toBe(50);
    expect(normalizeConfidenceThreshold(70)).toBe(70);
    expect(normalizeConfidenceThreshold(100)).toBe(95);
    expect(normalizeConfidenceThreshold(undefined)).toBe(70);
    expect(normalizeConfidenceThreshold(Number.NaN)).toBe(70);
  });
  test("process and settings read through the normaliser", () => {
    expect(read("app/api/scripts/[scriptId]/process/route.ts")).toContain(
      "normalizeConfidenceThreshold(",
    );
    expect(read("app/api/settings/route.ts")).toContain(
      "normalizeConfidenceThreshold(user.confidenceThreshold)",
    );
  });
  test("round-6 migration normalises rows and adds check constraint", () => {
    const source = read(
      "prisma/migrations/20261228000000_security_round6/migration.sql",
    );
    expect(source).toContain("LEAST(95, GREATEST(50");
    expect(source).toContain("users_confidenceThreshold_range");
    expect(source).toContain('CHECK ("confidenceThreshold" BETWEEN 50 AND 95)');
  });
});

describe("M4 duplicate creation demotes previously approved", () => {
  test("matric correction, identity fill and grading save demote", () => {
    for (const path of [
      "app/api/scripts/[scriptId]/route.ts",
      "lib/upload-utils.ts",
      "app/api/scripts/[scriptId]/process/route.ts",
    ]) {
      expect(read(path)).toContain("demoteApprovedDuplicateResults(tx,");
    }
    const helper = read("lib/exam-lock.ts");
    expect(helper).toContain('status: "PENDING"');
    expect(helper).toContain("version: { increment: 1 }");
  });
  test("pending-result matric correction bumps version", () => {
    const source = read("app/api/scripts/[scriptId]/route.ts");
    expect(source).toContain("where: { scriptId },\n          data: { version: { increment: 1 } }");
  });
});

describe("AI ocr_warnings and needs_review plumbing", () => {
  test("schemas accept AI 278322a shapes", () => {
    const ocr = parseAiResponse(ocrResponseSchema, {
      extracted_text: "Q1 answer",
      warnings: [{ code: "ocr_page_incomplete", page: 2, reason: "Incomplete." }],
      needs_review: true,
      truncated: true,
    });
    expect(ocr?.warnings?.[0].code).toBe("ocr_page_incomplete");
    const grade = parseAiResponse(gradeResponseSchema, {
      questions: [{ question: "Q1", score: 5, needs_review: true, review_reason: "Check." }],
      segmentation_warnings: [{ code: "ocr_page_incomplete", reason: "Incomplete." }],
      ocr_warnings: [{ code: "ocr_page_incomplete", page: 2, reason: "Incomplete." }],
      needs_review: true,
    });
    expect(grade?.needs_review).toBe(true);
    expect(grade?.ocr_warnings).toHaveLength(1);
    const identity = parseAiResponse(identityResponseSchema, {
      matric: null, confidence: 0, needs_review: true, truncated: true,
    });
    expect(identity?.needs_review).toBe(true);
  });
  test("ocr warnings flag every question; top-level alone is not dropped", () => {
    const flags = extractReviewFlags({
      questions: [{ question: "Q1", needs_review: false }],
      ocr_warnings: [{ code: "ocr_page_incomplete", page: 2, reason: "Page 2 incomplete." }],
      needs_review: true,
    });
    expect(reviewFlagFor(flags, "Q1").needsReview).toBe(true);
    expect(reviewFlagFor(flags, "Q9").needsReview).toBe(true);
    const topOnly = extractReviewFlags({ questions: [], needs_review: true });
    expect(topOnly.forAll.needsReview).toBe(true);
    const clean = extractReviewFlags({ questions: [], ocr_warnings: [], needs_review: false });
    expect(clean.forAll.needsReview).toBe(false);
  });
  test("process forwards ocr_warnings to /grade", () => {
    const source = read("app/api/scripts/[scriptId]/process/route.ts");
    expect(source).toContain('formData.append("ocr_warnings", JSON.stringify(ocrWarnings))');
    expect(source).toContain("freshOcr.warnings");
  });
});

describe("round-6 lows", () => {
  test("export fetches 1001 and refuses instead of truncating", () => {
    const source = read("app/api/results/route.ts");
    expect(source).toContain("take: 1001");
    expect(source).not.toContain("results.slice(0, 1000)");
    expect(source).toContain("EXPORT_TOO_LARGE");
  });
  test("legacy path and hash helpers", () => {
    expect(isSafeOwnedScriptPath("u1/e1/legacy-script_1.pdf", "u1", "e1")).toBe(true);
    expect(isSafeOwnedScriptPath("u1/e1/../secret.pdf", "u1", "e1")).toBe(false);
    expect(isSafeOwnedScriptPath("other/e1/a.pdf", "u1", "e1")).toBe(false);
    expect(isSafeOwnedScriptPath("u1/e1/a.exe", "u1", "e1")).toBe(false);
    expect(isValidContentHash("a".repeat(64))).toBe(true);
    expect(isValidContentHash("")).toBe(false);
    expect(isValidContentHash("not-a-hash")).toBe(false);
    const process = read("app/api/scripts/[scriptId]/process/route.ts");
    expect(process).toContain("isSafeOwnedScriptPath(script.filePath");
    expect(process).toContain("contentHash: legacyContentHash");
  });
  test("P2002 only counts as duplicate for the content-hash index", () => {
    expect(isContentHashUniqueViolation({ code: "P2002", meta: { target: ["examId", "contentHash"] } })).toBe(true);
    expect(isContentHashUniqueViolation({ code: "P2002", meta: { target: "scripts_examId_contentHash_key" } })).toBe(true);
    expect(isContentHashUniqueViolation({ code: "P2002", meta: { target: ["filePath"] } })).toBe(false);
    expect(isContentHashUniqueViolation({ code: "P2002" })).toBe(false);
  });
  test("confirm expiry rechecked in claim; direct upload is all-or-nothing", () => {
    const confirm = read("app/api/upload/confirm/route.ts");
    expect(confirm).toContain("expiresAt: { gt: new Date() }");
    expect(confirm).toContain("findLegacyDuplicateScript({");
    expect(confirm).toContain("isContentHashUniqueViolation(error)");
    const direct = read("app/api/upload/route.ts");
    expect(direct).toContain("findLegacyDuplicateScript({");
    expect(direct).toContain("uploaded: 0");
    expect(direct).not.toContain("uploaded: uploadedScripts.length");
  });
  test("exam PATCH takes the exam lock", () => {
    expect(read("app/api/exams/[id]/route.ts")).toContain("lockExamRow(tx, id");
  });
});
