"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Download,
  Upload,
  X,
} from "lucide-react";
import type { Page } from "@/types";
import { useUser } from "@/hooks/useUser";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SHOW_TOUR_EVENT } from "@/lib/onboarding";

// First-time onboarding tour for the dashboard.
//
// Shows once, on first login, until the user skips it or finishes it.
// Dismissed state is stored per user in the database (User.onboardingDismissed,
// via /api/settings/onboarding), so it never pops up again for a returning
// user on any device. Reopen it any time from Settings or the dashboard,
// which clears the flag and dispatches SHOW_TOUR_EVENT.
//
// The checklist reflects the user's real progress, read from the existing
// dashboard stats and rubrics endpoints:
// - Create an exam: at least one exam exists
// - Add a rubric: at least one rubric exists
// - Upload scripts: at least one script has been graded (a script must be
//   uploaded before it can be graded, so this is the closest available signal)
// - Review results: at least one graded result is no longer pending review
// - Export: never auto-checked, no export tracking exists yet
//
// Clicking a step's action navigates there and closes the tour without
// dismissing it, so the checklist is still there (with updated progress)
// next time the dashboard loads, until the user explicitly skips it.

type StepId = "exam" | "rubric" | "upload" | "review" | "export";

interface TourStep {
  id: StepId;
  title: string;
  description: string;
  page: Page;
  actionLabel: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}

const STEPS: TourStep[] = [
  {
    id: "exam",
    title: "Create an exam",
    description: "Add the course, total marks and exam date.",
    page: "exams",
    actionLabel: "Create an exam",
    icon: BookOpen,
  },
  {
    id: "rubric",
    title: "Add a rubric",
    description: "Add the marking scheme so the AI knows how to grade each question.",
    page: "create-rubric",
    actionLabel: "Add a rubric",
    icon: ClipboardList,
  },
  {
    id: "upload",
    title: "Upload scripts",
    description: "Upload scanned answer scripts for that exam.",
    page: "upload",
    actionLabel: "Upload scripts",
    icon: Upload,
  },
  {
    id: "review",
    title: "Review results",
    description: "Check the AI scores, correct anything wrong and approve.",
    page: "results",
    actionLabel: "Review results",
    icon: ClipboardCheck,
  },
  {
    id: "export",
    title: "Export",
    description: "Download results as a spreadsheet or PDF report.",
    page: "results",
    actionLabel: "See export options",
    icon: Download,
  },
];

type Progress = Record<StepId, boolean>;

const EMPTY_PROGRESS: Progress = {
  exam: false,
  rubric: false,
  upload: false,
  review: false,
  export: false,
};

interface OnboardingTourProps {
  onNavigate: (page: Page, params?: Record<string, string>) => void;
}

export default function OnboardingTour({ onNavigate }: OnboardingTourProps) {
  const { user } = useUser();
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<Progress>(EMPTY_PROGRESS);
  const dialogRef = useRef<HTMLDivElement>(null);

  const fetchProgress = useCallback(async () => {
    try {
      const [statsRes, rubricsRes] = await Promise.allSettled([
        fetch("/api/dashboard/stats"),
        fetch("/api/rubrics?limit=1"),
      ]);

      const next = { ...EMPTY_PROGRESS };

      if (statsRes.status === "fulfilled" && statsRes.value.ok) {
        const stats = await statsRes.value.json();
        const overview = stats?.overview ?? {};
        const totalExams = overview.totalExams ?? 0;
        const totalGraded = overview.totalScriptsGraded ?? 0;
        const pendingReview = overview.pendingReview ?? 0;
        next.exam = totalExams > 0;
        next.upload = totalGraded > 0;
        next.review = totalGraded > 0 && pendingReview < totalGraded;
      }

      if (rubricsRes.status === "fulfilled" && rubricsRes.value.ok) {
        const data = await rubricsRes.value.json();
        next.rubric = (data?.pagination?.total ?? 0) > 0;
      }

      setProgress(next);
    } catch (error) {
      // Progress is a nice-to-have: if it fails, show every step as not
      // done yet rather than hiding the tour.
      console.error("Error fetching onboarding progress:", error);
    }
  }, []);

  const openTour = useCallback(() => {
    void fetchProgress();
    setOpen(true);
  }, [fetchProgress]);

  const dismissTour = useCallback(async () => {
    setOpen(false);
    try {
      await fetch("/api/settings/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dismissed: true }),
      });
    } catch (error) {
      // The tour is closed either way; it will simply show again next
      // visit if the dismiss did not save.
      console.error("Error saving onboarding dismissed state:", error);
    }
  }, []);

  // Auto-open once for first-time users. If the dismissed-state check fails
  // (for example the migration has not been deployed yet), stay closed so a
  // broken tour never blocks the dashboard.
  useEffect(() => {
    let cancelled = false;

    const checkShouldShow = async () => {
      try {
        const response = await fetch("/api/settings/onboarding");
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled && data?.dismissed === false) {
          openTour();
        }
      } catch (error) {
        console.error("Error checking onboarding state:", error);
      }
    };

    void checkShouldShow();

    const handleShowTour = () => {
      if (!cancelled) openTour();
    };
    window.addEventListener(SHOW_TOUR_EVENT, handleShowTour);

    return () => {
      cancelled = true;
      window.removeEventListener(SHOW_TOUR_EVENT, handleShowTour);
    };
  }, [openTour]);

  // Focus the dialog when it opens, and close it on Escape.
  useEffect(() => {
    if (!open) return;
    dialogRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        void dismissTour();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, dismissTour]);

  // Jump to a step's page and close the tour, without dismissing it, so the
  // checklist (with updated progress) is still there on the next visit
  // until the user explicitly skips it.
  const goToStep = useCallback(
    (step: TourStep) => {
      setOpen(false);
      onNavigate(step.page);
    },
    [onNavigate],
  );

  if (!open) return null;

  const doneCount = STEPS.filter((step) => progress[step.id]).length;
  const currentStep =
    STEPS.find((step) => !progress[step.id]) ?? STEPS[STEPS.length - 1];
  const firstName = user?.name?.split(" ")[0];
  const allDone = doneCount === STEPS.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-tour-title"
    >
      {/* Backdrop: clicking it skips the tour, same as the Skip button. */}
      <button
        aria-label="Close tour"
        onClick={() => void dismissTour()}
        className="absolute inset-0 bg-slate-900/50 cursor-default"
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="relative w-full max-w-lg rounded-2xl border border-slate-200 bg-white shadow-xl outline-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between px-5 pt-5 sm:px-6">
          <div>
            <h2
              id="onboarding-tour-title"
              className="text-base font-semibold text-slate-800"
            >
              {firstName ? `Welcome, ${firstName}.` : "Welcome to TheoGrader."}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Grade your first exam in five short steps. This takes about two
              minutes to read, and you can skip it any time.
            </p>
          </div>
          <button
            onClick={() => void dismissTour()}
            aria-label="Skip tour"
            className="ml-4 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Progress */}
        <div className="px-5 sm:px-6 mt-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>
              {doneCount} of {STEPS.length} steps done
            </span>
            <span>{allDone ? "All set" : `Next: ${currentStep.title}`}</span>
          </div>
          <div
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuenow={doneCount}
            aria-valuemin={0}
            aria-valuemax={STEPS.length}
            aria-label="Onboarding progress"
          >
            <div
              className="h-full rounded-full bg-teal-500 transition-all"
              style={{ width: `${(doneCount / STEPS.length) * 100}%` }}
            />
          </div>
        </div>

        {/* Steps */}
        <ol className="flex flex-col gap-2 px-5 sm:px-6 py-4">
          {STEPS.map((step, index) => {
            const Icon = step.icon;
            const done = progress[step.id];
            const isCurrent = !done && step.id === currentStep.id;
            return (
              <li
                key={step.id}
                className={cn(
                  "flex items-center gap-3 rounded-xl border px-3.5 py-3",
                  isCurrent
                    ? "border-teal-200 bg-teal-50/60"
                    : "border-slate-100 bg-white",
                )}
              >
                <div
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1",
                    done
                      ? "bg-teal-50 text-teal-600 ring-teal-100"
                      : isCurrent
                        ? "bg-teal-500 text-white ring-teal-500"
                        : "bg-slate-50 text-slate-500 ring-slate-100",
                  )}
                >
                  {done ? <CheckCircle2 size={17} /> : <Icon size={17} />}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-800">
                    <span>
                      {index + 1}. {step.title}
                    </span>
                    {isCurrent && (
                      <span className="rounded-full bg-teal-500 px-2 py-0.5 text-[10px] font-semibold text-white">
                        Next step
                      </span>
                    )}
                    {done && (
                      <span className="text-[11px] font-medium text-teal-600">
                        Done
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs leading-snug text-slate-500">
                    {step.description}
                  </p>
                </div>
                {!done && (
                  <button
                    onClick={() => goToStep(step)}
                    className="shrink-0 text-xs font-semibold text-teal-600 hover:text-teal-700 transition-colors"
                  >
                    Open
                  </button>
                )}
              </li>
            );
          })}
        </ol>

        {/* Footer */}
        <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <button
            onClick={() => void dismissTour()}
            className="text-xs font-medium text-slate-500 hover:text-slate-700 transition-colors"
          >
            Skip tour
          </button>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <p className="hidden text-[11px] text-slate-400 sm:block">
              Reopen it anytime from Settings.
            </p>
            <Button
              size="sm"
              onClick={() =>
                allDone ? void dismissTour() : goToStep(currentStep)
              }
              className="gap-2"
            >
              {allDone ? "Done" : currentStep.actionLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
