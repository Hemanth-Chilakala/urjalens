// Cache only the immutable application and static shell. No requests to
// the API, session tokens, uploads or audit results enter Cache Storage.
const cacheName = "urjalens-shell-__BUILD__";
const assets = __ASSETS__;
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(cacheName).then(cache =>
      cache.addAll(assets.map(url => new Request(url, { cache: "reload" }))),
    ),
  );
});
self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys())
      if (key.startsWith("urjalens-shell-") && key !== cacheName) await caches.delete(key);
    await self.clients.claim();
  })());
});
self.addEventListener("fetch", event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || /^\/api(\/|$)/.test(url.pathname)) return;
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(async () => (await caches.open(cacheName)).match("/index.html", { ignoreVary: true })));
  } else if (assets.includes(url.pathname) && !url.search) {
    event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(req, { ignoreVary: true })) || fetch(req)));
  }
});
