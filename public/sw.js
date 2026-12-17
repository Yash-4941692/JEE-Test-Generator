// Lightweight PWA Service Worker for Fux your JEE.
// Caches immutable static build assets & icons only; NEVER caches /api/*, /auth/*, or SSR HTML
// so Supabase sessions, OAuth callbacks, and live question/solution data stay fresh.

const CACHE_NAME = "fuxjee-static-v1";
const ICON_ASSETS = [
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icon.svg",
  "/apple-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(ICON_ASSETS))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key.startsWith("fuxjee-") && key !== CACHE_NAME).map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isImmutableStatic(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    url.pathname === "/icon.svg" ||
    url.pathname === "/apple-icon.png"
  );
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;

  if (isImmutableStatic(url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) {
          cache.put(request, response.clone()).catch(() => undefined);
        }
        return response;
      }),
    );
    return;
  }

  // Pass through navigations & dynamic routes cleanly; show a helpful offline
  // notice only if the network itself is unreachable on a document navigation.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · Fux your JEE</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#070b18;color:#e8edf7;display:grid;place-items:center;min-height:100dvh;margin:0;padding:24px;text-align:center}main{max-width:360px}h1{font-size:20px;margin:0 0 8px}p{font-size:14px;color:#94a3b8;line-height:1.5;margin:0 0 20px}button{background:#4f46e5;color:#fff;border:0;border-radius:12px;padding:12px 18px;font-weight:600;font-size:14px;cursor:pointer}</style></head><body><main><h1>You are offline</h1><p>Reconnect to the internet to load your papers, mock tests, and cloud progress.</p><button onclick="location.reload()">Try again</button></main></body></html>`,
            {
              status: 503,
              headers: { "Content-Type": "text/html; charset=utf-8" },
            },
          ),
      ),
    );
  }
});
