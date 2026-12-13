"use client";

import { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import {
  Download,
  CheckCircle2,
  Award,
  BarChart3,
  FileText,
  ChevronLeft,
  AlertTriangle,
  Loader2,
  Check,
} from "lucide-react";
import type { Page } from "@/types";
import { cn } from "@/lib/utils";
import {
  RadarChart,
  Radar,
  PolarGrid,
  PolarAngleAxis,
  ResponsiveContainer,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import { generateIndividualReportPDF } from "@/lib/pdf-report";
import { toast } from "sonner";

interface ReportPageProps {
  onNavigate: (page: Page, params?: Record<string, string>) => void;
}

const gradeFromPct = (pct: number) => {
  if (pct >= 70)
    return {
      grade: "A",
      color: "text-teal-700",
      bg: "bg-teal-50",
      ring: "ring-teal-200",
    };
  if (pct >= 60)
    return {
      grade: "B",
      color: "text-slate-700",
      bg: "bg-slate-50",
      ring: "ring-slate-200",
    };
  if (pct >= 50)
    return {
      grade: "C",
      color: "text-amber-700",
      bg: "bg-amber-50",
      ring: "ring-amber-200",
    };
  if (pct >= 45)
    return {
      grade: "D",
      color: "text-amber-700",
      bg: "bg-amber-50",
      ring: "ring-amber-200",
    };
  return {
    grade: "F",
    color: "text-red-700",
    bg: "bg-red-50",
    ring: "ring-red-200",
  };
};

interface ReportGradingResult {
  totalScore: number;
  maxScore: number;
  overallConfidence: number;
  gradedAt: string;
  script?: {
    studentId: string;
  };
  exam?: {
    title: string;
    courseCode: string;
    courseName: string;
  };
  questions: Array<{
    questionId: string;
    questionNumber: string;
    partLabel: string;
    studentAnswer: string;
    expectedAnswer: string;
    score: number;
    maxScore: number;
    similarityScore: number;
    confidence: number;
    matchedConcepts: string[];
    partialConcepts?: string[];
    missingConcepts: string[];
    overrideScore?: number;
    questionText?: string;
    countedInTotal?: boolean;
    excludedReason?: string | null;
    needsReview?: boolean;
    reviewReason?: string | null;
    overridden?: boolean;
    originalScore?: number | null;
    feedback?: string | null;
  }>;
}

export default function ReportPage({ onNavigate }: ReportPageProps) {
  const searchParams = useSearchParams();
  const resultId = searchParams.get("resultId");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [gradingResult, setGradingResult] = useState<ReportGradingResult | null>(null);
  const [downloading, setDownloading] = useState(false);

  const handleDownloadReport = () => {
    if (downloading || !gradingResult) return;
    setDownloading(true);
    // Defer so the spinner can paint before the synchronous PDF generation blocks the main thread
    setTimeout(async () => {
      try {
        await generateIndividualReportPDF(gradingResult);
      } catch (err) {
        console.error("Error generating report:", err);
        toast.error("Failed to generate report");
      } finally {
        setDownloading(false);
      }
    }, 50);
  };

  useEffect(() => {
    if (resultId) {
      fetchResult(resultId);
    } else {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultId]);

  const fetchResult = async (id: string) => {
    try {
      setLoading(true);
      setError(null);
      const response = await fetch(`/api/results/${id}`);
      if (!response.ok) {
        throw new Error("Failed to fetch report");
      }
      const data = await response.json();
      setGradingResult(data);
    } catch {
      console.error("Error fetching report:", error);
      setError("Failed to load report");
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="animate-spin text-slate-400" size={32} />
      </div>
    );
  }

  if (!gradingResult) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
        <p className="text-sm text-slate-500">No grading result selected</p>
        <p className="text-xs text-slate-400">
          Select a script from the Scripts page to view its report
        </p>
        <button
          onClick={() => onNavigate("scripts")}
          className="rounded-lg bg-[#0f1f3d] px-4 py-2 text-sm font-medium text-white hover:bg-[#162b52] transition-colors"
        >
          Go to Scripts
        </button>
      </div>
    );
  }

  // Calculate metrics from grading result
  const totalScore = gradingResult.totalScore || 0;
  const totalMax = gradingResult.maxScore || 100;
  const pct = Math.round((totalScore / totalMax) * 100);
  const avgConf = Math.round((gradingResult.overallConfidence || 0.8) * 100);
  const { grade, color, bg, ring } = gradeFromPct(pct);
  const radarData =
    gradingResult.questions?.map((q, i: number) => ({
      subject: q.questionId || q.questionNumber || `Q${i + 1}`,
      score: Math.round((q.score || 0) / (q.maxScore || 1) * 100),
    })) || [];

  return (
    <div className="flex flex-col gap-6 p-6">
      {/* Action Bar */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <button
          onClick={() => onNavigate("results")}
          className="flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-700 transition-colors"
        >
          <ChevronLeft size={14} /> Back to Grading
        </button>
        <div className="flex items-center gap-2">
          <button
            onClick={handleDownloadReport}
            disabled={downloading}
            className="flex items-center justify-center gap-2 rounded-lg bg-[#0f1f3d] px-4 py-2 text-xs font-medium text-white hover:bg-[#162b52] disabled:opacity-50 disabled:cursor-not-allowed transition-colors w-full sm:w-auto"
          >
            {downloading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Download size={14} />
            )}
            <span>{downloading ? "Generating…" : "Download Report (PDF)"}</span>
          </button>
        </div>
      </div>

      {/* Report Card */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        {/* Header Banner */}
        <div className="border-b border-slate-100 bg-[#0f1f3d] px-5 sm:px-8 py-6">
          <div className="flex flex-col sm:flex-row items-center sm:items-start justify-between gap-6 text-center sm:text-left">
            <div className="w-full sm:w-auto">
              <p className="text-xs font-medium text-white/40 mb-1">
                TheoGrader — Grading Report
              </p>
              <h2 className="text-lg sm:text-xl font-semibold text-white mb-0.5">
                {gradingResult.exam?.title || "Examination"}
              </h2>
              <p className="text-xs sm:text-sm text-white/60">
                {gradingResult.exam?.courseCode} ·{" "}
                {gradingResult.exam?.courseName}
              </p>
            </div>
            <div
              className={cn(
                "flex flex-col items-center justify-center rounded-xl px-6 py-4 ring-1",
                bg,
                ring,
              )}
            >
              <p className={cn("text-4xl sm:text-4xl font-semibold", color)}>
                {grade}
              </p>
              <p
                className={cn(
                  "text-xs font-semibold font-mono tabular-nums",
                  color,
                )}
              >
                {pct}%
              </p>
            </div>
          </div>
        </div>

        {/* Student Info */}
        <div className="grid grid-cols-1 xs:grid-cols-2 gap-4 sm:grid-cols-3 border-b border-slate-100 px-5 sm:px-8 py-5">
          {[
            {
              label: "Matric Number",
              value: gradingResult.script?.studentId || "N/A",
            },
            {
              label: "Date Graded",
              value: gradingResult.gradedAt
                ? new Date(gradingResult.gradedAt).toLocaleDateString()
                : "N/A",
            },
            { label: "Graded By", value: "TheoGrader" },
          ].map((item) => (
            <div key={item.label} className="text-center xs:text-left">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                {item.label}
              </p>
              <p className={cn("text-sm font-semibold text-slate-800 mt-0.5 truncate", item.label !== "Graded By" && "font-mono tabular-nums")}>
                {item.value}
              </p>
            </div>
          ))}
        </div>

        {/* Score Summary */}
        <div className="grid grid-cols-1 xs:grid-cols-2 gap-3 sm:grid-cols-4 border-b border-slate-100 px-5 sm:px-8 py-5 bg-slate-50/50">
          {[
            {
              label: "Total Score",
              value: `${totalScore}/${totalMax}`,
              icon: Award,
              color: "text-teal-600",
              bg: "bg-teal-50",
            },
            {
              label: "Percentage",
              value: `${pct}%`,
              icon: BarChart3,
              color: "text-slate-600",
              bg: "bg-slate-50",
            },
            {
              label: "Avg. Confidence",
              value: `${avgConf}%`,
              icon: CheckCircle2,
              color: "text-slate-600",
              bg: "bg-slate-50",
            },
            {
              label: "Questions",
              value: `${gradingResult.questions?.length || 0}`,
              icon: FileText,
              color: "text-slate-600",
              bg: "bg-slate-100",
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3"
              >
                <div
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                    item.bg,
                  )}
                >
                  <Icon size={16} className={item.color} />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-slate-400 font-medium truncate">
                    {item.label}
                  </p>
                  <p className="text-sm font-semibold font-mono tabular-nums text-slate-800">
                    {item.value}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Per-Question Breakdown + Radar */}
        <div className="grid grid-cols-1 gap-0 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-100">
          {/* Table */}
          <div className="md:col-span-2 px-8 py-5">
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-4">
              Per-Question Breakdown
            </p>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100">
                  <th className="pb-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                    Part
                  </th>
                  <th className="pb-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                    Score
                  </th>
                  <th className="pb-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400 hidden sm:table-cell">
                    Similarity
                  </th>
                  <th className="pb-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400 hidden sm:table-cell">
                    Confidence
                  </th>
                  <th className="pb-2 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {(gradingResult.questions || []).map((q, i: number) => {
                  const pct = Math.round((q.score || 0) / (q.maxScore || 1) * 100);
                  const hasMissing =
                    q.missingConcepts && q.missingConcepts.length > 0;
                  return (
                    <tr
                      key={i}
                      className="hover:bg-slate-50/50 transition-colors"
                    >
                      <td className="py-3">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-xs font-semibold text-white">
                            {q.questionNumber || `Q${i + 1}`}
                          </span>
                        </div>
                      </td>
                      <td className="py-3">
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 text-sm font-semibold font-mono tabular-nums text-slate-800">
                            {q.countedInTotal !== false && (
                              <Check size={14} className="shrink-0 text-teal-600 dark:text-teal-300" />
                            )}
                            {q.score}/{q.maxScore}
                          </span>
                          <div className="h-1.5 w-16 rounded-full bg-slate-100 hidden sm:block">
                            <div
                              className={cn(
                                "h-1.5 rounded-full",
                                pct >= 80
                                  ? "bg-teal-500"
                                  : pct >= 60
                                    ? "bg-slate-400"
                                    : pct >= 40
                                      ? "bg-amber-400"
                                      : "bg-red-400",
                              )}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-3 hidden sm:table-cell">
                        <span className="text-sm font-mono tabular-nums text-slate-600">
                          {q.similarityScore || "—"}
                        </span>
                      </td>
                      <td className="py-3 hidden sm:table-cell">
                        <span
                          className={cn(
                            "text-xs font-semibold font-mono tabular-nums",
                            (q.confidence || 0) >= 85
                              ? "text-teal-600"
                              : (q.confidence || 0) >= 70
                                ? "text-slate-600"
                                : "text-amber-600",
                          )}
                        >
                          {q.confidence || 0}%
                        </span>
                      </td>
                      <td className="py-3">
                        {hasMissing ? (
                          <div className="flex items-center gap-1 text-amber-600">
                            <AlertTriangle size={14} />
                            <span className="text-xs font-medium">
                              {q.missingConcepts.length} missing
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1 text-teal-600">
                            <CheckCircle2 size={14} />
                            <span className="text-xs font-medium">
                              Complete
                            </span>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                }) || []}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200">
                  <td className="pt-3 text-xs font-semibold text-slate-700">
                    Total
                  </td>
                  <td className="pt-3 text-sm font-semibold font-mono tabular-nums text-slate-900">
                    {totalScore}/{totalMax}
                  </td>
                  <td className="pt-3 hidden sm:table-cell text-sm text-slate-600">
                    —
                  </td>
                  <td className="pt-3 hidden sm:table-cell text-sm font-semibold font-mono tabular-nums text-slate-700">
                    {avgConf}%
                  </td>
                  <td className="pt-3" />
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Radar / Bar Chart */}
          <div className="px-8 py-5 flex flex-col justify-between">
            <div className="mb-4">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Performance Profile
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Score percentage per question part
              </p>
            </div>
            <div className="flex-1 flex items-center justify-center min-h-[220px]">
              {radarData.length >= 3 ? (
                <ResponsiveContainer width="100%" height={220}>
                  <RadarChart data={radarData}>
                    <PolarGrid stroke="#e2e8f0" />
                    <PolarAngleAxis
                      dataKey="subject"
                      tick={{ fontSize: 11, fill: "#94a3b8" }}
                    />
                    <Radar
                      name="Score"
                      dataKey="score"
                      stroke="#14b8a6"
                      fill="#14b8a6"
                      fillOpacity={0.15}
                      strokeWidth={2}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: 8,
                        border: "1px solid #e2e8f0",
                        fontSize: 12,
                      }}
                      formatter={(v) => [`${v}%`, "Score"]}
                    />
                  </RadarChart>
                </ResponsiveContainer>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={radarData} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
                    <XAxis
                      dataKey="subject"
                      tick={{ fontSize: 11, fill: "#94a3b8" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fontSize: 11, fill: "#94a3b8" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: 8,
                        border: "1px solid #e2e8f0",
                        fontSize: 12,
                      }}
                      formatter={(v) => [`${v}%`, "Score"]}
                    />
                    <Bar dataKey="score" fill="#14b8a6" radius={[4, 4, 0, 0]} maxBarSize={45} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-slate-100 bg-slate-50/50 px-8 py-4">
          <p className="text-xs text-slate-400">
            This report was generated by TheoGrader using OCR text extraction
            and Sentence-BERT semantic similarity analysis. Confidence scores
            below 70% are flagged for mandatory manual review. All overrides are
            logged.
          </p>
        </div>
      </div>
    </div>
  );
}
