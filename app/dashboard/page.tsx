"use client";

import { useEffect } from "react";
import DashboardPage from "@/components/dashboard/pages/DashboardPage";
import { useRouter } from "next/navigation";
import type { Page } from "@/types";

export default function Page() {
  const router = useRouter();
  useEffect(() => { document.title = "Dashboard | TheoGrader"; }, []);
  const handleNavigate = (page: Page, params?: Record<string, string>) => {
    let url = page === "dashboard" ? "/dashboard" : `/dashboard/${page}`;
    if (params) {
      const searchParams = new URLSearchParams(params);
      url += `?${searchParams.toString()}`;
    }
    router.push(url);
  };

  return <DashboardPage onNavigate={handleNavigate} />;
}
