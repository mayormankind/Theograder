-- Security round 5. Depends on 20261226230000_security_round4.
-- Do NOT apply without the rollout gates in docs/SECURITY_ROLLOUT.md
-- (isolated Preview database first, backup/PITR point, re-audit).
-- Rollback: restore the pre-migration backup/PITR point. Dropping
-- documentOrder loses FIRST_N document order for override
-- re-selection; re-granting anon/authenticated re-opens PostgREST
-- access and must not be done casually.

-- Persisted answer document order (FIRST_N override re-selection).
-- Nullable: rows graded before this column keep NULL and override
-- re-selection falls back to the counted set encoding the order.
ALTER TABLE "question_results" ADD COLUMN "documentOrder" INTEGER;
ALTER TABLE "question_results"
  ADD CONSTRAINT "question_results_documentOrder_nonnegative"
  CHECK ("documentOrder" IS NULL OR "documentOrder" >= 0);

-- Duplicate-content race backstop: one script per exact file per
-- exam. Legacy rows without a hash are exempt (NULLs never
-- conflict); their hash is backfilled on verified download at
-- grading time, and the backfill refuses a duplicate. Preflight
-- for existing duplicates is in docs/SECURITY_ROLLOUT.md; this
-- index creation fails closed if duplicates still exist.
CREATE UNIQUE INDEX "scripts_examId_contentHash_key"
  ON "scripts" ("examId", "contentHash")
  WHERE "contentHash" IS NOT NULL;

-- RLS roles, closed by default (round 5):
-- * PUBLIC, anon and authenticated get NOTHING on the public
--   schema: no schema usage/create, no table/view/sequence/
--   function/type privileges, and no RLS policies naming them.
--   The app never uses PostgREST with those roles; Prisma
--   connects as the table owner and storage uses service_role.
-- * service_role (server-only, BYPASSRLS on Supabase) gets the
--   DML it needs if it is ever used against tables, plus schema
--   usage, sequence usage and function execute. It does not get
--   TRUNCATE/REFERENCES/TRIGGER.
-- * Default privileges mirror the same split for future objects
--   created by the migration role (and, where permitted, by the
--   platform roles), so new tables start closed instead of
--   inheriting Supabase's permissive default grants.
-- Extension-owned objects are left alone.
DO $$
DECLARE
  obj record;
  fn record;
  pol record;
  role_name text;
  creator_role text;
  closed_roles text[] := ARRAY['PUBLIC'];
  has_service_role boolean :=
    EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role');
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    closed_roles := closed_roles || 'anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    closed_roles := closed_roles || 'authenticated';
  END IF;

  -- Schema itself: closed roles cannot even look inside public.
  FOREACH role_name IN ARRAY closed_roles LOOP
    EXECUTE format('REVOKE ALL ON SCHEMA public FROM %s', role_name);
  END LOOP;
  IF has_service_role THEN
    GRANT USAGE ON SCHEMA public TO service_role;
  END IF;

  -- Drop any RLS policy that names a closed role; with grants
  -- revoked a policy alone grants nothing, but a stale permissive
  -- policy would silently re-open access if a grant ever returned.
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND roles && ARRAY['public', 'anon', 'authenticated']::name[]
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON public.%I',
      pol.policyname, pol.tablename);
  END LOOP;

  FOR obj IN
    SELECT c.relname, c.relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.objid = c.oid AND d.deptype = 'e'
      )
  LOOP
    IF obj.relkind IN ('r', 'p') THEN
      EXECUTE format(
        'ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', obj.relname);
    END IF;
    FOREACH role_name IN ARRAY closed_roles LOOP
      EXECUTE format(
        'REVOKE ALL ON TABLE public.%I FROM %s', obj.relname, role_name);
    END LOOP;
    IF has_service_role THEN
      IF obj.relkind IN ('r', 'p', 'f') THEN
        EXECUTE format(
          'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role',
          obj.relname);
      ELSE
        -- Views/materialised views: read-only for service_role
        -- (materialised views reject DML grants outright).
        EXECUTE format(
          'GRANT SELECT ON TABLE public.%I TO service_role', obj.relname);
      END IF;
    END IF;
  END LOOP;

  FOR obj IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.objid = c.oid AND d.deptype = 'e'
      )
  LOOP
    FOREACH role_name IN ARRAY closed_roles LOOP
      EXECUTE format(
        'REVOKE ALL ON SEQUENCE public.%I FROM %s', obj.relname, role_name);
    END LOOP;
    IF has_service_role THEN
      EXECUTE format(
        'GRANT USAGE, SELECT, UPDATE ON SEQUENCE public.%I TO service_role',
        obj.relname);
    END IF;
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
    FOREACH role_name IN ARRAY closed_roles LOOP
      EXECUTE format(
        'REVOKE ALL ON FUNCTION %s FROM %s', fn.signature, role_name);
    END LOOP;
    IF has_service_role THEN
      EXECUTE format(
        'GRANT EXECUTE ON FUNCTION %s TO service_role', fn.signature);
    END IF;
  END LOOP;

  -- Enum types are the only standalone public types the app owns;
  -- composite types belong to their tables and follow them.
  FOR obj IN
    SELECT t.typname AS relname
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype = 'e'
      AND NOT EXISTS (
        SELECT 1 FROM pg_depend d
        WHERE d.objid = t.oid AND d.deptype = 'e'
      )
  LOOP
    FOREACH role_name IN ARRAY closed_roles LOOP
      EXECUTE format(
        'REVOKE ALL ON TYPE public.%I FROM %s', obj.relname, role_name);
    END LOOP;
    IF has_service_role THEN
      EXECUTE format(
        'GRANT USAGE ON TYPE public.%I TO service_role', obj.relname);
    END IF;
  END LOOP;

  -- Default privileges for the migration role, plus the platform
  -- roles where this role is permitted to alter them. A role we
  -- cannot alter is reported, not silently skipped: the rollout
  -- checklist verifies default ACLs per creator role.
  FOREACH creator_role IN ARRAY
    ARRAY[current_user, 'postgres', 'supabase_admin']
  LOOP
    IF creator_role <> current_user
       AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = creator_role) THEN
      CONTINUE;
    END IF;
    BEGIN
      FOREACH role_name IN ARRAY closed_roles LOOP
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
          'REVOKE ALL ON TABLES FROM %s', creator_role, role_name);
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
          'REVOKE ALL ON SEQUENCES FROM %s', creator_role, role_name);
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
          'REVOKE ALL ON FUNCTIONS FROM %s', creator_role, role_name);
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
          'REVOKE ALL ON TYPES FROM %s', creator_role, role_name);
      END LOOP;
      IF has_service_role THEN
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
          'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO service_role',
          creator_role);
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
          'GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO service_role',
          creator_role);
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
          'GRANT EXECUTE ON FUNCTIONS TO service_role', creator_role);
        EXECUTE format(
          'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public '
          'GRANT USAGE ON TYPES TO service_role', creator_role);
      END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE
        'round5: cannot alter default privileges for role %; verify manually',
        creator_role;
    END;
  END LOOP;
END $$;
