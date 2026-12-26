import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import { sealData } from "iron-session";
import { NextRequest } from "next/server";
import {
  createLogoutCleanupToken,
  parseLogoutCleanupToken,
  LOGOUT_CLEANUP_TTL_SECONDS,
} from "@/lib/logout-cleanup";
import { getSessionData, resolveSessionPassword } from "@/lib/session-cookie";
import { performLogoutCleanup } from "@/lib/push-client";
import {
  canonicalOcrWarnings,
  parsePersistedOcrWarnings,
} from "@/lib/ocr-warnings";
import {
  normalizeSegmentResponse,
  parseAiResponse,
  segmentResponseSchema,
} from "@/lib/ai-schemas";

const root = join(process.cwd());
const read = (path: string) => readFileSync(join(root, path), "utf8");
const ok = () =>
  new Response(JSON.stringify({ success: true }), { status: 200 });

const identity = {
  userId: "user-1",
  sessionId: "s".repeat(43),
};

describe("dedicated logout-cleanup identity (round 8 blocker)", () => {
  test("cleanup token round-trips, is bounded, and expires", async () => {
    const now = Date.now();
    const token = await createLogoutCleanupToken(identity, now);
    expect(await parseLogoutCleanupToken(token, now + 1000)).toEqual(identity);
    expect(
      await parseLogoutCleanupToken(
        token,
        now + (LOGOUT_CLEANUP_TTL_SECONDS + 61) * 1000,
      ),
    ).toBeNull();
    expect(await parseLogoutCleanupToken("tampered", now)).toBeNull();
    expect(await parseLogoutCleanupToken(undefined, now)).toBeNull();
  });

  test("cleanup token cannot authenticate as a session, session token is not cleanup", async () => {
    const token = await createLogoutCleanupToken(identity);
    const request = new NextRequest("https://example.test/api/notifications", {
      headers: { cookie: `theograder-session=${token}` },
    });
    expect(await getSessionData(request)).toBeNull();
    expect(
      await getSessionData(request, { allowExpired: true }),
    ).toBeNull();

    // A sealed payload without the cleanup purpose is rejected even
    // though it was sealed with the same password.
    const sessionLike = await sealData(
      { ...identity, isLoggedIn: true },
      { password: resolveSessionPassword(), ttl: 900 },
    );
    expect(await parseLogoutCleanupToken(sessionLike)).toBeNull();
  });

  test("intervening 401 poll between pending logout and retry cannot strand the actual row", async () => {
    // Cookie jar model: pending logout clears the session cookie
    // and sets the cleanup cookie. The dashboard then polls
    // /api/notifications, gets 401, and (round-7 bug) the session
    // cookie clearing must not touch the cleanup identity.
    const jar = new Map<string, string>();
    jar.set("theograder-session", "sealed-session");
    const deletedRows: string[] = [];
    const serverLogout = async (options: {
      pushEndpoints: string[];
      browserCleanupPending: boolean;
    }) => {
      const cleanup = await parseLogoutCleanupToken(
        jar.get("theograder-logout-cleanup"),
      );
      const hasSession = jar.has("theograder-session");
      // Identity is proven by the live session first, then by the
      // cleanup cookie alone. Owned rows for BOTH the stale stored
      // endpoint and the actual endpoint are deleted.
      if (hasSession || cleanup) {
        for (const endpoint of options.pushEndpoints) {
          if (!deletedRows.includes(endpoint)) deletedRows.push(endpoint);
        }
      }
      if (options.browserCleanupPending) {
        jar.set(
          "theograder-logout-cleanup",
          await createLogoutCleanupToken(identity),
        );
        jar.delete("theograder-session");
      } else {
        jar.delete("theograder-session");
        jar.delete("theograder-logout-cleanup");
      }
      return ok();
    };
    const pollNotifications = () => {
      // Revoked session: 401, and requireAuth must not clear the
      // cleanup cookie (it only ever touches the session cookie).
      jar.delete("theograder-session");
      return 401;
    };

    let unsubscribeAttempts = 0;
    let stored: string | null = "https://push.example/stale";
    const deps = {
      getSubscription: async () => ({
        endpoint: "https://push.example/actual",
        unsubscribe: async () => {
          unsubscribeAttempts += 1;
          return unsubscribeAttempts > 1; // first attempt fails
        },
      }),
      getStoredEndpoint: () => stored,
      fetchLogout: serverLogout,
      clearStoredEndpoint: () => {
        stored = null;
      },
    };

    // Attempt 1: unsubscribe fails, cleanup stays pending.
    const first = await performLogoutCleanup(deps);
    expect(first.ok).toBe(false);
    expect(jar.has("theograder-session")).toBe(false);
    expect(jar.has("theograder-logout-cleanup")).toBe(true);
    expect(stored).toBe("https://push.example/stale");

    // The dashboard poll fires before the user retries.
    expect(pollNotifications()).toBe(401);
    expect(
      await parseLogoutCleanupToken(jar.get("theograder-logout-cleanup")),
    ).toEqual(identity);

    // Retry: both endpoints are presented again under the cleanup
    // identity, unsubscribe now succeeds, confirm clears both
    // cookies and the stored endpoint. The actual row was deleted,
    // not stranded behind the stale stored endpoint.
    const retry = await performLogoutCleanup(deps);
    expect(retry.ok).toBe(true);
    expect(deletedRows).toEqual([
      "https://push.example/actual",
      "https://push.example/stale",
    ]);
    expect(jar.size).toBe(0);
    expect(stored).toBeNull();
  });

  test("server wiring: cleanup cookie only in logout, requireAuth retains sealed cookie, polling stops", () => {
    const logout = read("app/api/auth/logout/route.ts");
    expect(logout).toContain("setLogoutCleanupCookie");
    expect(logout).toContain("clearLogoutCleanupCookie");
    expect(logout).toContain("getLogoutCleanupIdentity(request)");
    // Cleanup identity authorises owned-row deletion only.
    expect(logout).toContain(
      "deleteOwnedPushSubscription(identity.userId, endpoint",
    );

    const session = read("lib/session.ts");
    // Valid sealed + revoked server session: 401 without clearing.
    expect(session).toContain("do NOT clear a validly sealed cookie");
    // Fresh sign-in supersedes stale cleanup identity.
    expect(session).toContain("clearLogoutCleanupCookie(response)");

    const navbar = read("components/dashboard/TopNavbar.tsx");
    expect(navbar).toContain("response.status === 401");
    expect(navbar).toContain("stopPolling()");
    expect(navbar).toContain("if (data.loggedOut) stopPolling()");
  });
});

describe("round-8 feasible lows", () => {
  test("prototype warning codes canonicalise to ocr_low_quality", () => {
    const warnings = canonicalOcrWarnings([
      { code: "toString", page: 1 },
      { code: "constructor", page: 2 },
      { code: "__proto__", page: 3 },
      { code: "ocr_page_failed", page: 4 },
    ]);
    expect(warnings.map((w) => w.code)).toEqual([
      "ocr_low_quality",
      "ocr_low_quality",
      "ocr_low_quality",
      "ocr_page_failed",
    ]);
    for (const warning of warnings) {
      expect(typeof warning.reason).toBe("string");
      expect(warning.reason.length).toBeGreaterThan(0);
    }
  });

  test("malformed persisted warning arrays are unknown, never known-clean", () => {
    expect(parsePersistedOcrWarnings(["junk"])).toBeNull();
    expect(parsePersistedOcrWarnings([null])).toBeNull();
    expect(parsePersistedOcrWarnings([42])).toBeNull();
    expect(parsePersistedOcrWarnings([["nested"]])).toBeNull();
    expect(
      parsePersistedOcrWarnings([{ code: "ocr_page_failed", page: 1 }, "junk"]),
    ).toBeNull();
    expect(parsePersistedOcrWarnings([])).toEqual([]);
    expect(
      parsePersistedOcrWarnings([{ code: "toString", page: 1 }])?.[0].code,
    ).toBe("ocr_low_quality");
  });

  test("bare-dict /segment response flags whole-script review", () => {
    const bare = parseAiResponse(segmentResponseSchema, { "1": "answer" });
    const normalized = normalizeSegmentResponse(bare!);
    expect(normalized.needsReview).toBe(true);
    expect(normalized.segmentationWarnings[0].question).toBeNull();
    // Shaped response with explicit empty warnings stays clean.
    const shaped = parseAiResponse(segmentResponseSchema, {
      segments: { "1": "answer" },
      segmentation_warnings: [],
      needs_review: false,
    });
    expect(normalizeSegmentResponse(shaped!).needsReview).toBe(false);
  });

  test("middleware 42MB downstream limits are documented", () => {
    const middleware = read("middleware.ts");
    expect(middleware).toContain("42 * 1024 * 1024");
    expect(middleware).toContain("Content-Length check");
    expect(middleware).toContain("chunked/absent-length");
  });
});
