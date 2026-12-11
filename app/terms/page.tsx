import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service — TheoGrader",
  description:
    "TheoGrader terms of service. AI-assisted grading for handwritten examination scripts: what the service does, what lecturers remain responsible for, and how early access works.",
  alternates: { canonical: "/terms" },
  openGraph: {
    title: "Terms of Service — TheoGrader",
    description:
      "The terms that govern use of TheoGrader, an AI-assisted grading tool for Nigerian universities.",
    url: "/terms",
    type: "website",
  },
};

const lastUpdated = "December 2026";

export default function TermsPage() {
  return (
    <main
      style={{
        maxWidth: "800px",
        margin: "0 auto",
        padding: "4rem 1.5rem",
        fontFamily: "inherit",
        color: "var(--text-primary)",
      }}
    >
      <nav style={{ marginBottom: "2rem" }}>
        <Link href="/" style={{ color: "#0f766e", textDecoration: "none", fontSize: "0.875rem" }}>
          ← Back to Home
        </Link>
      </nav>

      <h1 style={{ fontSize: "2.5rem", fontWeight: 700, marginBottom: "0.5rem", lineHeight: 1.2 }}>
        Terms of Service
      </h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "3rem", fontSize: "0.95rem" }}>
        Last updated: {lastUpdated}
      </p>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>1. What TheoGrader is</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader is an AI-assisted grading tool for handwritten theoretical
          examination scripts at Nigerian universities. It transcribes
          handwriting, scores answers against a lecturer-defined marking
          scheme, and flags low-confidence results for review. TheoGrader is
          currently in early access and is provided free of charge while
          early access lasts. We may introduce paid plans later and will
          tell early users first.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          2. AI-assisted grading, not automated grading
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader proposes scores. It does not decide final marks. Every
          score must be reviewed by the lecturer, who may accept, adjust, or
          override it. The lecturer is the final authority on every mark and
          is responsible for the marks submitted to their institution.
        </p>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)", marginTop: "0.75rem" }}>
          We do not guarantee any level of accuracy. In a small pilot on 5
          real scripts from the Federal University of Technology Akure,
          TheoGrader agreed with the lecturer in 79.75% of cases, with a mean
          absolute error of 4.05 marks on 20-mark questions, and a tendency
          to over-score. That pilot is a feasibility result, not a validation
          of accuracy for other courses, handwriting styles, or universities.
          Always review low-confidence results before finalising.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>3. Accounts</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          You need an account to use TheoGrader. One account is for one
          lecturer. Use your official university email address, keep your
          password private, and tell us promptly if you believe your account
          has been used without your permission. You are responsible for
          activity under your account.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          4. Your content and lawful use
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          You may only upload examination scripts and marking schemes you are
          authorised to share for grading. Do not upload content that breaks
          the law, infringes someone else&apos;s rights, or contains personal
          data beyond what grading requires. You keep ownership of the
          scripts and rubrics you upload. We use them only to provide the
          grading service, as described in our{" "}
          <Link href="/privacy" style={{ color: "#0f766e" }}>
            Privacy Policy
          </Link>
          .
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          5. Availability and early access
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader is an early-access research project. The service may be
          unavailable at times, grading may be slow during peak periods, and
          features may change or be removed. We do not promise uninterrupted
          access. Keep your own copies of scripts, rubrics, and final
          results. Export your results regularly.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          6. Acceptable use
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          Do not misuse the service, including by trying to access other
          accounts, probing or overloading the service, uploading malware,
          or using TheoGrader to grade material you have no right to grade.
          We may suspend or close an account that breaks these terms.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          7. Liability
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader is provided &quot;as is&quot;, without warranties of any
          kind. Because final marks remain the lecturer&apos;s decision, we
          are not liable for marks submitted to an institution, for grading
          disputes, or for loss arising from reliance on AI-proposed scores.
          To the extent permitted by law, our total liability is limited to
          the amount you paid for the service, which is currently nothing
          during early access.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          8. Changes to these terms
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          We may update these terms, for example when pricing or features
          change. We will update the date above and, for material changes,
          tell users by email or in the product. Continued use after a change
          means you accept the updated terms.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>9. Contact</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          Questions about these terms:{" "}
          <a href="mailto:support@theograder.com" style={{ color: "#0f766e" }}>
            support@theograder.com
          </a>
          .
        </p>
      </section>

      <footer
        style={{
          borderTop: "1px solid var(--border-color)",
          paddingTop: "1.5rem",
          marginTop: "3rem",
          color: "var(--text-muted)",
          fontSize: "0.875rem",
        }}
      >
        <p>
          <Link href="/" style={{ color: "#0f766e" }}>
            TheoGrader
          </Link>
          {" · "}
          <Link href="/about" style={{ color: "#0f766e" }}>
            About
          </Link>
          {" · "}
          <Link href="/privacy" style={{ color: "#0f766e" }}>
            Privacy Policy
          </Link>
          {" · "}
          <Link href="/contact" style={{ color: "#0f766e" }}>
            Contact
          </Link>
        </p>
      </footer>
    </main>
  );
}
