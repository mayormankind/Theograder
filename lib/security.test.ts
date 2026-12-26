import { describe, expect, test } from "bun:test";
import { isExactSameOrigin } from "./request-security";
import { rubricListWhere, rubricVisibleWhere } from "./rubric-ownership";
import {
  isCanonicalScriptPath,
  normalizeRubricMime,
  parseOwnedAvatarUrl,
  sniffMime,
} from "./file-validation";
import { buildCsv, escapeHtml } from "./security-text";
import { hashOtp, normalizeEmail, timingSafeEqualHex } from "./auth-tokens";
import { windowStartFor } from "./rate-limit";
import { aiUpstreamError } from "./ai-service";

const HOST = "theograder.example";

describe("exact same-origin CSRF", () => {
  test("accepts exact https origin matching host", () => {
    expect(
      isExactSameOrigin({ origin: `https://${HOST}`, host: HOST, deployed: true }),
    ).toBe(true);
  });
  test("rejects missing, cross-site, http and credentialed origins", () => {
    expect(isExactSameOrigin({ origin: null, host: HOST, deployed: true })).toBe(false);
    expect(
      isExactSameOrigin({ origin: "https://evil.example", host: HOST, deployed: true }),
    ).toBe(false);
    expect(
      isExactSameOrigin({ origin: `http://${HOST}`, host: HOST, deployed: true }),
    ).toBe(false);
    expect(
      isExactSameOrigin({ origin: `https://user@${HOST}`, host: HOST, deployed: true }),
    ).toBe(false);
    expect(
      isExactSameOrigin({
        origin: `https://${HOST}`,
        host: HOST,
        deployed: true,
        fetchSite: "cross-site",
      }),
    ).toBe(false);
  });
});

describe("rubric visibility (IDOR)", () => {
  test("search is ANDed with ownership/template scope", () => {
    const where = rubricListWhere("user-1", {
      includeTemplates: true,
      examId: "exam-1",
      search: "bio",
    });
    const json = JSON.stringify(where);
    expect(json).toContain('"createdById":"user-1"');
    expect(json).toContain('"isTemplate":true');
    expect(where).toHaveProperty("AND");
    expect(where).not.toHaveProperty("OR");
  });
  test("single rubric is own or template only", () => {
    expect(JSON.stringify(rubricVisibleWhere("user-1", "r1"))).toContain(
      '"createdById":"user-1"',
    );
  });
});

describe("canonical storage paths", () => {
  const user = "user-1";
  const exam = "exam-1";
  const uuid = "123e4567-e89b-12d3-a456-426614174000";
  test("accepts exact issued shape", () => {
    expect(isCanonicalScriptPath(`${user}/${exam}/${uuid}.pdf`, user, exam)).toBe(true);
  });
  test("rejects traversal, other owners and odd extensions", () => {
    expect(isCanonicalScriptPath(`${user}/${exam}/../${uuid}.pdf`, user, exam)).toBe(false);
    expect(isCanonicalScriptPath(`other/${exam}/${uuid}.pdf`, user, exam)).toBe(false);
    expect(isCanonicalScriptPath(`${user}/other/${uuid}.pdf`, user, exam)).toBe(false);
    expect(isCanonicalScriptPath(`${user}/${exam}/${uuid}.exe`, user, exam)).toBe(false);
    expect(isCanonicalScriptPath(`${user}/${exam}/file.pdf`, user, exam)).toBe(false);
  });
  test("avatar URL must be owned and on our Supabase host", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co";
    const good = `https://proj.supabase.co/storage/v1/object/public/avatars/${user}/${uuid}.webp`;
    expect(parseOwnedAvatarUrl(good, user)?.bucket).toBe("avatars");
    const other = `https://proj.supabase.co/storage/v1/object/public/avatars/other/${uuid}.webp`;
    expect(parseOwnedAvatarUrl(other, user)).toBeNull();
    expect(parseOwnedAvatarUrl("https://evil.example/x.webp", user)).toBeNull();
  });
});

describe("magic-byte sniffing and rubric types", () => {
  test("recognises pdf/png/jpeg/webp and rejects spoofs", () => {
    expect(sniffMime(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
    expect(
      sniffMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe("image/png");
    expect(sniffMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffMime(Buffer.from("RIFFxxxxWEBP"))).toBe("image/webp");
    expect(sniffMime(Buffer.from("<html>"))).toBeNull();
  });
  test("rubric mime allows webp, rejects others", () => {
    expect(normalizeRubricMime("image/webp", "r.webp")).toBe("image/webp");
    expect(normalizeRubricMime("image/gif", "r.gif")).toBeNull();
    expect(normalizeRubricMime("application/pdf", "r.pdf")).toBe("application/pdf");
  });
});

describe("CSV and HTML escaping", () => {
  test("csv neutralises formulas, quotes cells, adds BOM", () => {
    const csv = buildCsv(["Name"], [["=2+2"], ['a"b'], ["+cmd"], ["@x"]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain(`"'=2+2"`);
    expect(csv).toContain('"a""b"');
    expect(csv).toContain(`"'+cmd"`);
    expect(csv).toContain(`"'@x"`);
  });
  test("html escaping", () => {
    expect(escapeHtml('<a href="x">&</a>')).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;",
    );
  });
});

describe("auth token helpers", () => {
  test("email normalisation and otp binding", () => {
    expect(normalizeEmail("  A@B.COM ")).toBe("a@b.com");
    process.env.AUTH_PEPPER = "test-pepper-value-at-least-32-characters";
    const a = hashOtp("user-1", "123456");
    expect(a).not.toBe(hashOtp("user-2", "123456"));
    expect(timingSafeEqualHex(a, a)).toBe(true);
    expect(timingSafeEqualHex(a, hashOtp("user-1", "654321"))).toBe(false);
  });
  test("rate-limit windows floor to the window", () => {
    const start = windowStartFor(Date.parse("2026-12-26T10:37:00Z"), 3600);
    expect(new Date(start).toISOString()).toBe("2026-12-26T10:00:00.000Z");
  });
});

describe("AI upstream error mapping", () => {
  test("429/504 retryable, 401/503 config, never zero-grade shaped", () => {
    expect(aiUpstreamError(429).retryable).toBe(true);
    expect(aiUpstreamError(504).retryable).toBe(true);
    expect(aiUpstreamError(401).configError).toBe(true);
    expect(aiUpstreamError(401).retryable).toBe(false);
    expect(aiUpstreamError(503).configError).toBe(true);
    expect(aiUpstreamError(422).status).toBe(422);
  });
});
