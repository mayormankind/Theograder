"use client";

import { useState, useEffect } from "react";
import {
  LayoutDashboard,
  BookOpen,
  FileText,
  ClipboardList,
  BarChart3,
  Settings,
  ChevronLeft,
  ChevronRight,
  X,
  LogOut,
} from "lucide-react";
import { useRouter } from "next/navigation";
import type { Page } from "@/types";
import { cn } from "@/lib/utils";
import { useUser } from "@/hooks/useUser";
import { toast } from "sonner";
import { logoutWithPushCleanup } from "@/lib/push-client";
import Image from "next/image";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface SidebarProps {
  activePage: Page;
  onNavigate: (page: Page, params?: Record<string, string>) => void;
  mobileOpen: boolean;
  setMobileOpen: (open: boolean) => void;
}

interface NavItem {
  id: Page;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
  badge?: number;
}

const navItemsStatic: Omit<NavItem, "badge">[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "exams", label: "Exams", icon: BookOpen },
  { id: "scripts", label: "Scripts", icon: FileText },
  { id: "rubrics", label: "Rubrics", icon: ClipboardList },
  { id: "results", label: "Results", icon: BarChart3 },
  { id: "settings", label: "Settings", icon: Settings },
];

export default function Sidebar({
  activePage,
  onNavigate,
  mobileOpen,
  setMobileOpen,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [examsCount, setExamsCount] = useState(0);
  const [scriptsCount, setScriptsCount] = useState(0);
  const [showLogoutDialog, setShowLogoutDialog] = useState(false);
  const { user } = useUser();
  const router = useRouter();

  const handleLogout = async () => {
    try {
      const response = await logoutWithPushCleanup();
      if (response.ok) {
        toast.success("Logged out successfully");
        router.push("/auth/login");
      } else {
        const data = await response.json().catch(() => ({}));
        toast.error(data.error || "Logout could not be confirmed. Please retry.");
      }
    } catch (error) {
      console.error("Logout failed:", error);
      toast.error("Logout failed");
    }
  };

  const handleLogoutConfirm = () => {
    setShowLogoutDialog(false);
    handleLogout();
  };

  const userInitials = user?.name
    ? user.name
        .split(" ")
        .map((n) => n[0])
        .join("")
        .toUpperCase()
    : "??";

  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 1024);
    };
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, []);

  useEffect(() => {
    const fetchCounts = async () => {
      try {
        const response = await fetch("/api/exams?limit=1000");
        if (response.ok) {
          const data = await response.json();
          setExamsCount(data.pagination?.total || data.exams?.length || 0);
          const totalScripts =
            data.exams?.reduce(
              (sum: number, exam: { _count?: { scripts?: number } }) => sum + (exam._count?.scripts || 0),
              0,
            ) || 0;
          setScriptsCount(totalScripts);
        }
      } catch (error) {
        console.error("Error fetching counts:", error);
      }
    };

    fetchCounts();
  }, []);

  // Merge static nav items with dynamic badges
  const navItems: NavItem[] = navItemsStatic.map(
    (item: Omit<NavItem, "badge">): NavItem => {
      if (item.id === "exams" && examsCount > 0) {
        return { ...item, badge: examsCount };
      }
      if (item.id === "scripts" && scriptsCount > 0) {
        return { ...item, badge: scriptsCount };
      }
      return item;
    },
  );

  return (
    <>
      {/* Mobile Overlay */}
      {isMobile && mobileOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={cn(
          "fixed lg:relative flex flex-col bg-sidebar text-sidebar-foreground transition-[width,transform] duration-300 ease-in-out z-50 lg:z-0",
          collapsed ? "lg:w-17 w-60" : "w-60",
          isMobile
            ? mobileOpen
              ? "translate-x-0"
              : "-translate-x-full"
            : "translate-x-0",
        )}
        style={{ minHeight: "100vh" }}
      >
        {/* Logo */}
        <div
          className={cn(
            "flex items-center border-b border-white/10 px-4 py-5",
            collapsed ? "justify-center" : "gap-3",
          )}
        >
          <Image
            className="logo-harmonised rounded-lg"
                  src="/logo.png"
            alt="TheoGrader Logo"
            width={50}
            height={50}
          />
          {!collapsed && (
            <div className="flex flex-1 flex-col overflow-hidden">
              <span className="block truncate text-sm font-semibold tracking-tight text-white">
                Theo<span className="text-[#45c4b0]">Grader</span>
              </span>
              <span className="block truncate text-xs font-medium text-white/40">
                Academic System
              </span>
            </div>
          )}
          {isMobile && (
            <button
              onClick={() => setMobileOpen(false)}
              className="ml-2 text-white/60 hover:text-white lg:hidden"
            >
              <X size={18} />
            </button>
          )}
        </div>

        {/* Nav Label */}
        {!collapsed && (
          <p className="px-4 pt-5 pb-2 text-xs font-medium text-white/30">
            Navigation
          </p>
        )}

        {/* Nav Items */}
        <nav className="flex flex-col gap-0.5 px-2 py-2">
          {navItems.map((item: NavItem) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onNavigate(item.id)}
                className={cn(
                  "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-150",
                  isActive
                    ? "bg-[#45c4b0]/15 text-[#45c4b0] ring-1 ring-[#45c4b0]/25"
                    : "text-white/60 hover:bg-white/5 hover:text-white/90",
                )}
                title={collapsed ? item.label : undefined}
              >
                {isActive && (
                  <span className="absolute left-0 top-1/2 h-5 w-0.5 -translate-y-1/2 rounded-r bg-[#45c4b0]" />
                )}
                <Icon
                  size={18}
                  className={cn(
                    "shrink-0 transition-colors",
                    isActive
                      ? "text-[#45c4b0]"
                      : "text-white/50 group-hover:text-white/80",
                  )}
                />
                {!collapsed && (
                  <span className="flex-1 truncate text-left">
                    {item.label}
                  </span>
                )}
                {!collapsed && item.badge !== undefined && (
                  <span
                    className={cn(
                      "ml-auto rounded-full px-1.5 py-0.5 text-xs font-semibold font-mono tabular-nums",
                      isActive
                        ? "bg-[#45c4b0]/20 text-[#45c4b0]"
                        : "bg-white/10 text-white/50",
                    )}
                  >
                    {item.badge}
                  </span>
                )}
                {collapsed && item.badge !== undefined && (
                  <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#45c4b0]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Divider */}
        <div className="mx-4 mt-auto mb-4 border-t border-white/10 pt-4">
          {/* Avatar */}
          <div
            className={cn(
              "flex items-center gap-2.5",
              collapsed && "justify-center",
            )}
          >
            <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-full bg-[#17877a] ring-1 ring-white/20">
              {user?.avatar ? (
                <img
                  src={user.avatar}
                  alt={user.name || "User"}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-xs font-semibold text-white uppercase">
                  {userInitials}
                </div>
              )}
            </div>
            {!collapsed && (
              <div className="overflow-hidden">
                <p className="truncate text-[12px] font-semibold text-white/80">
                  {user?.name || "Loading..."}
                </p>
                <p className="truncate text-xs text-white/40 capitalize">
                  {user?.role?.toLowerCase() || "Lecturer"}
                </p>
              </div>
            )}
          </div>
          {!collapsed && (
            <button
              onClick={() => setShowLogoutDialog(true)}
              className="mt-4 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-white/60 hover:bg-red-500/10 hover:text-red-400 transition-colors duration-150"
            >
              <LogOut size={18} />
              <span>Logout</span>
            </button>
          )}
          {collapsed && (
            <button
              onClick={() => setShowLogoutDialog(true)}
              className="mt-4 flex w-full justify-center rounded-lg py-2 text-white/60 hover:bg-red-500/10 hover:text-red-400 transition-colors duration-150"
              title="Logout"
            >
              <LogOut size={18} />
            </button>
          )}
        </div>

        {/* Collapse Toggle */}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="hidden lg:flex absolute -right-3 top-18 h-6 w-6 items-center justify-center rounded-full bg-sidebar ring-1 ring-sidebar-border text-sidebar-foreground/60 hover:text-sidebar-foreground transition-colors z-10"
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </aside>

      {/* Logout Confirmation Dialog */}
      <AlertDialog open={showLogoutDialog} onOpenChange={setShowLogoutDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure you want to logout?</AlertDialogTitle>
            <AlertDialogDescription>
              You will be redirected to the login page. Any unsaved changes will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleLogoutConfirm}>Logout</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
