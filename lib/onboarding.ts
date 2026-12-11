// Helpers for the first-time onboarding tour.
//
// The tour itself lives in components/dashboard/OnboardingTour.tsx and is
// mounted once in the dashboard layout. Any page inside the dashboard can
// reopen it by calling showTourAgain(): it clears the server-side dismissed
// flag for the signed-in user and then asks the mounted tour to open.

export const SHOW_TOUR_EVENT = "theograder:show-tour";

// Export is the one tour step with no server-side event to read back:
// nothing records that a results export happened. So the tour records it
// itself, in this browser only: when the user finishes the Export step of
// the tour, the tour marks it done here. It is tour progress, not a
// permanent record, and it deliberately does not pretend an export was
// verified server-side.
export const TOUR_EXPORT_DONE_KEY = "theograder:tour-export-done";

export function hasTourExportDone(): boolean {
  try {
    return window.sessionStorage.getItem(TOUR_EXPORT_DONE_KEY) === "1";
  } catch {
    return false;
  }
}

export function markTourExportDone(): void {
  try {
    window.sessionStorage.setItem(TOUR_EXPORT_DONE_KEY, "1");
  } catch {
    // Tour progress is a nice-to-have; a blocked sessionStorage must
    // never break the tour.
  }
}

export async function showTourAgain(): Promise<void> {
  const response = await fetch("/api/settings/onboarding", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dismissed: false }),
  });

  if (!response.ok) {
    throw new Error("Could not reopen the tour. Please try again.");
  }

  window.dispatchEvent(new Event(SHOW_TOUR_EVENT));
}
