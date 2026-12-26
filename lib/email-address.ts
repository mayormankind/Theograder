/**
 * Strict single-address validation. Deliberately narrower than
 * RFC 5322: no display names, angle brackets, address lists,
 * semicolons, quotes, comments, IP literals or non-ASCII, so our
 * parser can never disagree with Nodemailer/SMTP about who the
 * recipient is (parser-differential / header-injection defence).
 * Normalisation is trim + lowercase of the whole address.
 */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length < 6 || email.length > 254) return null;
  // ASCII printable only, and none of the structural characters
  // that make an address a list / group / quoted string.
  if (!/^[\x21-\x7e]+$/.test(email)) return null;
  if (/[<>()[\]:;,\"']/.test(email)) return null;
  const parts = email.split("@");
  if (parts.length !== 2) return null;
  const [local, domain] = parts;
  if (!local || local.length > 64) return null;
  if (!/^[a-z0-9!#$%&*+\-/=?^_`{|}~.]+$/.test(local)) return null;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    return null;
  }
  if (!domain || domain.length > 253 || !domain.includes(".")) return null;
  const labels = domain.split(".");
  for (const label of labels) {
    if (!label || label.length > 63) return null;
    if (!/^[a-z0-9-]+$/.test(label)) return null;
    if (label.startsWith("-") || label.endsWith("-")) return null;
  }
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,63}$/.test(tld)) return null;
  return email;
}

