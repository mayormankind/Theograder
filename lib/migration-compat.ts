/** True when Prisma reports a table/column from a pending migration. */
export function isMissingMigrationObjectError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === "P2021" || error.code === "P2022";
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /table .* does not exist|column .* does not exist|relation .* does not exist/i.test(
    message,
  );
}
