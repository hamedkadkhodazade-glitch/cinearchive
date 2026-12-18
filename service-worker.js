const CACHE = "cinearchive-public-v1";
self.addEventListener("activate", function (event) {
  event.waitUntil(self.clients.claim());
});
self.addEventListener("fetch", function (event) {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (!/(?:catalog-data\.js|catalog\.js|styles\.css|api-config\.js|Vazirmatn\.ttf|catalog-details\/[^/]+\.js)$/.test(url.pathname)) return;
  event.respondWith(caches.open(CACHE).then(async function (cache) {
    const saved = await cache.match(event.request);
    if (saved) return saved;
    const response = await fetch(event.request);
    if (response.ok) cache.put(event.request, response.clone());
    return response;
  }));
});
