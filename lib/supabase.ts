import { createClient, type SupabaseClient } from '@supabase/supabase-js';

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

// Helper function to download file from Supabase Storage
export async function downloadFileFromSupabase(bucket: string, path: string): Promise<Buffer> {
  const { data, error } = await supabase.storage
    .from(bucket)
    .download(path);

  if (error) {
    throw new Error('Failed to download file from storage');
  }

  // Convert Blob to Buffer
  const arrayBuffer = await data.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Download an object for verification (size / MIME / magic bytes).
 * Returns null when the object does not exist.
 */
export async function downloadObjectForVerification(
  bucket: string,
  path: string,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; contentType: string | null } | null> {
  const { data, error } = await supabase.storage.from(bucket).download(path);
  if (error || !data) return null;
  if (data.size > maxBytes) {
    throw new Error('Stored object exceeds the authorised size');
  }
  const bytes = new Uint8Array(await data.arrayBuffer());
  return { bytes, contentType: data.type || null };
}
