import type { Metadata } from "next";
import Navbar from "@/components/landing/Navbar";
import Hero from "@/components/landing/Hero";
import Features from "@/components/landing/Features";
import HowItWorks from "@/components/landing/HowItWorks";
import ProductPreview from "@/components/landing/ProductPreview";
import StatsSection from "@/components/landing/StatsSection";
import Testimonials from "@/components/landing/Testimonials";
import FAQ from "@/components/landing/FAQ";
import CTASection from "@/components/landing/CTASection";
import Footer from "@/components/landing/Footer";
import { UserProvider } from "@/hooks/useUser";

const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://theograder.vercel.app";

export const metadata: Metadata = {
  title:
    "TheoGrader — AI-assisted grading for handwritten examination scripts",
  description:
    "Upload scanned exam scripts and a marking scheme; TheoGrader transcribes handwriting with vision OCR, scores answers semantically against your rubric, and flags low-confidence results for your review. Built for Nigerian universities.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "TheoGrader — AI-assisted grading for handwritten exam scripts",
    description:
      "Vision OCR + rubric-aware semantic scoring with lecturer-in-the-loop review. Built for Nigerian universities.",
    url: "/",
    siteName: "TheoGrader",
    type: "website",
    images: [{ url: "/logofull.png", alt: "TheoGrader" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "TheoGrader — AI-assisted grading for handwritten exam scripts",
    description:
      "Vision OCR + rubric-aware semantic scoring with lecturer-in-the-loop review.",
    images: ["/logofull.png"],
  },
};

/** SoftwareApplication JSON-LD for the homepage */
const appJsonLd = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "TheoGrader",
  applicationCategory: "EducationalApplication",
  operatingSystem: "Web",
  url: appUrl,
  description:
    "Intelligent assessment system for automated grading of handwritten theoretical examination scripts in Nigerian universities. Uses vision OCR and semantic embedding scoring.",
  offers: { "@type": "Offer", price: "0", priceCurrency: "NGN" },
  sameAs: [
    "https://theograder.vercel.app",
    "https://github.com/mayormankind/Theograder",
  ],
  /** Links to machine-readable resources for agent discoverability */
  subjectOf: [
    {
      "@type": "TechArticle",
      name: "TheoGrader OpenAPI Specification",
      url: `${appUrl}/openapi.json`,
    },
    {
      "@type": "TechArticle",
      name: "TheoGrader Agent Instructions (llms.txt)",
      url: `${appUrl}/llms.txt`,
    },
  ],
  featureList: [
    "Vision OCR for handwritten text extraction",
    "Semantic rubric-aware scoring",
    "Confidence-based review flagging",
    "Lecturer override and annotation",
    "Bulk script upload (PDF, PNG, JPG)",
    "CSV result export",
    "MCP server for AI agent integration",
  ],
  author: {
    "@type": "Organization",
    name: "TheoGrader",
    url: appUrl,
    email: "support@theograder.com",
  },
};

export default function LandingPage() {
  return (
    <UserProvider>
      <div className="min-h-screen bg-[#faf7f1] text-[#0f1f3d] dark:bg-[#101613] dark:text-slate-100">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(appJsonLd) }}
        />
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-md focus:bg-[#0f766e] focus:px-4 focus:py-2 focus:text-base focus:font-semibold focus:text-white"
        >
          Skip to main content
        </a>
        <Navbar />
        <main id="main-content">
          <Hero />
          <Features />
          <HowItWorks />
          <ProductPreview />
          <StatsSection />
          <Testimonials />
          <FAQ />
          <CTASection />
        </main>
        <Footer />
      </div>
    </UserProvider>
  );
}
