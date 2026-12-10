import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
  turbopack: {
    root: __dirname,
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '20mb',
    },
    middlewareClientMaxBodySize: '20mb',
  },
};

export default nextConfig;
