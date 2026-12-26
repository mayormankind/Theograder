import type { Prisma } from "@prisma/client";

/**
 * Exam-level serialisation for duplicate-matric safety (round 5).
 *
 * Every transaction that checks for a duplicate matric and then
 * writes based on that check — approval (single + bulk), score
 * override, matric correction, grading save, identity fill and
 * duplicate-content upload — must take the exam row lock FIRST,
 * before any script/result row lock, so the check and the write
 * are atomic against each other and lock ordering can never
 * deadlock. Two concurrent approvals of scripts carrying the same
 * matric then serialise: the second re-checks under the lock and
 * sees the duplicate instead of both passing a stale pre-check.
 */
export async function lockExamRow(
  tx: Prisma.TransactionClient,
  examId: string,
  userId: string,
): Promise<boolean> {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "exams"
    WHERE "id" = ${examId} AND "createdById" = ${userId}
    FOR UPDATE`;
  return locked.length === 1;
}

/** Duplicate-matric check; call only while holding the exam lock. */
export async function duplicateMatricExists(
  tx: Prisma.TransactionClient,
  input: { examId: string; studentId: string; excludeScriptId: string },
): Promise<boolean> {
  const duplicate = await tx.script.findFirst({
    where: {
      examId: input.examId,
      studentId: input.studentId,
      id: { not: input.excludeScriptId },
    },
    select: { id: true },
  });
  return Boolean(duplicate);
}

/**
 * Round 6 (M4): when an identity change creates a duplicate
 * matric, a previously APPROVED result on the OTHER script must
 * not stay approved/exportable. Demote it (and bump its version
 * so stale approval CAS tokens die) inside the same exam-locked
 * transaction that creates the duplicate. Call only while
 * holding the exam lock.
 */
export async function demoteApprovedDuplicateResults(
  tx: Prisma.TransactionClient,
  input: { examId: string; studentId: string; excludeScriptId: string },
): Promise<number> {
  const duplicates = await tx.script.findMany({
    where: {
      examId: input.examId,
      studentId: input.studentId,
      id: { not: input.excludeScriptId },
    },
    select: { id: true },
  });
  if (duplicates.length === 0) return 0;
  const scriptIds = duplicates.map((row) => row.id);
  const demoted = await tx.result.updateMany({
    where: { scriptId: { in: scriptIds }, status: "APPROVED" },
    data: {
      status: "PENDING",
      reviewAcknowledgedAt: null,
      version: { increment: 1 },
    },
  });
  if (demoted.count > 0) {
    await tx.script.updateMany({
      where: { id: { in: scriptIds }, status: "GRADED" },
      data: { status: "PROCESSED" },
    });
  }
  return demoted.count;
}
