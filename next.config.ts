import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Short, obvious URLs used to 404. Redirect them to the real routes
  // instead of serving the 404 page: /login and /signup are under /auth/,
  // and /grading lives inside the dashboard.
  async redirects() {
    return [
      { source: "/login", destination: "/auth/login", permanent: false },
      { source: "/signup", destination: "/auth/signup", permanent: false },
      { source: "/grading", destination: "/dashboard", permanent: false },
    ];
  },
  // PWA: the service worker must never be served stale, or browsers keep an
  // old caching policy. Icons are content-stable and can cache for a day.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/pwa-icon/:variant",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
    ];
  },
  turbopack: {
    root: __dirname,
  },
  experimental: {
    // No server actions are used; keep the default 1MB action limit.
    middlewareClientMaxBodySize: '21mb',
  },
};

export default nextConfig;
