import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import { JetBrains_Mono, Geist, Newsreader } from "next/font/google";
import "./globals.css";
import { Toaster } from "@/components/ui/toast";
import { ThemeProvider } from "@/components/providers/ThemeProvider";
import PwaInstall from "@/components/pwa/PwaInstall";
import {
  PWA_APPLE_ICON,
  PWA_BACKGROUND_COLOR,
  PWA_SHORT_NAME,
  PWA_THEME_COLOR,
} from "@/lib/pwa";
import { cn } from "@/lib/utils";

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });

const newsreader = Newsreader({
  variable: "--font-serif",
  subsets: ["latin"],
  weight: ["400","500","600"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://theograder.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    template: "%s | TheoGrader",
    default: "TheoGrader — AI Exam Grading for Nigerian Universities",
  },
  description:
    "TheoGrader: AI-assisted grading for handwritten examination scripts. Upload scanned scripts, define your rubric, and get semantic scores with confidence ratings. Built for Nigerian universities.",
  keywords: [
    "TheoGrader",
    "exam grading",
    "AI grading",
    "handwritten exam",
    "Nigerian universities",
    "rubric scoring",
    "vision OCR",
    "assessment automation",
  ],
  // Installable PWA: manifest comes from app/manifest.ts; these cover iOS,
  // which reads Apple-specific tags instead of the manifest.
  applicationName: PWA_SHORT_NAME,
  appleWebApp: {
    capable: true,
    title: PWA_SHORT_NAME,
    statusBarStyle: "black-translucent",
  },
  icons: {
    apple: [{ url: PWA_APPLE_ICON, sizes: "180x180", type: "image/png" }],
  },
  other: {
    "mobile-web-app-capable": "yes",
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: PWA_BACKGROUND_COLOR },
    { media: "(prefers-color-scheme: dark)", color: PWA_THEME_COLOR },
  ],
};

/**
 * Organisation JSON-LD – satisfies audit items 8 & 13.
 * Placed in the root layout so it appears on every page.
 */
const orgJsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: "TheoGrader",
  url: appUrl,
  logo: `${appUrl}/logofull.png`,
  description:
    "TheoGrader provides AI-assisted grading for handwritten theoretical examination scripts, built for Nigerian universities.",
  contactPoint: {
    "@type": "ContactPoint",
    email: "support@theograder.com",
    contactType: "customer support",
    availableLanguage: "English",
  },
  sameAs: [
    "https://theograder.vercel.app",
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html
      lang="en"
      data-theme="light"
      suppressHydrationWarning
      className={cn("font-sans", geist.variable)}
    >
      <body className={`${jetbrainsMono.variable} ${newsreader.variable} antialiased`}>
        {/* Set saved/system theme before first paint, no flash */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem("theograder-theme");if(t!=="light"&&t!=="dark"){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}document.documentElement.dataset.theme=t;}catch(e){}})();`,
          }}
        />
        <script
          nonce={nonce}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(orgJsonLd).replace(/</g, "\\u003c") }}
        />
        <ThemeProvider>
          {children}
          <Toaster richColors position="top-right" />
          <PwaInstall />
        </ThemeProvider>
      </body>
    </html>
  );
}
