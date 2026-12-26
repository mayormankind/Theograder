# TheoGrader

<p align="center">
  <img src="public/logo.png" alt="TheoGrader logo" width="112" />
</p>

TheoGrader helps lecturers grade handwritten theoretical examination scripts with AI assistance, while keeping the lecturer in control of the final mark.

A lecturer uploads scanned scripts and a marking scheme. TheoGrader transcribes the handwriting, separates answers by question, scores each answer against the rubric, and flags uncertain reading or segmentation for human review. Scores can be inspected and overridden before a result is finalised.

**Live app:** [theograder.vercel.app](https://theograder.vercel.app)  
**Public sample:** [theograder.vercel.app/demo](https://theograder.vercel.app/demo)  
**Companion AI service:** [mayormankind/Theo-ai-service](https://github.com/mayormankind/Theo-ai-service)

> Final-year project: *Design and Development of an Intelligent Assessment System for Automated Grading of Theoretical Examination Scripts in Nigerian Universities.*

TheoGrader is a human-in-the-loop assessment tool, not an autonomous examiner. The lecturer remains the final authority on every score.

## What it does

- **Exams and rubrics** — create exams, set the lecturer-defined maximum score, parse instructions such as “answer any 3 of 5”, extract a rubric from a marking scheme, or edit rubric questions and weighted points manually.
- **Script upload** — upload PDF, JPG or PNG scripts up to 20 MB each through signed URLs directly to Supabase Storage, so file bytes do not pass through a Vercel function.
- **AI-assisted grading** — vision OCR, rubric-aware answer segmentation, semantic scoring against rubric points, matched/partial/missing concept breakdowns, and confidence reporting.
- **Needs-review safeguards** — uncertain segmentation is flagged by question with a plain-language reason. A lecturer must acknowledge flagged answers before finalising; exporting is not blocked.
- **Regrade protection** — an AI or segmentation failure must not replace a previous result with fabricated zeroes. Uncategorized segmentation, no recognised answers, all-zero grading of substantial text, and catastrophic score drops are rejected or require explicit lecturer confirmation before replacement.
- **Review and override** — counted and not-counted answers are shown separately under the exam selection rule. Lecturers can inspect extracted answer text, confidence, concept evidence and score breakdowns, then override a score with the selection rule re-applied.
- **Reports** — structured, logo-bearing PDF exports for an individual script and for an overall results summary, plus CSV export where available in the interface.
- **Dashboard** — exam, script, rubric, result, notification, settings and plain-language recent-activity views, with deep links to the exact result that needs attention.
- **Public demo** — a fictional sample at `/demo` shows counted/not-counted results without an account, database record or AI call.
- **Installable PWA** — web manifest, owl icons including maskable and Apple touch sizes, standalone display starting at the dashboard, install prompt, and an offline fallback page. The service worker caches static assets only; it never caches `/api/`, `/dashboard` or `/auth` responses.
- **Responsive marking-desk interface** — cream light theme and green-black dark theme, instant theme switching, animated auth showcase, theme-aware modals and notifications, and a mobile review layout with a stacked header, collapsible counted summary, sticky question chips and full-height answer reading.
- **Remember me and revocable sessions** — login offers “Keep me signed in for 30 days” for a lecturer's own device. Leaving it off gives a 12-hour absolute sign-in. Sessions are recorded server-side, so logout, password change/reset and “Sign out all devices” can revoke them.
- **Web Push notifications** — after a lecturer enables push on a device in Settings, TheoGrader can notify that device when a batch finishes, a single script needs review, or single grading fails. Clean single grades do not push. Lock-screen payloads are generic and contain no matric number, score, student name, filename or answer text. iPhone and iPad require the installed Home Screen app.
- **Guided onboarding** — a driver.js spotlight tour introduces the dashboard and review flow. Dismissal is stored per user after the onboarding database migration described below is applied.

## Pilot evidence and limits

TheoGrader was evaluated as a feasibility pilot on five real FUTA scripts:

- Mean absolute error: **4.05 marks** on 20-mark questions
- Agreement/accuracy against lecturer marks: **79.75%**
- Mean signed error: **+2.77 marks**, with 9 of 12 compared answers over-scored
- Average similarity: **64.42%**

These figures are a small feasibility result, not validation for unsupervised or high-stakes use. The pilot covered English theoretical answers. Calculations, diagrams, very faint handwriting, unusual page order and unclear question headings can still reduce OCR or segmentation quality, which is why needs-review flags and lecturer override are core parts of the product.

Client-side upload compression is **not implemented yet**. Large files are uploaded as selected, subject to the 20 MB limit. OCR-aware compression is a planned optimisation, not a current feature.

## Architecture

```mermaid
flowchart LR
    subgraph Browser["Lecturer's browser / installed PWA"]
        UI["Next.js UI<br/>React 19 · Tailwind CSS v4"]
        SW["Service worker<br/>static assets + offline page only"]
    end

    subgraph Vercel["Vercel — Next.js App Router"]
        MW["middleware.ts<br/>route guard"]
        API["API routes<br/>auth · exams · rubrics · upload<br/>process · results · settings"]
        SVC["Services and guardrails<br/>AI client · grading · notifications<br/>email · activity · PDF"]
        PRISMA["Prisma client<br/>bounded pool per function"]
    end

    subgraph Supabase["Supabase"]
        DB[("PostgreSQL")]
        STOR[/"Storage — uploads bucket"/]
    end

    subgraph Render["Render — Theo AI service"]
        AI["FastAPI pipeline<br/>OCR · segment · grade · extract"]
    end

    OAI["OpenAI API"]
    SMTP["Gmail SMTP<br/>nodemailer"]

    UI --> MW --> API --> SVC
    SVC --> PRISMA --> DB
    UI -- "direct upload with signed URL" --> STOR
    API -- "presign / confirm / download" --> STOR
    SVC -- "HTTPS" --> AI --> OAI
    SVC --> SMTP
    UI -. "registers" .-> SW
```

The web app owns authentication, persistence, orchestration, review state and reporting. The Python service owns OCR, segmentation, semantic scoring and rubric extraction. The OpenAI key belongs to the AI service on Render; it is not required by this frontend deployment.

## End-to-end grading flow

```mermaid
sequenceDiagram
    actor L as Lecturer
    participant UI as Next.js UI / PWA
    participant API as API routes
    participant SB as Supabase Storage
    participant DB as PostgreSQL
    participant AI as Theo AI service
    participant OAI as OpenAI

    L->>UI: Create exam and rubric
    UI->>API: Save exam, selection rule and rubric
    API->>DB: Persist exam and rubric

    L->>UI: Upload scripts
    UI->>API: Request signed upload URLs
    UI->>SB: Upload file bytes directly
    UI->>API: Confirm uploads
    API->>DB: Create script records

    L->>UI: Grade or regrade a script
    API->>SB: Download script when OCR text is not reusable
    API->>AI: POST /ocr
    AI->>OAI: GPT-4o-mini Vision per page
    API->>AI: POST /segment with rubric labels
    API->>AI: POST /grade with text and rubric
    AI->>OAI: text-embedding-3-small
    AI-->>API: Scores, confidence, concepts and review warnings
    API->>API: Validate segmentation and score sanity
    API->>DB: Replace result in one transaction only after validation
    API-->>UI: Counted total, breakdown and needs-review state
```

## Grading and review semantics

- The lecturer sets the total maximum during rubric/exam setup. For example, five 20-mark questions with “answer any 3 of 5” produce a student maximum of **60**, not 100.
- Every rubric question receives a result row. An unanswered or unrecognised answer is explicit rather than silently missing.
- `attempted` and `answerFound` distinguish a question the student appears to have attempted from one where segmentation found usable answer text. Older pilot rows may not have trustworthy backfilled values for these fields.
- Answer selection supports best-score and first-N strategies. Not-counted answers remain visible with `countedInTotal=false` and a reason.
- A corrected not-counted answer is re-selected under the saved exam rule; it is not force-counted.
- Segmentation warnings set `needsReview` and `reviewReason` only for the affected questions. Warnings never auto-split an answer, move text between questions or change a score by themselves.
- Finalising a flagged result, or one whose stored and running totals disagree, requires lecturer acknowledgement.
- Regrading keeps one current result per script. The previous result is deleted only inside the replacement transaction after the new grading payload passes validation.
- Provider, OCR, segmentation or embedding failure returns a retryable error and preserves the previous result instead of saving zero scores.
- Stored OCR text is reused on regrade when it is usable, reducing avoidable score drift from repeated OCR.
- Matric numbers are normalised for common OCR mistakes where possible, but the lecturer can edit the value when extraction is uncertain.

## Data model

The main Prisma models are `User`, `AuthSession`, `PushSubscription`, `PushDelivery`, `GradingBatchAttempt`, `Exam`, `Rubric`, `RubricQuestion`, `RubricPoint`, `Script`, `Result`, `QuestionResult`, `Notification`, `ActivityLog`, `Setting`, `BatchJobMeta` and `VerificationToken`.

Important current fields include:

- `User.onboardingDismissed` for per-user tour dismissal
- `Exam.selectionStrategy` and `Exam.selectionMaxScore` for choice-based exams
- `QuestionResult.countedInTotal`, `attempted`, `answerFound`, `needsReview`, `reviewReason` and override state

See [`prisma/schema.prisma`](prisma/schema.prisma) for the full schema and [`prisma/migrations`](prisma/migrations) for migration history.

## Tech stack

| Layer | Choice |
|---|---|
| Framework | Next.js 15 App Router, React 19, TypeScript |
| Styling and UI | Tailwind CSS v4, shadcn/Radix UI, Lucide icons, driver.js tour |
| Auth | iron-session sealed httpOnly cookies, server-side AuthSession revocation, bcryptjs |
| Database | PostgreSQL on Supabase, Prisma 6 |
| Storage | Supabase Storage `uploads` bucket with signed URLs |
| Email | nodemailer with Gmail SMTP |
| Validation and forms | Zod, React Hook Form |
| Charts and PDF | Recharts, jsPDF and jspdf-autotable v5 |
| PWA and push | Next.js manifest route, generated owl icons, service worker, Web Push with VAPID |
| AI backend | [Theo-ai-service](https://github.com/mayormankind/Theo-ai-service), FastAPI on Render |

## Getting started

### Prerequisites

- Node.js 20 or newer
- pnpm
- A Supabase project with PostgreSQL and an `uploads` storage bucket
- The Theo AI service running locally or deployed on Render

### Environment variables

Create `.env.local` for local development. Use placeholders only in documentation and source control; never commit real values.

```env
# Supabase PostgreSQL. Use the session pooler for DATABASE_URL in serverless
# deployments and a direct/session connection suitable for migrations in DIRECT_URL.
DATABASE_URL="postgresql://..."
DIRECT_URL="postgresql://..."

# Supabase Storage. The service-role key is server-side only.
NEXT_PUBLIC_SUPABASE_URL="https://<project>.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="..."

# Theo AI service. No OpenAI key is needed in this frontend.
AI_SERVICE_URL="http://localhost:8000"

# iron-session cookie secret, at least 32 characters.
SESSION_PASSWORD="replace-with-a-long-random-secret"

# Email delivery.
SMTP_USER="you@example.com"
SMTP_PASS="..."
SMTP_FROM='"TheoGrader" <you@example.com>'

# Canonical public URL used in metadata, sitemap, robots and email links.
NEXT_PUBLIC_APP_URL="http://localhost:3000"

# Optional Prisma pool cap per serverless function. Defaults to 1.
# PRISMA_CONNECTION_LIMIT="1"

# Web Push. Use separate VAPID pairs for Preview and Production.
# The private key is server-only and must never be committed or exposed.
NEXT_PUBLIC_VAPID_PUBLIC_KEY="..."
VAPID_PRIVATE_KEY="..."
VAPID_SUBJECT="mailto:you@example.com"
```

`NEXT_PUBLIC_SUPABASE_ANON_KEY` and `NEXT_PUBLIC_AI_SERVICE_URL` are not used by the current frontend code and do not need to be configured for this app.

### Install, migrate and run

```bash
pnpm install
pnpm exec prisma migrate deploy
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

For a new development database where migration history is intentionally not being used, `pnpm db:push` can sync the schema. For shared, preview and production databases, prefer reviewed migrations and `prisma migrate deploy` so code and database changes stay in step.

### Onboarding migration status

The tour code expects `users.onboardingDismissed` from migration `20261210190500_add_onboarding_dismissed`. Until that migration is applied to a database, the app fails closed: the tour stays hidden and dismissal does not persist. Login and unrelated pages should continue to work.

As of 15 December 2026, applying that migration to the production database was still a pending operational step. Run it through the normal migration process, then verify tour auto-open, dismissal persistence and “Show tour again” before describing onboarding as live in production.

### Push and Remember me rollout status

The preview code adds migration `20261226173800_add_push_and_auth_sessions`. It is not live until the migration is applied, separate Preview and Production VAPID values are configured, the code is merged and deployed, and push is enabled and tested on a real device.

Apply the migration while the previous production code is still live, then merge and deploy. `prisma migrate deploy` may also apply the pending onboarding migration above. Existing old-format sessions are rejected after deployment, so lecturers sign in once again. If the migration is absent, sign-in fails closed with a clear temporary-unavailable error rather than falling back to the old stateless session.

Batch grading is still driven by the open browser tab. Push can report the batch summary to another device or background tab, but closing the browser or installed app can still stop an in-progress batch. There is no durable server-side grading queue yet.

## Scripts and tests

| Command | Purpose |
|---|---|
| `pnpm dev` | Start the Next.js development server |
| `pnpm build` | Generate Prisma client and build for production |
| `pnpm start` | Start the production build |
| `pnpm lint` | Run ESLint |
| `pnpm db:generate` | Generate the Prisma client |
| `pnpm db:migrate` | Create/apply a development migration |
| `pnpm db:push` | Sync schema directly, mainly for disposable development databases |
| `pnpm db:seed` | Run the seed script |
| `pnpm db:studio` | Open Prisma Studio |

Unit tests currently use Bun's test runner and live beside the utilities they cover, including PWA behaviour, activity sentences, grading guardrails, result totals, segmentation warnings and theme handling:

```bash
bun test lib/pwa.test.ts lib/session-policy.test.ts lib/push-policy.test.ts lib/utils
```

There is no `test` script in `package.json` yet, so use the explicit Bun command above rather than assuming `pnpm test` exists.

## API surface

All mutating routes are session-guarded and scoped to the authenticated lecturer unless a route is explicitly public.

| Area | Routes |
|---|---|
| Public | `/`, `/demo`, `/terms`, `/manifest.webmanifest`, `/offline`, `/pwa-icon/[size]` |
| Auth | `/api/auth/signup`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/sessions`, `/api/auth/verify`, `/api/auth/forgot-password` |
| Exams | `/api/exams`, `/api/exams/[id]`, `/api/exams/[id]/rubric`, `/api/exams/[id]/scripts` |
| Rubrics | `/api/rubrics`, `/api/rubrics/[id]`, `/api/rubrics/[id]/duplicate`, `/api/rubrics/extract` |
| Upload | `/api/upload`, `/api/upload/presign`, `/api/upload/confirm`, `/api/upload/[scriptId]` |
| Scripts and grading | `/api/scripts/[scriptId]`, `/api/scripts/[scriptId]/process`, `/api/grading`, `/api/grading/result/[id]` |
| Results | `/api/results`, `/api/results/[id]` |
| Notifications and push | `/api/notifications`, `/api/notifications/[id]`, `/api/notifications/grading-complete`, `/api/push/config`, `/api/push/subscriptions`, `/api/push/subscriptions/rotate`, `/api/push/test` |
| Settings | `/api/settings`, profile, password, avatar, onboarding and AI-service health routes |
| Dashboard | `/api/dashboard/stats` |

## Project layout

```text
TheoGrader/
├── app/
│   ├── api/                  # Route handlers
│   ├── auth/                 # Login, signup, verification and reset
│   ├── dashboard/            # Exams, scripts, rubrics, results and settings
│   ├── demo/                 # Public fictional sample
│   ├── manifest.ts           # PWA manifest
│   ├── offline/              # PWA offline fallback
│   └── pwa-icon/             # Generated PWA and Apple icons
├── components/
│   ├── auth/                 # Animated auth showcase and forms
│   ├── dashboard/            # Review, tour, activity and dashboard UI
│   ├── landing/              # Public landing sections
│   ├── pwa/                  # Install prompt and service-worker registration
│   └── ui/                   # shadcn/Radix primitives, dialogs and toasts
├── lib/
│   ├── demo-data.ts          # Fictional demo scripts and results
│   ├── pdf-design.ts         # Shared individual/overall PDF design
│   ├── pdf-report.ts         # PDF generation and export wiring
│   ├── services/             # AI client, grading, email, notifications, activity
│   ├── utils/                # Selection, totals, warnings, guardrails and tests
│   ├── prisma.ts             # Bounded-pool Prisma singleton
│   ├── session.ts            # iron-session and auth guards
│   └── supabase.ts           # Server-side storage client
├── prisma/
│   ├── migrations/
│   └── schema.prisma
├── public/
│   ├── logo.png
│   ├── logofull.png
│   └── sw.js                 # Static assets, offline fallback and push handling
└── middleware.ts             # Route guard and public-page handling
```

## Deployment

### Frontend on Vercel

1. Configure the environment variables above for the correct Vercel scopes. Preview and Production are separate; a Production-only value will not make a preview deployment work.
2. Apply reviewed Prisma migrations to the target database before or with the code that needs new columns.
3. Deploy. `pnpm build` runs `prisma generate && next build`.
4. Recheck landing, auth, demo, dashboard, settings, modal themes, PDF exports, theme switching and PWA manifest/icons/service worker on the deployed URL.
5. For layout or theme changes, check a phone-width viewport as well as desktop before merging.

### AI service on Render

Deploy [Theo-ai-service](https://github.com/mayormankind/Theo-ai-service) separately and set `AI_SERVICE_URL` in Vercel to its HTTPS URL. The AI service needs its own dedicated `OPENAI_API_KEY` in Render. Do not reuse a revoked key or paste the key into this frontend's environment.

After merging AI-service changes, confirm Render has redeployed the new commit before regrading. Test with one canary script first when segmentation or scoring behaviour changes.

### Supabase keep-alive

`.github/workflows/keep-supabase-alive.yml` periodically pings Supabase so a free-tier project is less likely to pause during inactivity. It is an operational convenience, not a substitute for backups or a paid production database plan.

## Documentation

- [`System_ARCHITECTURE.md`](System_ARCHITECTURE.md) — deeper architecture and security notes. Treat this README and the current code as the source of truth where older architecture text disagrees.
- [Theo AI service README](https://github.com/mayormankind/Theo-ai-service) — OCR, segmentation, scoring, endpoints and Render setup.
- [Live demo](https://theograder.vercel.app/demo) — fictional sample result without an account.
