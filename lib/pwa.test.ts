import { describe, expect, test } from "bun:test";
import {
  INSTALL_DISMISSAL_COOLDOWN_MS,
  PWA_ICONS,
  isInstallDismissalActive,
  isIosSafari,
} from "./pwa";

describe("PWA icons", () => {
  test("covers the installability sizes plus a maskable icon", () => {
    const sizes = PWA_ICONS.map((icon) => `${icon.sizes}:${icon.purpose}`);
    expect(sizes).toContain("192x192:any");
    expect(sizes).toContain("512x512:any");
    expect(sizes).toContain("512x512:maskable");
  });
});

describe("isInstallDismissalActive", () => {
  const now = 1_800_000_000_000;

  test("no dismissal recorded means the banner may show", () => {
    expect(isInstallDismissalActive(null, now)).toBe(false);
    expect(isInstallDismissalActive("not-a-number", now)).toBe(false);
  });

  test("a recent dismissal suppresses the banner", () => {
    expect(isInstallDismissalActive(String(now - 1000), now)).toBe(true);
  });

  test("the banner may return after the cooldown", () => {
    expect(
      isInstallDismissalActive(String(now - INSTALL_DISMISSAL_COOLDOWN_MS - 1), now),
    ).toBe(false);
  });
});

describe("isIosSafari", () => {
  test("detects iPhone Safari", () => {
    expect(
      isIosSafari(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe(true);
  });

  test("rejects Chrome on iOS and desktop browsers", () => {
    expect(
      isIosSafari(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0 Mobile/15E148 Safari/604.1",
      ),
    ).toBe(false);
    expect(
      isIosSafari(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
      ),
    ).toBe(false);
  });
});
