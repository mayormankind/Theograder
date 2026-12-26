/**
 * Pure account-flow decisions (unit-tested): verification purposes,
 * first-verification password setting (pre-hijacking defence) and
 * activation rules that keep deactivated accounts deactivated.
 */

export const VERIFICATION_PURPOSES = ["EMAIL_VERIFY", "EMAIL_CHANGE"] as const;
export type VerificationPurpose = (typeof VERIFICATION_PURPOSES)[number];

export function isVerificationPurpose(
  value: unknown,
): value is VerificationPurpose {
  return (
    typeof value === "string" &&
    (VERIFICATION_PURPOSES as readonly string[]).includes(value)
  );
}

export interface AccountState {
  emailVerified: Date | null;
  deactivatedAt: Date | null;
  passwordSetAt: Date | null;
}

/**
 * First verification must set the password: signup never stores the
 * registrant's password, so whoever proves mailbox ownership chooses
 * it. Accounts that already set a password (existing verified users)
 * verify without one.
 */
export function passwordRequiredAtVerification(
  purpose: VerificationPurpose,
  account: AccountState,
): boolean {
  return purpose === "EMAIL_VERIFY" && account.passwordSetAt === null;
}

/**
 * Verification activates an account only when it is not deactivated.
 * Email change never reactivates a deactivated account, and first
 * verification of a deactivated account leaves it deactivated.
 */
export function isActiveAfterVerification(account: AccountState): boolean {
  return account.deactivatedAt === null;
}

export function canLogin(account: {
  isActive: boolean;
  deactivatedAt: Date | null;
  passwordSetAt: Date | null;
}): boolean {
  return (
    account.isActive &&
    account.deactivatedAt === null &&
    account.passwordSetAt !== null
  );
}

export function isUniqueViolation(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      (error as Record<string, unknown>).code === "P2002",
  );
}

export function isForeignKeyViolation(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === "object" &&
      ((error as Record<string, unknown>).code === "P2003" ||
        (error as Record<string, unknown>).code === "P2014"),
  );
}
