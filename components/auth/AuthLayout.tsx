"use client";

import { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { Check, Flag, Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/providers/ThemeProvider";

interface IllustrationItem {
  type: "card" | "score" | "progress";
  content?: string;
  icon?: React.ComponentType<{ size?: number; className?: string }>;
  dotColor?: "green" | "blue" | "yellow" | "red";
  score?: string;
  progress?: number;
  progressTotal?: number;
  iconStyle?: React.CSSProperties;
}

interface AuthLayoutProps {
  children: ReactNode;
  illustration: IllustrationItem[];
}

export default function AuthLayout({
  children,
}: AuthLayoutProps) {
  const { theme, mounted, toggleTheme } = useTheme();

  return (
    <div className="auth-body">
      <div className="auth-layout">
        <div className="auth-left">
          <div className="auth-left-content">
            <div className="auth-left-top">
              <Link href="/" className="logo">
                <Image
                  className="logo-harmonised"
                  src="/logo.png"
                  alt="TheoGrader Logo"
                  width={50}
                  height={50}
                />
                <span className="logo-text">
                  Theo<span className="logo-accent">Grader</span>
                </span>
              </Link>
            </div>

            <div className="auth-illustration">
              <div className="w-full max-w-md rounded-lg border border-white/15 bg-[#fffdf8] text-left text-[#0f1f3d] shadow-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-[#e3ddd0] px-5 py-4">
                  <span className="text-sm font-semibold">
                    IFS 207: First Semester Examination
                  </span>
                  <span className="font-mono text-sm tabular-nums text-slate-600">
                    DEMO/25/001
                  </span>
                  <span className="w-full text-sm text-slate-600">
                    Fictional sample script. The lecturer keeps the final say
                    on every mark.
                  </span>
                </div>
                {[
                  { q: "Question 1", score: "15/20", flag: false },
                  { q: "Question 2", score: "12/20", flag: true },
                  { q: "Question 3", score: "17/20", flag: false },
                ].map((row) => (
                  <div
                    key={row.q}
                    className="grid grid-cols-[minmax(0,1fr)_7rem] border-b border-[#ece5d8]"
                  >
                    <p className="px-5 py-4 text-sm font-semibold">{row.q}</p>
                    <div className="border-l border-[#e8c9c0] px-3 py-4">
                      <p className="flex items-center gap-1.5 font-mono text-base font-semibold tabular-nums text-[#0f766e]">
                        <Check size={16} aria-hidden="true" />
                        {row.score}
                      </p>
                      {row.flag ? (
                        <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-amber-800">
                          <Flag size={16} aria-hidden="true" />
                          Needs review
                        </p>
                      ) : null}
                    </div>
                  </div>
                ))}
                <div className="flex items-baseline justify-between px-5 py-4">
                  <span className="text-sm font-semibold">
                    Total, counted questions only
                  </span>
                  <span className="font-mono text-xl font-semibold tabular-nums">
                    44 <span className="text-base font-normal text-slate-600">/ 60</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="auth-right">
          <div className="auth-right-top">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={mounted && theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              title={mounted && theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              className="inline-flex items-center gap-2 rounded-md border border-[#cfc7b4] px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:border-[#0f766e] hover:text-[#0f766e] dark:border-slate-600 dark:text-slate-300 dark:hover:border-teal-300 dark:hover:text-teal-300"
            >
              {mounted && theme === "dark" ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
              {mounted && theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
          </div>
          <div className="auth-form-container">{children}</div>
        </div>
      </div>
    </div>
  );
}
