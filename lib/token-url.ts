/**
 * Remove credential-bearing query params (verification / reset
 * tokens, and the email they were issued for) from a URL string.
 * Pure so it can be unit-tested; the pages apply it with
 * history.replaceState immediately after reading the token, so
 * the secret does not linger in browser history, the back
 * button, screenshots or a copied link.
 */
export function stripSensitiveParams(url: string): string {
  try {
    const parsed = new URL(url, "http://localhost");
    parsed.searchParams.delete("token");
    parsed.searchParams.delete("email");
    const query = parsed.searchParams.toString();
    return `${parsed.pathname}${query ? `?${query}` : ""}${parsed.hash}`;
  } catch {
    return url;
  }
}

export function stripSensitiveParamsFromHistory(): void {
  if (typeof window === "undefined") return;
  const cleaned = stripSensitiveParams(
    `${window.location.pathname}${window.location.search}${window.location.hash}`,
  );
  window.history.replaceState(window.history.state, "", cleaned);
}
