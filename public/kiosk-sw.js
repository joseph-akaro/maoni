// Kiosk service worker (scope /k). Keeps the kiosk app itself available offline;
// responses are queued by the app in IndexedDB, never by this worker.
// - Kiosk pages: network first, so a new release arrives when online; saved copy when offline.
// - /_next/static/*: cache first (file names are content-hashed, so never stale).
// - API calls are not touched: the app decides what to do when they fail.

const CACHE = "sikia-kiosk-v1";
const SHELL = ["/k", "/k/help", "/kiosk.webmanifest", "/kiosk-icon.svg"];

async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  // Also save the scripts and styles the kiosk page needs, so the very first
  // offline start works without waiting for a second online visit.
  for (const page of ["/k", "/k/help"]) {
    const response = await cache.match(page);
    if (!response) continue;
    const html = await response.text();
    const assets = new Set(html.match(/\/_next\/static\/[^"'\s\\)]+/g) ?? []);
    await Promise.all([...assets].map((url) => cache.add(url).catch(() => undefined)));
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(new URL(request.url).pathname, response.clone());
    return response;
  } catch {
    const path = new URL(request.url).pathname;
    return (await cache.match(path)) ?? (await cache.match("/k")) ?? Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate" && (url.pathname === "/k" || url.pathname.startsWith("/k/"))) {
    event.respondWith(networkFirst(request));
  } else if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
  } else if (SHELL.includes(url.pathname)) {
    event.respondWith(networkFirst(request));
  }
});
