/**
 * AI call timeout budgeting under the route's maxDuration (pure).
 *
 * The process route runs OCR -> segment -> grade inside one 300s
 * function. Each stage gets the smaller of its own cap and the time
 * actually left (minus a reserve for DB writes / response), so the
 * stages can never sum past the platform limit and get the function
 * killed mid-grading (which would strand the script in PROCESSING).
 */
export const PROCESS_MAX_DURATION_MS = 300_000;
export const STAGE_CAPS_MS = {
  ocr: 90_000,
  segment: 45_000,
  grade: 120_000,
  identity: 45_000,
  extractDocument: 120_000,
  extractText: 60_000,
  health: 5_000,
} as const;

export function stageTimeoutMs(input: {
  startedAt: number;
  now?: number;
  stageCapMs: number;
  maxDurationMs?: number;
  reserveMs?: number;
}): number {
  const now = input.now ?? Date.now();
  const maxDuration = input.maxDurationMs ?? PROCESS_MAX_DURATION_MS;
  const reserve = input.reserveMs ?? 20_000;
  const remaining = input.startedAt + maxDuration - reserve - now;
  return Math.max(1_000, Math.min(input.stageCapMs, remaining));
}

/** A PROCESSING claim older than this is stale and reclaimable. */
export const PROCESSING_STALE_MS = PROCESS_MAX_DURATION_MS + 60_000;

export function isStaleProcessing(updatedAt: Date, now = Date.now()): boolean {
  return now - updatedAt.getTime() > PROCESSING_STALE_MS;
}
