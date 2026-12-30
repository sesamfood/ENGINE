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

worker.addEventListener("push", (event) => {
  // Phones withdraw the permission if a push shows nothing, so unreadable data shows the name.
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {}
  const { title, body, tag, url } = message;
  event.waitUntil(
    worker.registration.showNotification(title ?? "SESAM FAMILY", {
      body,
      tag,
      icon: "/icons/app-icon-192.png",
      data: { url: url ?? "/" },
    }),
  );
});

worker.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const { href } = new URL(event.notification.data?.url ?? "/", worker.location.origin);
  event.waitUntil(
    worker.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (pages) => {
      const page = pages[0];
      if (!page) return worker.clients.openWindow(href);
      await page.focus().catch(() => undefined);
      // A form being filled in stays as it is. The person can go to the front page after.
      if (new URL(page.url).pathname === "/welcome") return;
      return page.navigate(href).catch(() => worker.clients.openWindow(href));
    }),
  );
});
