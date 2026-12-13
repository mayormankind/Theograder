"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowRight, Menu, Moon, Sun, X } from "lucide-react";
import { useUser } from "@/hooks/useUser";
import { useTheme } from "@/components/providers/ThemeProvider";

const links = [
  { href: "#features", label: "Features" },
  { href: "#how-it-works", label: "How it works" },
  { href: "#preview", label: "Sample result" },
  { href: "#faq", label: "Questions" },
];

export default function Navbar() {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const { user, loading } = useUser();
  const { theme, mounted, toggleTheme } = useTheme();

  const closeMobileMenu = useCallback(() => {
    setIsMobileMenuOpen(false);
  }, []);

  useEffect(() => {
    if (!isMobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMobileMenu();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isMobileMenuOpen, closeMobileMenu]);

  const themeLabel =
    mounted && theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  const themeIcon =
    mounted && theme === "dark" ? (
      <Sun size={16} aria-hidden="true" />
    ) : (
      <Moon size={16} aria-hidden="true" />
    );

  const linkClass =
    "text-base text-slate-600 transition-colors hover:text-[#0f766e] dark:text-slate-300 dark:hover:text-teal-300";

  return (
    <header className="sticky top-0 z-50 border-b border-[#e3ddd0] bg-[#faf7f1] text-[#0f1f3d] dark:border-[#2a332e] dark:bg-[#101613] dark:text-slate-100">
      <nav
        aria-label="Main"
        className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3 sm:px-8"
      >
        <Link href="/" className="flex items-center gap-2.5">
          <Image className="logo-harmonised" src="/logo.png" alt="" width={36} height={36} />
          <span className="text-lg font-semibold tracking-tight text-[#0f766e] dark:text-teal-300">
            TheoGrader
          </span>
        </Link>

        <div className="hidden items-center gap-7 lg:flex">
          {links.map((link) => (
            <a key={link.href} href={link.href} className={linkClass}>
              {link.label}
            </a>
          ))}
          <Link href="/demo" className={linkClass}>
            Demo
          </Link>
        </div>

        <div className="hidden items-center gap-3 lg:flex">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={themeLabel}
            className="rounded-md border border-[#cfc7b4] p-2 text-slate-600 transition-colors hover:border-[#0f766e] hover:text-[#0f766e] dark:border-slate-600 dark:text-slate-300 dark:hover:border-teal-300 dark:hover:text-teal-300"
          >
            {themeIcon}
          </button>
          {loading ? (
            /* Auth unresolved: reserve the CTA space instead of flashing
               signed-out links that swap to Dashboard a moment later. */
            <span aria-hidden="true" className="flex items-center gap-3">
              <span className="h-10 w-16 rounded-md bg-[#e7e0cf] motion-safe:animate-pulse dark:bg-slate-700/50" />
              <span className="h-10 w-36 rounded-md bg-[#e7e0cf] motion-safe:animate-pulse dark:bg-slate-700/50" />
            </span>
          ) : user ? (
            <Link
              href="/dashboard"
              className="nav-cta inline-flex items-center gap-2 rounded-md bg-[#0f766e] px-4 py-2 text-base font-semibold text-white transition-colors hover:bg-[#115e59] dark:bg-teal-700 dark:hover:bg-teal-600"
            >
              Dashboard
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
          ) : (
            <>
              <Link href="/auth/login" className={linkClass}>
                Log in
              </Link>
              <Link
                href="/auth/signup"
                className="nav-cta inline-flex items-center gap-2 rounded-md bg-[#0f766e] px-4 py-2 text-base font-semibold text-white transition-colors hover:bg-[#115e59] dark:bg-teal-700 dark:hover:bg-teal-600"
              >
                Get started
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsMobileMenuOpen((open) => !open)}
          aria-label={isMobileMenuOpen ? "Close menu" : "Open menu"}
          aria-expanded={isMobileMenuOpen}
          aria-controls="mobile-menu"
          className="rounded-md border border-[#cfc7b4] p-2 text-slate-600 transition-colors hover:border-[#0f766e] hover:text-[#0f766e] dark:border-slate-600 dark:text-slate-300 dark:hover:border-teal-300 dark:hover:text-teal-300 lg:hidden"
        >
          {isMobileMenuOpen ? (
            <X size={18} aria-hidden="true" />
          ) : (
            <Menu size={18} aria-hidden="true" />
          )}
        </button>
      </nav>

      {isMobileMenuOpen ? (
        <div
          id="mobile-menu"
          className="border-t border-[#e3ddd0] px-5 py-4 dark:border-[#2a332e] sm:px-8 lg:hidden"
        >
          <div className="flex flex-col gap-1">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={closeMobileMenu}
                className="rounded-md px-2 py-2.5 text-base text-slate-600 transition-colors hover:text-[#0f766e] dark:text-slate-300 dark:hover:text-teal-300"
              >
                {link.label}
              </a>
            ))}
            <Link
              href="/demo"
              onClick={closeMobileMenu}
              className="rounded-md px-2 py-2.5 text-base text-slate-600 transition-colors hover:text-[#0f766e] dark:text-slate-300 dark:hover:text-teal-300"
            >
              Demo
            </Link>
          </div>
          <div className="mt-4 flex flex-col gap-3 border-t border-[#e3ddd0] pt-4 dark:border-[#2a332e]">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={themeLabel}
              className="inline-flex items-center gap-2 self-start rounded-md border border-[#cfc7b4] px-3 py-2 text-base text-slate-600 transition-colors hover:border-[#0f766e] hover:text-[#0f766e] dark:border-slate-600 dark:text-slate-300 dark:hover:border-teal-300 dark:hover:text-teal-300"
            >
              {themeIcon}
              {mounted && theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
            {loading ? (
              <span aria-hidden="true" className="flex flex-col gap-3">
                <span className="h-11 rounded-md bg-[#e7e0cf] motion-safe:animate-pulse dark:bg-slate-700/50" />
                <span className="h-11 rounded-md bg-[#e7e0cf] motion-safe:animate-pulse dark:bg-slate-700/50" />
              </span>
            ) : user ? (
              <Link
                href="/dashboard"
                onClick={closeMobileMenu}
                className="nav-cta inline-flex items-center justify-center gap-2 rounded-md bg-[#0f766e] px-4 py-2.5 text-base font-semibold text-white transition-colors hover:bg-[#115e59] dark:bg-teal-700 dark:hover:bg-teal-600"
              >
                Dashboard
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link
                  href="/auth/login"
                  onClick={closeMobileMenu}
                  className="rounded-md border border-[#cfc7b4] px-4 py-2.5 text-center text-base font-semibold transition-colors hover:border-[#0f766e] hover:text-[#0f766e] dark:border-slate-600 dark:hover:border-teal-300 dark:hover:text-teal-300"
                >
                  Log in
                </Link>
                <Link
                  href="/auth/signup"
                  onClick={closeMobileMenu}
                  className="nav-cta inline-flex items-center justify-center gap-2 rounded-md bg-[#0f766e] px-4 py-2.5 text-base font-semibold text-white transition-colors hover:bg-[#115e59] dark:bg-teal-700 dark:hover:bg-teal-600"
                >
                  Get started
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </>
            )}
          </div>
        </div>
      ) : null}
    </header>
  );
}
