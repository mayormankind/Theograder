"use client";

import { Suspense, useEffect } from "react";
import RubricsPage from "@/components/dashboard/pages/RubricsPage";
import { useRouter } from "next/navigation";
import type { Page } from "@/types";

function RubricsPageWrapper({
  onNavigate,
}: {
  onNavigate: (page: Page, params?: Record<string, string>) => void;
}) {
  return <RubricsPage onNavigate={onNavigate} />;
}

export default function Page() {
  const router = useRouter();
  useEffect(() => { document.title = "Rubrics | TheoGrader"; }, []);
  const handleNavigate = (page: Page, params?: Record<string, string>) => {
    let url = `/dashboard/${page}`;
    if (params) {
      const searchParams = new URLSearchParams(params);
      url += `?${searchParams.toString()}`;
    }
    router.push(url);
  };

  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center min-h-100">
          Loading...
        </div>
      }
    >
      <RubricsPageWrapper onNavigate={handleNavigate} />
    </Suspense>
  );
}
