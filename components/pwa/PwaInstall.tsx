"use client";

import { useEffect, useState } from "react";
import { Download, Share, X } from "lucide-react";
import {
  INSTALL_DISMISSED_KEY,
  isInstallDismissalActive,
  isIosSafari,
} from "@/lib/pwa";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // iOS Safari exposes installed state here instead of display-mode.
    (window.navigator as Navigator & { standalone?: boolean }).standalone ===
      true
  );
}

/**
 * Registers the service worker and offers installation once, subtly.
 *
 * Android/Chrome: captures beforeinstallprompt and shows an Install button.
 * iOS Safari: no prompt API exists, so it explains Share → Add to Home Screen.
 * Dismissing hides it for 30 days; already-installed visits never see it.
 */
export default function PwaInstall() {
  const [installEvent, setInstallEvent] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        // Installability is an enhancement; a failed registration must
        // never break the app.
      });
    }

    if (isStandalone()) return;
    if (
      isInstallDismissalActive(
        window.localStorage.getItem(INSTALL_DISMISSED_KEY),
        Date.now(),
      )
    ) {
      return;
    }

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as BeforeInstallPromptEvent);
      setVisible(true);
    };
    const onAppInstalled = () => setVisible(false);

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);

    if (isIosSafari(window.navigator.userAgent)) {
      setShowIosHint(true);
      setVisible(true);
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  if (!visible || (!installEvent && !showIosHint)) return null;

  const dismiss = () => {
    window.localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now()));
    setVisible(false);
  };

  const install = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === "accepted") {
      setVisible(false);
    } else {
      dismiss();
    }
    setInstallEvent(null);
  };

  return (
    <div
      role="dialog"
      aria-label="Install TheoGrader"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-[#e3ddd0] bg-[#faf7f1] p-4 shadow-lg dark:border-[#2e4038] dark:bg-[#14231e]"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/logo.png"
        alt=""
        width={44}
        height={44}
        className="shrink-0 rounded-xl"
      />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[#14231e] dark:text-[#f2f0e6]">
          Install TheoGrader
        </p>
        {showIosHint && !installEvent ? (
          <p className="mt-0.5 flex items-center gap-1 text-xs leading-relaxed text-[#43534b] dark:text-[#aebba9]">
            Tap <Share className="inline h-3.5 w-3.5 shrink-0" aria-hidden />
            Share, then “Add to Home Screen”.
          </p>
        ) : (
          <p className="mt-0.5 text-xs leading-relaxed text-[#43534b] dark:text-[#aebba9]">
            Add it to your home screen for one-tap access to your dashboard.
          </p>
        )}
      </div>
      {installEvent && (
        <button
          type="button"
          onClick={install}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#0b5e57]"
        >
          <Download className="h-4 w-4" aria-hidden />
          Install
        </button>
      )}
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss install prompt"
        className="shrink-0 rounded-lg p-1.5 text-[#43534b] transition-colors hover:bg-[#efe9da] dark:text-[#aebba9] dark:hover:bg-[#1c2f28]"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
