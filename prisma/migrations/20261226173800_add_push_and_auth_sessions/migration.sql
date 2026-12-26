-- Push notifications + Remember me.
-- Apply before deploying code that requires AuthSession rows. Running
-- `prisma migrate deploy` may also apply earlier pending migrations.

ALTER TABLE "users" ADD COLUMN "pushNotif" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "auth_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "rememberMe" BOOLEAN NOT NULL DEFAULT false,
    "authMethod" TEXT NOT NULL,
    "deviceLabel" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "push_subscriptions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "expirationTime" TIMESTAMP(3),
    "userAgent" TEXT,
    "deviceLabel" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSuccessAt" TIMESTAMP(3),
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "push_deliveries" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "scriptId" TEXT,
    "examId" TEXT,
    "batchId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'CLAIMED',
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "push_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "grading_batch_attempts" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "scriptId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "needsReview" BOOLEAN NOT NULL DEFAULT false,
    "resultId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "grading_batch_attempts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "auth_sessions_userId_idx" ON "auth_sessions"("userId");
CREATE INDEX "auth_sessions_expiresAt_idx" ON "auth_sessions"("expiresAt");
CREATE INDEX "auth_sessions_revokedAt_idx" ON "auth_sessions"("revokedAt");
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");
CREATE INDEX "push_subscriptions_userId_idx" ON "push_subscriptions"("userId");
CREATE UNIQUE INDEX "push_deliveries_dedupeKey_key" ON "push_deliveries"("dedupeKey");
CREATE INDEX "push_deliveries_userId_eventType_createdAt_idx" ON "push_deliveries"("userId", "eventType", "createdAt");
CREATE INDEX "push_deliveries_scriptId_eventType_createdAt_idx" ON "push_deliveries"("scriptId", "eventType", "createdAt");
CREATE INDEX "push_deliveries_batchId_idx" ON "push_deliveries"("batchId");
CREATE UNIQUE INDEX "grading_batch_attempts_batchId_scriptId_key" ON "grading_batch_attempts"("batchId", "scriptId");
CREATE INDEX "grading_batch_attempts_userId_batchId_idx" ON "grading_batch_attempts"("userId", "batchId");
CREATE INDEX "grading_batch_attempts_examId_batchId_idx" ON "grading_batch_attempts"("examId", "batchId");

ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "push_deliveries" ADD CONSTRAINT "push_deliveries_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "grading_batch_attempts" ADD CONSTRAINT "grading_batch_attempts_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Security blockers (same unapplied migration; do not apply from a
-- preview branch). Apply only in a coordinated window after the
-- platform checklist in docs/SECURITY_ROLLOUT.md is complete.
-- Rollback: restore from the pre-migration backup / PITR point.
-- Dropping the new tables/columns below loses sessions, push
-- subscriptions, upload intents, batches and rate-limit buckets, and
-- every lecturer must sign in again. Old sealed cookies whose
-- AuthSession row is gone are rejected (401) and cleared.

-- Account / OTP / email-change state.
ALTER TABLE "users" ADD COLUMN "otpAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "otpLastSentAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "pendingEmail" TEXT;
-- Normalise stored emails to the lowercase form login now requires.
-- (If two rows differ only by case this fails closed; resolve the
-- duplicate accounts manually before re-running.)
UPDATE "users" SET "email" = lower(trim("email")) WHERE "email" <> lower(trim("email"));
-- Outstanding OTPs were hashed with the old unkeyed scheme and are
-- invalidated; lecturers request a fresh code (10-minute lifetime).
UPDATE "users" SET "otpCode" = NULL, "otpExpiresAt" = NULL WHERE "otpCode" IS NOT NULL;
-- Existing verified lecturers should not be shown first-time
-- onboarding again after this migration.
UPDATE "users" SET "onboardingDismissed" = true WHERE "emailVerified" IS NOT NULL;

ALTER TABLE "verification_tokens" ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'EMAIL_VERIFY';
-- Old verification/reset tokens use the previous hash scheme.
DELETE FROM "verification_tokens";
UPDATE "users" SET "resetToken" = NULL, "resetExpiresAt" = NULL WHERE "resetToken" IS NOT NULL;

-- Hashed session ids (legacy rows upgrade on first use, then the raw
-- id no longer exists anywhere server-side).
ALTER TABLE "auth_sessions" ADD COLUMN "sessionIdHash" TEXT;
CREATE UNIQUE INDEX "auth_sessions_sessionIdHash_key" ON "auth_sessions"("sessionIdHash");

-- Push quarantine state.
ALTER TABLE "push_subscriptions" ADD COLUMN "lastFailureAt" TIMESTAMP(3);
ALTER TABLE "push_subscriptions" ADD COLUMN "quarantinedAt" TIMESTAMP(3);

-- User-scoped push dedupe (was globally unique across lecturers).
DROP INDEX IF EXISTS "push_deliveries_dedupeKey_key";
CREATE UNIQUE INDEX "push_deliveries_userId_dedupeKey_key"
  ON "push_deliveries"("userId", "dedupeKey");

-- User-scoped batch attempt uniqueness + claim counter.
DROP INDEX IF EXISTS "grading_batch_attempts_batchId_scriptId_key";
ALTER TABLE "grading_batch_attempts" ADD COLUMN "attemptCount" INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX "grading_batch_attempts_userId_batchId_scriptId_key"
  ON "grading_batch_attempts"("userId", "batchId", "scriptId");

-- One active rubric per exam, backfilled deterministically
-- (earliest created, then id) before the partial unique index.
ALTER TABLE "rubrics" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT false;
WITH ranked AS (
  SELECT "id",
         ROW_NUMBER() OVER (
           PARTITION BY "examId" ORDER BY "createdAt" ASC, "id" ASC
         ) AS rn
  FROM "rubrics"
  WHERE "examId" IS NOT NULL
)
UPDATE "rubrics" r SET "isActive" = true
FROM ranked WHERE ranked."id" = r."id" AND ranked.rn = 1;
CREATE UNIQUE INDEX "rubrics_one_active_per_exam"
  ON "rubrics"("examId") WHERE "isActive" AND "examId" IS NOT NULL;

-- One script per storage path. Fails closed if legacy duplicates
-- exist; see the preflight query in docs/SECURITY_ROLLOUT.md.
CREATE UNIQUE INDEX "scripts_filePath_key" ON "scripts"("filePath");

CREATE TABLE "upload_intents" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "storagePath" TEXT NOT NULL,
    "originalName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "scriptId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "upload_intents_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "upload_intents_storagePath_key" ON "upload_intents"("storagePath");
CREATE UNIQUE INDEX "upload_intents_scriptId_key" ON "upload_intents"("scriptId");
CREATE INDEX "upload_intents_userId_createdAt_idx" ON "upload_intents"("userId", "createdAt");
CREATE INDEX "upload_intents_examId_idx" ON "upload_intents"("examId");
CREATE INDEX "upload_intents_expiresAt_idx" ON "upload_intents"("expiresAt");
ALTER TABLE "upload_intents" ADD CONSTRAINT "upload_intents_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "upload_intents" ADD CONSTRAINT "upload_intents_examId_fkey"
    FOREIGN KEY ("examId") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "grading_batches" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "examId" TEXT NOT NULL,
    "expectedScriptIds" TEXT[] NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'OPEN',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "grading_batches_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "grading_batches_userId_createdAt_idx" ON "grading_batches"("userId", "createdAt");
CREATE INDEX "grading_batches_examId_idx" ON "grading_batches"("examId");
CREATE INDEX "grading_batches_expiresAt_idx" ON "grading_batches"("expiresAt");
ALTER TABLE "grading_batches" ADD CONSTRAINT "grading_batches_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "grading_batches" ADD CONSTRAINT "grading_batches_examId_fkey"
    FOREIGN KEY ("examId") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "rate_limit_buckets" (
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "rate_limit_buckets_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "rate_limit_buckets_action_keyHash_windowStart_key"
  ON "rate_limit_buckets"("action", "keyHash", "windowStart");
CREATE INDEX "rate_limit_buckets_expiresAt_idx" ON "rate_limit_buckets"("expiresAt");

-- Row Level Security: Prisma connects as the table owner (bypasses
-- RLS without FORCE) and the server uses the Supabase service role
-- (bypasses RLS). anon/authenticated PostgREST roles get no policies
-- and no grants, so direct REST access to every table is denied.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users', 'exams', 'rubrics', 'rubric_questions', 'rubric_points',
    'scripts', 'results', 'question_results', 'settings',
    'activity_logs', 'verification_tokens', 'notifications',
    'batch_job_meta', 'auth_sessions', 'push_subscriptions',
    'push_deliveries', 'grading_batch_attempts', 'upload_intents',
    'grading_batches', 'rate_limit_buckets'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM anon, authenticated', t);
  END LOOP;
END $$;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated;

-- ── Security round 2 (same unapplied migration; do not apply from a
-- preview branch). See docs/SECURITY_ROLLOUT.md.

-- Pre-hijacking: password is set by the mailbox owner at first
-- verification. Existing verified users keep their password
-- (passwordSetAt backfilled); unverified rows must set one and any
-- password chosen by whoever registered them is discarded at verify.
ALTER TABLE "users" ADD COLUMN "passwordSetAt" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "deactivatedAt" TIMESTAMP(3);
UPDATE "users" SET "passwordSetAt" = "createdAt" WHERE "emailVerified" IS NOT NULL;
-- Deactivated accounts stay deactivated across verification/email
-- change: isActive=false with a verified email means deactivated.
UPDATE "users" SET "deactivatedAt" = CURRENT_TIMESTAMP
 WHERE "emailVerified" IS NOT NULL AND "isActive" = false;
-- One pending email change per address across all accounts.
-- Feasible dedupe first (unapplied migration): clear duplicate
-- pending claims, keeping the earliest-created account's claim;
-- the others must re-request the change.
UPDATE "users" u
SET "pendingEmail" = NULL
WHERE u."pendingEmail" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "users" keep
    WHERE keep."pendingEmail" = u."pendingEmail"
      AND (keep."createdAt", keep."id") < (u."createdAt", u."id")
  );
CREATE UNIQUE INDEX "users_pendingEmail_key" ON "users"("pendingEmail");

-- Verification token purposes are allowlisted in code
-- (EMAIL_VERIFY / EMAIL_CHANGE); drop anything else.
DELETE FROM "verification_tokens"
 WHERE "purpose" NOT IN ('EMAIL_VERIFY', 'EMAIL_CHANGE');

-- Legacy raw session ids are no longer accepted. Preview-era session
-- rows without a hash are revoked (deleted) and every lecturer signs
-- in again after rollout; the hash column becomes NOT NULL.
DELETE FROM "auth_sessions" WHERE "sessionIdHash" IS NULL;
ALTER TABLE "auth_sessions" ALTER COLUMN "sessionIdHash" SET NOT NULL;

-- Exactly-once in-app notifications.
ALTER TABLE "notifications" ADD COLUMN "dedupeKey" TEXT;
CREATE UNIQUE INDEX "notifications_userId_dedupeKey_key"
  ON "notifications"("userId", "dedupeKey");

-- Per-channel notification outbox (batch close + notification claim
-- are one transaction; channels retry independently).
CREATE TABLE "notification_outbox" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "link" TEXT,
    "metadata" JSONB,
    "pushPayload" JSONB,
    "scriptId" TEXT,
    "examId" TEXT,
    "batchId" TEXT,
    "inAppStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "emailStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "pushStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "inAppAttempts" INTEGER NOT NULL DEFAULT 0,
    "emailAttempts" INTEGER NOT NULL DEFAULT 0,
    "pushAttempts" INTEGER NOT NULL DEFAULT 0,
    "claimToken" TEXT,
    "claimedAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "notification_outbox_userId_dedupeKey_key"
  ON "notification_outbox"("userId", "dedupeKey");
CREATE INDEX "notification_outbox_nextAttemptAt_idx"
  ON "notification_outbox"("nextAttemptAt");
CREATE INDEX "notification_outbox_batchId_idx"
  ON "notification_outbox"("batchId");
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Push reassignment device-possession challenges.
CREATE TABLE "push_reassignment_challenges" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpointHash" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "push_reassignment_challenges_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "push_reassignment_challenges_userId_endpointHash_idx"
  ON "push_reassignment_challenges"("userId", "endpointHash");
CREATE INDEX "push_reassignment_challenges_expiresAt_idx"
  ON "push_reassignment_challenges"("expiresAt");
ALTER TABLE "push_reassignment_challenges"
  ADD CONSTRAINT "push_reassignment_challenges_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Global AI concurrency leases.
CREATE TABLE "ai_leases" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ai_leases_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ai_leases_expiresAt_idx" ON "ai_leases"("expiresAt");

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'notification_outbox', 'push_reassignment_challenges', 'ai_leases'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM anon, authenticated', t);
  END LOOP;
END $$;
ALTER TABLE "push_deliveries"
  ADD COLUMN "sentSubscriptionIds" TEXT[] NOT NULL DEFAULT '{}';
