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
  LogIn,
  Compass,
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
  onNavigate: (page: Page) => void;
}

interface DashboardStats {
  overview: {
    totalExams: number;
    totalScriptsGraded: number;
    pendingReview: number;
    avgConfidence: number;
  };
  recentActivity: Array<{
    id: string;
    action: string;
    resource: string;
    resourceId: string;
    createdAt: string;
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
  const chartGrid = theme === "dark" ? "#2a2a40" : "#f1f5f9";
  const chartTick = theme === "dark" ? "#8f97ad" : "#94a3b8";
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
          <div className="divide-y divide-slate-50 px-5 py-2">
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
  const visibleActivity = stats.recentActivity.filter(
    (item) => item.action !== "USER_LOGIN",
  );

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

  // Keys are the real action names written by lib/services/activity-log.ts.
  const activityIcons: Record<
    string,
    {
      icon: React.ComponentType<{ size?: number; className?: string }>;
      color: string;
    }
  > = {
    SCRIPT_UPLOADED: { icon: Upload, color: "text-slate-500 dark:text-slate-400" },
    GRADING_COMPLETED: { icon: CheckCircle2, color: "text-teal-600 dark:text-teal-300" },
    GRADING_STARTED: { icon: Activity, color: "text-amber-600 dark:text-amber-300" },
    EXAM_CREATED: { icon: BookOpen, color: "text-slate-500 dark:text-slate-400" },
    USER_LOGIN: { icon: LogIn, color: "text-slate-500 dark:text-slate-400" },
  };

  const getActionDescription = (action: string, resource: string): string => {
    switch (action) {
      case "SCRIPT_UPLOADED":
        return `Uploaded script: ${resource}`;
      case "GRADING_COMPLETED":
        return `Script graded: ${resource}`;
      case "GRADING_STARTED":
        return `Grading started: ${resource}`;
      case "EXAM_CREATED":
        return `Created exam: ${resource}`;
      case "USER_LOGIN":
        return `Signed in`;
      default:
        return `${action}: ${resource}`;
    }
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
          onClick={() => onNavigate("scripts")}
          className="shrink-0"
        >
          {pendingReview > 0 ? "Review scripts" : "View scripts"}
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
                  <stop offset="5%" stopColor="#0f766e" stopOpacity={0.15} />
                  <stop offset="95%" stopColor="#0f766e" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="confidence" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#cbd5e1" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#cbd5e1" stopOpacity={0} />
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
                  border: theme === "dark" ? "1px solid #2a2a40" : "1px solid #e2e8f0",
                  backgroundColor: theme === "dark" ? "#16161f" : "#ffffff",
                  color: theme === "dark" ? "#eef1f7" : "#111118",
                  fontSize: 12,
                  boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                }}
              />
              <Area
                type="monotone"
                dataKey="count"
                stroke="#0f766e"
                strokeWidth={2}
                fill="url(#graded)"
              />
              <Area
                type="monotone"
                dataKey="avgConfidence"
                stroke="#cbd5e1"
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
                  border: theme === "dark" ? "1px solid #2a2a40" : "1px solid #e2e8f0",
                  backgroundColor: theme === "dark" ? "#16161f" : "#ffffff",
                  color: theme === "dark" ? "#eef1f7" : "#111118",
                  fontSize: 12,
                }}
              />
              <Bar dataKey="percentage" radius={[4, 4, 0, 0]}>
                {stats.scoreDistribution.map((_, i) => (
                  <Cell key={i} fill={i % 2 === 0 ? "#0f766e" : theme === "dark" ? "#94a3b8" : "#cbd5e1"} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Recent Activity */}
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-4">
          <p className="text-sm font-semibold text-slate-800">
            Recent Activity
          </p>
          <p className="text-xs text-slate-400 mt-0.5">
            System & lecturer actions
          </p>
        </div>
        <div className="divide-y divide-slate-50">
          {visibleActivity.length === 0 ? (
            <p className="px-5 py-6 text-xs text-slate-400">
              No recent grading or upload activity yet.
            </p>
          ) : (
            visibleActivity.map((item) => {
              const cfg = activityIcons[item.action] || activityIcons.SCRIPT_UPLOADED;
              const Icon = cfg.icon;
              return (
                <div key={item.id} className="flex items-start gap-3 px-5 py-3.5">
                  <Icon size={14} className={cn("mt-0.5 shrink-0", cfg.color)} />
                  <div className="min-w-0">
                    <p className="text-[12px] font-medium text-slate-700 leading-snug">
                      {getActionDescription(item.action, item.resource)}
                    </p>
                    <div className="mt-1 flex items-center gap-1.5">
                      <p className="text-xs text-slate-400">You</p>
                      <span className="text-slate-200">·</span>
                      <p className="font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                        {new Date(item.createdAt).toLocaleTimeString("en-US", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
