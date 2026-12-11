import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "About TheoGrader — AI Exam Grading for Nigerian Universities",
  description:
    "Learn about TheoGrader, the AI-powered grading platform built specifically for Nigerian university lecturers. Understand our mission, how we work, and why we exist.",
  alternates: { canonical: "/about" },
  openGraph: {
    title: "About TheoGrader",
    description:
      "TheoGrader brings AI-assisted grading to Nigerian universities — combining vision OCR, semantic scoring, and human oversight.",
    url: "/about",
    type: "website",
  },
};

export default function AboutPage() {
  return (
    <main className="about-page" style={{ maxWidth: "800px", margin: "0 auto", padding: "4rem 1.5rem", color: "var(--text-primary)" }}>
      <nav style={{ marginBottom: "2rem" }}>
        <Link href="/" style={{ color: "#0f766e", textDecoration: "none", fontSize: "0.875rem" }}>
          ← Back to Home
        </Link>
      </nav>

      <h1 style={{ fontSize: "2.5rem", fontWeight: 700, marginBottom: "0.5rem", lineHeight: 1.2 }}>
        About TheoGrader
      </h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "3rem", fontSize: "1.1rem" }}>
        AI-assisted examination grading for Nigerian universities.
      </p>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>Our Mission</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader was built to reduce the marking burden on university lecturers across Nigeria
          without sacrificing the academic rigour that students deserve. Grading hundreds of
          handwritten theory examination scripts is time-consuming, inconsistent, and error-prone.
          We set out to change that — using AI to do the heavy lifting while keeping the lecturer
          as the final authority on every mark.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>What We Do</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader is a web application that accepts scanned or photographed examination scripts
          alongside a lecturer-defined marking scheme (rubric). Our pipeline:
        </p>
        <ol style={{ lineHeight: 2, color: "var(--text-secondary)", paddingLeft: "1.5rem", marginTop: "0.75rem" }}>
          <li>
            <strong>Vision OCR:</strong> Extracts handwritten text answer-by-answer using
            multi-modal AI vision models.
          </li>
          <li>
            <strong>Semantic Scoring:</strong> Compares each extracted answer against your rubric
            using embedding-based similarity — understanding <em>meaning</em>, not just keywords.
          </li>
          <li>
            <strong>Confidence Flagging:</strong> Low-confidence answers are flagged for human
            review so lecturers focus attention where it matters.
          </li>
          <li>
            <strong>Lecturer Review:</strong> Lecturers inspect AI scores, override where needed,
            add comments, and export final results.
          </li>
        </ol>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>Why Nigerian Universities?</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          Nigeria&apos;s higher education system produces hundreds of thousands of graduates annually,
          and the vast majority of assessments at the undergraduate level are handwritten theory
          examinations. Lecturers frequently teach large cohorts — sometimes 500 or more students —
          and are expected to mark scripts manually within tight timelines. TheoGrader was designed
          with this specific context in mind: unreliable internet, scanned images of varying
          quality, diverse handwriting styles, and the need for curriculum
          alignment. It currently grades in English only; local-language
          support is a future goal, not a current feature.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>Human-in-the-Loop Philosophy</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          We believe AI should augment academic judgement, not replace it. Every score TheoGrader
          proposes can be inspected, overridden, and annotated by the lecturer. Our system records
          the AI suggestion and the final human decision so institutions can build confidence in
          the tool over time through audit trails. We never make a score final without explicit
          lecturer approval.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>Technology</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader is built on a modern cloud-native stack:
        </p>
        <ul style={{ lineHeight: 2, color: "var(--text-secondary)", paddingLeft: "1.5rem", marginTop: "0.75rem" }}>
          <li>
            <strong>Frontend:</strong> Next.js (React) application hosted on Vercel with
            server-side rendering for fast, SEO-friendly page loads.
          </li>
          <li>
            <strong>AI Service:</strong> A Python FastAPI service providing vision OCR, semantic
            embedding generation, and rubric-aware scoring logic.
          </li>
          <li>
            <strong>Storage:</strong> Secure cloud object storage (Supabase Storage) for
            examination scripts, with signed upload URLs to protect student data.
          </li>
          <li>
            <strong>Database:</strong> PostgreSQL via Prisma ORM for structured exam, rubric, and
            result data.
          </li>
        </ul>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>Contact &amp; Support</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          We welcome questions, feedback, and partnership enquiries. Reach us at{" "}
          <a href="mailto:support@theograder.com" style={{ color: "#0f766e" }}>
            support@theograder.com
          </a>{" "}
          or visit our{" "}
          <Link href="/contact" style={{ color: "#0f766e" }}>
            contact page
          </Link>
          .
        </p>
      </section>

      <footer style={{ borderTop: "1px solid var(--border-color)", paddingTop: "1.5rem", marginTop: "3rem", color: "var(--text-muted)", fontSize: "0.875rem" }}>
        <p>
          <Link href="/" style={{ color: "#0f766e" }}>TheoGrader</Link>
          {" · "}
          <Link href="/privacy" style={{ color: "#0f766e" }}>Privacy Policy</Link>
          {" · "}
          <Link href="/terms" style={{ color: "#0f766e" }}>Terms of Service</Link>
          {" · "}
          <Link href="/contact" style={{ color: "#0f766e" }}>Contact</Link>
        </p>
      </footer>
    </main>
  );
}
