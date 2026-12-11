export type Theme = "light" | "dark";

export function resolveInitialTheme(
  saved: string | null,
  prefersDark: boolean,
): Theme {
  if (saved === "light" || saved === "dark") return saved;
  return prefersDark ? "dark" : "light";
}
