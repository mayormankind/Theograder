"use client";

import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import AuthLayout from "@/components/auth/AuthLayout";
import { Check, CheckCircle2, Link2, Loader2, Mail, MailOpen, Rocket, RotateCcw } from "lucide-react";
import { stripSensitiveParamsFromHistory } from "@/lib/token-url";

function VerifyEmailContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [email, setEmail] = useState<string>("");
  const [isVerified, setIsVerified] = useState(false);
  const [token, setToken] = useState<string>("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [confirmNeeded, setConfirmNeeded] = useState(false);

  useEffect(() => {
    const tokenParam = searchParams.get("token");
    const emailParam = searchParams.get("email");
    if (emailParam) setEmail(emailParam);
    if (tokenParam || emailParam) stripSensitiveParamsFromHistory();
    if (tokenParam) {
      setToken(tokenParam);
      // Peek only: never consume on page load, so a mail scanner or
      // prefetcher rendering this page cannot burn the token. The
      // human confirms explicitly below.
      (async () => {
        setLoading(true);
        try {
          const response = await fetch("/api/auth/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token: tokenParam, peek: true }),
          });
          const data = await response.json();
          if (response.ok) {
            if (data.passwordRequired) setPasswordNeeded(true);
            else setConfirmNeeded(true);
          } else {
            setError(data.error || "Verification failed");
          }
        } catch {
          setError("An unexpected error occurred. Please try again.");
        } finally {
          setLoading(false);
        }
      })();
    }
  }, [searchParams, router]);

  const confirmVerification = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.code === "PASSWORD_REQUIRED") {
          setConfirmNeeded(false);
          setPasswordNeeded(true);
          return;
        }
        setError(data.error || "Verification failed");
        return;
      }
      setSuccess(data.message);
      setIsVerified(true);
      setTimeout(() => router.push("/auth/login"), 3000);
    } catch {
      setError("An unexpected error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const verifyWithPassword = async () => {
    if (password.length < 8) {
      setError("Choose a password of at least 8 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Verification failed");
        return;
      }
      setSuccess(data.message);
      setIsVerified(true);
      setTimeout(() => router.push("/auth/login"), 3000);
    } catch {
      setError("An unexpected error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const resendVerification = async () => {
    if (!email) {
      setError("Please provide your email address");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email }),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error || "Failed to resend verification email");
        return;
      }

      setSuccess(data.message);
    } catch {
      setError("An unexpected error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const illustration = [
    {
      type: "card" as const,
      icon: CheckCircle2,
      content: "Almost there!",
    },
  ];

  return (
    <AuthLayout illustration={illustration}>
      <div className="auth-form-header">
        {isVerified ? (
          <div className="verify-animation">
            <div className="verify-envelope verified">
              <CheckCircle2 size={24} />
            </div>
          </div>
        ) : loading ? (
          <div className="verify-animation">
            <div className="verify-envelope loading">
              <Loader2 size={24} className="animate-spin" />
            </div>
          </div>
        ) : (
          <div className="verify-animation">
            <div className="verify-envelope">
              <Mail size={24} />
              <div className="verify-badge">
                <Check size={12} />
              </div>
            </div>
          </div>
        )}
        <h1>{isVerified ? "Email Verified!" : "Verify your email"}</h1>
        <p>
          {isVerified ? (
            "Your account has been successfully verified. Redirecting to login..."
          ) : (
            <>
              We&apos;ve sent a verification link to
              <br />
              <strong>{email || "your email address"}</strong>
            </>
          )}
        </p>
      </div>

      {error && (
        <div className="alert alert-error">
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="alert alert-success">
          <span>{success}</span>
        </div>
      )}

      {!isVerified && token && confirmNeeded && (
        <div className="verify-actions">
          <p>Confirm to finish verifying this email address.</p>
          <button
            className="btn-submit"
            onClick={confirmVerification}
            disabled={loading}
          >
            {loading ? "Verifying..." : "Confirm verification"}
          </button>
        </div>
      )}

      {!isVerified && token && passwordNeeded && (
        <div className="verify-actions">
          <p>
            Set your password to finish verifying. Only the mailbox owner
            can activate this account.
          </p>
          <div className="form-group">
            <label htmlFor="new-password">Password</label>
            <div className="input-wrapper">
              <input
                type="password"
                id="new-password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={loading}
                placeholder="Min. 8 characters"
              />
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="confirm-password">Confirm Password</label>
            <div className="input-wrapper">
              <input
                type="password"
                id="confirm-password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={loading}
                placeholder="Confirm your password"
              />
            </div>
          </div>
          <button
            className="btn-submit"
            onClick={verifyWithPassword}
            disabled={loading}
          >
            {loading ? "Verifying..." : "Verify email and set password"}
          </button>
        </div>
      )}

      {!isVerified && (
        <>
          <div className="verify-steps">
            <div className="verify-step">
              <div className="vs-icon">
                <MailOpen size={20} />
              </div>
              <div className="vs-text">
                <strong>Open your email</strong>
                <span>Check your inbox (and spam folder)</span>
              </div>
            </div>
            <div className="verify-step">
              <div className="vs-icon">
                <Link2 size={20} />
              </div>
              <div className="vs-text">
                <strong>Click the verification link</strong>
                <span>The link is valid for 24 hours</span>
              </div>
            </div>
            <div className="verify-step">
              <div className="vs-icon">
                <Rocket size={20} />
              </div>
              <div className="vs-text">
                <strong>Start grading!</strong>
                <span>You&apos;ll be redirected to your dashboard</span>
              </div>
            </div>
          </div>

          <div className="verify-actions">
            <button
              className="btn-submit btn-outline-submit"
              onClick={resendVerification}
              disabled={loading}
            >
              <RotateCcw size={14} />{" "}
              {loading ? "Sending..." : "Resend Verification Email"}
            </button>
          </div>
        </>
      )}

      <p className="auth-switch">
        Wrong email? <Link href="/auth/signup">Go back</Link>
      </p>
    </AuthLayout>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense
      fallback={
        <div
          style={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            minHeight: "100vh",
            backgroundColor: "#f8fafc",
          }}
        >
          <div style={{ textAlign: "center" }}>
            <div
              style={{
                width: "40px",
                height: "40px",
                border: "4px solid #e2e8f0",
                borderTop: "4px solid #38618c",
                borderRadius: "50%",
                animation: "spin 1s linear infinite",
                margin: "0 auto 20px",
              }}
            ></div>
            <p style={{ color: "#64748b", fontSize: "16px" }}>Loading...</p>
          </div>
        </div>
      }
    >
      <VerifyEmailContent />
    </Suspense>
  );
}
