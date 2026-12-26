"use client";

import { useState, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import AuthLayout from "@/components/auth/AuthLayout";
import { GraduationCap, Mail, ShieldCheck, User } from "lucide-react";
import {
  signupSchema,
  type SignupFormData,
} from "@/lib/validations/auth-schemas";

// ─── Component ────────────────────────────────────────────────────────────────

export default function SignupPage() {
  const router = useRouter();
  useEffect(() => { document.title = "Sign Up | TheoGrader"; }, []);

  // Terms agreement is tracked in state, not by the native `required`
  // attribute: the form uses noValidate, so native validation never runs
  // and an unchecked box previously submitted silently.
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [termsError, setTermsError] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<SignupFormData>({
    resolver: zodResolver(signupSchema),
    mode: "onBlur",
  });

  const onSubmit = async (data: SignupFormData) => {
    if (!termsAgreed) {
      setTermsError(true);
      return;
    }
    try {
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: data.name.trim(),
          email: data.email,
        }),
      });

      const res = await response.json();

      if (!response.ok) {
        toast.error(res.error || "Failed to create account");
        return;
      }

      toast.success(res.message || "Account created! Check your email.", {
        duration: 4000,
        onDismiss: () => router.push("/auth/verify-email"),
        onAutoClose: () => router.push("/auth/verify-email"),
      });
    } catch (err) {
      console.error("[signup] unexpected error:", err);
      toast.error("An unexpected error occurred. Please try again.");
    }
  };

  // ── Illustration ───────────────────────────────────────────────────────────

  const illustration = [
    {
      type: "card" as const,
      dotColor: "green" as const,
      content: "Account Created",
      score: "Welcome!",
    },
    {
      type: "card" as const,
      icon: GraduationCap,
      content: "Upload your first rubric",
    },
    {
      type: "card" as const,
      icon: ShieldCheck,
      content: "Secure and private",
    },
  ];

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <AuthLayout
      illustration={illustration}
    >
      <div className="auth-form-header">
        <h1>Create your account</h1>
        <p>One account per lecturer. Full access to all features.</p>
      </div>

      <div className="auth-divider">
        <span>register with email</span>
      </div>

      <form className="auth-form" onSubmit={handleSubmit(onSubmit)} noValidate>
        {/* ── Full Name ── */}
        <div className="form-group">
          <label htmlFor="name">Full Name</label>
          <div
            className={`input-wrapper ${errors.name ? "input-error" : ""}`}
          >
            <User size={14} />
            <input
              type="text"
              id="name"
              placeholder="Dr. Oluwaseun Adeyemi"
              autoComplete="name"
              disabled={isSubmitting}
              aria-describedby={errors.name ? "name-error" : undefined}
              aria-invalid={!!errors.name}
              {...register("name")}
            />
          </div>
          {errors.name && (
            <span id="name-error" className="form-error" role="alert">
              {errors.name.message}
            </span>
          )}
        </div>

        {/* ── Email ── */}
        <div className="form-group">
          <label htmlFor="email">Email Address</label>
          <div
            className={`input-wrapper ${errors.email ? "input-error" : ""}`}
          >
            <Mail size={14} />
            <input
              type="email"
              id="email"
              placeholder="lecturer@university.edu.ng"
              autoComplete="email"
              disabled={isSubmitting}
              aria-describedby={errors.email ? "email-error" : "email-hint"}
              aria-invalid={!!errors.email}
              {...register("email")}
            />
          </div>
          {errors.email ? (
            <span id="email-error" className="form-error" role="alert">
              {errors.email.message}
            </span>
          ) : (
            <span id="email-hint" className="form-hint">
              Please use your official university email address
            </span>
          )}
        </div>

        <p className="form-hint">
          You will set your password after verifying your email, so only
          the mailbox owner can activate the account.
        </p>

        {/* ── Terms ── */}
        <div className="form-group checkbox-group">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={termsAgreed}
              onChange={(e) => {
                setTermsAgreed(e.target.checked);
                if (e.target.checked) setTermsError(false);
              }}
              disabled={isSubmitting}
              aria-invalid={termsError}
              aria-describedby={termsError ? "terms-error" : undefined}
            />
            <span className="checkmark" />I agree to the{" "}
            <Link href="/terms" className="form-link">
              Terms of Service
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className="form-link">
              Privacy Policy
            </Link>
          </label>
          {termsError && (
            <span id="terms-error" className="form-error" role="alert">
              Please agree to the Terms of Service and Privacy Policy to
              create an account.
            </span>
          )}
        </div>

        <button type="submit" className="btn-submit" disabled={isSubmitting}>
          <span className="btn-text">
            {isSubmitting ? "Creating Account…" : "Create Account"}
          </span>
        </button>
      </form>

      <p className="auth-switch">
        Already have an account? <Link href="/auth/login">Log in</Link>
      </p>
    </AuthLayout>
  );
}
