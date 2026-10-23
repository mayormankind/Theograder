import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const base = process.env.NEXT_PUBLIC_APP_URL ?? "https://theograder.vercel.app";
  return {
    rules: [
      {
        userAgent: "*",
        allow: [
          "/",
          "/about",
          "/contact",
          "/privacy",
          "/openapi.json",
          "/llms.txt",
          "/.well-known/mcp",
          "/sitemap.xml",
        ],
        disallow: ["/api/", "/dashboard", "/auth/verify", "/auth/reset-password"],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
