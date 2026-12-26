import crypto from "crypto";

/**
 * VAPID pair-match check (server-only): derive the P-256 public key
 * from the private key and compare with the configured public key, so
 * a mismatched pair disables push cleanly instead of failing every
 * send at the push provider. Key material is never logged/returned.
 */
export function vapidPublicKeyFromPrivate(
  privateKeyBase64Url: string,
): string | null {
  try {
    const privateBytes = Buffer.from(privateKeyBase64Url, "base64url");
    if (privateBytes.length !== 32) return null;
    const ecdh = crypto.createECDH("prime256v1");
    ecdh.setPrivateKey(privateBytes);
    return ecdh.getPublicKey().toString("base64url");
  } catch {
    return null;
  }
}

export function vapidPairMatches(
  publicKey: string | null | undefined,
  privateKey: string | null | undefined,
): boolean {
  if (!publicKey || !privateKey) return false;
  const derived = vapidPublicKeyFromPrivate(privateKey.trim());
  if (!derived) return false;
  const a = Buffer.from(derived);
  const b = Buffer.from(publicKey.trim());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
