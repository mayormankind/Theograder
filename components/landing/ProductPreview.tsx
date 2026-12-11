import Link from "next/link";
import { ArrowRight, Check, Minus } from "lucide-react";
import { DEMO_EXAM, DEMO_SCRIPTS, demoTotals } from "@/lib/demo-data";

const serif = { fontFamily: "var(--font-serif), Georgia, serif" } as const;

export default function ProductPreview() {
  const script = DEMO_SCRIPTS[0];
  const { total, max } = demoTotals(script.results);

  return (
    <section
      id="preview"
      className="bg-[#faf7f1] text-[#0f1f3d] dark:bg-[#101613] dark:text-slate-100"
    >
      <div className="mx-auto grid max-w-6xl items-start gap-10 px-5 py-16 sm:px-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16 lg:py-20">
        <div>
          <h2
            style={serif}
            className="text-3xl font-medium leading-tight tracking-tight sm:text-4xl"
          >
            The result sheet, question by question
          </h2>
          <p className="mt-4 text-base leading-relaxed text-slate-600 dark:text-slate-300">
            This is the fictional sample script from the top of the page,
            laid out the way a graded result reads: what counted towards the
            total, what did not, and why. The full sample shows the
            transcription and the rubric points behind each mark.
          </p>
          <Link
            href="/demo"
            className="mt-6 inline-flex items-center gap-2 text-base font-semibold text-[#0f766e] transition-colors hover:text-[#115e59] dark:text-teal-300 dark:hover:text-teal-200"
          >
            See the sample result
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>

        <div className="rounded-lg border border-[#e3ddd0] bg-[#fffdf8] dark:border-[#2a332e] dark:bg-[#171d1a]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[#e3ddd0] px-5 py-4 dark:border-[#2a332e] sm:px-6">
            <span className="text-sm font-semibold">
              {DEMO_EXAM.courseCode} · {DEMO_EXAM.courseName}
            </span>
            <span className="font-mono text-sm tabular-nums text-slate-600 dark:text-slate-300">
              {script.matricNumber}
            </span>
          </div>
          <ul className="divide-y divide-[#ece5d8] dark:divide-[#242c27]">
            {script.results.map((result) => {
              const counted = result.countedInTotal !== false;
              return (
                <li
                  key={result.questionId}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 px-5 py-4 sm:px-6"
                >
                  <div>
                    <p className="flex items-center gap-2 text-base font-semibold">
                      {counted ? (
                        <Check
                          size={16}
                          aria-hidden="true"
                          className="shrink-0 text-[#0f766e] dark:text-teal-300"
                        />
                      ) : (
                        <Minus
                          size={16}
                          aria-hidden="true"
                          className="shrink-0 text-slate-600 dark:text-slate-300"
                        />
                      )}
                      Question {result.questionNumber}
                      <span className="font-normal text-slate-600 dark:text-slate-300">
                        {counted ? "counted" : "not counted"}
                      </span>
                    </p>
                    <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                      {counted
                        ? [
                            result.matchedConcepts.length
                              ? `Matched: ${result.matchedConcepts.join("; ").toLowerCase()}`
                              : null,
                            result.partialConcepts.length
                              ? `Partly there: ${result.partialConcepts.join("; ").toLowerCase()}`
                              : null,
                            result.missingConcepts.length
                              ? `Missing: ${result.missingConcepts.join("; ").toLowerCase()}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(". ") + "."
                        : (result.excludedReason ?? "Not counted in the total.")}
                    </p>
                  </div>
                  <span className="font-mono text-base font-semibold tabular-nums">
                    {counted ? result.score : "—"}
                    <span className="font-normal text-slate-600 dark:text-slate-300">
                      {" "}
                      / {result.maxScore}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-[#e3ddd0] px-5 py-4 dark:border-[#2a332e] sm:px-6">
            <span className="text-sm font-semibold">
              Total · {DEMO_EXAM.selectionRule.toLowerCase()}
            </span>
            <span className="font-mono text-xl font-semibold tabular-nums">
              {total}
              <span className="text-base font-normal text-slate-600 dark:text-slate-300">
                {" "}
                / {max}
              </span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
