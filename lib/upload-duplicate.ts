import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { downloadFileFromSupabase } from "@/lib/supabase";
import {
  isSafeOwnedScriptPath,
  sniffMime,
  uploadsBucket,
} from "@/lib/file-validation";

/**
 * True only for the duplicate-content unique index. Other P2002
 * violations (e.g. the unique storage filePath) are not duplicate
 * content and must not be reported to the lecturer as such.
 */
export function isContentHashUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  if (code !== "P2002") return false;
  const meta = (error as { meta?: { target?: unknown } })?.meta;
  const target = meta?.target;
  const text = Array.isArray(target)
    ? target.join(",")
    : typeof target === "string"
      ? target
      : "";
  return /contentHash|scripts_examId_contentHash_key/.test(text);
}

export function isValidContentHash(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
}

/**
 * Legacy duplicate check: a pre-hash script (contentHash NULL or
 * malformed) can be the exact same file as a new upload, but the
 * hash lookup cannot see it. Exact duplicates must share size and
 * MIME, so only same-size/same-MIME legacy candidates in the exam
 * are downloaded (bounded) and hashed. A candidate whose stored
 * object cannot be verified fails closed rather than waving a
 * possible duplicate through.
 */
export async function findLegacyDuplicateScript(input: {
  examId: string;
  userId: string;
  contentHash: string;
  fileSize: number;
  mimeType: string;
  excludeScriptId?: string;
}): Promise<{ id: string } | null> {
  const candidates = await prisma.script.findMany({
    where: {
      examId: input.examId,
      fileSize: input.fileSize,
      mimeType: input.mimeType,
      ...(input.excludeScriptId ? { id: { not: input.excludeScriptId } } : {}),
      OR: [{ contentHash: null }, { contentHash: { not: input.contentHash } }],
    },
    select: { id: true, filePath: true, contentHash: true },
    // Hashes only here; downloads below are bounded to legacy rows.
    take: 1001,
  });
  if (candidates.length > 1000) {
    throw new Error("Too many same-size scripts to verify duplicate content safely");
  }
  const legacy = candidates.filter((row) => !isValidContentHash(row.contentHash));
  if (legacy.length === 0) return null;
  if (legacy.length > 20) {
    throw new Error("Too many legacy scripts to verify duplicate content safely");
  }
  for (const candidate of legacy) {
    if (!isSafeOwnedScriptPath(candidate.filePath, input.userId, input.examId)) {
      throw new Error("Legacy script path cannot be verified safely");
    }
    const bytes = await downloadFileFromSupabase(
      uploadsBucket(),
      candidate.filePath,
      input.fileSize,
    );
    if (bytes.length !== input.fileSize || sniffMime(new Uint8Array(bytes)) !== input.mimeType) {
      throw new Error("Legacy script object cannot be verified safely");
    }
    const hash = crypto.createHash("sha256").update(bytes).digest("hex");
    if (hash === input.contentHash) return { id: candidate.id };
  }
  return null;
}
