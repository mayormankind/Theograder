/**
 * Shared PWA constants and install-prompt rules.
 *
 * Kept framework-free so the manifest, layout metadata, icon route and
 * install banner all agree, and so the rules are unit-testable.
 */

/** Dark green-black from the marking-desk palette (dark page background). */
export const PWA_THEME_COLOR = "#0c1714";
/** Warm cream paper used across the light theme. */
export const PWA_BACKGROUND_COLOR = "#faf7f1";

export const PWA_NAME = "TheoGrader — AI Exam Grading";
export const PWA_SHORT_NAME = "TheoGrader";
export const PWA_DESCRIPTION =
  "AI-assisted grading for handwritten examination scripts, with lecturer review on every mark.";

/** Signed-in lecturers land on their dashboard; signed-out visits redirect to login. */
export const PWA_START_URL = "/dashboard";

export const PWA_ICONS = [
  { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
  { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
  {
    src: "/pwa-icon/512-maskable",
    sizes: "512x512",
    type: "image/png",
    purpose: "maskable",
  },
] as const;

export const PWA_APPLE_ICON = "/pwa-icon/180";

/** localStorage key holding the epoch-ms time the install banner was dismissed. */
export const INSTALL_DISMISSED_KEY = "theograder-install-dismissed-at";

/** Do not nag: after a dismissal, wait 30 days before offering install again. */
export const INSTALL_DISMISSAL_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

export function isInstallDismissalActive(
  dismissedAt: string | null,
  now: number,
): boolean {
  if (!dismissedAt) return false;
  const parsed = Number(dismissedAt);
  if (!Number.isFinite(parsed) || parsed <= 0) return false;
  return now - parsed < INSTALL_DISMISSAL_COOLDOWN_MS;
}

/**
 * iOS Safari has no beforeinstallprompt; installing is Share → Add to Home
 * Screen. Detect iPhone/iPad Safari (not Chrome/Firefox on iOS, which cannot
 * install either but use different menus).
 */
export function isIosSafari(userAgent: string): boolean {
  const isIos = /iPhone|iPad|iPod/.test(userAgent);
  const isSafari = /Safari/.test(userAgent) && !/CriOS|FxiOS|EdgiOS/.test(userAgent);
  return isIos && isSafari;
}
