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

export interface LogoutCleanupDeps {
  getSubscription: () => Promise<{ endpoint: string; unsubscribe: () => Promise<boolean> } | null>;
  fetchLogout: (pushEndpoint: string | undefined) => Promise<Response>;
  clearStoredEndpoint: () => void;
}

/**
 * Logout cleanup ordering (round 5): the browser subscription and
 * the stored endpoint are removed ONLY after the server confirms
 * logout (session revoked + server-side push row deleted). On any
 * failure — non-OK response or a thrown fetch — both are preserved
 * exactly as they were, so pressing logout again can retry the
 * whole cleanup instead of finding the subscription already gone
 * while the server still holds it.
 */
export async function performLogoutCleanup(
  deps: LogoutCleanupDeps,
): Promise<Response> {
  let subscription: Awaited<ReturnType<LogoutCleanupDeps["getSubscription"]>> = null;
  try {
    subscription = await deps.getSubscription();
  } catch {
    subscription = null;
  }
  const response = await deps.fetchLogout(subscription?.endpoint);
  if (!response.ok) return response;
  await subscription?.unsubscribe().catch(() => false);
  deps.clearStoredEndpoint();
  return response;
}

export async function logoutWithPushCleanup(): Promise<Response> {
  return performLogoutCleanup({
    getSubscription: getCurrentPushSubscription,
    fetchLogout: (pushEndpoint) =>
      fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pushEndpoint }),
      }),
    clearStoredEndpoint: () => {
      try {
        window.localStorage.removeItem("theograder-push-endpoint");
      } catch {}
    },
  });
}
