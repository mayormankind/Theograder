-- Security round 4. Depends on 20261226210000_security_round3.
-- Do NOT apply without the rollout gates in docs/SECURITY_ROLLOUT.md
-- (isolated Preview database first, backup/PITR point, re-audit).
-- Rollback: restore the pre-migration backup/PITR point. The grant
-- revokes below can be hand-reversed only by re-granting, which
-- re-opens PostgREST access and must not be done casually.

-- Feasible pre-migration dedupe (idempotent, keeps the newest /
-- live row; anything ambiguous is left for the manual preflight
-- in the rollout doc rather than guessed at here):
-- * expired rate-limit buckets and push challenges are dead weight;
-- * duplicate notification/outbox/push-delivery dedupe rows keep
--   the earliest (the one already delivered/claimed);
-- * duplicate batch attempts keep the most-attempted row;
-- * duplicate current results per script keep the latest graded
--   (question_results cascade with the deleted duplicates) --
--   only where the round-3 unique index does not exist yet;
-- * overlapping ACTIVE batch memberships keep the newest batch.
DELETE FROM "rate_limit_buckets" WHERE "expiresAt" <= CURRENT_TIMESTAMP;
DELETE FROM "push_reassignment_challenges"
WHERE "expiresAt" <= CURRENT_TIMESTAMP OR "consumedAt" IS NOT NULL;
DELETE FROM "notifications" n
USING "notifications" keep
WHERE n."dedupeKey" IS NOT NULL
  AND keep."userId" = n."userId"
  AND keep."dedupeKey" = n."dedupeKey"
  AND (keep."createdAt", keep."id") < (n."createdAt", n."id");
DELETE FROM "notification_outbox" o
USING "notification_outbox" keep
WHERE keep."userId" = o."userId"
  AND keep."dedupeKey" = o."dedupeKey"
  AND (keep."createdAt", keep."id") < (o."createdAt", o."id");
DELETE FROM "push_deliveries" d
USING "push_deliveries" keep
WHERE keep."userId" = d."userId"
  AND keep."dedupeKey" = d."dedupeKey"
  AND (keep."createdAt", keep."id") < (d."createdAt", d."id");
DELETE FROM "grading_batch_attempts" a
USING "grading_batch_attempts" keep
WHERE keep."userId" = a."userId"
  AND keep."batchId" = a."batchId"
  AND keep."scriptId" = a."scriptId"
  AND (keep."attemptCount", keep."updatedAt", keep."id")
      > (a."attemptCount", a."updatedAt", a."id");
DELETE FROM "results" r
USING "results" keep
WHERE keep."scriptId" = r."scriptId"
  AND (keep."gradedAt", keep."id") > (r."gradedAt", r."id");
UPDATE "grading_batch_scripts" m
SET "active" = false, "updatedAt" = CURRENT_TIMESTAMP
FROM "grading_batch_scripts" keep
WHERE m."active" AND keep."active"
  AND keep."scriptId" = m."scriptId"
  AND (keep."createdAt", keep."id") > (m."createdAt", m."id");

-- RLS + grants for EVERY public table AND view/materialised view,
-- revoking PUBLIC as well as anon/authenticated. Round 3 revoked
-- anon/authenticated on tables only: PUBLIC still held default
-- EXECUTE on functions and any view grant, which PostgREST roles
-- inherit. Extension-owned functions are left alone (revoking
-- them can break platform features); app functions get nothing.
DO $$
DECLARE
  obj record;
  fn record;
  role_name text;
  roles text[] := ARRAY['PUBLIC'];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    roles := roles || 'anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    roles := roles || 'authenticated';
  END IF;

  FOR obj IN
    SELECT c.relname, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
  LOOP
    IF obj.relkind IN ('r', 'p') THEN
      EXECUTE format(
        'ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', obj.relname);
    END IF;
    FOREACH role_name IN ARRAY roles LOOP
      EXECUTE format(
        'REVOKE ALL ON TABLE public.%I FROM %s', obj.relname, role_name);
    END LOOP;
  END LOOP;

  FOR obj IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
  LOOP
    FOREACH role_name IN ARRAY roles LOOP
      EXECUTE format(
        'REVOKE ALL ON SEQUENCE public.%I FROM %s', obj.relname, role_name);
    END LOOP;
  END LOOP;

  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.objid = p.oid AND d.deptype = 'e'
      )
  LOOP
    FOREACH role_name IN ARRAY roles LOOP
      EXECUTE format(
        'REVOKE ALL ON FUNCTION %s FROM %s', fn.signature, role_name);
    END LOOP;
  END LOOP;

  -- Default privileges: future objects created by the migration
  -- role start closed for PUBLIC/anon/authenticated alike.
  FOREACH role_name IN ARRAY roles LOOP
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %s',
      role_name);
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %s',
      role_name);
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %s',
      role_name);
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TYPES FROM %s',
      role_name);
  END LOOP;
END $$;
