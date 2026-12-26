import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { performLogoutCleanup } from "@/lib/push-client";
import {
  hasLowConfidenceCountedAnswer,
  initialResultStatus,
  isLowConfidenceCountedAnswer,
} from "@/lib/finalisation";
import {
  reselectionAfterOverride,
  type OverrideSelectionRow,
} from "@/lib/utils/answer-selector";
import type { ParsedInstruction } from "@/lib/utils/instruction-parser";

const root = join(process.cwd());
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("logout failure preserves cookie and subscription for retry", () => {
  const makeDeps = (response: Response | Error) => {
    const calls = { unsubscribed: 0, cleared: 0, endpoints: [] as unknown[] };
    return {
      calls,
      deps: {
        getSubscription: async () => ({
          endpoint: "https://push.example/sub",
          unsubscribe: async () => {
            calls.unsubscribed += 1;
            return true;
          },
        }),
        fetchLogout: async (options: {
          pushEndpoints: string[];
          browserCleanupPending: boolean;
        }) => {
          calls.endpoints.push(options);
          if (response instanceof Error) throw response;
          return response;
        },
        clearStoredEndpoint: () => {
          calls.cleared += 1;
        },
      },
    };
  };

  test("success unsubscribes and clears the stored endpoint", async () => {
    const { calls, deps } = makeDeps(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    const response = await performLogoutCleanup(deps);
    expect(response.ok).toBe(true);
    expect(calls.endpoints).toEqual([
      { pushEndpoints: ["https://push.example/sub"], browserCleanupPending: true },
      { pushEndpoints: ["https://push.example/sub"], browserCleanupPending: false },
    ]);
    expect(calls.unsubscribed).toBe(1);
    expect(calls.cleared).toBe(1);
  });

  test("503 preserves subscription and stored endpoint so retry can succeed", async () => {
    const { calls, deps } = makeDeps(
      new Response(JSON.stringify({ code: "PUSH_CLEANUP_FAILED" }), {
        status: 503,
      }),
    );
    const response = await performLogoutCleanup(deps);
    expect(response.ok).toBe(false);
    expect(calls.unsubscribed).toBe(0);
    expect(calls.cleared).toBe(0);
  });

  test("thrown fetch preserves subscription and stored endpoint", async () => {
    const { calls, deps } = makeDeps(new Error("network down"));
    await expect(performLogoutCleanup(deps)).rejects.toThrow("network down");
    expect(calls.unsubscribed).toBe(0);
    expect(calls.cleared).toBe(0);
  });

  test("server clears the cookie only on confirmed success", () => {
    const source = read("app/api/auth/logout/route.ts");
    // Revocation is confirmed before any push deletion, and the
    // push-failure and generic-failure responses carry no
    // cookie-clearing header, so a retry keeps the sealed identity.
    expect(source.indexOf("await confirmRevoked(session.sessionId)")).toBeLessThan(
      source.indexOf("deleteOwnedPushSubscription(session.userId"),
    );
    const pushFailure = source.slice(
      source.indexOf('code: "PUSH_CLEANUP_FAILED"'),
      source.indexOf("const response = NextResponse.json({", source.indexOf('code: "PUSH_CLEANUP_FAILED"')),
    );
    expect(pushFailure).not.toContain("clearSessionCookie");
    const catchBlock = source.slice(source.indexOf("} catch (error) {"));
    expect(catchBlock).not.toContain("clearSessionCookie");
    expect(source).not.toContain("destroySession");
  });
});

describe("per-counted-answer confidence gate", () => {
  test("average cannot mask one low counted answer", () => {
    const questions = [
      { confidence: 0.99, countedInTotal: true },
      { confidence: 0.41, countedInTotal: true },
    ];
    // Average is 70%, at a 70% threshold the old average gate passed.
    expect(hasLowConfidenceCountedAnswer(questions, 70)).toBe(true);
    expect(
      initialResultStatus({
        lowConfidenceFlagged: hasLowConfidenceCountedAnswer(questions, 70),
        segmentationNeedsReview: false,
        studentId: "IFS/24/9293",
        totalScore: 17,
        maxScore: 20,
        questions: [
          { score: 9, maxScore: 10, countedInTotal: true, needsReview: false },
          { score: 8, maxScore: 10, countedInTotal: true, needsReview: true },
        ],
      }),
    ).toBe("PENDING");
  });

  test("low excluded answer does not gate; missing counted confidence does", () => {
    expect(
      isLowConfidenceCountedAnswer(
        { confidence: 0.1, countedInTotal: false },
        70,
      ),
    ).toBe(false);
    expect(
      isLowConfidenceCountedAnswer({ confidence: null, countedInTotal: true }, 70),
    ).toBe(true);
    expect(
      hasLowConfidenceCountedAnswer(
        [
          { confidence: 0.95, countedInTotal: true },
          { confidence: 0.1, countedInTotal: false },
        ],
        70,
      ),
    ).toBe(false);
  });

  test("process route flags per counted answer and persists needs-review", () => {
    const source = read("app/api/scripts/[scriptId]/process/route.ts");
    expect(source).toContain("hasLowConfidenceCountedAnswer(");
    expect(source).toContain("isLowConfidenceCountedAnswer(");
    expect(source).toContain("LOW_CONFIDENCE_REVIEW_REASON");
    expect(source).not.toContain(
      "const isFlagged = shouldAutoFlag && avgConfidencePct < threshold;",
    );
  });
});

describe("legacy contentHash backfill", () => {
  test("missing hash backfills on verified download; mismatch still fails", () => {
    const source = read("app/api/scripts/[scriptId]/process/route.ts");
    expect(source).toContain("isValidContentHash(script.contentHash)");
    expect(source).toContain("contentHash: legacyContentHash");
    expect(source).toContain("data: { contentHash: downloadedHash }");
    expect(source).toContain("Script content duplicate");
    // Exact recorded size is part of the verified download.
    expect(source).toContain("fileBuffer.length !== script.fileSize");
  });
});

const openChoice = (choiceCount: number): ParsedInstruction => ({
  type: "OPEN_CHOICE",
  choiceCount,
  compulsory: [],
  selectionStrategy: "BEST_SCORE",
  raw: "",
  fellBack: false,
});

const row = (
  questionId: string,
  score: number,
  countedInTotal: boolean,
  documentOrder: number | null,
): OverrideSelectionRow => ({
  id: questionId,
  questionId,
  score,
  maxScore: 10,
  countedInTotal,
  documentOrder,
  attempted: true,
});

describe("override re-selection semantics", () => {
  test("BEST: lowering a counted score reselects the excluded answer", () => {
    // Counted 9 + 8, excluded 7; lecturer lowers the 8 to 5.
    const selection = reselectionAfterOverride(
      [row("1", 9, true, 0), row("2", 5, true, 1), row("3", 7, false, 2)],
      openChoice(2),
      "BEST_SCORE",
    );
    expect([...selection.countedIds].sort()).toEqual(["1", "3"]);
    expect(selection.totalScore).toBe(16);
  });

  test("BEST: raising an excluded score reselects it in", () => {
    const selection = reselectionAfterOverride(
      [row("1", 9, true, 0), row("2", 8, true, 1), row("3", 10, false, 2)],
      openChoice(2),
      "BEST_SCORE",
    );
    expect([...selection.countedIds].sort()).toEqual(["1", "3"]);
  });

  test("FIRST: document order decides, score changes never move answers", () => {
    // Document order is 3, 1, 2 (labels out of order in the script).
    // Lowering counted 3 and raising excluded 2 changes nothing.
    const selection = reselectionAfterOverride(
      [row("1", 8, true, 1), row("2", 10, false, 2), row("3", 1, true, 0)],
      openChoice(2),
      "FIRST_N",
    );
    expect([...selection.countedIds].sort()).toEqual(["1", "3"]);
    expect(selection.totalScore).toBe(9);
  });

  test("FIRST legacy rows without documentOrder keep the counted set", () => {
    const selection = reselectionAfterOverride(
      [row("1", 8, true, null), row("2", 10, false, null), row("3", 1, true, null)],
      openChoice(2),
      "FIRST_N",
    );
    expect([...selection.countedIds].sort()).toEqual(["1", "3"]);
  });

  test("override route always reselects and persists document order at grading", () => {
    const override = read("app/api/grading/result/[id]/route.ts");
    expect(override).toContain("reselectionAfterOverride(");
    expect(override).not.toContain("if (overridesNotCounted && instruction)");
    const process = read("app/api/scripts/[scriptId]/process/route.ts");
    expect(process).toContain("documentOrder: aiEntry");
  });
});

describe("duplicate matric exam lock in every transaction", () => {
  test("approval, bulk, override and matric correction lock the exam first", () => {
    for (const path of [
      "app/api/results/[id]/route.ts",
      "app/api/results/route.ts",
      "app/api/grading/result/[id]/route.ts",
      "app/api/scripts/[scriptId]/route.ts",
    ]) {
      const source = read(path);
      expect(source).toMatch(/lockExamRow\(\s*tx,/);
      expect(source).toContain("duplicateMatricExists(tx,");
      // Exam lock is taken before the script row lock.
      expect(source.search(/lockExamRow\(\s*tx,/)).toBeLessThan(
        source.lastIndexOf('SELECT "status" FROM "scripts"'),
      );
    }
  });
});

describe("direct upload caps, duplicate race and export limit", () => {
  test("direct upload rate-limits before parsing and caps atomically", () => {
    const source = read("app/api/upload/route.ts");
    expect(source.indexOf("action: 'upload-direct'")).toBeLessThan(
      source.indexOf("await request.formData()"),
    );
    expect(source).toContain("const daily = await consumeRateLimits([");
    expect(source.indexOf("const daily = await consumeRateLimits([")).toBeLessThan(
      source.indexOf("await file.arrayBuffer()"),
    );
    expect(source).toContain("seenHashes.has(contentHash)");
    expect(source).toContain("lockExamRow(tx, examId");
    expect(source).not.toContain("}).catch(() => null);\n      if (duplicate)");
  });

  test("confirm repeats the duplicate check under the exam lock", () => {
    const source = read("app/api/upload/confirm/route.ts");
    expect(source).toContain("lockExamRow(tx, intent.examId");
    expect(source.indexOf("lockExamRow(tx, intent.examId")).toBeLessThan(
      source.indexOf("tx.script.create"),
    );
  });

  test("export is rate-limited before the export query", () => {
    const source = read("app/api/results/route.ts");
    expect(source).toContain('action: "results-export"');
    expect(source).toContain('action: "results-export-pdf"');
    expect(source.indexOf('action: "results-export"')).toBeLessThan(
      source.indexOf("const exportCount = await prisma.result.count"),
    );
  });
});

describe("round-5 migration RLS roles", () => {
  test("revokes closed roles, grants service_role, unique content hash", () => {
    const source = read(
      "prisma/migrations/20261227000000_security_round5/migration.sql",
    );
    expect(source).toContain("REVOKE ALL ON SCHEMA public FROM %s");
    expect(source).toContain("GRANT USAGE ON SCHEMA public TO service_role");
    expect(source).toContain(
      "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role",
    );
    expect(source).toContain("DROP POLICY IF EXISTS %I ON public.%I");
    expect(source).toContain("ALTER DEFAULT PRIVILEGES FOR ROLE %I");
    expect(source).toContain("scripts_examId_contentHash_key");
    expect(source).toContain('ADD COLUMN "documentOrder" INTEGER');
    // Closed roles are never granted anything.
    expect(source).not.toMatch(/GRANT[^;]*TO (anon|authenticated|PUBLIC)/);
  });
});
