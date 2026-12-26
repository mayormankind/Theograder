"use client";

export type PushPermissionState = NotificationPermission | "unsupported";

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function isIosDevice(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /iPhone|iPad|iPod/.test(navigator.userAgent)
  );
}

export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function pushPermission(): PushPermissionState {
  return isPushSupported() ? Notification.permission : "unsupported";
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

async function getRegistration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  return navigator.serviceWorker.register("/sw.js", { scope: "/" });
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const registration = await getRegistration();
  return registration.pushManager.getSubscription();
}

async function fetchPushConfig(): Promise<{ configured: boolean; publicKey: string | null }> {
  const response = await fetch("/api/push/config", { cache: "no-store" });
  if (!response.ok) return { configured: false, publicKey: null };
  return response.json();
}

export async function isPushServerConfigured(): Promise<boolean> {
  try {
    const config = await fetchPushConfig();
    return config.configured && Boolean(config.publicKey);
  } catch {
    return false;
  }
}

function subscriptionPayload(subscription: PushSubscription) {
  return {
    subscription: subscription.toJSON(),
    deviceLabel: isIosDevice()
      ? "iPhone or iPad"
      : /Android/i.test(navigator.userAgent)
        ? "Android device"
        : "This device",
  };
}

export async function enablePushOnThisDevice(): Promise<PushSubscription> {
  if (!isPushSupported()) throw new Error("Push notifications are not supported here.");
  if (isIosDevice() && !isStandalonePwa()) {
    throw new Error("Install TheoGrader to your Home Screen, then open it from there to enable notifications.");
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was not granted.");
  }
  const config = await fetchPushConfig();
  if (!config.configured || !config.publicKey) {
    throw new Error("Push notifications are unavailable until setup is complete.");
  }
  const registration = await getRegistration();
  let subscription = await registration.pushManager.getSubscription();
  let createdHere = false;
  if (subscription) {
    // VAPID key rotation: a subscription bound to an old server key
    // can never receive pushes from the new key, so resubscribe.
    const existingKey = subscription.options?.applicationServerKey;
    const expected = urlBase64ToUint8Array(config.publicKey);
    const matches =
      existingKey !== null &&
      existingKey !== undefined &&
      new Uint8Array(existingKey as ArrayBuffer).length === expected.length &&
      new Uint8Array(existingKey as ArrayBuffer).every(
        (byte, index) => byte === expected[index],
      );
    if (!matches) {
      await subscription.unsubscribe().catch(() => false);
      subscription = null;
    }
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.publicKey) as BufferSource,
    });
    createdHere = true;
  }
  let response = await fetch("/api/push/subscriptions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...subscriptionPayload(subscription), enable: true }),
  });
  if (!response.ok) {
    const first = await response.clone().json().catch(() => ({}));
    if (first.code === "PUSH_PROOF_REQUIRED") {
      // Device-possession proof: a code is pushed to this device and
      // the person holding it enters it to move the subscription.
      const challengeResponse = await fetch("/api/push/subscriptions/challenge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
      const challenge = await challengeResponse.json().catch(() => ({}));
      if (!challengeResponse.ok || !challenge.challengeId) {
        throw new Error(challenge.error || "Could not send a confirmation code to this device.");
      }
      const code = window.prompt(
        "This device was registered to another account. Enter the 6-digit code from the notification just sent to this device:",
      );
      if (!code) throw new Error("Device confirmation was cancelled.");
      response = await fetch("/api/push/subscriptions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...subscriptionPayload(subscription),
          enable: true,
          challengeId: challenge.challengeId,
          challengeCode: code.trim(),
        }),
      });
    }
  }
  if (!response.ok) {
    // A failed enable must not destroy a subscription that already
    // existed; only roll back one created by this attempt.
    if (createdHere) await subscription.unsubscribe().catch(() => false);
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || "Could not finish enabling notifications.");
  }
  try {
    window.localStorage.setItem("theograder-push-endpoint", subscription.endpoint);
  } catch {}
  return subscription;
}

export async function disablePushOnThisDevice(): Promise<void> {
  const subscription = await getCurrentPushSubscription();
  if (subscription) {
    await fetch("/api/push/subscriptions", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    }).catch(() => null);
    await subscription.unsubscribe().catch(() => false);
  }
}

export async function syncExistingPushSubscription(): Promise<void> {
  try {
    if (!isPushSupported() || Notification.permission !== "granted") return;
    if (!(await isPushServerConfigured())) return;
    const subscription = await getCurrentPushSubscription();
    if (!subscription) return;
    let knownEndpoint: string | null = null;
    try {
      knownEndpoint = window.localStorage.getItem("theograder-push-endpoint");
    } catch {}
    if (knownEndpoint && knownEndpoint !== subscription.endpoint) {
      // Browser rotated the subscription: prove the old endpoint so
      // rotation works even at the per-user device cap.
      const rotated = await fetch("/api/push/subscriptions/rotate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...subscriptionPayload(subscription),
          oldEndpoint: knownEndpoint,
        }),
      }).catch(() => null);
      if (rotated?.ok) {
        try {
          window.localStorage.setItem("theograder-push-endpoint", subscription.endpoint);
        } catch {}
        return;
      }
    }
    const synced = await fetch("/api/push/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(subscriptionPayload(subscription)),
    });
    if (synced.ok) {
      try {
        window.localStorage.setItem("theograder-push-endpoint", subscription.endpoint);
      } catch {}
    }
  } catch {
    // Sync is a safety net for account switching/rotation; never break the app.
  }
}

export async function sendTestPush(): Promise<void> {
  const subscription = await getCurrentPushSubscription();
  if (!subscription) throw new Error("Enable push on this device first.");
  const response = await fetch("/api/push/test", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.sent < 1) {
    throw new Error(data.error || "Test notification could not be delivered.");
  }
}

export interface LogoutFetchOptions {
  /** Current browser endpoint plus distinct stored endpoint. */
  pushEndpoints: string[];
  /**
   * True while browser cleanup is not yet confirmed (subscription
   * unread or not yet unsubscribed): the server revokes, deletes
   * both owned rows, clears the session cookie and sets a bounded
   * dedicated cleanup cookie, so a retry still carries the
   * identity needed to delete the actual row even if dashboard
   * polling 401s in between. False is the confirm call that
   * clears both cookies.
   */
  browserCleanupPending: boolean;
}

export interface LogoutCleanupDeps {
  getSubscription: () => Promise<{ endpoint: string; unsubscribe: () => Promise<boolean> } | null>;
  getStoredEndpoint?: () => string | null;
  fetchLogout: (options: LogoutFetchOptions) => Promise<Response>;
  clearStoredEndpoint: () => void;
}

function cleanupIncomplete(code: string, error: string): Response {
  return new Response(
    JSON.stringify({ error, code, loggedOut: true }),
    { status: 503, headers: { "Content-Type": "application/json" } },
  );
}

/**
 * Logout cleanup ordering (rounds 5-7): BOTH the current browser
 * endpoint and any distinct stored endpoint are sent, so a stale
 * stored endpoint can never shadow the actual subscription row.
 * While browser cleanup is unconfirmed the server is told
 * cleanup is pending (browserCleanupPending): revocation and row
 * deletion happen, the session cookie is cleared, and a bounded
 * cleanup-only cookie retains the identity a retry needs. Only
 * after unsubscribe succeeds (or there is provably no
 * subscription) does a confirm call clear the cookies and the
 * stored endpoint. Any failure preserves the stored endpoint and
 * surfaces a retryable incomplete state, so the still-live
 * browser subscription cannot silently sync to the next account
 * on a shared device.
 */
export async function performLogoutCleanup(
  deps: LogoutCleanupDeps,
): Promise<Response> {
  let subscription: Awaited<ReturnType<LogoutCleanupDeps["getSubscription"]>> = null;
  let subscriptionReadFailed = false;
  try {
    subscription = await deps.getSubscription();
  } catch {
    subscription = null;
    subscriptionReadFailed = true;
  }
  let storedEndpoint: string | null = null;
  try {
    storedEndpoint = deps.getStoredEndpoint?.() ?? null;
  } catch {
    storedEndpoint = null;
  }
  const pushEndpoints = [
    ...new Set(
      [subscription?.endpoint, storedEndpoint].filter(
        (endpoint): endpoint is string => Boolean(endpoint),
      ),
    ),
  ];
  const browserCleanupPending = subscriptionReadFailed || Boolean(subscription);
  const response = await deps.fetchLogout({
    pushEndpoints,
    browserCleanupPending,
  });
  if (!response.ok) return response;
  if (!browserCleanupPending) {
    deps.clearStoredEndpoint();
    return response;
  }
  if (subscriptionReadFailed) {
    return cleanupIncomplete(
      "PUSH_CLEANUP_INCOMPLETE",
      "You are logged out, but this device's notifications could not be checked. Please retry logout to finish cleanup.",
    );
  }
  const unsubscribed = await subscription!
    .unsubscribe()
    .catch(() => false);
  if (!unsubscribed) {
    return cleanupIncomplete(
      "PUSH_UNSUBSCRIBE_FAILED",
      "You are logged out, but this device's notifications could not be removed. Please retry logout to finish cleanup.",
    );
  }
  // Browser cleanup confirmed: second call deletes both rows again
  // (idempotent) under the retained cleanup identity and clears
  // both cookies. A failure here preserves evidence for retry.
  let confirm: Response;
  try {
    confirm = await deps.fetchLogout({
      pushEndpoints,
      browserCleanupPending: false,
    });
  } catch {
    return cleanupIncomplete(
      "PUSH_CLEANUP_INCOMPLETE",
      "You are logged out, but this device's notifications could not be checked. Please retry logout to finish cleanup.",
    );
  }
  if (!confirm.ok) return confirm;
  deps.clearStoredEndpoint();
  return confirm;
}

export async function logoutWithPushCleanup(): Promise<Response> {
  return performLogoutCleanup({
    getSubscription: getCurrentPushSubscription,
    getStoredEndpoint: () => {
      try {
        return window.localStorage.getItem("theograder-push-endpoint");
      } catch {
        return null;
      }
    },
    fetchLogout: ({ pushEndpoints, browserCleanupPending }) =>
      fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pushEndpoints,
          // Back-compat single-endpoint field for older servers.
          pushEndpoint: pushEndpoints[0],
          browserCleanupPending,
        }),
      }),
    clearStoredEndpoint: () => {
      try {
        window.localStorage.removeItem("theograder-push-endpoint");
      } catch {}
    },
  });
}
