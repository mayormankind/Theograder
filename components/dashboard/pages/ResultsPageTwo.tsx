// src/components/dashboard/pages/ResultsPageTwo.tsx
"use client";

import { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Flag,
  FileText,
  MinusCircle,
  Pen,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Check,
  Sparkles,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Page, GradingResult } from "@/types";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { generateIndividualReportPDF } from "@/lib/pdf-report";

interface ResultsPageTwoProps {
  onNavigate: (page: Page, params?: Record<string, string>) => void;
}

export default function ResultsPageTwo({ onNavigate }: ResultsPageTwoProps) {
  const searchParams = useSearchParams();
  const scriptId = searchParams.get("scriptId");
  const [results, setResults] = useState<GradingResult[]>([]);
  const [resultId, setResultId] = useState<string | null>(null);
  const [resultVersion, setResultVersion] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [showOverride, setShowOverride] = useState<Record<string, boolean>>({});
  const [overrideReason, setOverrideReason] = useState<Record<string, string>>({});
  const [savingOverride, setSavingOverride] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  // UI-only acknowledgement: when an answer is flagged "Needs review"
  // or the totals disagree, the lecturer must tick this before
  // finalising. It is not stored in the database.
  const [warningsAcknowledged, setWarningsAcknowledged] = useState(false);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [editingMatric, setEditingMatric] = useState(false);
  const [matricDraft, setMatricDraft] = useState("");
  const [savingMatric, setSavingMatric] = useState(false);
  const [courseCode, setCourseCode] = useState<string | null>(null);
  const [courseName, setCourseName] = useState<string | null>(null);
  // Stored totals from the grading run (source of truth); null until loaded.
  const [storedTotal, setStoredTotal] = useState<number | null>(null);
  const [storedMax, setStoredMax] = useState<number | null>(null);
  const [activeKey, setActiveKey] = useState<string>("");
  // Mobile only: counted/not-counted summary starts collapsed so the
  // answer gets the screen height; running total stays visible.
  const [summaryOpen, setSummaryOpen] = useState(false);

  // Round to 2dp for display; avoids float artefacts like 59.999999.
  const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

  // Every question is shown, grouped by whether it counts toward the
  // total. Not-counted answers (e.g. dropped by a "best N" selection
  // rule) stay visible with the reason, so a lecturer-corrected score is
  // never hidden while its marks are (or are not) in the total.
  const countedResults = results.filter((r) => r.countedInTotal !== false);
  const notCountedResults = results.filter((r) => r.countedInTotal === false);

  // Answers the AI service flagged during segmentation. The legacy
  // suspectedMergedAnswer flag counts the same way. Defined early so
  // handleFinalize can gate on it; totals disagreement uses the same
  // 0.05 tolerance as the banner below (totals stored rounded to 1dp).
  const flaggedResults = results.filter(
    (r) => r.needsReview || r.suspectedMergedAnswer,
  );
  const countedSumForAck = countedResults.reduce((sum, r) => sum + r.score, 0);
  const acknowledgementRequired =
    flaggedResults.length > 0 ||
    (storedTotal !== null && Math.abs(storedTotal - countedSumForAck) > 0.05);

  // Turn a stored exclusion reason into plain language a lecturer can
  // act on at a glance. Lecturer notes are shown as written.
  const plainNotCountedReason = (r: GradingResult): string => {
    const reason = (r.excludedReason || "").trim();
    if (!reason) return "Not counted toward the total.";
    if (/lower score/i.test(reason)) {
      return "Not counted: only the best answers count toward the total, and this one scored lower.";
    }
    if (/after.*limit|answered after/i.test(reason)) {
      return "Not counted: the student answered more questions than required, and this one came after the limit.";
    }
    if (/^not (selected|counted)\b/i.test(reason)) {
      return `Not counted toward the total. ${reason}`;
    }
    return reason;
  };

  useEffect(() => {
    if (scriptId) {
      fetchResults(scriptId);
    } else {
      setLoading(false);
    }
  }, [scriptId]);

  useEffect(() => {
    if (results.length > 0 && !activeKey) {
      const firstResult = countedResults[0] ?? results[0];
      setActiveKey(`${firstResult.questionId}-${firstResult.partLabel}`);
    }
  }, [results, countedResults, activeKey]);

  const fetchResults = async (id: string, silent = false) => {
    try {
      if (!silent) setLoading(true);
      setError(null);
      const response = await fetch(`/api/results?scriptId=${id}`);
      if (!response.ok) {
        throw new Error("Failed to fetch results");
      }
      const data = await response.json();
      setResults(data.results || []);
      // Fresh data (including after a correction) needs a fresh
      // acknowledgement if anything is still flagged.
      setWarningsAcknowledged(false);
      setResultId(data.resultId || null);
      setResultVersion(typeof data.resultVersion === "number" ? data.resultVersion : null);
      setStudentId(data.studentId || null);
      setCourseCode(data.courseCode || null);
      setCourseName(data.courseName || null);
      setStoredTotal(
        typeof data.totalScore === "number" ? data.totalScore : null,
      );
      setStoredMax(typeof data.maxScore === "number" ? data.maxScore : null);
    } catch (err) {
      console.error("Error fetching results:", err);
      setError("Failed to load results");
    } finally {
      setLoading(false);
    }
  };

  // Individual report for THIS script, generated from the loaded
  // breakdown. (It used to open the all-results server export, which
  // 500ed and was not the individual report the label promised.)
  const handleExportIndividualPDF = async () => {
    try {
      await generateIndividualReportPDF({
        totalScore: storedTotal ?? undefined,
        maxScore: storedMax ?? undefined,
        studentId: studentId ?? undefined,
        courseCode: courseCode ?? undefined,
        courseName: courseName ?? undefined,
        questions: results.map((r) => ({
          label: r.label || `Q${r.questionNumber}${r.partLabel ? `(${r.partLabel})` : ""}`,
          score: r.score,
          maxScore: r.maxScore,
          confidence: r.confidence,
          similarityScore: r.similarityScore,
          studentAnswer: r.studentAnswer,
          countedInTotal: r.countedInTotal,
          excludedReason: r.excludedReason,
          needsReview: r.needsReview,
          reviewReason: r.reviewReason,
          overridden: r.overridden,
          originalScore: r.originalScore,
          feedback: r.feedback,
          matchedConcepts: r.matchedConcepts,
          partialConcepts: r.partialConcepts,
          missingConcepts: r.missingConcepts,
        })),
      });
    } catch (err) {
      console.error("Error generating individual PDF:", err);
      toast.error("Failed to generate PDF report");
    }
  };

  const handleFinalize = async () => {
    if (!resultId) return;

    // Overrides are applied (with a reason) via PUT /api/grading/result/[id]
    // as soon as they are confirmed, so finalizing only sends the status.
    // A typed-but-unconfirmed override must not be silently dropped.
    if (Object.keys(overrides).length > 0) {
      toast.error("Confirm or discard the pending override before finalizing");
      return;
    }
    if (acknowledgementRequired && !warningsAcknowledged) {
      toast.error(
        "Please check the flagged answers and totals, then tick the acknowledgement box before finalizing",
      );
      return;
    }

    try {
      setFinalizing(true);

      const response = await fetch(`/api/results/${resultId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "APPROVED",
          expectedVersion: resultVersion,
          acknowledgeReview: warningsAcknowledged,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to finalize results");
      }

      toast.success("Results approved successfully!");
      onNavigate("report", { resultId });
    } catch (err) {
      console.error("Error finalizing:", err);
      toast.error("Failed to finalize results");
    } finally {
      setFinalizing(false);
    }
  };

  const handleConfirmOverride = async () => {
    if (!resultId || !activePart) return;

    const rawScore = overrides[activeKey];
    const newScore =
      rawScore !== undefined ? parseFloat(rawScore) : activePart.score;
    const reason = (overrideReason[activeKey] || "").trim();

    if (!Number.isFinite(newScore)) {
      toast.error("Enter a valid score");
      return;
    }
    if (newScore < 0 || newScore > activePart.maxScore) {
      toast.error(`Score must be between 0 and ${activePart.maxScore}`);
      return;
    }
    if (!reason) {
      toast.error("A reason is required for an override");
      return;
    }

    try {
      setSavingOverride(true);
      const response = await fetch(`/api/grading/result/${resultId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          questionOverrides: [
            {
              questionId: activePart.label || `Q${activePart.questionNumber}`,
              score: newScore,
              feedback: reason,
            },
          ],
          reason,
          expectedVersion: resultVersion,
        }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || "Failed to save override");
      }

      const saved = await response.json().catch(() => ({}));

      // Clear the draft, then reload from the server: correcting a
      // not-counted question can change which answers count, so the
      // server's breakdown (not a local patch) is the truth.
      setOverrides((prev) => {
        const next = { ...prev };
        delete next[activeKey];
        return next;
      });
      setOverrideReason((prev) => {
        const next = { ...prev };
        delete next[activeKey];
        return next;
      });
      setShowOverride((prev) => ({ ...prev, [activeKey]: false }));
      if (scriptId) {
        await fetchResults(scriptId, true);
      }
      toast.success(
        typeof saved.selectionNote === "string" && saved.selectionNote
          ? saved.selectionNote
          : "Override saved",
      );
    } catch (err) {
      console.error("Error saving override:", err);
      toast.error(
        err instanceof Error ? err.message : "Failed to save override",
      );
    } finally {
      setSavingOverride(false);
    }
  };

  const handleDiscardOverride = () => {
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[activeKey];
      return next;
    });
    setOverrideReason((prev) => {
      const next = { ...prev };
      delete next[activeKey];
      return next;
    });
    setShowOverride((prev) => ({ ...prev, [activeKey]: false }));
  };

  const startEditMatric = () => {
    setMatricDraft(studentId && studentId !== "Not extracted" ? studentId : "");
    setEditingMatric(true);
  };

  const cancelEditMatric = () => {
    setEditingMatric(false);
    setMatricDraft("");
  };

  const handleSaveMatric = async () => {
    if (!scriptId) return;
    const trimmed = matricDraft.trim();
    if (!trimmed) {
      toast.error("Matric number cannot be empty");
      return;
    }

    try {
      setSavingMatric(true);
      const response = await fetch(`/api/scripts/${scriptId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: trimmed }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || "Failed to update matric number");
      }

      const data = await response.json();
      setStudentId(data.studentId || trimmed);
      setEditingMatric(false);
      if (data.duplicateMatric && data.warning) toast.warning(data.warning);
      else toast.success("Matric number updated");
      if (scriptId) await fetchResults(scriptId, true);
    } catch (err) {
      console.error("Error updating matric number:", err);
      toast.error(
        err instanceof Error ? err.message : "Failed to update matric number",
      );
    } finally {
      setSavingMatric(false);
    }
  };

  // Computations (counted-in-total questions only; non-counted answers do
  // not contribute to the running total or the max)
  const totalScore = round2(
    countedResults.reduce((sum, r) => {
      const key = `${r.questionId}-${r.partLabel}`;
      return (
        sum +
        (overrides[key] !== undefined ? parseFloat(overrides[key]) || 0 : r.score)
      );
    }, 0),
  );

  const totalMax = round2(
    countedResults.reduce((sum, r) => sum + r.maxScore, 0),
  );

  // Headline total: the stored totals from the grading run. Fall back to the
  // computed counted-only total if the API did not return stored totals.
  const headlineTotal = storedTotal !== null ? round2(storedTotal) : totalScore;
  const headlineMax = storedMax !== null ? round2(storedMax) : totalMax;

  // Reconciliation: the saved total should equal what the counted
  // answers add up to (saved scores, not pending override drafts).
  // Totals stored rounded to 1dp can differ by up to 0.05; anything
  // larger is a real disagreement and must be said out loud instead of
  // showing two totals as if they agree.
  const countedSumSaved = round2(
    countedResults.reduce((sum, r) => sum + r.score, 0),
  );
  const totalDifference =
    storedTotal !== null ? round2(storedTotal - countedSumSaved) : 0;
  const totalsDisagree =
    storedTotal !== null && Math.abs(totalDifference) > 0.05;

  const finalizeBlocked =
    finalizing || (acknowledgementRequired && !warningsAcknowledged);

  // Active question details
  const activePart = activeKey
    ? results.find((r) => `${r.questionId}-${r.partLabel}` === activeKey)
    : undefined;

  // Natural question order for the mobile sticky chips and prev/next,
  // regardless of counted/not-counted grouping in the sidebar.
  const sortedResults = [...results].sort(
    (a, b) =>
      Number(a.questionNumber) - Number(b.questionNumber) ||
      String(a.partLabel ?? "").localeCompare(String(b.partLabel ?? "")),
  );
  const activeIndex = sortedResults.findIndex(
    (r) => `${r.questionId}-${r.partLabel}` === activeKey,
  );
  const goToQuestion = (index: number) => {
    const target = sortedResults[index];
    if (target) setActiveKey(`${target.questionId}-${target.partLabel}`);
  };

  const renderQuestionRow = (result: GradingResult) => {
    const key = `${result.questionId}-${result.partLabel}`;
    const isActive = activeKey === key;
    const counted = result.countedInTotal !== false;
    const displayScore =
      overrides[key] !== undefined
        ? parseFloat(overrides[key]) || 0
        : result.score;
    return (
      <div
        key={key}
        className={cn(
          "px-4 md:px-6 py-3.5 cursor-pointer border-l-2 transition-colors select-none hover:bg-slate-100/50",
          isActive
            ? "bg-teal-50/40 border-teal-500 font-semibold"
            : "border-transparent text-slate-600",
        )}
        onClick={() => setActiveKey(key)}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono tabular-nums font-semibold text-slate-400">
              Q{result.questionNumber}
            </span>
            {result.partLabel && (
              <span className="text-sm text-slate-600">
                Part {result.partLabel}
              </span>
            )}
          </div>
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-xs font-mono tabular-nums font-semibold",
              counted
                ? "text-slate-800"
                : "text-slate-500 dark:text-slate-400",
            )}
          >
            {counted && (
              <Check size={14} className="shrink-0 text-teal-600 dark:text-teal-300" />
            )}
            {round2(displayScore)}/{result.maxScore}
          </span>
        </div>
        {(result.needsReview || result.suspectedMergedAnswer) && (
          <p className="mt-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
              <Flag size={14} className="shrink-0" />
              Needs review
            </span>
          </p>
        )}
        {result.overridden && (
          <p className="mt-1 text-xs font-semibold text-amber-700">
            Corrected by lecturer
            {typeof result.originalScore === "number" &&
              ` (was ${round2(result.originalScore)})`}
          </p>
        )}
        {!counted && (
          <p className="mt-1 text-xs leading-snug text-slate-400">
            {plainNotCountedReason(result)}
          </p>
        )}
      </div>
    );
  };

  if (!scriptId) {
    return (
      <div className="flex items-center justify-center min-h-[500px] w-full px-4">
        <div className="flex flex-col items-center justify-center max-w-md w-full gap-5 px-6 py-10 text-center bg-white rounded-2xl border border-slate-100 shadow-sm animate-in fade-in zoom-in duration-300">
          <div className="w-14 h-14 rounded-full bg-teal-50 text-teal-600 flex items-center justify-center border border-teal-100/50 shadow-inner">
            <FileText size={18} className="text-teal-600" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-base font-semibold text-slate-800 tracking-tight">No Script Selected</h3>
            <p className="text-xs text-slate-500 leading-relaxed max-w-xs mx-auto">
              Please choose a student script from the submissions panel to view its grading breakdown.
            </p>
          </div>
          <Button
            onClick={() => onNavigate("scripts")}
          >
            <ArrowLeft size={14} className="opacity-75" />
            Go to Submissions
          </Button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[500px]">
        <Loader2 className="animate-spin text-teal-600" size={36} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[500px] gap-4 bg-slate-50 border border-slate-200 rounded-xl p-8">
        <AlertTriangle className="text-amber-500" size={48} />
        <p className="text-slate-700 font-semibold">{error}</p>
        <Button
          onClick={() => window.location.reload()}
        >
          <RotateCcw size={14} />
          Retry Loading
        </Button>
      </div>
    );
  }

  if (results.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[500px] gap-4 bg-slate-50 border border-slate-200 rounded-xl p-8">
        <p className="text-slate-600 font-medium">No results to display</p>
        <Button
          onClick={() => onNavigate("scripts")}
        >
          <ChevronLeft size={14} />
          Go to Scripts
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0 h-full w-full bg-white animate-in fade-in duration-300">
      {/* Breadcrumb / Back navigation */}
      <div className="flex flex-col gap-3 px-4 py-3 border-b border-slate-200 bg-white text-sm shrink-0 md:flex-row md:items-center md:gap-2 md:px-6">
        <div className="flex items-center gap-2 whitespace-nowrap">
          <button
            onClick={() => onNavigate("scripts")}
            className="inline-flex items-center gap-1.5 font-medium text-slate-500 hover:text-slate-800 transition-colors"
          >
            <ArrowLeft size={16} className="opacity-75" />
            Scripts
          </button>
          <ChevronRight size={14} className="text-slate-300" />
          <span className="font-semibold text-slate-700">Review Script</span>
        </div>
        {studentId && studentId !== "Not extracted" && (
          <span className="font-mono tabular-nums text-xs text-slate-400 break-all">
            <span className="hidden md:inline">· </span>
            {studentId}
          </span>
        )}
        <div className="grid grid-cols-2 gap-2 md:ml-auto md:flex md:items-center">
          <button
            type="button"
            onClick={() => window.open("/api/results?export=csv", "_blank", "noopener,noreferrer")}
            title="Exports all results, not just this script"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 md:py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
          >
            Export CSV
          </button>
          <button
            type="button"
            onClick={handleExportIndividualPDF}
            title="Download the PDF report for this script"
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 md:py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition-colors"
          >
            Export PDF
          </button>
        </div>
      </div>

      {/* Master Detail Inner Body */}
      <div className="flex flex-col md:flex-row flex-1 min-h-0 overflow-y-auto md:overflow-hidden">
        {/* Sidebar Area */}
        <div className="w-full md:w-[280px] border-b md:border-b-0 md:border-r border-slate-200 bg-[#f8fafc] flex flex-col md:justify-between py-4 md:py-6 shrink-0 md:overflow-y-auto">
          <div>
            {/* Sidebar Header (Course Meta) */}
            <div className="px-4 md:px-6 pb-4 border-b border-slate-200/80 mb-4">
              {courseCode && (
                <div className="text-lg font-semibold text-slate-800 tracking-tight uppercase">
                  {courseCode}
                </div>
              )}
              {courseName && (
                <div className="text-xs text-slate-400 font-medium">
                  {courseName}
                </div>
              )}
            </div>

            {/* Student Identification Profile Card (matric only) */}
            <div className="flex flex-col gap-2 px-4 py-3 bg-white/50 border border-slate-100 rounded-xl mx-4 mb-4 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  Matric Number
                </span>
                {!editingMatric && (
                  <button
                    onClick={startEditMatric}
                    title="Edit matric number"
                    className="text-slate-400 hover:text-teal-600 transition-colors"
                  >
                    <Pen size={14} />
                  </button>
                )}
              </div>

              {editingMatric ? (
                <div className="flex flex-col gap-2">
                  <input
                    value={matricDraft}
                    onChange={(e) => setMatricDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSaveMatric();
                      if (e.key === "Escape") cancelEditMatric();
                    }}
                    placeholder="e.g. BIO/2021/047"
                    autoFocus
                    disabled={savingMatric}
                    className="h-8 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-mono tabular-nums text-slate-800 outline-none focus:border-teal-400 focus:ring-2 focus:ring-teal-100 disabled:opacity-50"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleSaveMatric}
                      disabled={savingMatric}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 transition-colors"
                    >
                      {savingMatric ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <Check size={14} />
                      )}
                      Save
                    </button>
                    <button
                      onClick={cancelEditMatric}
                      disabled={savingMatric}
                      className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-50 transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col min-w-0">
                  {studentId && studentId !== "Not extracted" ? (
                    <span className="text-sm font-semibold font-mono tabular-nums text-slate-700 truncate">
                      {studentId}
                    </span>
                  ) : (
                    <>
                      <span className="text-sm font-semibold text-slate-400 italic truncate">
                        Not extracted
                      </span>
                      <span className="text-xs text-amber-600 font-medium">
                        Click edit to add it
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Interactive Navigation List, grouped by whether each
                answer counts toward the total */}
            <div className="hidden md:flex flex-col gap-0.5">
              <p className="px-6 pt-1 pb-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                Counted in total
              </p>
              {countedResults.map(renderQuestionRow)}
              {notCountedResults.length > 0 && (
                <>
                  <p className="px-6 pt-4 pb-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                    Not counted
                  </p>
                  {notCountedResults.map(renderQuestionRow)}
                </>
              )}
            </div>
          </div>

          {/* Sidebar Running Total Box */}
          <div className="mx-4 mt-4 md:mt-0 p-4 bg-teal-50/50 border border-teal-100 rounded-xl shadow-sm select-none">
            <div className="flex justify-between items-center gap-3">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Running Total
              </span>
              <span className="text-xl font-semibold text-teal-700 dark:text-teal-300 font-mono tabular-nums">
                {totalScore}
                <span className="text-xs text-slate-400 font-semibold font-mono tabular-nums">
                  /{totalMax}
                </span>
              </span>
            </div>
            {notCountedResults.length > 0 && (
              <p className="mt-1 text-xs text-slate-400">
                Answers under &quot;Not counted&quot; are not included.
              </p>
            )}
            <button
              type="button"
              onClick={() => setSummaryOpen((open) => !open)}
              aria-expanded={summaryOpen}
              className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-700 transition-colors hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950 dark:text-teal-300 dark:hover:bg-teal-900 md:hidden"
            >
              {summaryOpen ? "Hide counted summary" : "Show counted summary"}
              {summaryOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
            {summaryOpen && (
              <div className="mt-3 rounded-lg border border-slate-200 bg-white py-1 md:hidden">
                <p className="px-4 pt-2 pb-1 text-xs font-medium text-slate-500">
                  Counted in total
                </p>
                {countedResults.map(renderQuestionRow)}
                {notCountedResults.length > 0 && (
                  <>
                    <p className="px-4 pt-3 pb-1 text-xs font-medium text-slate-500">
                      Not counted
                    </p>
                    {notCountedResults.map(renderQuestionRow)}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Mobile sticky question selector: always reachable while the
            answer scrolls underneath it. Desktop keeps the sidebar list. */}
        <div className="sticky top-0 z-20 flex gap-2 overflow-x-auto border-b border-slate-200 bg-white px-4 py-2.5 shrink-0 md:hidden">
          {sortedResults.map((result) => {
            const key = `${result.questionId}-${result.partLabel}`;
            const isActive = activeKey === key;
            const counted = result.countedInTotal !== false;
            const flagged = result.needsReview || result.suspectedMergedAnswer;
            const chipScore =
              overrides[key] !== undefined
                ? parseFloat(overrides[key]) || 0
                : result.score;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveKey(key)}
                aria-current={isActive ? "true" : undefined}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold font-mono tabular-nums transition-colors",
                  isActive
                    ? "border-teal-600 bg-teal-600 text-white"
                    : counted
                      ? "border-slate-200 bg-white text-slate-700"
                      : "border-slate-200 bg-slate-50 text-slate-400",
                )}
              >
                Q{result.questionNumber}
                {result.partLabel ? result.partLabel : ""}
                <span className={isActive ? "text-teal-50" : "text-slate-400"}>
                  {round2(chipScore)}/{result.maxScore}
                </span>
                {counted && !flagged && (
                  <Check size={12} className={isActive ? "text-white" : "text-teal-600"} />
                )}
                {flagged && (
                  <span
                    aria-label="Needs review"
                    className="h-2 w-2 rounded-full bg-amber-500"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Main Detail Content Area */}
        <div className="flex-1 flex flex-col p-4 md:p-6 md:overflow-y-auto bg-white min-w-0">
          {activePart ? (
            <div className="flex-1 flex flex-col min-w-0">
              {flaggedResults.length > 0 && (
                <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                  <p className="text-sm leading-relaxed text-amber-800">
                    <span className="font-semibold">
                      {flaggedResults.length === 1
                        ? "1 answer needs review."
                        : `${flaggedResults.length} answers need review.`}
                    </span>{" "}
                    The reading of{" "}
                    {flaggedResults
                      .map(
                        (r) =>
                          `Q${r.questionNumber}${r.partLabel ? ` (${r.partLabel})` : ""}`,
                      )
                      .join(", ")}{" "}
                    may not be right. Grading is complete, but please check
                    {flaggedResults.length === 1 ? " it" : " them"} against
                    the original script and tick the acknowledgement box
                    below before finalising. Exporting is not blocked.
                  </p>
                </div>
              )}
              {totalsDisagree && (
                <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-600" />
                  <p className="text-sm leading-relaxed text-amber-800">
                    <span className="font-semibold">Please check this total.</span>{" "}
                    The saved total is {headlineTotal}, but the counted
                    answers add up to {countedSumSaved} — a difference of{" "}
                    {round2(Math.abs(totalDifference))} marks. Exports use
                    the saved total. Correcting any score below will
                    recalculate the total from the counted answers.
                  </p>
                </div>
              )}
              {/* Active Question Header */}
              <div className="mb-6">
                <div className="flex items-center justify-between flex-wrap gap-3 mb-3 select-none">
                  <h3 className="text-lg font-semibold text-slate-800">
                    Question {activePart.questionNumber}
                    {activePart.partLabel ? `: Part ${activePart.partLabel}` : ""}
                  </h3>
                  <div className={cn("flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-full border shadow-sm", {
                    "bg-teal-50 border-teal-100 text-teal-700": activePart.confidence >= 85,
                    "bg-slate-100 border-slate-200 text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300": activePart.confidence >= 70 && activePart.confidence < 85,
                    "bg-amber-50 border-amber-100 text-amber-700": activePart.confidence >= 55 && activePart.confidence < 70,
                    "bg-red-50 border-red-100 text-red-700": activePart.confidence < 55,
                  })}>
                    <ShieldCheck size={14} />
                    {activePart.confidence}% Confident
                  </div>
                </div>
                {/* Question Text Box */}
                <p className="text-sm italic text-slate-500 leading-relaxed border-l-4 border-slate-300 pl-4 py-2 bg-slate-50 rounded-r-lg">
                  &quot;{activePart.questionText || activePart.expectedAnswer || "Describe the question requirements."}&quot;
                </p>

                {/* Counted / corrected status, in plain language */}
                <div className="mt-3 flex flex-col gap-2">
                  {activePart.countedInTotal === false ? (
                    <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-600">
                      {plainNotCountedReason(activePart)} You can still
                      correct its score below. If the new score earns a
                      place among the counted answers, it will count and
                      the lowest counted answer will drop out.
                    </p>
                  ) : (
                    <p className="text-xs font-semibold text-teal-700">
                      Counted in total
                    </p>
                  )}
                  {activePart.overridden && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                      <span className="font-semibold">Corrected by lecturer:</span>{" "}
                      {typeof activePart.originalScore === "number"
                        ? `originally ${round2(activePart.originalScore)}, now ${round2(activePart.score)}.`
                        : `now ${round2(activePart.score)}.`}
                      {activePart.feedback && (
                        <span className="block mt-0.5">
                          Reason given: {activePart.feedback}
                        </span>
                      )}
                    </p>
                  )}
                  {(activePart.needsReview ||
                    activePart.suspectedMergedAnswer) && (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                      <span className="font-semibold">Needs review:</span>{" "}
                      {activePart.reviewReason ||
                        "This answer may have been merged into another question when the script was read."}{" "}
                      Please check the original script before finalizing.
                    </p>
                  )}
                </div>
              </div>

              {/* Student Written Response Box */}
              <div className="rounded-xl border border-slate-200 p-5 mb-6 bg-white shadow-sm hover:shadow-md transition-shadow">
                <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-2">
                  <h4 className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Student&apos;s Written Answer
                  </h4>
                  <span className="rounded-full bg-slate-100 text-slate-600 border border-slate-200/50 px-3 py-0.5 text-xs font-semibold flex items-center gap-1.5 font-mono tabular-nums">
                    <RefreshCw size={14} className="text-slate-400" />
                    {activePart.similarityScore}% match
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-slate-700 whitespace-pre-wrap font-medium pl-1">
                  {activePart.studentAnswer || (
                    <span className="italic text-slate-400">
                      No answer text was found for this question. If you
                      expected an answer here, please check the original
                      script.
                    </span>
                  )}
                </p>
              </div>

              {/* Grading Breakdown Block */}
              <div className="grading-breakdown border border-slate-200 rounded-xl bg-slate-50/50 overflow-hidden shadow-sm flex-1 flex flex-col mb-6">
                {/* Breakdown Top Info Row */}
                <div className="breakdown-header flex justify-between items-center px-4 md:px-6 py-4 bg-white border-b border-slate-200">
                  <h4 className="text-sm font-semibold text-slate-800">
                    AI Concept Verification
                  </h4>
                  <div className="score-display flex items-center gap-2 select-none">
                    {activePart.needsReview || activePart.suspectedMergedAnswer ? (
                      <Flag size={16} className="shrink-0 text-amber-600 dark:text-amber-300" />
                    ) : activePart.countedInTotal !== false ? (
                      <Check size={16} className="shrink-0 text-teal-600 dark:text-teal-300" />
                    ) : null}
                    <span className="score-big text-3xl font-semibold text-teal-700 dark:text-teal-300 font-mono tabular-nums">
                      {overrides[activeKey] !== undefined
                        ? round2(parseFloat(overrides[activeKey]) || 0)
                        : round2(activePart.score)}
                    </span>
                    <span className="score-total text-sm text-slate-400 font-semibold font-mono tabular-nums">
                      /{activePart.maxScore}
                    </span>
                  </div>
                </div>

                {/* List of Concepts (similarities from the grading run) */}
                <div className="concept-matches flex-1 divide-y divide-slate-200/80 bg-white">
                  {(activePart.conceptSimilarities ?? []).map((item, idx) => {
                    const statusConfig = {
                      matched: {
                        icon: <CheckCircle2 size={16} />,
                        iconClass: "text-teal-500",
                        barClass: "bg-teal-500",
                        label: "Matched",
                        labelClass: "text-teal-600",
                        explanation:
                          "Key concept successfully matched with high semantic similarity.",
                      },
                      partial: {
                        icon: <MinusCircle size={16} />,
                        iconClass: "text-amber-500",
                        barClass: "bg-amber-500",
                        label: "Partial",
                        labelClass: "text-amber-500",
                        explanation:
                          "Mentioned concept partially matched but lacks full clarification.",
                      },
                      missing: {
                        icon: <XCircle size={16} />,
                        iconClass: "text-red-500",
                        barClass: "bg-red-400",
                        label: "Missed",
                        labelClass: "text-slate-400",
                        explanation:
                          "Concept missing or not detected in the student response text.",
                      },
                    }[item.status];
                    return (
                      <div
                        key={`${item.status}-${idx}`}
                        className="concept-item flex items-start justify-between gap-3 md:gap-4 px-4 md:px-6 py-4 transition-colors hover:bg-slate-50/30"
                      >
                        <div
                          className={`concept-status ${statusConfig.iconClass} text-base shrink-0 mt-0.5`}
                        >
                          {statusConfig.icon}
                        </div>
                        <div className="concept-detail flex-1 min-w-0">
                          <span className="concept-name block text-sm font-semibold text-slate-700 mb-1">
                            {item.concept}
                          </span>
                          <span className="concept-explanation block text-xs text-slate-400 leading-normal">
                            {statusConfig.explanation}
                          </span>
                        </div>
                        <div className="concept-sim hidden sm:flex items-center gap-3 shrink-0 select-none">
                          <div className="sim-bar w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden shrink-0">
                            <div
                              className={`sim-fill h-full ${statusConfig.barClass} rounded-full`}
                              style={{ width: `${Math.round(item.similarity * 100)}%` }}
                            ></div>
                          </div>
                          <span className="sim-value text-xs font-mono tabular-nums font-semibold text-slate-500 min-w-[28px]">
                            {item.similarity.toFixed(2)}
                          </span>
                        </div>
                        <span
                          className={`concept-points text-sm font-mono tabular-nums font-semibold ${statusConfig.labelClass} shrink-0 text-right`}
                        >
                          {statusConfig.label}
                        </span>
                      </div>
                    );
                  })}

                  {/* Empty State Concepts */}
                  {activePart.matchedConcepts.length === 0 &&
                    (!activePart.partialConcepts || activePart.partialConcepts.length === 0) &&
                    activePart.missingConcepts.length === 0 && (
                      <div className="p-8 text-center text-slate-400 italic">
                        <Sparkles size={24} className="mx-auto mb-2 text-slate-300" />
                        No key concepts configured or extracted for this question part.
                      </div>
                    )}
                </div>

                {/* Interactive Score Override & Comment boxes */}
                {showOverride[activeKey] && (
                  <div className="mx-4 md:mx-6 mt-4 p-4 rounded-xl bg-amber-50 border border-amber-200/60 flex flex-col gap-3 animate-in fade-in duration-200">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2 text-amber-800 select-none">
                        <Pen size={14} />
                        <span className="text-xs font-medium">Override Marks:</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={activePart.maxScore}
                          value={overrides[activeKey] ?? round2(activePart.score)}
                          onChange={(e) =>
                            setOverrides((prev) => ({
                              ...prev,
                              [activeKey]: e.target.value,
                            }))
                          }
                          className="h-8 w-16 text-center font-semibold text-sm bg-white border border-amber-300 rounded-lg outline-none focus:ring-2 focus:ring-amber-200 text-slate-800"
                        />
                        <span className="text-xs text-slate-400 font-semibold">/ {activePart.maxScore} marks</span>
                      </div>
                    </div>
                    {activePart.countedInTotal === false && (
                      <p className="text-xs leading-relaxed text-amber-800">
                        This answer is not counted right now. Saving a
                        correction re-checks which answers count: if this
                        score earns a place, it will count and the lowest
                        counted answer will drop out. If it does not, the
                        score is saved and stays visible under &quot;Not
                        counted&quot;.
                      </p>
                    )}
                    <input
                      type="text"
                      value={overrideReason[activeKey] ?? ""}
                      onChange={(e) =>
                        setOverrideReason((prev) => ({
                          ...prev,
                          [activeKey]: e.target.value,
                        }))
                      }
                      placeholder="Reason for override (required)"
                      disabled={savingOverride}
                      className="h-8 w-full rounded-lg border border-amber-300 bg-white px-2.5 text-sm text-slate-800 outline-none focus:ring-2 focus:ring-amber-200 disabled:opacity-50"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleConfirmOverride}
                        disabled={savingOverride}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 transition-colors"
                      >
                        {savingOverride ? (
                          <Loader2 size={14} className="animate-spin" />
                        ) : (
                          <Check size={14} />
                        )}
                        Confirm Override
                      </button>
                      <button
                        onClick={handleDiscardOverride}
                        disabled={savingOverride}
                        className="inline-flex items-center rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-50 disabled:opacity-50 transition-colors"
                      >
                        Discard
                      </button>
                    </div>
                  </div>
                )}

                {/* Grading Bottom Actions Bar (Mockup Style) */}
                <div className="flex items-center gap-2.5 px-4 md:px-6 py-4 border-t border-slate-200 bg-slate-50 select-none">
                  <button
                    onClick={handleFinalize}
                    disabled={finalizeBlocked}
                    className="flex flex-1 sm:flex-none items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-semibold text-xs text-white bg-teal-600 shadow-sm transition-colors hover:bg-teal-700 disabled:opacity-50"
                  >
                    {finalizing ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Check size={14} />
                    )}
                    Accept Score
                  </button>
                  <button
                    onClick={() =>
                      setShowOverride((prev) => ({
                        ...prev,
                        [activeKey]: !prev[activeKey],
                      }))
                    }
                    className={cn(
                      "flex flex-1 sm:flex-none items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-semibold text-xs transition-colors border border-amber-200",
                      showOverride[activeKey]
                        ? "bg-amber-100 text-amber-800"
                        : "bg-amber-50/50 text-amber-700 hover:bg-amber-50"
                    )}
                  >
                    <Pen size={14} />
                    Override
                  </button>
                </div>
              </div>

              {acknowledgementRequired && (
                <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <input
                    type="checkbox"
                    checked={warningsAcknowledged}
                    onChange={(e) =>
                      setWarningsAcknowledged(e.target.checked)
                    }
                    className="mt-0.5 h-4 w-4 shrink-0 accent-amber-600"
                  />
                  <span className="text-sm leading-relaxed text-amber-800">
                    I have checked the flagged answers and totals and want
                    to finalise.
                  </span>
                </label>
              )}

              {/* Bottom Finalize Button Box */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-t border-slate-200 pt-5 mt-auto bg-white select-none">
                <div>
                  <p className="text-sm font-semibold text-slate-800">
                    {totalsDisagree
                      ? `Saved total: ${headlineTotal}/${headlineMax} (counted answers add up to ${countedSumSaved})`
                      : `Total marks finalized: ${headlineTotal}/${headlineMax}`}
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Average verification confidence: {activePart.confidence}%
                    {Object.keys(overrides).length > 0 && (
                      <span className="ml-2 text-amber-600 font-semibold">
                        · {Object.keys(overrides).length} override(s) pending
                      </span>
                    )}
                  </p>
                </div>
                <button
                  onClick={handleFinalize}
                  disabled={finalizeBlocked}
                  className="flex w-full sm:w-auto items-center justify-center gap-2 rounded-lg bg-[#0f1f3d] hover:bg-[#162b52] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition-colors disabled:opacity-50"
                >
                  {finalizing ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <ArrowRight size={14} />
                  )}
                  {finalizing ? "Finalizing..." : "Finalize & Approve Script"}
                </button>
              </div>

              {/* Previous / next question: move through the script
                  without scrolling back to the selector. */}
              <div className="mt-4 flex items-center justify-between gap-3 select-none">
                <button
                  type="button"
                  onClick={() => goToQuestion(activeIndex - 1)}
                  disabled={activeIndex <= 0}
                  className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft size={14} />
                  Previous question
                </button>
                <span className="shrink-0 text-xs font-medium text-slate-400 font-mono tabular-nums">
                  {activeIndex + 1} of {sortedResults.length}
                </span>
                <button
                  type="button"
                  onClick={() => goToQuestion(activeIndex + 1)}
                  disabled={activeIndex >= sortedResults.length - 1}
                  className="inline-flex flex-1 sm:flex-none items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-40"
                >
                  Next question
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center text-slate-400 italic">
              Select a question from the sidebar to inspect grading details.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
