const worker = globalThis;
const OFFLINE_CACHE = "offline-v1";
const OFFLINE_URL = "/offline.html";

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
  event.waitUntil(worker.clients.claim());
});

worker.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    worker.fetch(event.request).catch(() =>
      worker.caches
        .match(OFFLINE_URL)
        .then((response) => response ?? Response.error()),
    ),
  );
});
