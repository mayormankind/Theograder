import { describe, expect, test } from "bun:test";
import { resolveInitialTheme } from "./theme";

describe("resolveInitialTheme", () => {
  test("saved preference wins over system", () => {
    expect(resolveInitialTheme("dark", false)).toBe("dark");
    expect(resolveInitialTheme("light", true)).toBe("light");
  });
  test("falls back to system preference", () => {
    expect(resolveInitialTheme(null, true)).toBe("dark");
    expect(resolveInitialTheme(null, false)).toBe("light");
  });
  test("ignores invalid saved values", () => {
    expect(resolveInitialTheme("blue", true)).toBe("dark");
    expect(resolveInitialTheme("", false)).toBe("light");
  });
});
