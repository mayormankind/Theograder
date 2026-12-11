"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { driver } from "driver.js";
import type { DriveStep, Driver } from "driver.js";
import "driver.js/dist/driver.css";
import type { Page } from "@/types";
import {
  SHOW_TOUR_EVENT,
  hasTourExportDone,
  markTourExportDone,
} from "@/lib/onboarding";

// First-time onboarding tour for the dashboard, as an interactive
// spotlight tour built on driver.js (MIT, ~5kb, no dependencies).
//
// What the lecturer sees: the rest of the screen dims, one real button or
// panel is lit up at a time, and a small tooltip sits next to it with
// Next, Back, Skip (the X), progress ("Step 2 of 5") and Done. Arrow keys
// move between steps and Escape closes the tour, like a joyride-style tour.
//
// The tour crosses dashboard pages (dashboard -> rubrics -> upload ->
// scripts -> results). driver.js has no router integration, so this uses
// its documented resumable pattern: when Next/Back would cross to another
// page, the tour saves the target step, destroys the driver, navigates,
// and resumes with drive(targetIndex) once the new page has loaded.
// waitForElement (8s per step) absorbs the render/fetch delay on the new
// page. If a step's element never appears (for example no script has been
// graded yet, so there is no Review button), driver.js centres that step's
// popover instead of skipping it, and the tooltip still explains what to
// do — the tour never silently drops a step.
//
// Dismissed state is stored per user in the database
// (User.onboardingDismissed, via /api/settings/onboarding), so the tour
// auto-opens once and never pops up again for a returning user on any
// device. Closing it in any way (X, Escape, clicking the dimmed page,
// Done) saves dismissed=true. Reopen it any time from Settings or the
// dashboard, which clears the flag and dispatches SHOW_TOUR_EVENT.
//
// Progress is real, not faked, read from the existing dashboard stats,
// rubrics and scripts endpoints:
// - Create an exam: at least one exam exists
// - Add a rubric: at least one rubric exists
// - Upload scripts: at least one script has been graded (a script must be
//   uploaded before it can be graded, so this is the closest available signal)
// - Review results: at least one graded result is no longer pending review
// - Export: see the note on TOUR_EXPORT_DONE_KEY in lib/onboarding.ts —
//   no export event is recorded anywhere server-side, so the tour marks
//   Export done in this browser when the user finishes the Export step.
//   It never claims an export was verified server-side.
// Steps that are already done are still shown, labelled "Already done",
// and the tour always starts at step 1 so the first login is predictable.
//
// Interaction: steps 1-4 highlight their element look-but-don't-touch
// (disableActiveInteraction), so clicking e.g. "New Exam" mid-tour cannot
// navigate away and strand the tour. The Export step leaves its button
// clickable, so the lecturer can press the real Export CSV button while
// it is highlighted, then press Done.

type StepId = "exam" | "rubric" | "upload" | "review" | "export";

type Progress = Record<StepId, boolean>;

const EMPTY_PROGRESS: Progress = {
  exam: false,
  rubric: false,
  upload: false,
  review: false,
  export: false,
};

interface TourStepDef {
  id: StepId;
  page: Page;
  params?: Record<string, string>;
  element: string;
  title: string;
  description: string;
  disableInteraction: boolean;
}

function pagePath(page: Page): string {
  return page === "dashboard" ? "/dashboard" : `/dashboard/${page}`;
}

function buildSteps(
  progress: Progress,
  firstScriptId: string | null,
  hasGradedScript: boolean,
): TourStepDef[] {
  const doneSuffix = (done: boolean) => (done ? " Already done." : "");
  return [
    {
      id: "exam",
      page: "dashboard",
      element: '[data-tour="create-exam"]',
      title: "Create an exam",
      description: `Start here. This button opens a new exam, where you add the course, the questions and the total marks.${doneSuffix(progress.exam)}`,
      disableInteraction: true,
    },
    {
      id: "rubric",
      page: "rubrics",
      element: '[data-tour="create-rubric"]',
      title: "Add a rubric",
      description: `This is the marking scheme. Add it here so the AI knows how each question should be marked.${doneSuffix(progress.rubric)}`,
      disableInteraction: true,
    },
    {
      id: "upload",
      page: "upload",
      element: '[data-tour="upload-dropzone"]',
      title: "Upload scripts",
      description: `Drop the scanned answer scripts here, or click to choose them from your computer.${doneSuffix(progress.upload)}`,
      disableInteraction: true,
    },
    {
      id: "review",
      page: "scripts",
      element: '[data-tour="review-script"]',
      title: "Review results",
      description: hasGradedScript
        ? `When a script has been graded, press Review here to open it and check each score before you approve it.${doneSuffix(progress.review)}`
        : `Once a script has been graded, a Review button appears here for each script. Open it to check each score before you approve it.${doneSuffix(progress.review)}`,
      disableInteraction: true,
    },
    {
      id: "export",
      page: "results",
      params: firstScriptId ? { scriptId: firstScriptId } : undefined,
      // ResultsPageTwo is not touched by this tour, so there is no
      // data-tour attribute on its export buttons. This stable selector
      // matches the Export CSV button by its existing title attribute
      // (the first of the two export buttons).
      element: 'button[title="Exports all results, not just this script"]',
      title: "Export results",
      description: firstScriptId
        ? `When you are happy with the scores, press Export CSV here to download all the results as a spreadsheet. Pressing Done finishes the tour.${doneSuffix(progress.export)}`
        : `Once a script has been graded, open it and press Export CSV at the top to download all the results as a spreadsheet. There is nothing to export yet, so press Done to finish the tour.${doneSuffix(progress.export)}`,
      // Leave the real Export CSV button clickable while highlighted.
      disableInteraction: false,
    },
  ];
}

interface TourData {
  progress: Progress;
  firstScriptId: string | null;
  hasGradedScript: boolean;
}

async function fetchTourData(): Promise<TourData> {
  const result: TourData = {
    progress: { ...EMPTY_PROGRESS },
    firstScriptId: null,
    hasGradedScript: false,
  };

  try {
    const [statsRes, rubricsRes, scriptsRes] = await Promise.allSettled([
      fetch("/api/dashboard/stats"),
      fetch("/api/rubrics?limit=1"),
      fetch("/api/upload?limit=15"),
    ]);

    if (statsRes.status === "fulfilled" && statsRes.value.ok) {
      const stats = await statsRes.value.json();
      const overview = stats?.overview ?? {};
      const totalExams = overview.totalExams ?? 0;
      const totalGraded = overview.totalScriptsGraded ?? 0;
      const pendingReview = overview.pendingReview ?? 0;
      result.progress.exam = totalExams > 0;
      result.progress.upload = totalGraded > 0;
      result.progress.review = totalGraded > 0 && pendingReview < totalGraded;
    }

    if (rubricsRes.status === "fulfilled" && rubricsRes.value.ok) {
      const data = await rubricsRes.value.json();
      result.progress.rubric = (data?.pagination?.total ?? 0) > 0;
    }

    if (scriptsRes.status === "fulfilled" && scriptsRes.value.ok) {
      const data = await scriptsRes.value.json();
      const scripts: Array<{ id: string; status?: string }> =
        data?.scripts ?? [];
      const graded = scripts.find(
        (s) => s.status === "GRADED" || s.status === "PENDING_REVIEW",
      );
      const first = graded ?? scripts[0];
      if (first) {
        result.firstScriptId = first.id;
        result.hasGradedScript = Boolean(graded);
      }
    }
  } catch (error) {
    // Progress is a nice-to-have: if it fails, show every step as not
    // done yet rather than hiding the tour.
    console.error("Error fetching onboarding progress:", error);
  }

  result.progress.export = hasTourExportDone();
  return result;
}

interface OnboardingTourProps {
  onNavigate: (page: Page, params?: Record<string, string>) => void;
}

export default function OnboardingTour({ onNavigate }: OnboardingTourProps) {
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const onNavigateRef = useRef(onNavigate);
  onNavigateRef.current = onNavigate;

  const driverRef = useRef<Driver | null>(null);
  const stepsRef = useRef<TourStepDef[] | null>(null);
  const pendingIndexRef = useRef<number | null>(null);
  const navigatingRef = useRef(false);
  const suppressDismissRef = useRef(false);
  const tourActiveRef = useRef(false);
  const dismissedSavedRef = useRef(false);

  // Saving dismissed=true is idempotent per tour run: closing via X,
  // Escape, overlay click and Done can all reach it, and only the first
  // save needs to run.
  const saveDismissed = useCallback(async () => {
    if (dismissedSavedRef.current) return;
    dismissedSavedRef.current = true;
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

  const destroyDriver = useCallback((suppressDismiss: boolean) => {
    if (!driverRef.current) return;
    suppressDismissRef.current = suppressDismiss;
    driverRef.current.destroy();
    driverRef.current = null;
  }, []);

  // Move to another step. If it lives on a different page, save the step,
  // destroy the driver (its onDestroyed hook sees navigatingRef and does
  // not save dismissed), navigate, and let the pathname effect resume it.
  const goToStep = useCallback(
    (driverObj: Driver, steps: TourStepDef[], targetIndex: number) => {
      const target = steps[targetIndex];
      if (!target) return;
      const targetPath = pagePath(target.page);
      const onTargetPage =
        pathnameRef.current === targetPath &&
        (!target.params?.scriptId ||
          window.location.search.includes(
            `scriptId=${target.params.scriptId}`,
          ));
      if (onTargetPage) {
        if (targetIndex > (driverObj.getActiveIndex() ?? 0)) {
          driverObj.moveNext();
        } else {
          driverObj.movePrevious();
        }
        return;
      }
      pendingIndexRef.current = targetIndex;
      navigatingRef.current = true;
      tourActiveRef.current = true;
      destroyDriver(false);
      onNavigateRef.current(target.page, target.params);
    },
    [destroyDriver],
  );

  const buildDriver = useCallback(
    (steps: TourStepDef[]): Driver => {
      // Declared first so the hooks below can close over it; driver()
      // only calls them after the instance exists.
      let driverObj: Driver;
      driverObj = driver({
        showProgress: true,
        progressText: "Step {{current}} of {{total}}",
        nextBtnText: "Next",
        prevBtnText: "Back",
        doneBtnText: "Done",
        allowClose: true,
        allowKeyboardControl: true,
        overlayClickBehavior: "close",
        smoothScroll: true,
        stagePadding: 8,
        stageRadius: 10,
        overlayOpacity: 0.6,
        popoverClass: "theograder-tour-popover",
        steps: steps.map(
          (step): DriveStep => ({
            element: step.element,
            // Wait for the target to render after a page change (the
            // page fetches its data first). If it never appears, the
            // popover is centred instead of skipping the step.
            waitForElement: 8000,
            disableActiveInteraction: step.disableInteraction,
            popover: {
              title: step.title,
              description: step.description,
              side: "bottom",
            },
          }),
        ),
        // Overriding these hooks disables driver.js's default navigation,
        // so each one must move (or destroy and resume) explicitly.
        onNextClick: () => {
          const idx = driverObj.getActiveIndex();
          if (idx === undefined) return;
          if (driverObj.isLastStep()) {
            driverObj.moveNext();
            return;
          }
          goToStep(driverObj, steps, idx + 1);
        },
        onPrevClick: () => {
          const idx = driverObj.getActiveIndex();
          if (idx === undefined || idx === 0) return;
          goToStep(driverObj, steps, idx - 1);
        },
        onCloseClick: () => {
          void saveDismissed();
          destroyDriver(false);
        },
        onDoneClick: () => {
          // Done only appears on the last step (Export). Finishing the
          // Export step marks it done in this browser's tour state; see
          // lib/onboarding.ts for why there is no server-side record.
          markTourExportDone();
          void saveDismissed();
          destroyDriver(false);
        },
        onDestroyed: () => {
          driverRef.current = null;
          if (suppressDismissRef.current) {
            suppressDismissRef.current = false;
            return;
          }
          if (navigatingRef.current) {
            navigatingRef.current = false;
            return;
          }
          // Closed by the user (X, Escape, overlay click) or finished:
          // never show it again unless reopened from Settings/dashboard.
          tourActiveRef.current = false;
          void saveDismissed();
        },
      });
      return driverObj;
    },
    [destroyDriver, goToStep, saveDismissed],
  );

  const driveAt = useCallback(
    (index: number, steps: TourStepDef[]) => {
      destroyDriver(true);
      const driverObj = buildDriver(steps);
      driverRef.current = driverObj;
      tourActiveRef.current = true;
      driverObj.drive(index);
    },
    [buildDriver, destroyDriver],
  );

  const startTourAt = useCallback(
    (index: number, steps: TourStepDef[]) => {
      const target = steps[index];
      if (!target) return;
      const targetPath = pagePath(target.page);
      const onTargetPage =
        pathnameRef.current === targetPath &&
        (!target.params?.scriptId ||
          window.location.search.includes(
            `scriptId=${target.params.scriptId}`,
          ));
      if (onTargetPage) {
        driveAt(index, steps);
        return;
      }
      pendingIndexRef.current = index;
      navigatingRef.current = true;
      tourActiveRef.current = true;
      onNavigateRef.current(target.page, target.params);
    },
    [driveAt],
  );

  const openTour = useCallback(async () => {
    if (tourActiveRef.current) return;
    dismissedSavedRef.current = false;
    const data = await fetchTourData();
    const steps = buildSteps(
      data.progress,
      data.firstScriptId,
      data.hasGradedScript,
    );
    stepsRef.current = steps;
    tourActiveRef.current = true;
    // Always start at step 1: the first login is predictable, and steps
    // already done are labelled "Already done" in their tooltips.
    startTourAt(0, steps);
  }, [startTourAt]);

  // Resume a cross-page step after navigation. The dashboard layout (and
  // this component) stays mounted across child-page changes, so the refs
  // above survive the route change.
  useEffect(() => {
    pathnameRef.current = pathname;
    if (pendingIndexRef.current === null || !tourActiveRef.current) return;
    const idx = pendingIndexRef.current;
    pendingIndexRef.current = null;
    const steps = stepsRef.current;
    if (steps) driveAt(idx, steps);
  }, [pathname, driveAt]);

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
          void openTour();
        }
      } catch (error) {
        console.error("Error checking onboarding state:", error);
      }
    };

    void checkShouldShow();

    const handleShowTour = () => {
      if (!cancelled) void openTour();
    };
    window.addEventListener(SHOW_TOUR_EVENT, handleShowTour);

    return () => {
      cancelled = true;
      window.removeEventListener(SHOW_TOUR_EVENT, handleShowTour);
      destroyDriver(true);
      tourActiveRef.current = false;
    };
  }, [openTour, destroyDriver]);

  // driver.js renders its own overlay and popover outside React, so this
  // component renders nothing itself.
  return null;
}
