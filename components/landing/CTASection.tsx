"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useUser } from "@/hooks/useUser";

const serif = { fontFamily: "var(--font-serif), Georgia, serif" } as const;

export default function CTASection() {
  const { user, loading } = useUser();

  return (
    <section className="bg-[#0f2e2a] text-white dark:bg-[#0b2420]">
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 lg:py-20">
        <h2
          style={serif}
          className="max-w-2xl text-3xl font-medium leading-tight tracking-tight sm:text-4xl"
        >
          Mark the next set of scripts with a second pair of eyes
        </h2>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-slate-200">
          Set up your exam, upload the scripts and review the marks
          TheoGrader proposes. You keep the final say on every one of them.
        </p>
        <div className="mt-8">
          {!loading && user ? (
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-md bg-white px-5 py-3 text-base font-semibold text-[#0f2e2a] transition-colors hover:bg-[#e8f2ef]"
            >
              Go to dashboard
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          ) : (
            <Link
              href="/auth/signup"
              className="inline-flex items-center gap-2 rounded-md bg-white px-5 py-3 text-base font-semibold text-[#0f2e2a] transition-colors hover:bg-[#e8f2ef]"
            >
              Start grading
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          )}
        </div>
        <p className="mt-5 text-sm text-slate-300">
          One account per lecturer. No credit card required.
        </p>
      </div>
    </section>
  );
}
