import Image from "next/image";
import Link from "next/link";
import { Code2 } from "lucide-react";

const linkClass =
  "text-base text-slate-600 transition-colors hover:text-[#0f766e] dark:text-slate-300 dark:hover:text-teal-300";
const headingClass = "text-base font-semibold";

export default function Footer() {
  return (
    <footer className="border-t border-[#e3ddd0] bg-[#faf7f1] text-[#0f1f3d] dark:border-[#2a332e] dark:bg-[#101613] dark:text-slate-100">
      <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8">
        <div className="grid gap-10 md:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]">
          <div>
            <Link href="/" className="flex items-center gap-2.5">
              <Image className="logo-harmonised" src="/logo.png" alt="" width={36} height={36} />
              <span className="text-lg font-semibold tracking-tight">
                Theo
                <span className="text-[#0f766e] dark:text-teal-300">
                  Grader
                </span>
              </span>
            </Link>
            <p className="mt-4 max-w-xs text-base leading-relaxed text-slate-600 dark:text-slate-300">
              Assisted marking for handwritten theory scripts, built for
              Nigerian universities. The lecturer keeps the final say on
              every mark.
            </p>
          </div>

          <nav aria-label="Product" className="flex flex-col items-start gap-3">
            <h3 className={headingClass}>Product</h3>
            <a href="#features" className={linkClass}>
              Features
            </a>
            <a href="#how-it-works" className={linkClass}>
              How it works
            </a>
            <a href="#preview" className={linkClass}>
              Sample result
            </a>
            <a href="#faq" className={linkClass}>
              Questions
            </a>
            <Link href="/demo" className={linkClass}>
              Demo
            </Link>
          </nav>

          <nav
            aria-label="Get started"
            className="flex flex-col items-start gap-3"
          >
            <h3 className={headingClass}>Get started</h3>
            <Link href="/auth/signup" className={linkClass}>
              Create account
            </Link>
            <Link href="/auth/login" className={linkClass}>
              Log in
            </Link>
          </nav>

          <nav aria-label="Company" className="flex flex-col items-start gap-3">
            <h3 className={headingClass}>Company</h3>
            <Link href="/about" className={linkClass}>
              About
            </Link>
            <Link href="/contact" className={linkClass}>
              Contact
            </Link>
            <Link href="/privacy" className={linkClass}>
              Privacy policy
            </Link>
            <Link href="/terms" className={linkClass}>
              Terms of service
            </Link>
          </nav>

          <nav
            aria-label="Developers"
            className="flex flex-col items-start gap-3"
          >
            <h3 className={headingClass}>Developers</h3>
            <a href="/openapi.json" rel="nofollow" className={linkClass}>
              API spec (OpenAPI)
            </a>
            <a href="/llms.txt" rel="nofollow" className={linkClass}>
              llms.txt
            </a>
            <a href="/.well-known/mcp" rel="nofollow" className={linkClass}>
              MCP manifest
            </a>
            <a
              href="https://github.com/mayormankind/Theograder"
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex items-center gap-2 ${linkClass}`}
            >
              <Code2 size={16} aria-hidden="true" />
              Source code
            </a>
          </nav>
        </div>

        <div className="mt-12 border-t border-[#e3ddd0] pt-6 dark:border-[#2a332e]">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            © {new Date().getFullYear()} TheoGrader. Final-year research
            project.
          </p>
        </div>
      </div>
    </footer>
  );
}
