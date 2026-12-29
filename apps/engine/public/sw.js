const worker = globalThis;
const CACHE_PREFIX = "driftsplatform-";
const OFFLINE_CACHE = "driftsplatform-offline-v1";
const OFFLINE_URL = "/offline.html";
// Filled by the screen player page, so a screen can reload without network.
const SCREEN_CACHE = "screen-page-v1";

function fromScreenCache(request) {
  return worker
    .fetch(request)
    .catch(() =>
      worker.caches.match(request, { cacheName: SCREEN_CACHE, ignoreVary: true }),
    );
}

worker.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      worker.skipWaiting(),
      worker.caches
        .open(OFFLINE_CACHE)
        .then((cache) => cache.add(new Request(OFFLINE_URL, { cache: "reload" }))),
    ]),
  );
});

worker.addEventListener("activate", (event) => {
  event.waitUntil(
    Promise.all([
      worker.clients.claim(),
      worker.caches.keys().then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter(
              (cacheName) =>
                cacheName.startsWith(CACHE_PREFIX) &&
                cacheName !== OFFLINE_CACHE,
            )
            .map((cacheName) => worker.caches.delete(cacheName)),
        ),
      ),
    ]),
  );
});

worker.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method === "GET" && url.origin === worker.location.origin) {
    if (
      event.request.mode === "navigate" &&
      (url.pathname === "/screen" || url.pathname.startsWith("/screen/"))
    ) {
      event.respondWith(
        fromScreenCache(event.request).then(
          (response) => response ?? worker.caches.match(OFFLINE_URL),
        ),
      );
      return;
    }
    const referrer = event.request.referrer && new URL(event.request.referrer);
    if (
      url.pathname.startsWith("/_next/static/") &&
      referrer &&
      // Fonts are requested by the stylesheet, so their referrer is a static file too.
      (referrer.pathname === "/screen" ||
        referrer.pathname.startsWith("/screen/") ||
        referrer.pathname.startsWith("/_next/static/"))
    ) {
      event.respondWith(
        fromScreenCache(event.request).then((response) => response ?? Response.error()),
      );
      return;
    }
  }

  if (event.request.mode !== "navigate") return;

  event.respondWith(
    worker.fetch(event.request).catch(() =>
      worker.caches
        .match(OFFLINE_URL)
        .then((response) => response ?? Response.error()),
    ),
  );
});
