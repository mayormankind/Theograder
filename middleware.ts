import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getSessionData } from '@/lib/session-cookie';

// ── In-memory rate limiter ────────────────────────────────────────────────────
// Sliding-window counter keyed by IP + route pathname.
// Note: resets per cold-start / per Vercel serverless instance. For robust
// multi-region protection upgrade to Upstash Redis + @upstash/ratelimit.
const _rlStore = new Map<string, { count: number; resetAt: number }>();
const RL_WINDOW_MS = 60_000; // 1-minute window
const RL_MAX_PER_WINDOW = 10; // max auth requests per IP per window

function isRateLimited(ip: string, pathname: string): boolean {
  const key = `${ip}:${pathname}`;
  const now = Date.now();
  const entry = _rlStore.get(key);

  if (!entry || now >= entry.resetAt) {
    _rlStore.set(key, { count: 1, resetAt: now + RL_WINDOW_MS });
    return false;
  }

  if (entry.count >= RL_MAX_PER_WINDOW) return true;

  entry.count++;
  return false;
}

// ── Paths eligible for Markdown content negotiation ──────────────────────────
// These are the public page routes that agents may request as Markdown.
const MARKDOWN_NEGOTIABLE_PATHS = new Set(['/', '/about', '/contact', '/privacy', '/terms']);

/** Inline Markdown representations of public pages for Accept: text/markdown */
function getMarkdownBody(pathname: string, baseUrl: string): string | null {
  switch (pathname) {
    case '/':
      return `# TheoGrader — AI Exam Grading for Nigerian Universities

TheoGrader automates the grading of handwritten theoretical examination scripts for Nigerian
universities. Upload scanned scripts and a marking rubric; our AI pipeline transcribes the
handwriting, scores each answer semantically against your rubric, and flags low-confidence
results for lecturer review. The lecturer is always the final authority on every mark.

## Key Capabilities

- **Vision OCR** — Extracts handwritten text answer-by-answer using multi-modal AI vision.
- **Semantic Scoring** — Embedding-based similarity compares student answers against rubric points.
- **Confidence Flagging** — Low-confidence answers are automatically flagged for human review.
- **Lecturer Review** — Inspect AI scores, override where needed, export final results.
- **Rubric Management** — Define marking schemes with questions, model answers, and per-point weights.

## Quick Start

1. [Sign up](${baseUrl}/auth/signup) for a free account.
2. Create an exam with your course details.
3. Upload scanned or photographed examination scripts.
4. Define your rubric (or extract it from a marking scheme PDF).
5. Run grading — review scores and export results.

## For AI Agents

- OpenAPI spec: ${baseUrl}/openapi.json
- Agent guidance: ${baseUrl}/llms.txt
- MCP manifest: ${baseUrl}/.well-known/mcp
- Contact: support@theograder.com

## Links

- [About](${baseUrl}/about)
- [Contact](${baseUrl}/contact)
- [Privacy Policy](${baseUrl}/privacy)
- [Sign Up](${baseUrl}/auth/signup)
- [Log In](${baseUrl}/auth/login)
`;

    case '/about':
      return `# About TheoGrader

TheoGrader provides AI-assisted grading for handwritten theory examination scripts, built
specifically for Nigerian universities. Our mission: reduce marking burden without sacrificing
academic rigour, keeping the lecturer as the final authority on every mark.

## What We Do

- Vision OCR extracts handwriting answer-by-answer.
- Semantic embeddings score answers against rubric points.
- Confidence flagging highlights uncertain scores for review.
- Structured audit trail records AI suggestions vs. human decisions.

## Technology

Next.js frontend on Vercel, Python FastAPI AI service, PostgreSQL via Prisma, AWS S3-compatible
script storage.

## Links

- [Homepage](${baseUrl}/)
- [Contact](${baseUrl}/contact)
- [Privacy](${baseUrl}/privacy)
- [OpenAPI spec](${baseUrl}/openapi.json)
`;

    case '/contact':
      return `# Contact TheoGrader

## Support

Email: support@theograder.com
Response time: within 1 business day.

## Partnerships & API

Email: partnerships@theograder.com
Response time: within 2–3 business days.

## Developer Resources

- [OpenAPI specification](${baseUrl}/openapi.json)
- [llms.txt agent guidance](${baseUrl}/llms.txt)
- [MCP manifest](${baseUrl}/.well-known/mcp)

## Links

- [Homepage](${baseUrl}/)
- [About](${baseUrl}/about)
- [Privacy](${baseUrl}/privacy)
`;

    case '/privacy':
      return `# TheoGrader Privacy Policy

TheoGrader collects only the minimum data necessary to operate: account information (name,
email), examination scripts you upload, rubric data, and grading results. We do not sell
personal data. Student scripts are not used to train AI models without explicit institutional
consent. Data is encrypted at rest and in transit. You may delete your account and all
associated data at any time.

Contact for privacy concerns: support@theograder.com

Full policy: ${baseUrl}/privacy
`;

    case '/terms':
      return `# TheoGrader Terms of Service

TheoGrader is an AI-assisted grading tool for handwritten examination scripts. It proposes
scores; the lecturer reviews every score and is the final authority on every mark. We do not
guarantee any level of accuracy. In a small pilot on 5 real scripts, TheoGrader agreed with
the lecturer in 79.75% of cases, with a mean absolute error of 4.05 marks on 20-mark
questions. TheoGrader is currently in early access and free while early access lasts.

Full terms: ${baseUrl}/terms
`;

    default:
      return null;
  }
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/api/:path*',
    // Include public pages for Markdown negotiation
    '/',
    '/about',
    '/contact',
    '/privacy',
  ],
};

export default async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const accept = request.headers.get('accept') ?? '';
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://theograder.vercel.app';

  // ── Markdown content negotiation for public pages ─────────────────────────
  // If the client explicitly requests text/markdown, return a Markdown body
  // instead of the Next.js HTML page. This satisfies acceptmarkdown.com
  // and the is-agentic.com audit requirement (items 1 & 4).
  if (accept.includes('text/markdown') && MARKDOWN_NEGOTIABLE_PATHS.has(pathname)) {
    const body = getMarkdownBody(pathname, baseUrl);
    if (body) {
      return new NextResponse(body, {
        status: 200,
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Vary': 'Accept',
        },
      });
    }
  }

  // ── Agent-friendly Markdown 404 for unknown public page paths ─────────────
  // Next.js App Router handles actual 404s via not-found.tsx; this branch
  // covers the case where an agent probes a non-existent path with
  // Accept: text/markdown. We let Next.js render normally for HTML requests
  // (it will serve its own 404), but intercept markdown requests here to
  // ensure a proper Markdown 404 body is returned.
  // Note: we only do this for non-API, non-dashboard, non-well-known paths
  // to avoid interfering with existing route handlers.
  if (
    accept.includes('text/markdown') &&
    !pathname.startsWith('/api/') &&
    !pathname.startsWith('/dashboard') &&
    !pathname.startsWith('/.well-known') &&
    !MARKDOWN_NEGOTIABLE_PATHS.has(pathname) &&
    // Don't interfere with Next.js internals
    !pathname.startsWith('/_next') &&
    !pathname.startsWith('/auth')
  ) {
    const markdownBody = `# 404 – Page Not Found

The page you requested (\`${pathname}\`) does not exist on TheoGrader.

## Help

- [Homepage](${baseUrl}/)
- [About](${baseUrl}/about)
- [Contact](${baseUrl}/contact)
- [OpenAPI specification](${baseUrl}/openapi.json)
- [Agent guidance (llms.txt)](${baseUrl}/llms.txt)

If you believe this is an error, contact support@theograder.com.
`;
    return new NextResponse(markdownBody, {
      status: 404,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Vary': 'Accept',
      },
    });
  }

  // ── Add Vary: Accept header to all public page responses ──────────────────
  // This tells caches that the response varies by Accept header, which is required for correct Markdown negotiation behaviour (audit item 4).
  if (MARKDOWN_NEGOTIABLE_PATHS.has(pathname) && !accept.includes('text/markdown')) {
    const response = NextResponse.next();
    response.headers.set('Vary', 'Accept');
    return response;
  }

  // Public VAPID configuration contains no secret and the service worker
  // needs it to resubscribe after a browser push-subscription rotation.
  if (pathname === '/api/push/config' && request.method === 'GET') {
    return NextResponse.next();
  }

  // ── Skip middleware for auth routes and public API routes ─────────────────
  if (pathname.startsWith('/auth/') || pathname.startsWith('/api/auth/')) {
    // Rate-limit auth API endpoints to prevent brute-force / OTP spam
    if (pathname.startsWith('/api/auth/')) {
      const ip =
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
        request.headers.get('x-real-ip') ??
        '127.0.0.1';

      if (isRateLimited(ip, pathname)) {
        return NextResponse.json(
          { error: 'Too many requests. Please try again later.' },
          { status: 429, headers: { 'Retry-After': '60' } },
        );
      }
    }

    return NextResponse.next();
  }

  // Shape/expiry only here. API routes validate the AuthSession row in the
  // database, so a revoked copied cookie cannot use the API.
  const session = await getSessionData(request);

  if (!session) {
    // For API routes, return 401 Unauthorized
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      );
    }

    // For dashboard routes, redirect to login
    return NextResponse.redirect(new URL('/auth/login', request.url));
  }

  // User is authenticated, allow access
  return NextResponse.next();
}
