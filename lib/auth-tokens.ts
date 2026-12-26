import crypto from "crypto";
import { isDeployedRuntime } from "@/lib/request-security";

/**
 * Pepper material for HMACs of OTPs / tokens / rate-limit keys.
 * AUTH_PEPPER is preferred; SESSION_PASSWORD (already required, >=32
 * chars on deployed runtimes) is domain-separated as a fallback so a
 * missing AUTH_PEPPER never silently downgrades to an unkeyed hash.
 * Values are never logged or returned.
 */
function pepper(): string {
  const explicit = process.env.AUTH_PEPPER?.trim();
  if (explicit) {
    if (isDeployedRuntime() && explicit.length < 32) {
      throw new Error("AUTH_PEPPER is too short");
    }
    return explicit;
  }
  const sessionPassword = process.env.SESSION_PASSWORD?.trim();
  if (sessionPassword) return `theograder-auth-pepper:${sessionPassword}`;
  if (isDeployedRuntime()) throw new Error("AUTH_PEPPER or SESSION_PASSWORD is required");
  return "theograder-dev-only-pepper";
}

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

/** HMAC hash for high-entropy tokens (reset / verification). */
export function hashToken(token: string): string {
  return crypto.createHmac("sha256", pepper()).update(`token:${token}`).digest("hex");
}

/** HMAC hash for low-entropy OTPs, bound to the account. */
export function hashOtp(userId: string, otp: string): string {
  return crypto.createHmac("sha256", pepper()).update(`otp:${userId}:${otp}`).digest("hex");
}

/** HMAC hash for rate-limit identifiers (email / IP / device). */
export function hashRateLimitKey(action: string, identifier: string): string {
  return crypto.createHmac("sha256", pepper()).update(`rl:${action}:${identifier}`).digest("hex");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b) || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

/**
 * Valid bcrypt hash of a random throwaway value, compared against when
 * an account does not exist so login timing does not reveal existence.
 * It is not a credential for any account.
 */
export const DUMMY_PASSWORD_HASH =
  "$2b$12$M9AyE8eGv2IOaGuVKVkcUucOXdifBloUYZF5uBQpkdZMiA9CovwAu";
