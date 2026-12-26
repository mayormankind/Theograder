/** True when Prisma reports a table/column from a pending migration. */
export function isMissingMigrationObjectError(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  if (code === "P2021" || code === "P2022") return true;
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /table .* does not exist|column .* does not exist|relation .* does not exist/i.test(
    message,
  );
}
