// The app no longer works offline. This replaces a service worker that an older build installed: it takes over,
// deletes every cache, unregisters itself and reloads its open pages once. The app never registers it.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      await Promise.all((await caches.keys()).map((key) => caches.delete(key)));
      const pages = await self.clients.matchAll({ type: "window" });
      await self.registration.unregister();
      await Promise.all(pages.map((page) => page.navigate(page.url).catch(() => {})));
    })()
  );
});
