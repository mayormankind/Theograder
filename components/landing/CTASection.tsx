"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useUser } from "@/hooks/useUser";

export default function CTASection() {
  const { user, loading } = useUser();

  return (
    <section className="cta-section">
      <div className="container">
        <div className="cta-card" data-animate="fade-up">
          <div className="cta-bg-pattern"></div>
          <div className="cta-content">
            <h2>Ready to transform how you grade?</h2>
            <p>
              Upload a script, watch it get scored against your rubric, and keep
              the final say on every mark.
            </p>
            <div className="cta-actions">
              {!loading && user ? (
                <Link href="/dashboard" className="btn-primary-lg btn-white">
                  Go to Dashboard
                  <ArrowRight size={16} />
                </Link>
              ) : (
                <Link href="/auth/signup" className="btn-primary-lg btn-white">
                  Create Your Free Account
                  <ArrowRight size={16} />
                </Link>
              )}
            </div>
            <p style={{ marginTop: "16px" }}>
              <Link
                href="/demo"
                style={{
                  color: "rgba(255, 255, 255, 0.8)",
                  fontSize: "14px",
                  fontWeight: 600,
                  textDecoration: "underline",
                  textUnderlineOffset: "3px",
                }}
              >
                Not ready to sign up? See a sample graded result first
              </Link>
            </p>
            <span className="cta-note"
              >One account per lecturer • No credit card required • Full feature
              access</span
            >
          </div>
        </div>
      </div>
    </section>
  );
}
