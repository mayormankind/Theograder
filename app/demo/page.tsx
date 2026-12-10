import type { Metadata } from "next";
import Navbar from "@/components/landing/Navbar";
import Footer from "@/components/landing/Footer";
import DemoExamPage from "@/components/demo/DemoExamPage";
import { UserProvider } from "@/hooks/useUser";

export const metadata: Metadata = {
  title: "Try the demo — TheoGrader",
  description:
    "See what a TheoGrader result looks like: a sample IFS 207 exam with fictional scripts, per-question breakdowns and best-3-of-5 scoring. No sign-up needed; all demo data is clearly labelled sample content.",
  alternates: { canonical: "/demo" },
  openGraph: {
    title: "Try the TheoGrader demo",
    description:
      "A sample graded exam result with per-question breakdowns. No sign-up needed.",
    url: "/demo",
    type: "website",
  },
};

// Public route: no sign-in required. Middleware does not gate /demo, and
// the page renders static sample data only (see lib/demo-data.ts).
export default function DemoPage() {
  return (
    <UserProvider>
      <div>
        <Navbar />
        <main>
          <DemoExamPage />
        </main>
        <Footer />
      </div>
    </UserProvider>
  );
}
