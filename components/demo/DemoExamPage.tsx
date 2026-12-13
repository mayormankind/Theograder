// Public demo of a graded result. Renders ONLY the static sample data in
// lib/demo-data.ts: fictional scripts, matric numbers, answers and scores.
// It makes no API calls, needs no sign-in, and never touches real data.
// Every screen carries a "Demo data" label so sample content is never
// mistaken for a real grading result.
"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  FileText,
  Check,
  Flag,
  MinusCircle,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react";
import type { GradingResult } from "@/types";
import { cn } from "@/lib/utils";
import {
  DEMO_EXAM,
  DEMO_SCRIPTS,
  countedResults,
  demoTotals,
} from "@/lib/demo-data";

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

function isNotAttempted(r: GradingResult): boolean {
  return !r.studentAnswer;
}

function confidenceBadge(confidence: number): string {
  if (confidence >= 85) return "bg-teal-50 border-teal-100 text-teal-700";
  if (confidence >= 70) return "bg-slate-100 border-slate-200 text-slate-700";
  if (confidence >= 55) return "bg-amber-50 border-amber-100 text-amber-700";
  return "bg-red-50 border-red-100 text-red-700";
}

const STATUS_CONFIG = {
  matched: {
    icon: <CheckCircle2 size={16} />,
    iconClass: "text-teal-500",
    barClass: "bg-teal-500",
    label: "Matched",
    labelClass: "text-teal-600",
    explanation:
      "This point from the marking scheme is in the answer.",
  },
  partial: {
    icon: <MinusCircle size={16} />,
    iconClass: "text-amber-500",
    barClass: "bg-amber-500",
    label: "Partial",
    labelClass: "text-amber-500",
    explanation:
      "Partly there, but the answer does not fully explain this point.",
  },
  missing: {
    icon: <XCircle size={16} />,
    iconClass: "text-red-500",
    barClass: "bg-red-400",
    label: "Missed",
    labelClass: "text-slate-600",
    explanation:
      "This point is not in the student's answer.",
  },
} as const;

export default function DemoExamPage() {
  const [activeScriptId, setActiveScriptId] = useState(DEMO_SCRIPTS[0].id);
  const activeScript =
    DEMO_SCRIPTS.find((s) => s.id === activeScriptId) ?? DEMO_SCRIPTS[0];

  // Default to the first counted question; reset whenever the script changes.
  const defaultKey = useMemo(() => {
    const first = countedResults(activeScript.results)[0];
    return first ? first.questionId : activeScript.results[0].questionId;
  }, [activeScript]);
  const [activeKey, setActiveKey] = useState(defaultKey);
  const effectiveKey =
    activeScript.results.some((r) => r.questionId === activeKey)
      ? activeKey
      : defaultKey;

  const activePart = activeScript.results.find(
    (r) => r.questionId === effectiveKey,
  );
  const { total, max } = demoTotals(activeScript.results);
  const attemptedCount = activeScript.results.filter(
    (r) => !isNotAttempted(r),
  ).length;

  return (
    <div className="demo-shell min-h-screen bg-[#faf7f1] text-[#0f1f3d] dark:bg-[#101613] dark:text-slate-100">
      {/* Demo notice: on every demo screen, sample data is labelled.
          Integrated into the page column (no full-width band, no spacer:
          the navbar is sticky, so it already occupies its own height). */}
      <div className="mx-auto max-w-6xl px-4 pt-6">
        <div className="flex items-start gap-3 rounded-lg border border-amber-200/80 bg-amber-50/70 px-4 py-3 dark:border-amber-300/25 dark:bg-amber-300/10">
          <Sparkles size={16} className="text-amber-600 dark:text-amber-300 mt-0.5 shrink-0" />
          <p className="text-sm text-amber-800 dark:text-amber-100/90 leading-relaxed">
            <span className="font-semibold">Demo data: sample only.</span>{" "}
            These scripts, matric numbers, answers and marks are fictional
            samples written for this demo. They are not real student results,
            and no grading run was performed to produce them.
          </p>
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-4 pt-6 pb-8">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-800 transition-colors mb-6"
        >
          <ArrowLeft size={16} className="opacity-75" />
          Back to home
        </Link>

        {/* Exam header */}
        <div className="bg-[#fffdf8] rounded-lg border border-[#e3ddd0] shadow-sm px-6 py-6 mb-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-lg font-semibold text-slate-800 tracking-tight uppercase">
                  {DEMO_EXAM.courseCode}
                </span>
                <span className="rounded-full bg-amber-100 border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
                  Demo data
                </span>
                <span className="rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-xs font-semibold text-slate-600">
                  {DEMO_EXAM.examLabel}
                </span>
              </div>
              <h1 className="text-2xl font-semibold text-slate-900 mt-1">
                {DEMO_EXAM.examTitle}
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                {DEMO_EXAM.courseName} · {DEMO_EXAM.instructions}
              </p>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <div className="text-xs font-medium text-slate-600 dark:text-slate-600">
                Grading rule
              </div>
              <div className="text-sm font-semibold text-slate-700 mt-1">
                {DEMO_EXAM.selectionRule}
              </div>
            </div>
          </div>

          {/* Script switcher */}
          <div className="flex flex-wrap gap-2 mt-6" role="tablist" aria-label="Sample scripts">
            {DEMO_SCRIPTS.map((script) => {
              const totals = demoTotals(script.results);
              const isActive = script.id === activeScript.id;
              return (
                <button
                  key={script.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => {
                    setActiveScriptId(script.id);
                    const first = countedResults(script.results)[0];
                    setActiveKey(
                      first
                        ? first.questionId
                        : script.results[0].questionId,
                    );
                  }}
                  className={cn(
                    "inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold transition-colors",
                    isActive
                      ? "bg-[#0f766e] border-[#0f766e] text-white shadow-sm"
                      : "bg-[#fffdf8] border-[#e3ddd0] text-slate-600 hover:bg-[#f7f2e7]",
                  )}
                >
                  <span className="font-mono tabular-nums">{script.matricNumber}</span>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 font-mono tabular-nums text-xs",
                      isActive ? "text-white" : "text-slate-600",
                    )}
                  >
                    <Check size={14} className={isActive ? "text-white" : "text-teal-600"} />
                    {totals.total}/{totals.max}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Result viewer: modelled on the dashboard results review screen */}
        <div className="bg-[#fffdf8] rounded-lg border border-[#e3ddd0] shadow-sm overflow-hidden">
          {/* Breadcrumb */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 px-4 md:px-6 py-3 border-b border-slate-200 text-sm">
            <span className="font-medium text-slate-600">Scripts</span>
            <ChevronRight size={14} className="text-slate-300" />
            <span className="font-semibold text-slate-700">Review Script</span>
            <span className="font-mono tabular-nums text-xs text-slate-600 break-all">
              · {activeScript.matricNumber}
            </span>
            <span className="ml-auto rounded-full bg-amber-100 border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-700">
              Demo data
            </span>
          </div>

          <div className="flex flex-col md:flex-row min-h-[540px]">
            {/* Sidebar: question list + running total */}
            <div className="w-full md:w-[280px] border-b md:border-b-0 md:border-r border-slate-200 bg-[#f8fafc] flex flex-col justify-between py-4 md:py-6 shrink-0">
              <div>
                <div className="px-4 md:px-6 pb-4 border-b border-slate-200/80 mb-4">
                  <div className="text-lg font-semibold text-slate-800 tracking-tight uppercase">
                    {DEMO_EXAM.courseCode}
                  </div>
                  <div className="text-xs text-slate-600 font-medium">
                    {DEMO_EXAM.courseName}
                  </div>
                  <div className="text-xs text-slate-600 font-medium mt-1">
                    {attemptedCount} of {activeScript.results.length} questions attempted
                  </div>
                </div>

                <div className="flex flex-col gap-0.5">
                  {activeScript.results.map((result) => {
                    const key = result.questionId;
                    const isActive = effectiveKey === key;
                    const notAttempted = isNotAttempted(result);
                    const dropped =
                      !notAttempted && result.countedInTotal === false;
                    return (
                      <div
                        key={key}
                        className={cn(
                          "flex items-center justify-between px-4 md:px-6 py-3.5 cursor-pointer border-l-2 transition-colors select-none hover:bg-slate-100/50",
                          isActive
                            ? "bg-teal-50/40 border-teal-500 font-semibold"
                            : "border-transparent text-slate-600",
                        )}
                        onClick={() => setActiveKey(key)}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="text-xs font-mono tabular-nums font-semibold text-slate-600">
                            Q{result.questionNumber}
                          </span>
                          {notAttempted ? (
                            <span className="text-sm text-slate-600 italic">
                              Not attempted
                            </span>
                          ) : dropped ? (
                            <span className="text-sm text-slate-600">
                              Dropped · best 3 rule
                            </span>
                          ) : null}
                        </div>
                        {notAttempted ? (
                          <span className="text-xs font-mono tabular-nums text-slate-600 font-semibold">
                            0/{result.maxScore}
                          </span>
                        ) : (
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5 text-xs font-mono tabular-nums font-semibold",
                              dropped
                                ? "text-slate-600 line-through"
                                : "text-slate-800",
                            )}
                          >
                            {!dropped &&
                              (result.needsReview ? (
                                <Flag size={14} className="shrink-0 text-amber-600" />
                              ) : (
                                <Check size={14} className="shrink-0 text-teal-600" />
                              ))}
                            {round2(result.score)}/{result.maxScore}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Running total: counted questions only */}
              <div className="mx-4 p-4 bg-teal-50/50 border border-teal-100 rounded-xl flex justify-between items-center shadow-sm select-none">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-600">
                  Running Total
                </span>
                <span className="text-xl font-semibold text-teal-700 font-mono tabular-nums">
                  {total}
                  <span className="text-xs text-slate-600 font-semibold font-mono tabular-nums">
                    /{max}
                  </span>
                </span>
              </div>
            </div>

            {/* Main detail */}
            <div className="flex-1 flex flex-col p-4 md:p-6 bg-white min-w-0">
              {activePart ? (
                <div className="flex-1 flex flex-col min-w-0">
                  <div className="mb-6">
                    <div className="flex items-center justify-between flex-wrap gap-3 mb-3 select-none">
                      <h3 className="text-lg font-semibold text-slate-800">
                        Question {activePart.questionNumber}
                      </h3>
                      {isNotAttempted(activePart) ? (
                        <span className="flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-full border shadow-sm bg-slate-50 border-slate-200 text-slate-600">
                          Not attempted
                        </span>
                      ) : (
                        <div
                          className={cn(
                            "flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-full border shadow-sm",
                            confidenceBadge(activePart.confidence),
                          )}
                        >
                          <ShieldCheck size={14} />
                          Marking confidence {activePart.confidence}%
                        </div>
                      )}
                    </div>
                    <p className="text-sm italic text-slate-600 leading-relaxed border-l-4 border-slate-300 pl-4 py-2 bg-slate-50 rounded-r-lg">
                      &quot;{activePart.questionText}&quot;
                    </p>
                    {activePart.needsReview && !isNotAttempted(activePart) && (
                      <p className="mt-3 flex items-start gap-1.5 text-xs leading-relaxed text-amber-700">
                        <Flag size={14} className="mt-0.5 shrink-0" />
                        <span>
                          Needs review: {activePart.reviewReason || "check this answer against the original script before finalising."}
                        </span>
                      </p>
                    )}
                    {activePart.countedInTotal === false &&
                      !isNotAttempted(activePart) && (
                        <p className="text-xs text-slate-600 mt-3 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                          Dropped from the total by the best 3 rule: this
                          student attempted 4 questions and this was the
                          lowest score ({round2(activePart.score)}/
                          {activePart.maxScore}). Only the best 3 count.
                        </p>
                      )}
                  </div>

                  {/* Student written response */}
                  <div className="rounded-lg border border-[#e3ddd0] border-l-4 border-l-[#e8c9c0] p-5 mb-6 bg-[#fffdf8] shadow-sm dark:border-[#2a332e] dark:border-l-[#4a3530]">
                    <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-2">
                      <h4 className="text-xs font-medium text-slate-600">
                        Student&apos;s written answer, as read from the script
                      </h4>
                      {!isNotAttempted(activePart) && (
                        <span className="rounded-full bg-slate-100 text-slate-600 border border-slate-200/50 px-3 py-0.5 text-xs font-semibold flex items-center gap-1.5 font-mono tabular-nums">
                          <Check size={14} className="text-teal-600" />
                          Checked against the marking scheme
                        </span>
                      )}
                    </div>
                    {isNotAttempted(activePart) ? (
                      <p className="text-sm leading-relaxed text-slate-600 italic pl-1">
                        Not Attempted: no answer was written for this question,
                        so it scores 0 and does not count towards the total.
                      </p>
                    ) : (
                      <p className="text-sm leading-relaxed text-slate-700 whitespace-pre-wrap font-medium pl-1">
                        {activePart.studentAnswer}
                      </p>
                    )}
                  </div>

                  {/* Grading breakdown */}
                  <div className="border border-slate-200 rounded-xl bg-slate-50/50 overflow-hidden shadow-sm flex-1 flex flex-col mb-6">
                    <div className="flex justify-between items-center px-6 py-4 bg-white border-b border-slate-200">
                      <h4 className="text-sm font-semibold text-slate-800">
                        Marking scheme check
                      </h4>
                      <div className="flex items-baseline select-none">
                        <span className="text-3xl font-semibold text-teal-700 font-mono tabular-nums">
                          {isNotAttempted(activePart)
                            ? 0
                            : round2(activePart.score)}
                        </span>
                        <span className="text-sm text-slate-600 font-semibold font-mono tabular-nums">
                          /{activePart.maxScore}
                        </span>
                      </div>
                    </div>

                    <div className="flex-1 divide-y divide-slate-200/80 bg-white">
                      {(activePart.conceptSimilarities ?? []).map(
                        (item, idx) => {
                          const statusConfig = STATUS_CONFIG[item.status];
                          return (
                            <div
                              key={`${item.status}-${idx}`}
                              className="flex items-start justify-between gap-4 px-6 py-4 transition-colors hover:bg-slate-50/30"
                            >
                              <div
                                className={`${statusConfig.iconClass} text-base shrink-0 mt-0.5`}
                              >
                                {statusConfig.icon}
                              </div>
                              <div className="flex-1 min-w-0">
                                <span className="block text-sm font-semibold text-slate-700 mb-1">
                                  {item.concept}
                                </span>
                                <span className="block text-xs text-slate-600 leading-normal">
                                  {statusConfig.explanation}
                                </span>
                              </div>
                              <div className="flex items-center gap-3 shrink-0 select-none">
                                <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden shrink-0">
                                  <div
                                    className={`h-full ${statusConfig.barClass} rounded-full`}
                                    style={{
                                      width: `${Math.round(item.similarity * 100)}%`,
                                    }}
                                  ></div>
                                </div>
                              </div>
                              <span
                                className={`text-sm font-mono tabular-nums font-semibold ${statusConfig.labelClass} shrink-0 text-right`}
                              >
                                {statusConfig.label}
                              </span>
                            </div>
                          );
                        },
                      )}
                      {(activePart.conceptSimilarities ?? []).length ===
                        0 && (
                        <div className="p-8 text-center text-slate-600 italic">
                          <Sparkles
                            size={24}
                            className="mx-auto mb-2 text-slate-300"
                          />
                          No key concepts configured or extracted for this
                          question part.
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Bottom total + note */}
                  <div className="flex items-center justify-between border-t border-slate-200 pt-5 mt-auto bg-white select-none flex-wrap gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-800">
                        Total marks: {total}/{max}
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Best 3 of {activeScript.results.length} questions
                        count · In the real product, a lecturer reviews every
                        score and can override it before finalising.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex items-center justify-center text-slate-600 italic">
                  <FileText size={18} className="mr-2" />
                  Select a question from the sidebar to inspect grading details.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* CTA */}
        <div className="mt-6 bg-[#fffdf8] rounded-lg border border-[#e3ddd0] shadow-sm px-6 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-800">
              Grade your own scripts this way
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Upload scanned scripts and a marking scheme, and TheoGrader
              scores every answer against your rubric. You stay the final
              authority on every mark.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#e3ddd0] bg-[#fffdf8] px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
            >
              Back to home
            </Link>
            <Link
              href="/auth/signup"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#115e59] transition-colors shadow-sm"
            >
              Create a free account
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>

        <p className="text-xs text-slate-600 mt-6 leading-relaxed">
          About this demo: the answers, scores and confidence values above are
          illustrative samples, not the output of a live grading run. Real
          grading reads the scanned handwriting and marks each answer
          against the lecturer&apos;s marking scheme, and every score is reviewed
          by the lecturer before it counts.
        </p>
      </div>
    </div>
  );
}
