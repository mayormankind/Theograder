"use client";

import React, { useState, useEffect } from "react";

import {
  Check,
  CheckCircle2,
  Flag,
  Upload,
  Plus,
  Activity,
  BookOpen,
  Compass,
  ClipboardList,
  PenLine,
  Settings,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
} from "recharts";
import type { Page } from "@/types";
import { showTourAgain } from "@/lib/onboarding";
import {
  activityTimeLabel,
  describeActivity,
  groupActivity,
} from "@/lib/utils/activity-sentences";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useTheme } from "@/components/providers/ThemeProvider";

// No shared query provider exists in this repo (no lib/providers/
// QueryClientProvider), so dashboard stats use a small module-level
// in-memory cache with a short TTL instead of refetching on every mount.
const STATS_CACHE_TTL_MS = 60_000;
let statsCache: { data: DashboardStats; fetchedAt: number } | null = null;

interface DashboardPageProps {
  onNavigate: (page: Page, params?: Record<string, string>) => void;
}

interface DashboardStats {
  overview: {
    totalExams: number;
    totalScriptsGraded: number;
    pendingReview: number;
    nextReviewScriptId: string | null;
    avgConfidence: number;
  };
  recentActivity: Array<{
    id: string;
    action: string;
    createdAt: string;
    scriptId: string | null;
    examId: string | null;
    examTitle: string | null;
    scriptLabel: string | null;
    count: number | null;
    totalScore: number | null;
    maxScore: number | null;
    resultStatus: string | null;
    previousScore: number | null;
    newScore: number | null;
    oldMatric: string | null;
    newMatric: string | null;
  }>;
  gradingTrends: Array<{
    date: string;
    count: number;
    avgConfidence: number;
  }>;
  examStatusCounts: Record<string, number>;
  scoreDistribution: Array<{
    examId: string;
    examTitle: string;
    avgScore: number;
    maxScore: number;
    percentage: number;
  }>;
}

export default function DashboardPage({ onNavigate }: DashboardPageProps) {
  const { theme } = useTheme();
  const chartGrid = theme === "dark" ? "#2a4256" : "#f1f5f9";
  const chartTick = theme === "dark" ? "#9db2c0" : "#94a3b8";
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchDashboardStats();
  }, []);

  const fetchDashboardStats = async (forceRefresh = false) => {
    // Serve a fresh-enough cached copy instead of refetching on every mount.
    if (!forceRefresh && statsCache && Date.now() - statsCache.fetchedAt < STATS_CACHE_TTL_MS) {
      setStats(statsCache.data);
      setLoading(false);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const statsResponse = await fetch("/api/dashboard/stats");

      if (!statsResponse.ok) {
        throw new Error("Failed to fetch dashboard stats");
      }

      const statsData = await statsResponse.json();
      statsCache = { data: statsData, fetchedAt: Date.now() };
      setStats(statsData);
    } catch (err) {
      console.error("Error fetching dashboard data:", err);
      setError(err instanceof Error ? err.message : "Failed to load dashboard");
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col gap-4 p-4 md:p-6" aria-label="Loading dashboard">
        {/* Marking desk header skeleton */}
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4">
          <Skeleton className="h-5 w-56" />
          <Skeleton className="mt-2 h-4 w-80 max-w-full" />
        </div>
        {/* Stat cards skeleton */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <Skeleton className="h-7 w-20" />
              <Skeleton className="h-4 w-28" />
            </div>
          ))}
        </div>
        {/* Charts skeleton */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="mt-4 h-[180px] w-full" />
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="mt-4 h-[180px] w-full" />
          </div>
        </div>
        {/* Recent activity skeleton */}
        <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-4">
            <Skeleton className="h-4 w-32" />
          </div>
          <div className="divide-y divide-slate-100 dark:divide-[#213a4d] px-5 py-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="flex items-center gap-3 py-3.5">
                <Skeleton className="h-4 w-4 rounded" />
                <div className="flex-1">
                  <Skeleton className="h-4 w-64 max-w-full" />
                  <Skeleton className="mt-1.5 h-3 w-24" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px] gap-4">
        <p className="text-slate-600">Failed to load dashboard data</p>
        <Button onClick={() => fetchDashboardStats(true)}>Retry</Button>
      </div>
    );
  }

  if (!stats) return null;

  // Logins are filtered out of Recent Activity so grading/upload/review
  // events stay visible (the stats API also excludes them server-side).
  // Repeated grading runs on the same script collapse into one honest
  // grouped row; five distinct rows still show.
  const visibleActivity = groupActivity(
    stats.recentActivity.filter((item) => item.action !== "USER_LOGIN"),
  ).slice(0, 5);

  const pendingReview = stats.overview.pendingReview;
  const statCards = [
    { label: "Total exams", value: stats.overview.totalExams.toString(), warning: false },
    { label: "Scripts graded", value: stats.overview.totalScriptsGraded.toString(), warning: false },
    { label: "Pending reviews", value: pendingReview.toString(), warning: pendingReview > 0 },
    {
      label: "Avg. confidence score",
      value: `${(stats.overview.avgConfidence * 100).toFixed(1)}%`,
      warning: false,
    },
  ];

  // One icon per kind of event, coloured by meaning only: teal when
  // something finished, amber when it waits on the lecturer, slate for
  // plain records. The sentence itself comes from describeActivity.
  const activityIcons: Record<
    string,
    React.ComponentType<{ size?: number; className?: string }>
  > = {
    UPLOAD: Upload,
    SCRIPT_UPLOADED: Upload,
    GRADING_COMPLETED: CheckCircle2,
    GRADING_STARTED: Activity,
    EXAM_CREATED: BookOpen,
    EXAM_UPDATED: BookOpen,
    EXAM_DELETED: BookOpen,
    RUBRIC_CREATED: ClipboardList,
    RUBRIC_EXTRACTED: ClipboardList,
    RESULT_OVERRIDDEN: PenLine,
    REVIEWED: CheckCircle2,
    UPDATE: PenLine,
    SETTINGS_UPDATED: Settings,
  };

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      {/* Marking desk header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between rounded-xl border border-slate-200 bg-white px-5 py-4 gap-4">
        <div className="text-center sm:text-left">
          <h2 className="text-[15px] md:text-base font-semibold text-slate-800">
            Marking desk
          </h2>
          <p className="text-xs md:text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            <span className="font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-300">
              {pendingReview}
            </span>{" "}
            {pendingReview === 1 ? "script" : "scripts"} in the review queue
            {" · "}
            <span className="font-mono tabular-nums">{stats.overview.totalExams}</span>{" "}
            {stats.overview.totalExams === 1 ? "exam" : "exams"}
            {" · "}
            <span className="font-mono tabular-nums">
              {stats.overview.totalScriptsGraded}
            </span>{" "}
            graded.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void showTourAgain()}
            className="flex flex-1 sm:flex-none items-center gap-2"
          >
            <Compass size={14} />
            Getting started
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onNavigate("upload")}
            className="flex flex-1 sm:flex-none items-center gap-2"
          >
            <Upload size={14} />
            Upload
          </Button>
          <Button
            size="sm"
            data-tour="create-exam"
            onClick={() => onNavigate("exams")}
            className="flex flex-1 sm:flex-none items-center gap-2 bg-[#0f766e] text-white hover:bg-[#115e59] dark:bg-teal-700 dark:text-white dark:hover:bg-teal-600"
          >
            <Plus size={14} />
            New Exam
          </Button>
        </div>
      </div>

      {/* Review queue leads: flagged / needs-review / pending scripts
          are the work waiting on the lecturer. The stats API exposes
          this as a single pendingReview count, so no separate flagged
          count is invented here. */}
      <section
        aria-label="Review queue"
        className={cn(
          "flex flex-col gap-3 rounded-xl border bg-white px-5 py-4 shadow-sm sm:flex-row sm:items-center sm:justify-between",
          pendingReview > 0
            ? "border-amber-200 dark:border-amber-800"
            : "border-slate-200",
        )}
      >
        <div className="flex items-start gap-3">
          {pendingReview > 0 ? (
            <Flag size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-300" />
          ) : (
            <Check size={16} className="mt-0.5 shrink-0 text-teal-600 dark:text-teal-300" />
          )}
          <div>
            <h3 className="text-sm font-semibold text-slate-800">
              Review queue
              <span className="ml-2 font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {pendingReview}
              </span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {pendingReview > 0
                ? `${pendingReview} ${pendingReview === 1 ? "script is" : "scripts are"} flagged as needing review and waiting on your check before the marks are final.`
                : "Nothing is flagged or pending review right now. New scripts that need a second look will land here."}
            </p>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            pendingReview > 0 && stats.overview.nextReviewScriptId
              ? onNavigate("results", {
                  scriptId: stats.overview.nextReviewScriptId,
                })
              : onNavigate("scripts")
          }
          className="shrink-0"
        >
          {pendingReview > 0 ? "Review next script" : "View scripts"}
        </Button>
      </section>

      {/* Stat Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map((card) => (
          <div
            key={card.label}
            className="flex flex-col gap-1 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
          >
            <p
              className={cn(
                "tabular-nums text-2xl font-semibold tracking-tight",
                card.warning
                  ? "text-amber-700 dark:text-amber-300"
                  : "text-slate-800",
              )}
            >
              {card.value}
            </p>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {card.label}
            </p>
          </div>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Area Chart */}
        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-sm font-semibold text-slate-800">
                Grading Trends
              </p>
              <p className="text-xs text-slate-400 mt-0.5">
                Scripts graded — past 7 days
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-teal-600 dark:bg-teal-300" />
                <p className="text-slate-600">Graded</p>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-slate-300 dark:bg-slate-300" />
                <p className="text-slate-600">Confidence</p>
              </span>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={180}>
            <AreaChart
              data={stats.gradingTrends}
              margin={{ top: 5, right: 10, left: -20, bottom: 0 }}
            >
              <defs>
                <linearGradient id="graded" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={theme === "dark" ? "#45c4b0" : "#0f766e"} stopOpacity={0.15} />
                  <stop offset="95%" stopColor={theme === "dark" ? "#45c4b0" : "#0f766e"} stopOpacity={0} />
                </linearGradient>
                <linearGradient id="confidence" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={theme === "dark" ? "#7d99a8" : "#cbd5e1"} stopOpacity={0.25} />
                  <stop offset="95%" stopColor={theme === "dark" ? "#7d99a8" : "#cbd5e1"} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} />
              <XAxis
                dataKey="date"
                tick={{ fontSize: 11, fill: chartTick }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: chartTick }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: 8,
                  border: theme === "dark" ? "1px solid #2a4256" : "1px solid #e2e8f0",
                  backgroundColor: theme === "dark" ? "#162a3a" : "#ffffff",
                  color: theme === "dark" ? "#e8f0f2" : "#111118",
                  fontSize: 12,
                  boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                }}
              />
              <Area
                type="monotone"
                dataKey="count"
                stroke={theme === "dark" ? "#45c4b0" : "#0f766e"}
                strokeWidth={2}
                fill="url(#graded)"
              />
              <Area
                type="monotone"
                dataKey="avgConfidence"
                stroke={theme === "dark" ? "#7d99a8" : "#cbd5e1"}
                strokeWidth={2}
                fill="url(#confidence)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* Bar Chart — Score Distribution */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4">
            <p className="text-sm font-semibold text-slate-800">
              Score Distribution
            </p>
            <p className="text-xs text-slate-400 mt-0.5">
              Average scores by exam
            </p>
          </div>
          <ResponsiveContainer width="100%" height={180}>
            <BarChart
              data={stats.scoreDistribution}
              margin={{ top: 5, right: 5, left: -25, bottom: 0 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke={chartGrid}
                vertical={false}
              />
              <XAxis
                dataKey="examTitle"
                tick={{ fontSize: 10, fill: chartTick }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 10, fill: chartTick }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: 8,
                  border: theme === "dark" ? "1px solid #2a4256" : "1px solid #e2e8f0",
                  backgroundColor: theme === "dark" ? "#162a3a" : "#ffffff",
                  color: theme === "dark" ? "#e8f0f2" : "#111118",
                  fontSize: 12,
                }}
              />
              <Bar dataKey="percentage" radius={[4, 4, 0, 0]}>
                {stats.scoreDistribution.map((_, i) => (
                  <Cell key={i} fill={i % 2 === 0 ? (theme === "dark" ? "#17877a" : "#0f766e") : theme === "dark" ? "#466b7a" : "#cbd5e1"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Recent activity: plain sentences, newest first. Each row says
          what happened, to which exam or script, and what needs doing
          next, instead of raw log values like "Uploaded script: SCRIPT". */}
      <section
        aria-label="Recent activity"
        className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden"
      >
        <div className="border-b border-slate-100 dark:border-[#213a4d] px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-800">Recent activity</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            What has happened on your marking desk, newest first.
          </p>
        </div>
        {visibleActivity.length === 0 ? (
          <div className="px-5 py-6">
            <p className="text-sm text-slate-600">
              Nothing has happened yet. When you create an exam, upload scripts
              or finish grading, it will show up here in plain words.
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => onNavigate("upload")}
            >
              Upload scripts
            </Button>
          </div>
        ) : (
          <ol className="divide-y divide-slate-100 dark:divide-[#213a4d]">
            {visibleActivity.map((group) => {
              const item = group.item;
              const Icon = activityIcons[item.action] || Activity;
              const described = describeActivity(item);
              const allRuns =
                group.count > 1
                  ? group.items
                      .map((run) => activityTimeLabel(run.createdAt))
                      .join("; ")
                  : null;
              return (
                <li key={item.id} className="flex items-start gap-3 px-5 py-3.5">
                  <span
                    className={cn(
                      "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                      described.tone === "done" &&
                        "bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300",
                      described.tone === "attention" &&
                        "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
                      described.tone === "neutral" &&
                        "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400",
                    )}
                  >
                    <Icon size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-700 leading-snug">
                      {described.sentence}
                    </p>
                    {described.detail && (
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                        {described.detail}
                      </p>
                    )}
                    {group.count > 1 && (
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                        Graded {group.count} times. All runs: {allRuns}.
                      </p>
                    )}
                    <p className="mt-1 text-xs text-slate-400">
                      {activityTimeLabel(item.createdAt)}
                      {described.page && described.actionLabel && (
                        <>
                          <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                          <button
                            type="button"
                            onClick={() => onNavigate(described.page as Page, described.params)}
                            className="font-medium text-teal-700 hover:underline dark:text-teal-300"
                          >
                            {described.actionLabel}
                          </button>
                        </>
                      )}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
