import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import {
  canonicalOcrWarnings,
  mergeOcrWarnings,
  parsePersistedOcrWarnings,
} from "@/lib/ocr-warnings";
import {
  gradeResponseSchema,
  normalizeSegmentResponse,
  parseAiResponse,
  segmentResponseSchema,
} from "@/lib/ai-schemas";
import { extractReviewFlags, reviewFlagFor } from "@/lib/utils/segmentation-warnings";
import { performLogoutCleanup } from "@/lib/push-client";

const root = join(process.cwd());
const read = (path: string) => readFileSync(join(root, path), "utf8");
const ok = () =>
  new Response(JSON.stringify({ success: true }), { status: 200 });

describe("canonical OCR warning codes (AI 19f54ec)", () => {
  test("known codes keep canonical reason; unknown becomes low-quality", () => {
    const warnings = canonicalOcrWarnings([
      { code: "ocr_page_truncated", page: 2, reason: "provider text" },
      { code: "made_up_code", page: 99999, reason: "echo me" },
      { code: "ocr_page_truncated", page: 2 },
      "junk",
      null,
    ]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0].code).toBe("ocr_page_truncated");
    expect(warnings[0].reason).toContain("page 2");
    expect(warnings[0].reason).not.toContain("provider text");
    expect(warnings[1].code).toBe("ocr_low_quality");
    expect(warnings[1].page).toBeNull();
    expect(warnings[1].reason).not.toContain("echo me");
  });

  test("persisted state: null/malformed is unknown, [] is known clean", () => {
    expect(parsePersistedOcrWarnings(null)).toBeNull();
    expect(parsePersistedOcrWarnings(undefined)).toBeNull();
    expect(parsePersistedOcrWarnings("warned")).toBeNull();
    expect(parsePersistedOcrWarnings([])).toEqual([]);
    expect(
      parsePersistedOcrWarnings([{ code: "ocr_page_failed", page: 1 }]),
    ).toHaveLength(1);
  });

  test("local warnings survive a /grade echo that drops them", () => {
    const local = canonicalOcrWarnings([
      { code: "ocr_page_incomplete", page: 3 },
    ]);
    const merged = mergeOcrWarnings(local, []);
    const flags = extractReviewFlags({
      questions: [{ question: "Q1", needs_review: false }],
      ocr_warnings: merged,
      needs_review: merged.length > 0,
    });
    expect(reviewFlagFor(flags, "Q1").needsReview).toBe(true);
    expect(reviewFlagFor(flags, "Q9").needsReview).toBe(true);
  });

  test("process persists warnings, re-OCRs unknown cached state, merges locally", () => {
    const source = read("app/api/scripts/[scriptId]/process/route.ts");
    expect(source).toContain("parsePersistedOcrWarnings(");
    expect(source).toContain("persistedOcrWarnings === null");
    expect(source).toContain("ocrWarnings: ocrWarnings as unknown as Prisma.InputJsonValue");
    expect(source).toContain("mergeOcrWarnings(");
    expect(source).toContain("include_warnings: true");
    const migration = read(
      "prisma/migrations/20261229000000_security_round7/migration.sql",
    );
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS "ocrWarnings" JSONB');
  });
});

describe("segment include_warnings contract", () => {
  test("warning shape with excess unassigned headings is honoured", () => {
    const parsed = parseAiResponse(segmentResponseSchema, {
      segments: { "1": "answer" },
      segmentation_warnings: [
        {
          code: "unlabeled_heading_unassigned",
          question: null,
          occurrence: 2,
          reason: "An unnumbered heading could not be assigned.",
        },
      ],
      needs_review: true,
    });
    expect(parsed).not.toBeNull();
    const normalized = normalizeSegmentResponse(parsed!);
    expect(normalized.segments).toEqual({ "1": "answer" });
    expect(normalized.needsReview).toBe(true);
    const flags = extractReviewFlags({
      questions: [{ question: "Q1", needs_review: false }],
      segmentation_warnings: normalized.segmentationWarnings,
      needs_review: normalized.needsReview,
    });
    expect(reviewFlagFor(flags, "Q1").needsReview).toBe(true);
  });

  test("bare dict is fail-safe needs-review (round 8); grade warnings accept null question", () => {
    const bare = parseAiResponse(segmentResponseSchema, { "1": "answer" });
    const normalizedBare = normalizeSegmentResponse(bare!);
    expect(normalizedBare.segments).toEqual({ "1": "answer" });
    expect(normalizedBare.needsReview).toBe(true);
    expect(normalizedBare.segmentationWarnings).toHaveLength(1);
    const grade = parseAiResponse(gradeResponseSchema, {
      questions: [{ question: "Q1", score: 5 }],
      segmentation_warnings: [
        { code: "unlabeled_heading_unassigned", question: null, occurrence: 1, reason: "Excess." },
      ],
      ocr_warnings: [],
      needs_review: true,
    });
    expect(grade?.needs_review).toBe(true);
  });
});

describe("logout both endpoints + cleanup identity", () => {
  test("distinct current and stored endpoints are both sent, then confirmed", async () => {
    const calls: unknown[] = [];
    let cleared = 0;
    const response = await performLogoutCleanup({
      getSubscription: async () => ({
        endpoint: "https://push.example/current",
        unsubscribe: async () => true,
      }),
      getStoredEndpoint: () => "https://push.example/stale",
      fetchLogout: async (options) => {
        calls.push(options);
        return ok();
      },
      clearStoredEndpoint: () => { cleared += 1; },
    });
    expect(response.ok).toBe(true);
    expect(calls).toEqual([
      {
        pushEndpoints: ["https://push.example/current", "https://push.example/stale"],
        browserCleanupPending: true,
      },
      {
        pushEndpoints: ["https://push.example/current", "https://push.example/stale"],
        browserCleanupPending: false,
      },
    ]);
    expect(cleared).toBe(1);
  });

  test("unsubscribe failure keeps pending identity for retry", async () => {
    const calls: unknown[] = [];
    let cleared = 0;
    const response = await performLogoutCleanup({
      getSubscription: async () => ({
        endpoint: "https://push.example/current",
        unsubscribe: async () => false,
      }),
      getStoredEndpoint: () => "https://push.example/stale",
      fetchLogout: async (options) => {
        calls.push(options);
        return ok();
      },
      clearStoredEndpoint: () => { cleared += 1; },
    });
    expect(response.ok).toBe(false);
    // Only the pending call happened: server set the bounded
    // cleanup cookie, so retry can delete the actual row.
    expect(calls).toEqual([
      {
        pushEndpoints: ["https://push.example/current", "https://push.example/stale"],
        browserCleanupPending: true,
      },
    ]);
    expect(cleared).toBe(0);
  });

  test("confirm failure preserves stored endpoint", async () => {
    let cleared = 0;
    let call = 0;
    const response = await performLogoutCleanup({
      getSubscription: async () => ({
        endpoint: "https://push.example/current",
        unsubscribe: async () => true,
      }),
      getStoredEndpoint: () => "https://push.example/current",
      fetchLogout: async () => {
        call += 1;
        return call === 1
          ? ok()
          : new Response(JSON.stringify({ error: "retry" }), { status: 503 });
      },
      clearStoredEndpoint: () => { cleared += 1; },
    });
    expect(response.ok).toBe(false);
    expect(cleared).toBe(0);
  });

  test("server deletes every endpoint; pending sets cleanup cookie, confirm clears both", () => {
    const source = read("app/api/auth/logout/route.ts");
    expect(source).toContain("body?.pushEndpoints");
    expect(source).toContain("for (const endpoint of endpoints)");
    expect(source).toContain("browserCleanupPending");
    expect(source).toContain("applyLogoutCookies");
    expect(source).toContain("getLogoutCleanupIdentity(request)");
  });
});

describe("round-7 feasible lows", () => {
  test("middleware multipart cap covers direct-upload total", () => {
    expect(read("middleware.ts")).toContain("42 * 1024 * 1024");
    expect(read("app/api/upload/route.ts")).toContain(
      "MAX_TOTAL_BYTES = 40 * 1024 * 1024",
    );
  });
});
