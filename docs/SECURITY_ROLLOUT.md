# TheoGrader security rollout checklist

This branch is a **preview** change. Do not merge or deploy it to
production until every gate below is done and the branch has been
re-audited. The migrations in
`prisma/migrations/20261226173800_add_push_and_auth_sessions/`,
`prisma/migrations/20261226210000_security_round3/`,
`prisma/migrations/20261226230000_security_round4/` and
`prisma/migrations/20261227000000_security_round5/` and
`prisma/migrations/20261228000000_security_round6/` and
`prisma/migrations/20261229000000_security_round7/` are **unapplied**;
several features fail closed (503/500) until they run.

## 1. Environment isolation (platform gate)

Preview currently shares the Production database and secrets. Before
any further preview testing with signed-in accounts:

- [ ] Create a separate Preview Supabase project (database + storage),
      or at minimum a separate database and buckets.
- [ ] Vercel Preview env: distinct `DATABASE_URL`, `DIRECT_URL`,
      `SESSION_PASSWORD`, `AUTH_PEPPER`, `SUPABASE_SERVICE_ROLE_KEY`,
      VAPID pair, SMTP credentials (or a mail catcher), and AI pair.
- [ ] `SESSION_PASSWORD` and `AUTH_PEPPER` are each at least 32
      characters and differ between Preview and Production. The app
      fails closed in deployed runtimes if either is missing/short
      (`AUTH_PEPPER` may be omitted only if `SESSION_PASSWORD` is set;
      a dedicated pepper is preferred).
- [ ] Rotate any secret that was ever shared between Preview and
      Production or exposed in a preview deployment.

## 2. AI service shared secret (coordinated rollout)

- [ ] Generate a random secret of at least 32 characters per
      environment (Preview pair and Production pair are different).
- [ ] Set `AI_SERVICE_SHARED_SECRET` to the same value on the AI
      service (Render) and the frontend (Vercel) **before** deploying
      either side, or deploy both inside one coordinated window.
      The AI service fails closed in production without it; the
      frontend refuses to call the AI service without it.
- [ ] If any real secret value was ever committed inline (for
      example in a docker-compose file on either service), rotate it
      everywhere before rollout; removal from the file is not enough.
- [ ] `AI_SERVICE_URL` is HTTPS, server-side only, and never a
      `NEXT_PUBLIC_` variable. The secret is sent only in the
      `x-theograder-ai-secret` header from the server.
- [ ] AI host allowlist: by default the frontend only sends the
      secret to a `*.onrender.com` host. If the AI service moves to a
      custom domain, set `AI_SERVICE_ALLOWED_HOSTS` to the exact
      hostname(s), comma-separated, in the same change window.

## 3. Supabase storage buckets (platform gate)

- [ ] `uploads` bucket: **private**. No public read, no anon or
      authenticated policies. Access is service-role only, through
      short-lived signed URLs issued after ownership checks.
      Object paths are canonical `<userId>/<examId>/<uuid>.<ext>`.
- [ ] Create a separate `avatars` bucket for re-encoded profile
      images (`<userId>/<uuid>.webp`). Public read is acceptable only
      because contents are validated, re-encoded 512px WebP images;
      no anon/authenticated write policies. If public read is not
      wanted, keep it private and serve signed URLs instead (code
      change required).
- [ ] Remove legacy avatars from `uploads/avatars/...` after users
      re-upload, or migrate them into `avatars` and update
      `users.avatar` URLs.
- [ ] Confirm no other bucket grants anon/authenticated access.
- [ ] Schedule orphan cleanup: expired unconsumed `upload_intents`
      rows and their storage objects, and expired `grading_batches`
      / `rate_limit_buckets` rows.
- [ ] **Bucket file-size limits (platform gate):** set the `uploads`
      bucket limit to 20MB and `avatars` to 2MB in Supabase Storage
      settings, with allowed MIME types PDF/JPEG/PNG (uploads) and
      WebP (avatars). Code HEAD/stream-verifies size before buffering,
      but only the bucket limit stops an oversized signed upload from
      being stored in the first place.

## 4. Database migration (platform gate)

Preflight (read-only) before applying:

```sql
-- Duplicate script paths would block the unique index:
SELECT "filePath", COUNT(*) FROM scripts GROUP BY 1 HAVING COUNT(*) > 1;
-- Case-variant duplicate emails would block normalisation:
SELECT lower("email"), COUNT(*) FROM users GROUP BY 1 HAVING COUNT(*) > 1;
-- Multiple rubrics per exam (backfill picks earliest created):
SELECT "examId", COUNT(*) FROM rubrics
 WHERE "examId" IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1;
-- Round 3: duplicate current results per script block the unique index:
SELECT "scriptId", COUNT(*) FROM results GROUP BY 1 HAVING COUNT(*) > 1;
-- Round 3: overlapping open batches over one script:
SELECT script_id, COUNT(*) FROM (
  SELECT unnest("expectedScriptIds") AS script_id
  FROM grading_batches WHERE state = 'OPEN'
) s GROUP BY 1 HAVING COUNT(*) > 1;
-- Round 3: pending-email duplicates / stale claims:
SELECT "pendingEmail", COUNT(*) FROM users
 WHERE "pendingEmail" IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1;
-- Round 5: duplicate exact files per exam block the unique index:
SELECT "examId", "contentHash", COUNT(*) FROM scripts
 WHERE "contentHash" IS NOT NULL GROUP BY 1, 2 HAVING COUNT(*) > 1;
-- Round 6: legacy confidence thresholds outside 50-95 (normalised
-- by the migration, then enforced by a check constraint):
SELECT "confidenceThreshold", COUNT(*) FROM users
 WHERE "confidenceThreshold" < 50 OR "confidenceThreshold" > 95
 GROUP BY 1;
-- Round 5: RLS policies naming closed roles (dropped by migration):
SELECT schemaname, tablename, policyname, roles FROM pg_policies
 WHERE schemaname = 'public'
   AND roles && ARRAY['public', 'anon', 'authenticated']::name[];
```

- [ ] Take a backup / confirm PITR restore point.
- [ ] Apply the migration to the Preview database first, run the
      full signed-in test pass there, then schedule Production.
- [ ] Effects to communicate: outstanding OTPs, verification and
      reset tokens are invalidated; **all preview-era sessions are
      revoked** (legacy raw session ids are no longer accepted and
      `sessionIdHash` is NOT NULL; deployed cookie is
      `__Host-theograder-session`), so every lecturer signs in again;
      emails are lowercased; existing verified users skip onboarding
      and keep their password (`passwordSetAt` backfilled), while
      unverified accounts must set a password at first verification
      (signup no longer stores one); deactivated accounts stay
      deactivated across verification/email change; one active rubric
      per exam is backfilled deterministically (earliest created).
- [ ] Verify RLS: every table in `public` has RLS enabled, no
      policies for `anon`/`authenticated`, and grants revoked.
      Prisma (table owner) and the service role bypass RLS by design.
      Round 4 revokes PUBLIC as well as `anon`/`authenticated` on
      tables, views/materialised views, sequences and
      non-extension functions, and sets default privileges so
      future objects start closed. Round 5 also revokes schema
      usage from PUBLIC/`anon`/`authenticated`, drops RLS policies
      naming them, grants `service_role` schema usage plus table
      DML / sequence usage / function execute (no TRUNCATE), and
      mirrors that split in default privileges. Verify on the
      isolated Preview database first that no extension/platform
      function the app needs was revoked, that no Supabase platform
      feature in use needs `anon`/`authenticated` usage of the
      `public` schema (grant USAGE only if one does; table access
      stays revoked), and check default privileges for objects
      created by roles other than the migration role (the
      migration RAISEs a NOTICE for any creator role it cannot
      alter).
- [ ] Never edit an applied migration: Prisma checksum verification
      will fail. Ship corrections as a new migration.
- [ ] Round-3 backfills: pending-email expiry from the live
      EMAIL_CHANGE token (no live token = claim cleared), per-channel
      outbox retry times from the legacy shared fields, legacy
      CLAIMED channels become FAILED (no per-channel token existed),
      batch membership rows from `expectedScriptIds`, expired open
      batches become `EXPIRED_INCOMPLETE`.
- [ ] Rollback = restore the backup/PITR point. Dropping the new
      tables/columns instead loses sessions, push subscriptions,
      intents, batches, rate-limit state and all round-3 fencing
      state; everyone signs in again.

## 5. Push / VAPID (platform gate)

- [ ] Validate the production VAPID pair (P-256 public key, 32-byte
      private key, `mailto:` or HTTPS `VAPID_SUBJECT`). Code now also
      checks the public/private pair actually match. Invalid
      configuration disables push cleanly instead of erroring.
- [ ] Moving a push subscription registered to another account now
      requires entering a code pushed to that device; test the
      shared-device flow on the isolated preview.
- [ ] If keys rotate, clients detect the application-server-key
      mismatch and resubscribe; expect a one-time re-enable prompt.
- [ ] Per-user cap is 10 subscriptions; failing endpoints are
      quarantined after 5 failures and expired ones are removed.

## 6. Keep-alive workflow

- [ ] Add the `SUPABASE_ANON_KEY` repository secret (publishable key),
      confirm the workflow passes, then delete the
      `SUPABASE_SERVICE_ROLE_KEY` repository secret. The workflow no
      longer reads any table.

## 7. Before merge

- [ ] Re-audit this branch (IDOR, CSRF, upload, auth, batch, push).
- [ ] Signed-in end-to-end pass on an isolated Preview database:
      signup/verify, login + OTP, Remember Me, email change,
      password reset, upload (presigned + direct), grading batch,
      push enable/test/rotate/logout, exports.
- [ ] Mobile-width check of upload, scripts and settings pages.

## 8. Round-2 to round-8 notes (round 8 = final code round)

- Round 8: pending logout no longer relies on retaining the
  sealed session cookie, which dashboard notification polling
  (401 on the revoked session) cleared before a retry, stranding
  the actual push row. Pending/failed logout clears the session
  cookie and sets a dedicated sealed cleanup cookie (15 minutes,
  httpOnly, __Host- on deployed runtimes) accepted only by the
  logout route, only to confirm that session is revoked and
  delete push rows owned by that user; it cannot authenticate
  any normal API, a fresh sign-in clears it, and the confirm call
  clears both cookies. requireAuth also no longer clears a
  validly sealed cookie on a revoked/expired server session
  (still 401 everywhere), and TopNavbar stops polling on 401 or
  a logged-out-but-cleanup-pending response. OCR warning codes
  canonicalise via Object.hasOwn (toString/constructor become
  ocr_low_quality); a persisted warning array containing
  non-objects is unknown state (re-OCR), never known-clean; a
  bare-dict /segment response is fail-safe whole-script
  needs-review instead of trusted clean.
- Remaining documented lows (not chased in the final code round):
  a shaped /segment response that omits segmentation_warnings
  despite include_warnings is still trusted as no-warnings;
  middleware's 42MB multipart cap is a Content-Length check only
  (chunked bodies are bounded downstream by the upload route's
  41MB multipart check, 40MB total/per-file caps, formData
  buffering up to that cap, and the platform request limit);
  if the 15-minute cleanup cookie expires before a retry, or no
  identity cookie exists at all, an owned push row cannot be
  proven and is left to expired-endpoint cleanup rather than
  deleted on endpoint knowledge alone.


- Round 7: canonical OCR warnings persist on the script beside
  `extractedText` (round-7 migration, migration-before-code);
  null warning state on legacy cached OCR forces one re-OCR
  instead of regrading possibly truncated text as clean, local
  warnings merge into review flags even if `/grade` drops the
  echo, only canonical AI warning codes are sent, and `/segment`
  is called with `include_warnings: true` so excess unnumbered
  headings flag review. Logout sends both the current and any
  distinct stored push endpoint and retains the sealed cookie
  until browser unsubscribe is confirmed, then a confirm call
  clears it, so a stale stored endpoint or failed unsubscribe
  can never strand the actual subscription row.

- Round 6: override re-selection confidence-flags any newly
  counted low-confidence answer (persisted, noted, approval-gated);
  logout falls back to the stored push endpoint and a failed
  browser unsubscribe surfaces a retryable incomplete cleanup
  instead of clearing the evidence; legacy confidence thresholds
  clamp to 50-95 at read time and in the round-6 migration with a
  database check constraint; creating a duplicate matric demotes
  the other script's APPROVED result; OCR warnings from `/ocr` are
  forwarded to `/grade` as `ocr_warnings` and top-level/per-question
  `needs_review` is honoured; exports fetch 1001 rows and refuse
  rather than silently truncate; legacy duplicate uploads are
  verified by same-size download, direct multi-file upload is
  all-or-nothing, confirm expiry is rechecked in the claim
  transaction, and only the content-hash index counts as a
  duplicate-content P2002.

- Round 5: logout failure preserves the session cookie and the
  browser push subscription so retry can finish cleanup (cookie
  cleared only on confirmed success); duplicate-matric checks in
  approval (single + bulk), override and matric correction run
  inside the transaction under the exam row lock; any counted
  answer below the confidence threshold needs review (the average
  cannot mask it; excluded answers do not gate, and the lecturer's
  auto-flag setting still controls confidence flagging); legacy
  scripts without a `contentHash` backfill it in place on a
  verified download (canonical path, exact size, magic-byte MIME)
  and process normally, while a mismatched hash still fails and a
  duplicate exact file is refused; override re-selection always
  re-runs (BEST reselects when a counted score is lowered, FIRST
  follows the persisted `documentOrder`, legacy rows fall back to
  the counted set); direct upload consumes its hourly cap before
  multipart parsing and daily file/byte caps atomically before
  reading bytes, duplicate content is checked under the exam lock
  in direct + confirm (unique partial index as backstop), and
  results export is rate-limited (30/hour, PDF 10/hour, 100/day).
- Round 4: flagged (merged/needs-review) answers and invalid or
  duplicate matrics are never auto-APPROVED; rubric/instruction
  are pinned at grading claim and CAS-checked at save; rubric and
  result mutations require the version the client read; batch
  close locks the batch row and re-reads attempts; grading
  verifies the stored `contentHash` against downloaded bytes and
  fails closed on a mismatched hash. (Round 5 supersedes the
  round-4 missing-hash behaviour: legacy scripts backfill instead
  of needing re-upload.)
- Feasible pre-migration dedupe now runs inside the unapplied
  migrations (latest result per script, newest overlapping open
  batch, duplicate pending-email claims, expired buckets/
  challenges, duplicate dedupe rows). It is destructive: take
  the backup first and resolve anything ambiguous from the
  preflight queries manually before applying.

- Batch summaries use a per-channel notification outbox
  (`notification_outbox`): batch close and the outbox row commit
  together; retrying a closed batch completes only unfinished
  channels. Each channel now has its own claim token, claim time,
  next-attempt time and error, so channels retry independently and
  stale claims are recoverable. Delivery is **at-least-once** for
  email and push: SMTP and push services cannot join our database
  transaction, so a crash after send but before recording can
  re-send. The in-app copy is deduplicated. Do not describe email
  or push delivery as exactly-once.
- [ ] Schedule the outbox sweep: `POST /api/internal/outbox-sweep`
      with `Authorization: Bearer <CRON_SECRET>` (at least 32
      characters, set in Vercel env and the scheduler). The endpoint
      existing does not mean a cron is configured. Until scheduled,
      sweeps happen opportunistically on the notifications list
      (rate-limited) and on batch-summary retry.
- Global AI concurrency is capped by `ai_leases` (4 concurrent
  expensive calls) plus a global daily call cap in
  `rate_limit_buckets`; tune in `lib/ai-service.ts` if the AI service
  capacity changes.
- The keep-alive workflow file update remains blocked by the GitHub
  403 gate and is **not** fixed by this branch.
