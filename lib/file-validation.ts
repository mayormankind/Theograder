export type ScriptMime = "application/pdf" | "image/jpeg" | "image/png";
export type RubricMime = ScriptMime | "image/webp";
export type AvatarMime = "image/jpeg" | "image/png" | "image/webp";

export const SCRIPT_MAX_BYTES = 20 * 1024 * 1024;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

const EXT_BY_MIME: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

export function extensionForMime(mime: string): string | null {
  return EXT_BY_MIME[mime] ?? null;
}

export function normalizeScriptMime(type: string, name: string): ScriptMime | null {
  const ext = name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0];
  if (type === "application/pdf" && ext === ".pdf") return "application/pdf";
  if ((type === "image/jpeg" || type === "image/jpg") && (ext === ".jpg" || ext === ".jpeg")) {
    return "image/jpeg";
  }
  if (type === "image/png" && ext === ".png") return "image/png";
  return null;
}

/** Magic-byte sniffing; declared MIME/extension alone is never trusted. */
/** Rubric documents: PDF/JPEG/PNG/WebP only (AI service contract). */
export function normalizeRubricMime(
  type: string,
  name: string,
): RubricMime | null {
  const script = normalizeScriptMime(type, name);
  if (script) return script;
  const ext = name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  if (type === "image/webp" && ext === ".webp") return "image/webp";
  return null;
}

export function sniffMime(bytes: Uint8Array): ScriptMime | AvatarMime | null {
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return "application/pdf";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * Canonical script storage path: `<userId>/<examId>/<uuid>.<ext>` and
 * nothing else. Rejects traversal, backslashes, empty/extra segments,
 * URL encoding tricks and non-UUID filenames.
 */
export function isCanonicalScriptPath(
  path: unknown,
  userId: string,
  examId: string,
): path is string {
  if (typeof path !== "string" || path.length > 300) return false;
  if (path.includes("\\") || path.includes("%") || path.includes("..")) return false;
  const parts = path.split("/");
  if (parts.length !== 3) return false;
  if (parts[0] !== userId || parts[1] !== examId) return false;
  const match = parts[2].match(/^([0-9a-f-]{36})\.(pdf|jpg|png)$/i);
  return Boolean(match && isUuid(match[1]));
}

/**
 * Legacy-safe owned script path: exactly
 * `<userId>/<examId>/<safe-basename>.<ext>` where the basename may
 * predate UUID filenames but contains no traversal, encoding,
 * backslash, empty/dot segments or unexpected characters. New
 * uploads are always canonical UUID paths; this only stops a
 * legacy row becoming ungradeable while still refusing any path
 * outside the owner's exam prefix.
 */
export function isSafeOwnedScriptPath(
  path: unknown,
  userId: string,
  examId: string,
): path is string {
  if (typeof path !== "string" || path.length > 300) return false;
  if (path.includes("\\") || path.includes("%") || path.includes("\0")) return false;
  const parts = path.split("/");
  if (parts.length !== 3) return false;
  if (parts[0] !== userId || parts[1] !== examId) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}\.(pdf|jpg|jpeg|png)$/i.test(parts[2]) &&
    !parts[2].includes("..");
}

export function isCanonicalAvatarPath(path: unknown, userId: string): path is string {
  if (typeof path !== "string" || path.length > 300) return false;
  if (path.includes("\\") || path.includes("%") || path.includes("..")) return false;
  const parts = path.split("/");
  if (parts.length !== 2 || parts[0] !== userId) return false;
  const match = parts[1].match(/^([0-9a-f-]{36})\.(jpg|png|webp)$/i);
  return Boolean(match && isUuid(match[1]));
}

/**
 * Parse a stored avatar URL back to (bucket, path) only when it points
 * at our own Supabase project and an avatar-shaped path. Anything else
 * is not deletable and not displayable as an uploaded avatar.
 */
export function parseOwnedAvatarUrl(
  value: unknown,
  userId: string,
): { bucket: string; path: string } | null {
  if (typeof value !== "string") return null;
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!supabaseUrl) return null;
  let url: URL;
  let base: URL;
  try {
    url = new URL(value);
    base = new URL(supabaseUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.host !== base.host) return null;
  const match = url.pathname.match(
    /^\/storage\/v1\/object\/public\/(avatars|uploads)\/(.+)$/,
  );
  if (!match) return null;
  const bucket = match[1];
  const path = decodeURIComponent(match[2]);
  // New layout: avatars bucket, `<userId>/<uuid>.<ext>`.
  if (bucket === "avatars" && isCanonicalAvatarPath(path, userId)) {
    return { bucket, path };
  }
  // Legacy layout: uploads bucket, `avatars/avatar-<userId>-<uuid>.<ext>`.
  if (
    bucket === "uploads" &&
    new RegExp(`^avatars/avatar-${escapeRegExp(userId)}-[0-9a-f-]{36}\\.(jpg|jpeg|png|webp)$`, "i").test(path)
  ) {
    return { bucket, path };
  }
  return null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function uploadsBucket(): string {
  return process.env.SUPABASE_UPLOADS_BUCKET?.trim() || "uploads";
}
export function avatarsBucket(): string {
  return process.env.SUPABASE_AVATARS_BUCKET?.trim() || "avatars";
}
