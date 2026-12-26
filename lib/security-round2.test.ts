import { describe, expect, test } from "bun:test";
import {
  channelClaimable,
  outboxComplete,
  pendingChannels,
  retryDelayMs,
  statusAfterFailure,
} from "./outbox-policy";
import { OversizedObjectError, readStreamWithCap } from "./stream-cap";
import { isStaleProcessing, stageTimeoutMs, STAGE_CAPS_MS } from "./ai-budget";
import {
  canLogin,
  isActiveAfterVerification,
  isVerificationPurpose,
  passwordRequiredAtVerification,
} from "./auth-flow";
import { csvCell } from "./security-text";
import { scorePercentage } from "./utils/result-totals";
import { validateGrade } from "./utils/grading-guardrails";

const rubric = [
  { questionId: "Q1", maxScore: 20, points: [{ point: "a", weight: 1, maxScore: 20 }] },
  { questionId: "Q2", maxScore: 20, points: [{ point: "b", weight: 1, maxScore: 20 }] },
];
const substantial = "x".repeat(600);

describe("outbox per-channel state machine", () => {
  const base = {
    inAppStatus: "SENT", emailStatus: "FAILED", pushStatus: "PENDING",
    inAppAttempts: 1, emailAttempts: 1, pushAttempts: 0,
    claimedAt: null, nextAttemptAt: null,
  };
  test("retry completes only unfinished channels", () => {
    expect(pendingChannels(base)).toEqual(["email", "push"]);
    expect(outboxComplete({ ...base, emailStatus: "SENT", pushStatus: "SKIPPED" })).toBe(true);
  });
  test("fresh claim is not stealable, stale claim is recoverable", () => {
    const now = Date.now();
    expect(channelClaimable({
      status: "CLAIMED", attempts: 1, claimedAt: new Date(now - 1000),
      nextAttemptAt: null, now,
    })).toBe(false);
    expect(channelClaimable({
      status: "CLAIMED", attempts: 1, claimedAt: new Date(now - 10 * 60_000),
      nextAttemptAt: null, now,
    })).toBe(true);
  });
  test("attempt cap ends retries with backoff", () => {
    expect(statusAfterFailure(5)).toBe("DEAD");
    expect(retryDelayMs(1)).toBe(60_000);
    expect(retryDelayMs(3)).toBe(240_000);
    expect(channelClaimable({
      status: "FAILED", attempts: 5, claimedAt: null, nextAttemptAt: null,
    })).toBe(false);
  });
});

describe("streaming size cap", () => {
  test("oversized object is rejected without buffering it all", async () => {
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(1024));
        if (pulls > 100) controller.close();
      },
    });
    let caught: unknown = null;
    try {
      await readStreamWithCap(stream, 4096);
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof OversizedObjectError).toBe(true);
    expect(pulls < 20).toBe(true);
  });
  test("within-cap stream reads fully", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.close();
      },
    });
    expect([...(await readStreamWithCap(stream, 10))]).toEqual([1, 2, 3]);
  });
});

describe("AI timeout budget", () => {
  test("stages sum under maxDuration", () => {
    const total =
      STAGE_CAPS_MS.ocr + STAGE_CAPS_MS.segment + STAGE_CAPS_MS.grade;
    expect(total < 300_000).toBe(true);
  });
  test("late stage is clipped to remaining budget", () => {
    const startedAt = 1_000_000;
    const timeout = stageTimeoutMs({
      startedAt, now: startedAt + 250_000, stageCapMs: STAGE_CAPS_MS.grade,
    });
    expect(timeout).toBe(30_000);
  });
  test("stuck PROCESSING becomes reclaimable after maxDuration + buffer", () => {
    const now = Date.now();
    expect(isStaleProcessing(new Date(now - 5 * 60_000), now)).toBe(false);
    expect(isStaleProcessing(new Date(now - 7 * 60_000), now)).toBe(true);
  });
});

describe("pre-hijacking / activation rules", () => {
  const unverified = { emailVerified: null, deactivatedAt: null, passwordSetAt: null };
  test("attacker-registered account must set password at verification", () => {
    expect(passwordRequiredAtVerification("EMAIL_VERIFY", unverified)).toBe(true);
    expect(canLogin({ isActive: true, deactivatedAt: null, passwordSetAt: null })).toBe(false);
  });
  test("existing verified user verifies without a new password", () => {
    expect(passwordRequiredAtVerification("EMAIL_VERIFY", {
      emailVerified: new Date(), deactivatedAt: null, passwordSetAt: new Date(),
    })).toBe(false);
  });
  test("verification never reactivates a deactivated account", () => {
    expect(isActiveAfterVerification({
      emailVerified: new Date(), deactivatedAt: new Date(), passwordSetAt: new Date(),
    })).toBe(false);
    expect(canLogin({
      isActive: true, deactivatedAt: new Date(), passwordSetAt: new Date(),
    })).toBe(false);
  });
  test("purpose allowlist", () => {
    expect(isVerificationPurpose("EMAIL_VERIFY")).toBe(true);
    expect(isVerificationPurpose("EMAIL_CHANGE")).toBe(true);
    expect(isVerificationPurpose("ADMIN_RESET")).toBe(false);
    expect(isVerificationPurpose(undefined)).toBe(false);
  });
});

describe("grade integrity", () => {
  const ok = {
    rubric, segments: { Q1: substantial, Q2: substantial },
    extractedText: substantial, previous: null,
  };
  test("duplicate label rejected", () => {
    const failure = validateGrade({
      ...ok, newTotal: 20, newMax: 40,
      questions: [
        { question: "Q1", score: 10, answer_found: true },
        { question: "1", score: 10, answer_found: true },
      ],
    });
    expect(failure?.code).toBe("GRADE_DUPLICATE_QUESTION");
  });
  test("missing attempted label rejected, missing unattempted allowed", () => {
    expect(validateGrade({
      ...ok, newTotal: 10, newMax: 40,
      questions: [{ question: "Q1", score: 10, answer_found: true }],
    })?.code).toBe("GRADE_MISSING_QUESTION");
    expect(validateGrade({
      ...ok, segments: { Q1: substantial }, newTotal: 10, newMax: 40,
      questions: [{ question: "Q1", score: 10, answer_found: true }],
    })).toBeNull();
  });
  test("total above selected max rejected", () => {
    expect(validateGrade({
      ...ok, newTotal: 41, newMax: 40,
      questions: [
        { question: "Q1", score: 20, answer_found: true },
        { question: "Q2", score: 20, answer_found: true },
      ],
    })?.code).toBe("GRADE_TOTAL_EXCEEDS_MAX");
  });
  test("near-zero first grade on substantial script refused unless forced", () => {
    const args = {
      ...ok, newTotal: 0.5, newMax: 40,
      questions: [
        { question: "Q1", score: 0.5, answer_found: true },
        { question: "Q2", score: 0, answer_found: true },
      ],
    };
    expect(validateGrade(args)?.code).toBe("GRADE_NEAR_ZERO_FIRST");
    expect(validateGrade({ ...args, force: true })).toBeNull();
  });
  test("percentage uses selected max, not exam total", () => {
    expect(scorePercentage(30, 60)).toBe(50);
    expect(scorePercentage(30, 0)).toBeNull();
    expect(scorePercentage(70, 60)).toBe(100);
  });
});

describe("CSV formula edge bypasses", () => {
  test("whitespace/BOM/zero-width and DDE leaders neutralised", () => {
    expect(csvCell("  =2+2")).toContain("'  =2+2");
    expect(csvCell("\uFEFF=2+2")).toContain("'");
    expect(csvCell("\u200B+cmd")).toContain("'");
    expect(csvCell("|calc")).toContain("'|calc");
    expect(csvCell("%1")).toContain("'%1");
    expect(csvCell("\t=2+2")).toContain("'");
  });
  test("real numbers stay numeric, plain text untouched", () => {
    expect(csvCell(-5)).toBe('"-5"');
    expect(csvCell("Ada")).toBe('"Ada"');
  });
});

import crypto from "crypto";
import { vapidPairMatches, vapidPublicKeyFromPrivate } from "./vapid";

describe("VAPID pair match", () => {
  test("derived public key matches, mismatched pair rejected", () => {
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.generateKeys();
    const privateKey = ecdh.getPrivateKey().toString("base64url");
    const publicKey = ecdh.getPublicKey().toString("base64url");
    expect(vapidPublicKeyFromPrivate(privateKey)).toBe(publicKey);
    expect(vapidPairMatches(publicKey, privateKey)).toBe(true);
    const other = crypto.createECDH("prime256v1");
    other.generateKeys();
    expect(
      vapidPairMatches(other.getPublicKey().toString("base64url"), privateKey),
    ).toBe(false);
    expect(vapidPairMatches(publicKey, "not-a-key")).toBe(false);
  });
});
