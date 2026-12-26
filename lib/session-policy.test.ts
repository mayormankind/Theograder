import { describe, expect, test } from "bun:test";
import {
  REMEMBERED_SESSION_SECONDS,
  SHORT_SESSION_SECONDS,
  createSessionTiming,
  isValidSessionPayload,
  remainingCookieMaxAge,
} from "./session-policy";

const now = 1_800_000_000_000;

describe("session policy", () => {
  test("unchecked sign-in lasts 12 hours with no persistent cookie", () => {
    const timing = createSessionTiming(false, now);
    expect(timing.ttlSeconds).toBe(SHORT_SESSION_SECONDS);
    expect(timing.expiresAt - timing.issuedAt).toBe(12 * 60 * 60 * 1000);
    expect(timing.cookieMaxAge).toBeUndefined();
  });

  test("remembered sign-in lasts 30 days with a persistent cookie", () => {
    const timing = createSessionTiming(true, now);
    expect(timing.ttlSeconds).toBe(REMEMBERED_SESSION_SECONDS);
    expect(timing.cookieMaxAge).toBe(REMEMBERED_SESSION_SECONDS - 60);
  });

  test("old-format and expired payloads are rejected", () => {
    expect(
      isValidSessionPayload(
        { userId: "u1", isLoggedIn: true },
        now,
      ),
    ).toBe(false);
    const timing = createSessionTiming(false, now - SHORT_SESSION_SECONDS * 1000 - 1);
    expect(
      isValidSessionPayload(
        {
          userId: "u1",
          sessionId: "s".repeat(32),
          rememberMe: false,
          issuedAt: timing.issuedAt,
          authTime: timing.authTime,
          expiresAt: timing.expiresAt,
          authMethod: "password",
          isLoggedIn: true,
        },
        now,
      ),
    ).toBe(false);
  });

  test("resealing preserves remaining remembered lifetime", () => {
    const timing = createSessionTiming(true, now);
    expect(remainingCookieMaxAge(true, timing.expiresAt, now + 60_000)).toBe(
      REMEMBERED_SESSION_SECONDS - 120,
    );
    expect(remainingCookieMaxAge(false, timing.expiresAt, now)).toBeUndefined();
  });
});
