"use client";

import Link from "next/link";
import { Check, ClipboardCheck, Eye, Flag, PlayCircle, ScanText, ShieldCheck } from "lucide-react";
import { useUser } from "@/hooks/useUser";
import {
  DEMO_EXAM,
  DEMO_SCRIPTS,
  countedResults,
  demoTotals,
} from "@/lib/demo-data";

// Hybrid hero: the former centred structure and copy (badge, headline,
// subtitle, actions, proof chips) in the marking-desk palette, with the
// sample script sheet below it as the one visual moment. No floating
// cards, orbs, parallax or invented figures.
export default function Hero() {
  const { user, loading } = useUser();

  const script = DEMO_SCRIPTS[0];
  const counted = countedResults(script.results);
  const { total, max } = demoTotals(script.results);
  const notCounted = script.results.filter((r) => r.countedInTotal === false);

  return (
    <section className="hero">
      <div className="container">
        <div className="hero-content">
          <div className="hero-badge" data-animate="fade-up">
            <span className="badge-dot"></span>
            Built for Nigerian Universities
          </div>
          <h1 className="hero-title" data-animate="fade-up" data-delay="100">
            Grade examination
            <br />
            scripts with{" "}
            <span className="title-highlight">
              <span className="highlight-text">AI assistance</span>
              <svg
                className="highlight-underline"
                viewBox="0 0 200 12"
                fill="none"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M2 8C30 3 60 2 100 4C140 6 170 3 198 7"
                  stroke="#0f766e"
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              </svg>
            </span>
          </h1>
          <p className="hero-subtitle" data-animate="fade-up" data-delay="200">
            Upload handwritten theory scripts and a marking scheme — TheoGrader
            transcribes, segments, and scores every answer against your rubric,
            then flags low-confidence results for your review. The AI proposes;
            you stay the final authority on every mark.
          </p>
          <div className="hero-cta" data-animate="fade-up" data-delay="300">
            {!loading && user ? (
              <Link href="/dashboard" className="btn-primary-lg">
                Go to Dashboard
              </Link>
            ) : (
              <Link href="/auth/signup" className="btn-primary-lg">
                Start Grading
              </Link>
            )}
            <a href="#how-it-works" className="btn-outline-lg">
              <PlayCircle size={16} aria-hidden="true" />
              See How It Works
            </a>
            <Link href="/demo" className="btn-outline-lg">
              <Eye size={16} aria-hidden="true" />
              Try the demo
            </Link>
          </div>
          <ul
            className="hero-proof"
            data-animate="fade-up"
            data-delay="400"
            aria-label="Product highlights"
          >
            <li className="proof-chip">
              <ScanText size={16} aria-hidden="true" />
              Vision OCR for handwriting
            </li>
            <li className="proof-chip">
              <ClipboardCheck size={16} aria-hidden="true" />
              Rubric-aware scoring
            </li>
            <li className="proof-chip">
              <ShieldCheck size={16} aria-hidden="true" />
              Lecturer-in-the-loop review
            </li>
          </ul>
        </div>

        {/* The marking-desk moment: one fictional sample script with margin
            ticks, inside the former hero structure. */}
        <figure
          data-animate="fade-up"
          data-delay="200"
          className="mx-auto mt-16 max-w-4xl rounded-lg border border-[#e3ddd0] bg-[#fffdf8] text-left shadow-sm dark:border-[#2a332e] dark:bg-[#171d1a]"
        >
          <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[#e3ddd0] px-5 py-4 dark:border-[#2a332e] sm:px-6">
            <span className="text-sm font-semibold">{DEMO_EXAM.examTitle}</span>
            <span className="font-mono text-sm tabular-nums text-slate-600 dark:text-slate-300">
              {script.matricNumber}
            </span>
            <span className="w-full text-sm text-slate-600 dark:text-slate-300">
              Fictional sample script, shown so you can see a graded result
              before signing up.
            </span>
          </figcaption>

          <div>
            {counted.map((result) => (
              <div
                key={result.questionId}
                className="grid grid-cols-[minmax(0,1fr)_9.5rem] border-b border-[#ece5d8] dark:border-[#242c27] sm:grid-cols-[minmax(0,1fr)_11rem]"
              >
                <div className="px-5 py-4 sm:px-6">
                  <p className="text-sm font-semibold">
                    Question {result.questionNumber}
                    <span className="ml-2 font-normal text-slate-600 dark:text-slate-300">
                      {result.questionText}
                    </span>
                  </p>
                  <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                    {result.studentAnswer}
                  </p>
                </div>
                <div className="border-l border-[#e8c9c0] px-3 py-4 dark:border-[#4a3530]">
                  <p className="flex items-center gap-1.5 font-mono text-base font-semibold tabular-nums text-[#0f766e] dark:text-teal-300">
                    <Check size={16} aria-hidden="true" />
                    {result.score}
                    <span className="font-normal text-slate-600 dark:text-slate-300">
                      /{result.maxScore}
                    </span>
                  </p>
                  {result.questionNumber === "2" ? (
                    <p className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-sm leading-snug text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
                      <span className="flex items-center gap-1.5 font-semibold">
                        <Flag size={16} aria-hidden="true" />
                        Needs review
                      </span>
                      The worked example is thin. Check this one before
                      finalising.
                    </p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          <div className="px-5 py-4 sm:px-6">
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-[#0f1f3d] dark:text-slate-100">
                Marking scheme:
              </span>{" "}
              {DEMO_EXAM.selectionRule.toLowerCase()}. Marks follow the rubric
              points for each question, and anything uncertain is flagged
              rather than quietly scored.
            </p>
            <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-[#e3ddd0] pt-4 dark:border-[#2a332e]">
              <span className="text-sm font-semibold">
                Total, counted questions only
              </span>
              <span className="font-mono text-xl font-semibold tabular-nums">
                {total}
                <span className="text-base font-normal text-slate-600 dark:text-slate-300">
                  {" "}
                  / {max}
                </span>
              </span>
            </div>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              {notCounted
                .map(
                  (r) =>
                    `Question ${r.questionNumber} not counted (${(
                      r.excludedReason ?? "not counted"
                    ).toLowerCase()})`,
                )
                .join(". ")}
              .
            </p>
          </div>
        </figure>
      </div>
    </section>
  );
}
