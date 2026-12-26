import { describe, expect, test } from "bun:test";
import {
  buildPushPayload,
  isAllowedPushEndpoint,
  isExpiredPushSubscriptionStatus,
  isFailurePushCoolingDown,
  shouldPushSingleGrade,
  summarizeBatchAttempts,
  validatePushDeepLink,
  validatePushSubscriptionInput,
} from "./push-policy";

function base64Url(bytes: number): string {
  return Buffer.alloc(bytes, 7).toString("base64url");
}

// A real P-256 point (the generator), not 65 arbitrary bytes.
const VALID_P256DH = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(
    "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296",
    "hex",
  ),
  Buffer.from(
    "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5",
    "hex",
  ),
]).toString("base64url");

describe("push endpoint validation", () => {
  test("allows known push services only", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
    expect(
      isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc"),
    ).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QAbCdEfGhIjKlMnOpQrStUv")).toBe(true);
    expect(isAllowedPushEndpoint("https://example.com/push")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com:8443/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/other/abc")).toBe(false);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/fcm/send/abc")).toBe(false);
    expect(isAllowedPushEndpoint("https://127.0.0.1/push")).toBe(false);
    expect(isAllowedPushEndpoint("https://user:pass@fcm.googleapis.com/push")).toBe(false);
  });

  test("validates subscription keys", () => {
    const valid = validatePushSubscriptionInput({
      endpoint: "https://fcm.googleapis.com/fcm/send/abc",
      keys: { p256dh: VALID_P256DH, auth: base64Url(16) },
      deviceLabel: "Lecturer phone",
    });
    expect(valid?.deviceLabel).toBe("Lecturer phone");
    expect(
      validatePushSubscriptionInput({
        endpoint: "https://fcm.googleapis.com/fcm/send/abc",
        keys: { p256dh: base64Url(10), auth: base64Url(16) },
      }),
    ).toBeNull();
  });
});

describe("push payloads and decisions", () => {
  test("deep links stay on allowed dashboard paths", () => {
    expect(validatePushDeepLink("/dashboard/results?scriptId=abc")).toBe(
      "/dashboard/results?scriptId=abc",
    );
    expect(validatePushDeepLink("https://evil.example/dashboard")).toBe("/dashboard");
    expect(validatePushDeepLink("//evil.example/dashboard")).toBe("/dashboard");
    expect(validatePushDeepLink("/dashboard/results?next=https://evil.example")).toBe(
      "/dashboard/results",
    );
  });

  test("payload builder does not accept an external URL", () => {
    const payload = buildPushPayload({
      eventType: "script_needs_review",
      title: "A script needs your review",
      body: "Open TheoGrader to check it.",
      url: "https://evil.example/steal",
      tag: "script:1:review",
    });
    expect(payload.url).toBe("/dashboard");
    expect(payload.body).not.toContain("matric");
  });

  test("clean and batch single grades do not push individually", () => {
    expect(
      shouldPushSingleGrade({
        needsReview: false,
        lowConfidence: false,
        matricNeedsReview: false,
      }),
    ).toBe(false);
    expect(
      shouldPushSingleGrade({
        batchId: "batch-1",
        needsReview: true,
        lowConfidence: true,
        matricNeedsReview: true,
      }),
    ).toBe(false);
    expect(
      shouldPushSingleGrade({
        needsReview: true,
        lowConfidence: false,
        matricNeedsReview: false,
      }),
    ).toBe(true);
  });

  test("batch counts come from recorded attempts", () => {
    expect(
      summarizeBatchAttempts(4, [
        { status: "SUCCESS", needsReview: true },
        { status: "SUCCESS", needsReview: false },
        { status: "FAILED", needsReview: false },
      ]),
    ).toEqual({ total: 4, successful: 2, failed: 1, incomplete: 1, needsReview: 1 });
  });

  test("only 404 and 410 expire subscriptions", () => {
    expect(isExpiredPushSubscriptionStatus(404)).toBe(true);
    expect(isExpiredPushSubscriptionStatus(410)).toBe(true);
    expect(isExpiredPushSubscriptionStatus(401)).toBe(false);
    expect(isExpiredPushSubscriptionStatus(403)).toBe(false);
    expect(isExpiredPushSubscriptionStatus(500)).toBe(false);
  });

  test("failure pushes cool down", () => {
    const now = 1_800_000_000_000;
    expect(isFailurePushCoolingDown(new Date(now - 60_000), now)).toBe(true);
    expect(isFailurePushCoolingDown(new Date(now - 16 * 60_000), now)).toBe(false);
  });
});
