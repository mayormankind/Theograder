import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Offline",
  robots: { index: false, follow: false },
};

/**
 * Offline fallback served by the service worker when a navigation fails
 * without a connection. Inline styles only, so it still reads clearly even
 * if the app stylesheet is not in cache.
 */
export default function OfflinePage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: "16px",
        padding: "32px 24px",
        textAlign: "center",
        backgroundColor: "#faf7f1",
        color: "#14231e",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo.png" alt="TheoGrader" width={96} height={96} />
      <h1 style={{ fontSize: "24px", margin: 0 }}>You are offline</h1>
      <p style={{ maxWidth: "420px", margin: 0, lineHeight: 1.6, color: "#43534b" }}>
        TheoGrader needs a connection to load your exams and results. Nothing
        has been lost; reconnect and try again.
      </p>
      <a
        href="/dashboard"
        style={{
          display: "inline-block",
          padding: "12px 24px",
          borderRadius: "10px",
          backgroundColor: "#0f766e",
          color: "#ffffff",
          fontWeight: 600,
          textDecoration: "none",
        }}
      >
        Try again
      </a>
    </main>
  );
}
