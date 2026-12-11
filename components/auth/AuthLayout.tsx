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
              <div className="auth-stage" aria-hidden="true">
                <div className="auth-circle c1" />
                <div className="auth-circle c2" />
                <div className="auth-circle c3" />

                <div className="auth-float-card afc-1">
                  <div className="afc-row">
                    <span className="afc-dot green" />
                    <span className="font-semibold">Sample script graded</span>
                  </div>
                  <p className="afc-sub">
                    Total{" "}
                    <span className="font-mono font-semibold tabular-nums text-[#0f766e]">
                      44/60
                    </span>{" "}
                    counted questions only
                  </p>
                </div>

                <div className="auth-float-card afc-2">
                  <div className="afc-row">
                    <Flag size={16} className="text-amber-700" />
                    <span className="font-semibold text-amber-800">
                      Needs review
                    </span>
                  </div>
                  <p className="afc-sub">
                    Question 2 ·{" "}
                    <span className="font-mono font-semibold tabular-nums">
                      12/20
                    </span>{" "}
                    flagged for the lecturer
                  </p>
                </div>

                <div className="auth-float-card afc-3">
                  <div className="afc-row">
                    <Check size={16} className="text-[#0f766e]" />
                    <span className="font-semibold">Marking scheme check</span>
                  </div>
                  <div className="afc-bar" role="presentation">
                    <div className="afc-bar-fill" />
                  </div>
                  <p className="afc-sub">
                    Sample progress, checked against your scheme
                  </p>
                </div>
              </div>

              <div className="auth-sample-strip">
                <span>
                  Fictional sample script · DEMO/25/001
                </span>
                <span className="font-mono tabular-nums">
                  Q1 15/20 · Q2 12/20 · Q3 17/20
                </span>
                <span>The lecturer keeps the final say on every mark.</span>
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
