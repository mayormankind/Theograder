import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Contact TheoGrader — Get in Touch",
  description:
    "Contact the TheoGrader team for support, partnership enquiries, or feedback about our AI exam grading platform for Nigerian universities.",
  alternates: { canonical: "/contact" },
  openGraph: {
    title: "Contact TheoGrader",
    description:
      "Get in touch with TheoGrader — support, partnerships, and feedback for our AI exam grading platform.",
    url: "/contact",
    type: "website",
  },
};

const contactJsonLd = {
  "@context": "https://schema.org",
  "@type": "ContactPage",
  name: "Contact TheoGrader",
  url: `${process.env.NEXT_PUBLIC_APP_URL ?? "https://theograder.vercel.app"}/contact`,
  description: "Contact information for TheoGrader, AI exam grading platform.",
  mainEntity: {
    "@type": "Organization",
    name: "TheoGrader",
    email: "support@theograder.com",
    url: "https://theograder.vercel.app",
    contactPoint: [
      {
        "@type": "ContactPoint",
        email: "support@theograder.com",
        contactType: "customer support",
        availableLanguage: "English",
      },
      {
        "@type": "ContactPoint",
        email: "partnerships@theograder.com",
        contactType: "sales",
        availableLanguage: "English",
      },
    ],
  },
};

export default function ContactPage() {
  return (
    <main
      className="contact-page"
      style={{
        maxWidth: "800px",
        margin: "0 auto",
        padding: "4rem 1.5rem",
        fontFamily: "inherit",
        color: "var(--text-primary)",
      }}
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(contactJsonLd).replace(/</g, "\\u003c") }}
      />
      <nav style={{ marginBottom: "2rem" }}>
        <Link href="/" style={{ color: "#0f766e", textDecoration: "none", fontSize: "0.875rem" }}>
          ← Back to Home
        </Link>
      </nav>

      <h1 style={{ fontSize: "2.5rem", fontWeight: 700, marginBottom: "0.5rem", lineHeight: 1.2 }}>
        Contact Us
      </h1>
      <p style={{ color: "var(--text-secondary)", marginBottom: "3rem", fontSize: "1.1rem" }}>
        We&apos;re here to help — whether you have a support question, partnership idea, or just
        want to learn more about TheoGrader.
      </p>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>General Support</h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          For questions about using TheoGrader, account issues, grading problems, or technical
          support, email us at:
        </p>
        <p style={{ marginTop: "0.75rem" }}>
          <a
            href="mailto:support@theograder.com"
            style={{
              display: "inline-block",
              color: "#fff",
              background: "#0f766e",
              padding: "0.6rem 1.25rem",
              borderRadius: "8px",
              textDecoration: "none",
              fontWeight: 600,
              fontSize: "0.95rem",
            }}
          >
            support@theograder.com
          </a>
        </p>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)", marginTop: "0.75rem" }}>
          We aim to respond to all support requests within one business day. Please include your
          account email and a description of the issue so we can resolve it quickly.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>
          Institutional Partnerships &amp; API Access
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          If you represent a university, edtech company, or government education body interested
          in integrating TheoGrader at scale — including white-labelling, bulk licensing, or API
          access — please reach out to our partnerships team:
        </p>
        <p style={{ marginTop: "0.75rem" }}>
          <a
            href="mailto:partnerships@theograder.com"
            style={{
              display: "inline-block",
              color: "#0f766e",
              border: "1.5px solid #0f766e",
              padding: "0.6rem 1.25rem",
              borderRadius: "8px",
              textDecoration: "none",
              fontWeight: 600,
              fontSize: "0.95rem",
            }}
          >
            partnerships@theograder.com
          </a>
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>
          Developer &amp; API Enquiries
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          TheoGrader provides a documented REST API for programmatic access. AI agents and
          third-party applications can integrate with TheoGrader using our API. TheoGrader
          does not currently issue API keys; access uses a session cookie from
          sign-in. For developer questions or integration support:
        </p>
        <ul style={{ lineHeight: 2, color: "var(--text-secondary)", paddingLeft: "1.5rem", marginTop: "0.5rem" }}>
          <li>
            Read our{" "}
            <a href="/openapi.json" style={{ color: "#0f766e" }}>
              OpenAPI specification
            </a>
          </li>
          <li>
            Check{" "}
            <a href="/llms.txt" style={{ color: "#0f766e" }}>
              llms.txt
            </a>{" "}
            for AI agent guidance
          </li>
          <li>
            Email:{" "}
            <a href="mailto:support@theograder.com" style={{ color: "#0f766e" }}>
              support@theograder.com
            </a>
          </li>
        </ul>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>
          Feedback &amp; Bug Reports
        </h2>
        <p style={{ lineHeight: 1.8, color: "var(--text-secondary)" }}>
          We actively improve TheoGrader based on feedback from lecturers and institutions.
          If you encounter a bug, inaccurate OCR result, or have a feature suggestion, we&apos;d
          love to hear from you. Every report helps us make the platform better for the Nigerian
          university community. Send feedback to{" "}
          <a href="mailto:support@theograder.com" style={{ color: "#0f766e" }}>
            support@theograder.com
          </a>{" "}
          with the subject line &quot;Feedback&quot;.
        </p>
      </section>

      <section style={{ marginBottom: "2.5rem" }}>
        <h2 style={{ fontSize: "1.5rem", fontWeight: 600, marginBottom: "1rem" }}>Response Times</h2>
        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            color: "var(--text-secondary)",
            fontSize: "0.95rem",
          }}
        >
          <thead>
            <tr style={{ borderBottom: "2px solid #e2e8f0", textAlign: "left" }}>
              <th style={{ padding: "0.6rem 1rem 0.6rem 0" }}>Type</th>
              <th style={{ padding: "0.6rem 0" }}>Expected Response</th>
            </tr>
          </thead>
          <tbody>
            <tr style={{ borderBottom: "1px solid #f1f5f9" }}>
              <td style={{ padding: "0.6rem 1rem 0.6rem 0" }}>General Support</td>
              <td style={{ padding: "0.6rem 0" }}>Within 1 business day</td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f1f5f9" }}>
              <td style={{ padding: "0.6rem 1rem 0.6rem 0" }}>Partnership Enquiries</td>
              <td style={{ padding: "0.6rem 0" }}>Within 2–3 business days</td>
            </tr>
            <tr style={{ borderBottom: "1px solid #f1f5f9" }}>
              <td style={{ padding: "0.6rem 1rem 0.6rem 0" }}>Bug Reports</td>
              <td style={{ padding: "0.6rem 0" }}>Acknowledged within 24 hours</td>
            </tr>
            <tr>
              <td style={{ padding: "0.6rem 1rem 0.6rem 0" }}>API / Developer</td>
              <td style={{ padding: "0.6rem 0" }}>Within 1 business day</td>
            </tr>
          </tbody>
        </table>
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
        </p>
      </footer>
    </main>
  );
}
