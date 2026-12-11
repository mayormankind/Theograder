import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy Policy — TheoGrader",
  description:
    "TheoGrader privacy policy. Learn how we collect, use, and protect data from lecturers and examination scripts on our AI grading platform.",
  alternates: { canonical: "/privacy" },
  openGraph: {
    title: "Privacy Policy — TheoGrader",
    description: "How TheoGrader handles your data and examination scripts.",
    url: "/privacy",
    type: "website",
  },
};

const lastUpdated = "October 2026";

export default function PrivacyPage() {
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
        Privacy Policy
      </h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "3rem", fontSize: "0.95rem" }}>
        Last updated: {lastUpdated}
      </p>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>1. Introduction</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader (&quot;we&quot;, &quot;our&quot;, or &quot;us&quot;) is committed to protecting
          the privacy of lecturers, institutions, and students whose data passes through our
          platform. This Privacy Policy explains what information we collect, how we use it, and
          the rights you have regarding your data. By using TheoGrader, you agree to the practices
          described in this policy.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          2. Data We Collect
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          We collect only the minimum data necessary to operate the TheoGrader service:
        </p>
        <ul style={{ lineHeight: 2, color: "var(--text-secondary)", paddingLeft: "1.5rem", marginTop: "0.75rem" }}>
          <li>
            <strong>Account information:</strong> Your name, email address, and institution when
            you register for a TheoGrader account.
          </li>
          <li>
            <strong>Examination scripts:</strong> Scanned or photographed script images you upload
            for grading. These are stored securely and used only to provide the grading service.
          </li>
          <li>
            <strong>Rubric and assessment data:</strong> Marking schemes, rubric points, and
            examination metadata you create within the platform.
          </li>
          <li>
            <strong>Grading results:</strong> Scores, confidence ratings, and lecturer overrides
            generated or entered during the grading workflow.
          </li>
          <li>
            <strong>Usage data:</strong> Anonymous, aggregated logs of feature usage to improve
            the service (e.g., which OCR features are most used). We do not sell this data.
          </li>
        </ul>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          3. Student Data
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader processes examination scripts that may contain student handwriting and
          academic responses. We treat this data with the highest level of care:
        </p>
        <ul style={{ lineHeight: 2, color: "var(--text-secondary)", paddingLeft: "1.5rem", marginTop: "0.75rem" }}>
          <li>Student scripts are uploaded and controlled by the lecturer or institution.</li>
          <li>
            We do not use student script content to train AI models without explicit written consent
            from the institution.
          </li>
          <li>
            Script data is stored in encrypted cloud object storage with access restricted to the
            uploading account.
          </li>
          <li>
            Scripts can be deleted at any time from the TheoGrader dashboard, and we will purge
            them from all systems within 30 days of deletion.
          </li>
        </ul>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          4. How We Use Your Data
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          We use the data collected exclusively to:
        </p>
        <ul style={{ lineHeight: 2, color: "var(--text-secondary)", paddingLeft: "1.5rem", marginTop: "0.75rem" }}>
          <li>Provide, maintain, and improve the TheoGrader grading service.</li>
          <li>Process examination scripts through OCR and semantic scoring pipelines.</li>
          <li>Send transactional emails such as account verification and grading completion
            notifications.</li>
          <li>Respond to support requests.</li>
          <li>Comply with applicable Nigerian and international data protection laws.</li>
        </ul>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)", marginTop: "0.75rem" }}>
          We do not sell, rent, or share your personal data with third parties for marketing
          purposes.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          5. Data Storage &amp; Security
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          All data is stored on cloud infrastructure with encryption at rest and in transit using
          industry-standard TLS and AES-256 encryption. Access to production databases and object
          storage is restricted to authorised TheoGrader systems and personnel. We conduct
          periodic security reviews and follow responsible disclosure practices for vulnerabilities.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          6. Data Retention
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          Account data is retained for the duration of your account. Examination scripts are
          retained for as long as the associated exam record exists in your account. You may delete
          individual scripts, exams, or your entire account at any time. Deletion requests are
          processed within 30 days. Anonymised, aggregated analytics data may be retained
          indefinitely.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          7. Third-Party Services
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader uses the following third-party services to operate:
        </p>
        <ul style={{ lineHeight: 2, color: "var(--text-secondary)", paddingLeft: "1.5rem", marginTop: "0.75rem" }}>
          <li>
            <strong>Vercel</strong> — Application hosting and serverless infrastructure.
          </li>
          <li>
            <strong>Supabase Storage</strong> — Secure storage for examination script
            images.
          </li>
          <li>
            <strong>Google / OpenAI / Anthropic APIs</strong> — Powering OCR and semantic scoring
            where applicable. Data sent to these providers is governed by their respective
            privacy policies.
          </li>
        </ul>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          8. Your Rights
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          You have the right to:
        </p>
        <ul style={{ lineHeight: 2, color: "var(--text-secondary)", paddingLeft: "1.5rem", marginTop: "0.75rem" }}>
          <li>Access the personal data we hold about you.</li>
          <li>Correct inaccurate personal data.</li>
          <li>Request deletion of your account and associated data.</li>
          <li>Object to or restrict how we process your data.</li>
          <li>Receive your data in a portable format.</li>
        </ul>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)", marginTop: "0.75rem" }}>
          To exercise any of these rights, email{" "}
          <a href="mailto:support@theograder.com" style={{ color: "#0f766e" }}>
            support@theograder.com
          </a>
          .
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          9. Cookies
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader uses a single, strictly necessary session cookie to maintain your logged-in
          state. We do not use advertising or tracking cookies. We do not use third-party
          analytics cookies. The session cookie is HTTP-only and secure.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.4rem", fontWeight: 600, marginBottom: "1rem" }}>
          10. Contact
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          For privacy-related questions, concerns, or requests, contact us at:{" "}
          <a href="mailto:support@theograder.com" style={{ color: "#0f766e" }}>
            support@theograder.com
          </a>
          . We take privacy concerns seriously and will respond promptly.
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
          <Link href="/contact" style={{ color: "#0f766e" }}>
            Contact
          </Link>
          {" · "}
          <Link href="/terms" style={{ color: "#0f766e" }}>
            Terms of Service
          </Link>
        </p>
      </footer>
    </main>
  );
}
