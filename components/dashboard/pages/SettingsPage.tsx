"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import {
  Save,
  CheckCircle2,
  User,
  Shield,
  Bell,
  Cpu,
  Loader2,
  AlertCircle,
  Eye,
  EyeOff,
  Camera,
  Compass,
  BellRing,
  Moon,
  Sun,
} from "lucide-react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { cn } from "@/lib/utils";
import type { Page } from "@/types";
import { toast } from "sonner";
import Image from "next/image";
import { useUser } from "@/hooks/useUser";
import { showTourAgain } from "@/lib/onboarding";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  disablePushOnThisDevice,
  enablePushOnThisDevice,
  getCurrentPushSubscription,
  isIosDevice,
  isPushServerConfigured,
  isPushSupported,
  isStandalonePwa,
  pushPermission,
  sendTestPush,
  syncExistingPushSubscription,
} from "@/lib/push-client";

type Tab = "profile" | "appearance" | "ai" | "notifications" | "security";

const TABS: {
  id: Tab;
  label: string;
  icon: React.ComponentType<{ size?: number; className?: string }>;
}[] = [
  { id: "profile", label: "Profile", icon: User },
  { id: "appearance", label: "Appearance", icon: Moon },
  { id: "ai", label: "AI & Processing", icon: Cpu },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "security", label: "Security", icon: Shield },
];

interface SettingsPageProps {
  onNavigate: (page: Page) => void;
}

interface UserSettings {
  firstName: string;
  lastName: string;
  title: string;
  email: string;
  staffId: string;
  department: string;
  faculty: string;
  confidenceThreshold: number;
  batchSize: number;
  autoFlag: boolean;
  emailNotif: boolean;
  systemNotif: boolean;
  pushNotif: boolean;
  pushAvailable?: boolean;
  avatar?: string | null;
  role?: string;
}

export default function SettingsPage({}: SettingsPageProps) {
  const { refresh: refreshUser } = useUser();
  const { theme, mounted, setTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<Tab>("ai");
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<UserSettings>({
    firstName: "",
    lastName: "",
    title: "",
    email: "",
    staffId: "",
    department: "",
    faculty: "",
    confidenceThreshold: 70,
    batchSize: 20,
    autoFlag: true,
    emailNotif: true,
    systemNotif: true,
    pushNotif: false,
    pushAvailable: true,
    avatar: null,
  });
  const [passwordData, setPasswordData] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [showPasswords, setShowPasswords] = useState({
    current: false,
    new: false,
    confirm: false,
  });
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [pushChecking, setPushChecking] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushServerConfigured, setPushServerConfigured] = useState(false);
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushPermissionState, setPushPermissionState] = useState<string>("default");
  const [sessions, setSessions] = useState<Array<{
    id: string;
    current: boolean;
    rememberMe: boolean;
    authMethod: string;
    deviceLabel?: string | null;
    createdAt: string;
    lastSeenAt: string;
    expiresAt: string;
  }>>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [signOutAllBusy, setSignOutAllBusy] = useState(false);
  const [confirmSignOutAll, setConfirmSignOutAll] = useState(false);
  const [tourReopening, setTourReopening] = useState(false);
  
  const searchParams = useSearchParams();
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);


  const refreshPushState = useCallback(async () => {
    setPushChecking(true);
    try {
      setPushPermissionState(pushPermission());
      const [configured, subscription] = await Promise.all([
        isPushServerConfigured(),
        getCurrentPushSubscription().catch(() => null),
      ]);
      setPushServerConfigured(configured);
      setPushSubscribed(Boolean(subscription));
      if (subscription && configured) {
        await syncExistingPushSubscription();
      }
    } finally {
      setPushChecking(false);
    }
  }, []);

  const fetchSessions = useCallback(async () => {
    setSessionsLoading(true);
    try {
      const response = await fetch("/api/auth/sessions");
      if (response.ok) {
        const data = await response.json();
        setSessions(data.sessions || []);
      }
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "notifications") void refreshPushState();
    if (activeTab === "security") void fetchSessions();
  }, [activeTab, fetchSessions, refreshPushState]);

  const handleEnablePush = async () => {
    setPushBusy(true);
    try {
      await enablePushOnThisDevice();
      setSettings((prev) => ({ ...prev, pushNotif: true }));
      toast.success("Push notifications enabled on this device");
      await refreshPushState();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not enable push notifications");
      await refreshPushState();
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisablePush = async () => {
    setPushBusy(true);
    try {
      await disablePushOnThisDevice();
      setSettings((prev) => ({ ...prev, pushNotif: false }));
      toast.success("Push notifications disabled on this device");
      await refreshPushState();
    } catch {
      toast.error("Could not disable push notifications");
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    setPushBusy(true);
    try {
      await sendTestPush();
      toast.success("Test notification sent");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test notification failed");
    } finally {
      setPushBusy(false);
    }
  };

  const handleSignOutAll = async () => {
    setSignOutAllBusy(true);
    try {
      await disablePushOnThisDevice().catch(() => {});
      const response = await fetch("/api/auth/sessions", { method: "DELETE" });
      if (!response.ok) throw new Error("Failed to sign out all devices");
      toast.success("Signed out on all devices");
      router.push("/auth/login");
    } catch {
      toast.error("Could not sign out all devices");
    } finally {
      setSignOutAllBusy(false);
      setConfirmSignOutAll(false);
    }
  };

  const fetchSettings = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const response = await fetch("/api/settings");
      if (!response.ok) {
        throw new Error("Failed to fetch settings");
      }
      const data = await response.json();
      setSettings(prev => data.settings || prev);
    } catch (err) {
      console.error("Error fetching settings:", err);
      setError("Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const tab = searchParams.get("tab") as Tab;
    if (tab && TABS.some(t => t.id === tab)) {
      setActiveTab(tab);
    }
    fetchSettings();
  }, [searchParams, fetchSettings]);

  const handleSave = async () => {
    try {
      setSaving(true);
      setError(null);
      const response = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });

      if (!response.ok) {
        throw new Error("Failed to save settings");
      }

      setSaved(true);
      toast.success("Settings saved successfully");
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      console.error("Error saving settings:", err);
      setError("Failed to save settings");
      toast.error("Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setAvatarUploading(true);
      const formData = new FormData();
      formData.append("avatar", file);

      const response = await fetch("/api/settings/avatar", {
        method: "POST",
        body: formData,
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Failed to upload avatar");
      }

      const data = await response.json();
      
      // Update local state instead of reloading the page
      setSettings(prev => ({
        ...prev,
        avatar: data.avatarUrl
      }));
      
      // Update global user state (for sidebar/navbar)
      refreshUser();
      
      toast.success("Avatar updated successfully");
    } catch (err) {
      console.error("Error uploading avatar:", err);
      toast.error(err instanceof Error ? err.message : "Failed to upload avatar");
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleShowTourAgain = async () => {
    try {
      setTourReopening(true);
      await showTourAgain();
    } catch (err) {
      console.error("Error reopening tour:", err);
      toast.error(
        err instanceof Error ? err.message : "Could not reopen the tour",
      );
    } finally {
      setTourReopening(false);
    }
  };

  const handleAvatarRemove = async () => {
    try {
      setAvatarUploading(true);
      const response = await fetch("/api/settings/avatar", { method: "DELETE" });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Failed to remove avatar");
      }
      setSettings((prev) => ({ ...prev, avatar: null }));
      refreshUser();
      toast.success("Avatar removed");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove avatar");
    } finally {
      setAvatarUploading(false);
    }
  };

  const handlePasswordChange = async () => {
    try {
      setPasswordSaving(true);
      setPasswordError(null);

      if (passwordData.newPassword !== passwordData.confirmPassword) {
        setPasswordError("Passwords do not match");
        toast.error("Passwords do not match");
        return;
      }

      if (passwordData.newPassword.length < 8) {
        setPasswordError("New password must be at least 8 characters");
        toast.error("New password must be at least 8 characters");
        return;
      }

      const response = await fetch("/api/settings/password", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(passwordData),
      });

      if (!response.ok) {
        const data = await response.json();
        throw new Error(data.error || "Failed to change password");
      }

      toast.success("Password changed successfully. Logging out...");
      
      // Clear data
      setPasswordData({ currentPassword: "", newPassword: "", confirmPassword: "" });
      
      // Informed logout procedure for UX
      setTimeout(async () => {
        await disablePushOnThisDevice().catch(() => {});
        router.push("/auth/login?message=Password changed successfully. Please log in again.");
      }, 2000);

    } catch (err) {
      console.error("Error changing password:", err);
      const errorMessage = err instanceof Error ? err.message : "Failed to change password";
      setPasswordError(errorMessage);
      toast.error(errorMessage);
    } finally {
      setPasswordSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-100">
        <Loader2 className="animate-spin text-slate-400" size={32} />
      </div>
    );
  }


  return (
    <div className="flex flex-col gap-6 p-4 md:p-6 max-w-3xl mx-auto w-full">
      {/* Error Display */}
      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-red-100 bg-red-50 p-4">
          <AlertCircle size={16} className="mt-0.5 shrink-0 text-red-500" />
          <div>
            <p className="text-xs font-semibold text-red-800">Error</p>
            <p className="text-xs text-red-600 mt-0.5">{error}</p>
          </div>
        </div>
      )}

      <div>
        <h2 className="text-base font-semibold text-slate-800">Settings</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Manage your account, AI configuration, and preferences.
        </p>
      </div>

      {/* Tabs */}
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as Tab)}>
        <TabsList variant="line" className="overflow-x-auto no-scrollbar scroll-smooth w-full justify-start">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <TabsTrigger
                key={tab.id}
                value={tab.id}
                className="flex items-center gap-2 data-[state=active]:text-teal-600 data-[state=active]:after:bg-teal-500"
              >
                <Icon size={14} />
                {tab.label}
              </TabsTrigger>
            );
          })}
        </TabsList>
      </Tabs>

      {/* Tab Content */}
      {activeTab === "profile" && (
        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center gap-6 mb-8 text-center sm:text-left">
              <div className="relative group mx-auto sm:mx-0">
                 <div className="flex h-20 w-20 items-center justify-center rounded-full bg-linear-to-br from-teal-500 to-slate-600 text-2xl font-semibold text-white shadow-md overflow-hidden relative">
                   {avatarUploading ? (
                     <Loader2 className="animate-spin" size={24} />
                   ) : settings.avatar ? (
                     <Image 
                       src={settings.avatar} 
                       alt="Avatar" 
                       fill
                       className="object-cover"
                     />
                   ) : settings.firstName ? (
                    <div className="flex h-full w-full items-center justify-center">
                      {settings.firstName?.[0]}
                      {settings.lastName?.[0] || ""}
                    </div>
                  ) : (
                    "?"
                  )}
                </div>
                <button 
                  onClick={() => fileInputRef.current?.click()}
                  disabled={avatarUploading}
                  className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-white border border-slate-200 text-slate-600 shadow-sm hover:bg-slate-50 transition-colors"
                >
                  <Camera size={14} />
                </button>
                <input 
                  type="file"
                  ref={fileInputRef}
                  className="hidden"
                  accept="image/*"
                  onChange={handleAvatarChange}
                />
              </div>
              <div>
                <p className="text-base font-semibold text-slate-800">
                  {settings.title} {settings.firstName} {settings.lastName}
                </p>
                <p className="text-sm text-slate-500 font-medium">
                  {settings.role ? settings.role.charAt(0) + settings.role.slice(1).toLowerCase() : "Lecturer"}
                  {settings.department ? ` · ${settings.department}` : ""}
                </p>
                <div className="mt-2 flex flex-wrap gap-2 justify-center sm:justify-start">
                  <button 
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs font-semibold text-teal-600 hover:text-teal-700 transition-colors"
                  >
                    Change avatar
                  </button>
                  <span className="text-slate-300 hidden xs:inline">|</span>
                  <button
                    onClick={handleAvatarRemove}
                    disabled={!settings.avatar || avatarUploading}
                    className="text-xs font-semibold text-red-500 hover:text-red-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    Remove
                  </button>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[
                {
                  label: "First Name",
                  value: settings.firstName,
                  key: "firstName" as const,
                },
                {
                  label: "Last Name",
                  value: settings.lastName,
                  key: "lastName" as const,
                },
                {
                  label: "Title",
                  value: settings.title,
                  key: "title" as const,
                },
                {
                  label: "Staff ID",
                  value: settings.staffId,
                  key: "staffId" as const,
                },
                {
                  label: "Department",
                  value: settings.department,
                  key: "department" as const,
                },
                {
                  label: "Faculty",
                  value: settings.faculty,
                  key: "faculty" as const,
                },
              ].map((field) => (
                <div key={field.label}>
                  <Label className="mb-1.5">{field.label}</Label>
                  <Input
                    value={settings[field.key]}
                    onChange={(e) =>
                      setSettings({ ...settings, [field.key]: e.target.value })
                    }
                  />
                </div>
              ))}
              <div className="sm:col-span-2">
                <Label className="mb-1.5">Email Address</Label>
                <Input
                  value={settings.email}
                  onChange={(e) =>
                    setSettings({ ...settings, email: e.target.value })
                  }
                  disabled
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === "appearance" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            {mounted && theme === "dark" ? (
              <Moon size={16} className="text-teal-500" />
            ) : (
              <Sun size={16} className="text-teal-500" />
            )}
            <p className="text-sm font-semibold text-slate-800">Appearance</p>
          </div>
          <p className="text-xs text-slate-400 mb-5">
            One theme across the landing page and dashboard. Your choice is
            saved on this device and applies straight away, no need to press
            Save Changes.
          </p>
          <div className="flex flex-wrap gap-2">
            {(["light", "dark"] as const).map((option) => (
              <button
                key={option}
                onClick={() => setTheme(option)}
                aria-pressed={mounted && theme === option}
                className={cn(
                  "flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium capitalize transition-colors",
                  mounted && theme === option
                    ? "border-teal-300 bg-teal-50 text-teal-700"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50",
                )}
              >
                {option === "dark" ? <Moon size={14} /> : <Sun size={14} />}
                {option} mode
              </button>
            ))}
          </div>
        </div>
      )}

      {activeTab === "ai" && (
        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center gap-2 mb-5">
              <Cpu size={16} className="text-teal-500" />
              <p className="text-sm font-semibold text-slate-800">
                AI Processing Configuration
              </p>
            </div>
            <div className="flex flex-col gap-5">
              {/* Confidence Threshold */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-sm font-medium text-slate-700">
                    Confidence Threshold for Auto-Flag
                  </label>
                  <span className="text-sm font-semibold text-teal-600">
                    {settings.confidenceThreshold}%
                  </span>
                </div>
                <input
                  type="range"
                  min={50}
                  max={95}
                  value={settings.confidenceThreshold}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      confidenceThreshold: parseInt(e.target.value),
                    })
                  }
                  className="w-full accent-teal-500"
                />
                <p className="text-xs text-slate-400 mt-1">
                  Scripts where the AI confidence of any counted answer is below
                  this value will be flagged for manual review.
                </p>
              </div>

              {/* Batch Size */}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Processing Batch Size
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  {[5, 10, 20, 50].map((val) => (
                    <button
                      key={val}
                      onClick={() =>
                        setSettings({ ...settings, batchSize: val })
                      }
                      className={cn(
                        "flex-1 sm:flex-none rounded-lg border px-4 py-2 text-sm font-medium transition-colors",
                        settings.batchSize === val
                          ? "border-teal-300 bg-teal-50 text-teal-700"
                          : "border-slate-200 text-slate-600 hover:bg-slate-50",
                      )}
                    >
                      {val}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-slate-400 mt-1">
                  Saved preference. Processing currently runs one script at a
                  time, so this does not change grading yet.
                </p>
              </div>

              {/* Toggle: Auto-Flag */}
              <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-700">
                    Automatic Flagging
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Automatically flag scripts with a counted answer below the confidence threshold.
                  </p>
                </div>
                <button
                  onClick={() =>
                    setSettings({ ...settings, autoFlag: !settings.autoFlag })
                  }
                  className={cn(
                    "relative h-6 w-11 rounded-full transition-colors",
                    settings.autoFlag ? "bg-teal-500" : "bg-slate-200",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-0.5 left-0.5 h-5 w-5 rounded-full toggle-knob shadow transition-transform",
                      settings.autoFlag ? "translate-x-5" : "translate-x-0",
                    )}
                  />
                </button>
              </div>

              {/* Model Info */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                  Model Configuration
                </p>
                <div className="grid grid-cols-1 xs:grid-cols-2 gap-3">
                  {[
                    { label: "Embedding Model", value: "text-embedding-3-small" },
                    { label: "Similarity Metric", value: "Cosine Similarity" },
                    { label: "OCR Engine", value: "GPT-4o-mini Vision" },
                    { label: "Final Score", value: "Lecturer decides" },
                  ].map((item) => (
                    <div key={item.label}>
                      <p className="text-xs text-slate-400">{item.label}</p>
                      <p className="text-[12px] font-medium text-slate-700 truncate">
                        {item.value}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === "notifications" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 mb-5">
            <Bell size={16} className="text-teal-500" />
            <p className="text-sm font-semibold text-slate-800">
              Notification Preferences
            </p>
          </div>
          <div className="flex flex-col gap-4">
            {[
              {
                label: "Email Notifications",
                desc: "Receive results and alerts via email",
                value: settings.emailNotif,
                set: () =>
                  setSettings({
                    ...settings,
                    emailNotif: !settings.emailNotif,
                  }),
              },
              {
                label: "In-App Notifications",
                desc: "Show notifications within the system",
                value: settings.systemNotif,
                set: () =>
                  setSettings({
                    ...settings,
                    systemNotif: !settings.systemNotif,
                  }),
              },
            ].map((item) => (
              <div
                key={item.label}
                className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium text-slate-700">
                    {item.label}
                  </p>
                  <p className="text-xs text-slate-400 mt-0.5">{item.desc}</p>
                </div>
                <button
                  onClick={item.set}
                  className={cn(
                    "relative h-6 w-11 rounded-full transition-colors",
                    item.value ? "bg-teal-500" : "bg-slate-200",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-0.5 left-0.5 h-5 w-5 rounded-full toggle-knob shadow transition-transform",
                      item.value ? "translate-x-5" : "translate-x-0",
                    )}
                  />
                </button>
              </div>
            ))}
          </div>

            <div className="rounded-lg border border-teal-100 bg-teal-50/60 px-4 py-4 dark:border-teal-900/50 dark:bg-teal-950/20">
              <div className="flex items-start gap-3">
                <BellRing size={18} className="mt-0.5 shrink-0 text-teal-600" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-700">Push Notifications</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-500">
                    Get notified when a batch finishes, a script needs review, or grading fails. Clean single grades appear in your in-app notifications only, with no email or push.
                  </p>
                  <p className="mt-2 text-xs font-medium text-slate-600">
                    {pushChecking
                      ? "Checking this device..."
                      : !isPushSupported()
                        ? isIosDevice() && !isStandalonePwa()
                          ? "Install TheoGrader to your Home Screen, then open it from there to enable notifications."
                          : "Push notifications are not supported in this browser."
                        : !pushServerConfigured || settings.pushAvailable === false
                          ? "Push notifications are unavailable until setup and the database migration are complete."
                          : pushPermissionState === "denied"
                            ? "Notifications are blocked. Allow them in your browser or device settings, then return here."
                            : pushSubscribed && settings.pushNotif
                              ? "Enabled on this device."
                              : pushSubscribed
                                ? "This device is subscribed, but push is turned off for your account."
                                : pushPermissionState === "granted"
                                  ? "Permission is granted. Finish enabling push on this device."
                                  : "Not enabled on this device."}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {pushSubscribed && settings.pushNotif ? (
                      <>
                        <Button size="sm" variant="outline" onClick={handleTestPush} disabled={pushBusy}>
                          Send test
                        </Button>
                        <Button size="sm" variant="outline" onClick={handleDisablePush} disabled={pushBusy}>
                          Disable on this device
                        </Button>
                      </>
                    ) : (
                      <Button
                        size="sm"
                        onClick={handleEnablePush}
                        disabled={
                          pushBusy ||
                          pushChecking ||
                          !isPushSupported() ||
                          !pushServerConfigured ||
                          settings.pushAvailable === false ||
                          pushPermissionState === "denied"
                        }
                      >
                        {pushBusy ? "Working..." : pushPermissionState === "granted" ? "Finish enabling" : "Enable on this device"}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </div>
        </div>
      )}

      {activeTab === "security" && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2 mb-5">
            <Shield size={16} className="text-teal-500" />
            <p className="text-sm font-semibold text-slate-800">
              Security Settings
            </p>
          </div>
          <div className="flex flex-col gap-4">
            {passwordError && (
              <div className="flex items-start gap-3 rounded-xl border border-red-100 bg-red-50 p-4">
                <AlertCircle size={16} className="mt-0.5 shrink-0 text-red-500" />
                <div>
                  <p className="text-xs font-semibold text-red-800">Error</p>
                  <p className="text-xs text-red-600 mt-0.5">{passwordError}</p>
                </div>
              </div>
            )}
            {[
              { label: "Current Password", key: "currentPassword" as const, showKey: "current" as const },
              { label: "New Password", key: "newPassword" as const, showKey: "new" as const },
              { label: "Confirm New Password", key: "confirmPassword" as const, showKey: "confirm" as const },
            ].map((field) => (
              <div key={field.label}>
                <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                  {field.label}
                </label>
                <div className="relative">
                  <input
                    type={showPasswords[field.showKey] ? "text" : "password"}
                    value={passwordData[field.key]}
                    onChange={(e) =>
                      setPasswordData({ ...passwordData, [field.key]: e.target.value })
                    }
                    placeholder="••••••••••"
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50 pl-3 pr-10 text-sm text-slate-700 outline-none focus:border-teal-400 focus:bg-white focus:ring-2 focus:ring-teal-100 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPasswords({ ...showPasswords, [field.showKey]: !showPasswords[field.showKey] })}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors"
                  >
                    {showPasswords[field.showKey] ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            ))}
            <div className="flex justify-end pt-2">
              <Button
                onClick={handlePasswordChange}
                disabled={passwordSaving}
                className="gap-2"
              >
                {passwordSaving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                {passwordSaving ? "Changing..." : "Change Password"}
              </Button>
            </div>
          </div>

            <div className="mt-6 border-t border-slate-100 pt-5">
              <p className="text-sm font-semibold text-slate-800">Signed-in devices</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                Short sign-ins last 12 hours. Remembered sign-ins last 30 days. Signing out everywhere also removes push notifications from your devices.
              </p>
              <div className="mt-3 flex flex-col gap-2">
                {sessionsLoading ? (
                  <p className="text-xs text-slate-500">Loading sessions...</p>
                ) : sessions.length === 0 ? (
                  <p className="text-xs text-slate-500">No active sessions found.</p>
                ) : sessions.map((item) => (
                  <div key={item.id} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
                    <span className="font-semibold text-slate-700">{item.deviceLabel || "This device"}</span>
                    {item.current ? " (current)" : ""} · {item.rememberMe ? "30-day sign-in" : "12-hour sign-in"} · expires {new Date(item.expiresAt).toLocaleDateString()}
                  </div>
                ))}
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {confirmSignOutAll ? (
                  <>
                    <Button size="sm" variant="destructive" onClick={handleSignOutAll} disabled={signOutAllBusy}>
                      {signOutAllBusy ? "Signing out..." : "Confirm sign out everywhere"}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setConfirmSignOutAll(false)} disabled={signOutAllBusy}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => setConfirmSignOutAll(true)}>
                    Sign out all devices
                  </Button>
                )}
              </div>
            </div>
        </div>
      )}

      {/* Getting Started — reopen the first-time tour */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-center gap-2 mb-2">
          <Compass size={16} className="text-teal-500" />
          <p className="text-sm font-semibold text-slate-800">
            Getting started
          </p>
        </div>
        <p className="text-sm text-slate-500">
          Walk through the five steps to grade your first exam: create an
          exam, add a rubric, upload scripts, review results and export.
        </p>
        <div className="mt-4">
          <Button
            variant="outline"
            size="sm"
            onClick={handleShowTourAgain}
            disabled={tourReopening}
            className="gap-2"
          >
            {tourReopening ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Compass size={14} />
            )}
            {tourReopening ? "Opening..." : "Show tour again"}
          </Button>
        </div>
      </div>

      {/* Save Button, not on Appearance (applies instantly) or Security (own button) */}
      {activeTab !== "appearance" && activeTab !== "security" && (
      <div className="flex justify-end">
        <Button
          onClick={handleSave}
          disabled={saving}
          variant={saved ? "outline" : "default"}
          className={cn("gap-2", saved && "border-teal-200 text-teal-700 bg-teal-50 hover:bg-teal-50/80")}
        >
          {saving ? (
            <Loader2 size={14} className="animate-spin" />
          ) : saved ? (
            <CheckCircle2 size={14} />
          ) : (
            <Save size={14} />
          )}
          {saving ? "Saving..." : saved ? "Changes Saved" : "Save Changes"}
        </Button>
      </div>
      )}
    </div>
  );
}
