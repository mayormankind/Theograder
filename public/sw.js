/*
 * TheoGrader service worker.
 *
 * Safety rules:
 * - Authenticated pages (/dashboard, /auth) and every /api/ response are
 *   NEVER cached. Exam scripts, results and account data must not sit in a
 *   browser cache on a shared lecturer laptop.
 * - Navigations are network-first and their HTML is not stored; offline
 *   navigations fall back to the precached /offline page.
 * - Only static assets are cached: Next.js build chunks, fonts, the logo
 *   and PWA icons, with stale-while-revalidate so updates land quickly.
 */

const CACHE_VERSION = "theograder-pwa-v2";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const OFFLINE_URL = "/offline";

const PRECACHE_URLS = [OFFLINE_URL, "/logo.png", "/pwa-icon/192", "/pwa-icon/512"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== STATIC_CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isSensitivePath(pathname) {
  return (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/auth")
  );
}

function isStaticAsset(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/pwa-icon/") ||
    url.pathname === "/logo.png" ||
    url.pathname === "/logofull.png" ||
    /\.(?:js|css|woff2?|png|jpg|jpeg|svg|webp|ico)$/.test(url.pathname)
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Sensitive routes always go straight to the network, untouched.
  if (isSensitivePath(url.pathname)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(STATIC_CACHE);
        const offline = await cache.match(OFFLINE_URL);
        return (
          offline ??
          new Response("You are offline.", {
            status: 503,
            headers: { "Content-Type": "text/plain" },
          })
        );
      }),
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const network = fetch(request)
          .then((response) => {
            if (response.ok) cache.put(request, response.clone());
            return response;
          })
          .catch(() => cached);
        // Serve the cached copy immediately when we have one, refresh behind it.
        return cached ?? network;
      }),
    );
  }
});


const PUSH_ALLOWED_PATHS = new Set([
  "/dashboard",
  "/dashboard/scripts",
  "/dashboard/results",
  "/dashboard/settings",
]);

function safePushUrl(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//")) {
    return "/dashboard";
  }
  try {
    const url = new URL(value, self.location.origin);
    if (url.origin !== self.location.origin || !PUSH_ALLOWED_PATHS.has(url.pathname)) {
      return "/dashboard";
    }
    const clean = new URLSearchParams();
    for (const [key, value] of url.searchParams.entries()) {
      if (!["scriptId", "examId", "tab"].includes(key)) return url.pathname;
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(value)) return url.pathname;
      clean.set(key, value);
    }
    const query = clean.toString();
    return query ? `${url.pathname}?${query}` : url.pathname;
  } catch {
    return "/dashboard";
  }
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = {};
  }
  const title =
    typeof payload.title === "string" && payload.title.trim()
      ? payload.title.slice(0, 80)
      : "TheoGrader";
  const body =
    typeof payload.body === "string" && payload.body.trim()
      ? payload.body.slice(0, 180)
      : "Open TheoGrader to see the latest grading update.";
  const url = safePushUrl(payload.url);
  const tag =
    typeof payload.tag === "string" && payload.tag.trim()
      ? payload.tag.replace(/[^A-Za-z0-9:_-]/g, "-").slice(0, 120)
      : "theograder-update";
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/pwa-icon/192",
      badge: "/pwa-icon/192",
      tag,
      renotify: false,
      data: { url, eventType: payload.eventType || "update" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetPath = safePushUrl(event.notification.data?.url);
  const targetUrl = new URL(targetPath, self.location.origin).href;
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clients) => {
        for (const client of clients) {
          if (new URL(client.url).origin !== self.location.origin) continue;
          if ("navigate" in client) {
            await client.navigate(targetUrl).catch(() => null);
          }
          return client.focus();
        }
        return self.clients.openWindow(targetUrl);
      }),
  );
});

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const configResponse = await fetch("/api/push/config", {
          credentials: "same-origin",
        });
        if (!configResponse.ok) return;
        const config = await configResponse.json();
        if (!config.configured || !config.publicKey) return;
        const subscription =
          event.newSubscription ||
          (await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(config.publicKey),
          }));
        await fetch("/api/push/subscriptions/rotate", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            oldEndpoint: event.oldSubscription?.endpoint,
            subscription: subscription.toJSON(),
          }),
        });
      } catch {
        // If auth has expired, the next signed-in dashboard sync repairs it.
      }
    })(),
  );
});
