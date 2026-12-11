// ── Live-DB compatibility shims ─────────────────────────────────────────────
// The generated Prisma client expects columns added by migrations that have
// NOT been applied to the live database yet:
//
//   20261210161858_add_selection_max_score
//     -> exams.selectionMaxScore
//   20261210171500_add_attempted_flags_and_notification_resolved
//     -> question_results.attempted, question_results.answerFound
//     -> notifications.resolved
//
// Prisma selects every scalar column of a model unless told otherwise, so
// any query that reads exams or question_results throws P2022 ("column does
// not exist") on the unmigrated DB — which is why /dashboard/results and
// /dashboard/exams currently fail to load on production while the Scripts
// list (which never touches those columns) still works.
//
// The helpers below let the Results/Exams API routes retry a failed query
// with Prisma `omit`, so production keeps working until the migrations are
// applied. Once `prisma migrate deploy` has run against the live DB, the
// primary queries succeed, the fallbacks go dormant, and this module (plus
// the fallback branches) can be deleted.
//
// Do NOT use this to paper over anything else: only a missing-column error
// triggers a retry, every other error is rethrown untouched.

import { Prisma } from "@prisma/client";

/** True when a Prisma error means the live DB is missing a column the generated client expects (pending migration). */
export function isMissingColumnError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // P2022: "The column X does not exist in the current database."
    return error.code === "P2022";
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /column .* does not exist/i.test(message);
}

/**
 * Run the primary query. If it fails ONLY because the live DB is missing a
 * column (pending migration), log a warning and run the fallback query,
 * which must be written to avoid the missing column (Prisma `omit`).
 * Any other error is rethrown untouched.
 */
export async function withMissingColumnFallback<T>(
  primary: () => Promise<T>,
  fallback: () => Promise<T>,
  columns: string,
): Promise<T> {
  try {
    return await primary();
  } catch (error) {
    if (!isMissingColumnError(error)) throw error;
    console.warn(
      `[db-compat] Live DB is missing column(s) ${columns} (migration not applied yet); retrying without them.`,
    );
    return fallback();
  }
}
