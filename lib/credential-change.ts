import type { Prisma } from "@prisma/client";

/**
 * Clear every credential artifact in the caller's transaction:
 * OTP, reset token, pending email, verification tokens, sessions and
 * push subscriptions. If any step cannot be confirmed the transaction
 * throws and the credential change does not report success.
 */
export async function clearCredentialArtifacts(
  tx: Prisma.TransactionClient,
  userId: string,
  userData: Prisma.UserUpdateInput = {},
): Promise<void> {
  await tx.user.update({
    where: { id: userId },
    data: {
      ...userData,
      otpCode: null,
      otpExpiresAt: null,
      otpAttempts: 0,
      resetToken: null,
      resetExpiresAt: null,
      pendingEmail: null,
      pendingEmailExpiresAt: null,
      pushNotif: false,
    },
    select: { id: true },
  });
  await tx.verificationToken.deleteMany({ where: { userId } });
  await tx.authSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await tx.pushSubscription.deleteMany({ where: { userId } });
}
