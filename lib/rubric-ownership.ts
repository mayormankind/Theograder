import type { Prisma } from "@prisma/client";

/**
 * Rubric visibility: own rubrics always; other lecturers' rubrics only
 * when explicitly marked as templates. Search is ANDed with that
 * scope (a previous version replaced the ownership OR with the search
 * OR, leaking every rubric matching the search term).
 */
export function rubricListWhere(
  userId: string,
  options: { includeTemplates: boolean; examId?: string | null; search?: string | null },
): Prisma.RubricWhereInput {
  const scope: Prisma.RubricWhereInput = options.includeTemplates
    ? { OR: [{ createdById: userId }, { isTemplate: true }] }
    : { createdById: userId };
  const and: Prisma.RubricWhereInput[] = [scope];
  if (options.examId) and.push({ examId: options.examId });
  const search = options.search?.trim().slice(0, 100);
  if (search) {
    and.push({
      OR: [
        { title: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ],
    });
  }
  return { AND: and };
}

export function rubricVisibleWhere(userId: string, id: string): Prisma.RubricWhereInput {
  return { id, OR: [{ createdById: userId }, { isTemplate: true }] };
}

/** Deterministic active-rubric selection for an exam. */
export const ACTIVE_RUBRIC_ORDER = [
  { isActive: "desc" },
  { createdAt: "asc" },
  { id: "asc" },
] as const;
