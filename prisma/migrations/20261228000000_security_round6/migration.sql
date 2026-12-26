-- Security round 6. Depends on 20261227000000_security_round5.
-- Do NOT apply without the rollout gates in docs/SECURITY_ROLLOUT.md
-- (isolated Preview database first, backup/PITR point, re-audit).
-- Rollback: restore the pre-migration backup/PITR point. Dropping
-- the check constraint re-opens invalid legacy thresholds.

-- M3: normalise legacy confidence thresholds into the Settings
-- range (50-95) so 0/negative/7 can no longer disable flagging,
-- then enforce the range in the database. Idempotent: re-running
-- the UPDATE is a no-op and the constraint is added only if absent.
UPDATE "users"
SET "confidenceThreshold" = LEAST(95, GREATEST(50, "confidenceThreshold"))
WHERE "confidenceThreshold" < 50 OR "confidenceThreshold" > 95;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_confidenceThreshold_range'
      AND conrelid = '"users"'::regclass
  ) THEN
    ALTER TABLE "users"
      ADD CONSTRAINT "users_confidenceThreshold_range"
      CHECK ("confidenceThreshold" BETWEEN 50 AND 95);
  END IF;
END $$;
