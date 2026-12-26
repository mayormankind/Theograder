-- Security round 7. Depends on 20261228000000_security_round6.
-- Do NOT apply without the rollout gates in docs/SECURITY_ROLLOUT.md
-- (isolated Preview database first, backup/PITR point, re-audit).
-- Migration-before-code: the process route reads/writes this column.
-- Rollback: restore the pre-migration backup/PITR point. Dropping
-- the column re-opens cached-OCR warning loss on regrade.
--
-- Persist canonical OCR warnings beside extractedText. NULL is
-- deliberately left for legacy rows: it means warning state is
-- unknown, so the next grade re-OCRs once instead of trusting
-- cached text that may have been truncated or flagged.
ALTER TABLE "scripts"
  ADD COLUMN IF NOT EXISTS "ocrWarnings" JSONB;
