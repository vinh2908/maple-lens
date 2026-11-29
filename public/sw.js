const SHELL_CACHE = "maple-shell-v1";
const STATIC_CACHE = "maple-static-v1";

const PRECACHE_URLS = [
  "/offline.html",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-512-maskable.png",
  "/icon.svg",
  "/demo-challenge.svg",
];

function isSensitivePath(pathname) {
  return pathname.startsWith("/api/") || pathname === "/admin" || pathname.startsWith("/admin/");
}

function isSensitiveResponse(response) {
  if (!response || !response.ok || response.type !== "basic") return true;
  if (response.headers.has("set-cookie")) return true;
  const cc = (response.headers.get("cache-control") || "").toLowerCase();
  return cc.includes("no-store") || cc.includes("private");
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== STATIC_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (isSensitivePath(url.pathname)) return;
  if (
    request.headers.has("authorization") ||
    request.headers.has("x-app-token") ||
    request.headers.has("x-admin-password")
  ) {
    return;
  }

  // Navigation requests: network-first, fallback to static offline page on network failure
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const offline = await caches.match("/offline.html");
        return (
          offline ||
          new Response("Mất mạng — cần mạng để phân tích", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          })
        );
      })
    );
    return;
  }

  // Hashed static assets: cache-first
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(request).then(async (cached) => {
        if (cached) return cached;
        const response = await fetch(request);
        if (!isSensitiveResponse(response)) {
          const cache = await caches.open(STATIC_CACHE);
          cache.put(request, response.clone());
        }
        return response;
      })
    );
    return;
  }

  // App shell assets & non-API pages: stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkPromise = fetch(request)
        .then(async (response) => {
          if (!isSensitiveResponse(response)) {
            const cache = await caches.open(SHELL_CACHE);
            cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkPromise;
    })
  );
});
