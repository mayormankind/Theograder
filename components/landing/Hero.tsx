"use client";

import Link from "next/link";
import { ArrowRight, Check, Flag } from "lucide-react";
import { useUser } from "@/hooks/useUser";
import {
  DEMO_EXAM,
  DEMO_SCRIPTS,
  countedResults,
  demoTotals,
} from "@/lib/demo-data";

const serif = { fontFamily: "var(--font-serif), Georgia, serif" } as const;

export default function Hero() {
  const { user, loading } = useUser();

  // A real moment from the fictional sample script, not invented numbers:
  // the counted answers of the first demo script, totalled the same way
  // the results sheet totals them.
  const script = DEMO_SCRIPTS[0];
  const counted = countedResults(script.results);
  const { total, max } = demoTotals(script.results);
  const notCounted = script.results.filter((r) => r.countedInTotal === false);

  return (
    <section className="bg-[#faf7f1] text-[#0f1f3d] dark:bg-[#101613] dark:text-slate-100">
      <div className="mx-auto grid max-w-6xl items-start gap-12 px-5 pb-16 pt-12 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16 lg:pb-24 lg:pt-20">
        <div className="pt-2 lg:pt-10">
          <h1
            style={serif}
            className="text-4xl font-medium leading-tight tracking-tight sm:text-5xl"
          >
            Grade the scripts. Keep the final say on every mark.
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-slate-600 dark:text-slate-300">
            Upload your students&rsquo; handwritten theory scripts with your
            marking scheme. TheoGrader reads each answer, scores it against
            your rubric and flags the ones that need a second look, so your
            time goes on the scripts that need your judgement, not on adding
            up marks.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            {!loading && user ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 rounded-md bg-[#0f766e] px-5 py-3 text-base font-semibold text-white transition-colors hover:bg-[#115e59] dark:bg-teal-700 dark:hover:bg-teal-600"
              >
                Go to dashboard
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ) : (
              <Link
                href="/auth/signup"
                className="inline-flex items-center gap-2 rounded-md bg-[#0f766e] px-5 py-3 text-base font-semibold text-white transition-colors hover:bg-[#115e59] dark:bg-teal-700 dark:hover:bg-teal-600"
              >
                Start grading
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            )}
            <Link
              href="/demo"
              className="inline-flex items-center gap-2 rounded-md border border-[#cfc7b4] bg-transparent px-5 py-3 text-base font-semibold text-[#0f1f3d] transition-colors hover:border-[#0f766e] hover:text-[#0f766e] dark:border-slate-600 dark:text-slate-100 dark:hover:border-teal-300 dark:hover:text-teal-300"
            >
              See the sample result
            </Link>
          </div>
          <p className="mt-6 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            Built for Nigerian university lecturers marking theory papers.
            Every proposed mark can be accepted, adjusted or overridden.
          </p>
        </div>

        <figure className="rounded-lg border border-[#e3ddd0] bg-[#fffdf8] shadow-sm dark:border-[#2a332e] dark:bg-[#171d1a]">
          <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[#e3ddd0] px-5 py-4 dark:border-[#2a332e] sm:px-6">
            <span className="text-sm font-semibold">
              {DEMO_EXAM.examTitle}
            </span>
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
                className="grid grid-cols-[minmax(0,1fr)_7rem] border-b border-[#ece5d8] dark:border-[#242c27] sm:grid-cols-[minmax(0,1fr)_8rem]"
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
              {DEMO_EXAM.selectionRule.toLowerCase()}. Marks follow the
              rubric points for each question, and anything uncertain is
              flagged rather than quietly scored.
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
