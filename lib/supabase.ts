import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  OversizedObjectError,
  contentLengthOf,
  readStreamWithCap,
} from '@/lib/stream-cap';

export { OversizedObjectError };

// Lazy singleton — initialised on first actual use, not at module load time.
// This prevents a cold-start throw when env vars are absent during the build phase.
let _client: SupabaseClient | null = null;

function getClient(): SupabaseClient {
  if (_client) return _client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Storage is not configured');
  }
  _client = createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  return _client;
}

// Backward-compatible named export used by presign/route.ts and any direct callers.
// The proxy defers env-var access to the first method call, not module load time.
export const supabase = new Proxy({} as SupabaseClient, {
  get(_, prop: string) {
    return (getClient() as unknown as Record<string, unknown>)[prop];
  },
});

// Helper function to upload file to Supabase Storage
export async function uploadFileToSupabase(
  file: File | Blob | Buffer,
  bucket: string,
  path: string,
  contentType?: string,
) {
  const { data, error } = await supabase.storage
    .from(bucket)
    .upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      ...(contentType ? { contentType } : {}),
    });

  if (error) {
    throw new Error('Failed to upload file to storage');
  }

  return data;
}

// Helper function to get public URL for a file
export function getPublicUrl(bucket: string, path: string) {
  const { data } = supabase.storage
    .from(bucket)
    .getPublicUrl(path);

  return data.publicUrl;
}

// Helper function to get a signed (time-limited) URL for a private file
export async function getSignedUrl(
  bucket: string,
  path: string,
  expiresInSeconds = 120
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, expiresInSeconds);

  if (error || !data?.signedUrl) {
    throw new Error('Failed to create signed URL');
  }

  return data.signedUrl;
}

// Helper function to delete file from Supabase Storage
export async function deleteFileFromSupabase(bucket: string, path: string) {
  const { error } = await supabase.storage
    .from(bucket)
    .remove([path]);

  if (error) {
    throw new Error('Failed to delete file from storage');
  }
}

function storageObjectUrl(bucket: string, path: string): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, '');
  if (!base) throw new Error('Storage is not configured');
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  return `${base}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedPath}`;
}

function storageHeaders(): Record<string, string> {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('Storage is not configured');
  // Service-role key is a server secret: header only, never logged.
  return { Authorization: `Bearer ${key}`, apikey: key };
}

/**
 * Download a stored object with a hard size cap:
 * 1. HEAD first; a declared size over the cap (or mismatching the
 *    authorised size) is rejected before any body is transferred.
 * 2. The GET body is streamed and aborted the moment it passes the
 *    cap, so an oversized object is never fully buffered.
 * Returns null when the object does not exist.
 */
export async function downloadObjectWithCap(
  bucket: string,
  path: string,
  maxBytes: number,
  expectedBytes?: number,
): Promise<{ bytes: Uint8Array; contentType: string | null } | null> {
  const url = storageObjectUrl(bucket, path);
  const headers = storageHeaders();
  const head = await fetch(url, {
    method: 'HEAD',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (head.status === 404 || head.status === 400) return null;
  if (!head.ok) throw new Error('Failed to download file from storage');
  const declared = contentLengthOf(head.headers);
  if (declared !== null && declared > maxBytes) {
    throw new OversizedObjectError();
  }
  if (expectedBytes !== undefined && declared !== null && declared !== expectedBytes) {
    throw new Error('Stored object size does not match the authorised upload');
  }
  const response = await fetch(url, {
    method: 'GET',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  });
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) throw new Error('Failed to download file from storage');
  const getDeclared = contentLengthOf(response.headers);
  if (getDeclared !== null && getDeclared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw new OversizedObjectError();
  }
  const bytes = await readStreamWithCap(response.body, maxBytes);
  return { bytes, contentType: response.headers.get('content-type') };
}

export async function downloadFileFromSupabase(
  bucket: string,
  path: string,
  maxBytes = 20 * 1024 * 1024,
): Promise<Buffer> {
  const result = await downloadObjectWithCap(bucket, path, maxBytes);
  if (!result) throw new Error('Failed to download file from storage');
  return Buffer.from(result.bytes);
}

/**
 * Download an object for verification (size / MIME / magic bytes).
 * Returns null when the object does not exist.
 */
export async function downloadObjectForVerification(
  bucket: string,
  path: string,
  maxBytes: number,
  expectedBytes?: number,
): Promise<{ bytes: Uint8Array; contentType: string | null } | null> {
  return downloadObjectWithCap(bucket, path, maxBytes, expectedBytes);
}
