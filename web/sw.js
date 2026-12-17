// Keeps proposal images on the device once seen: they are content-addressed, so a cached copy is never stale.
// Nothing else is cached here. The cache is dropped on log out.
const CACHE = "kyu-proposals";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || !/^\/api\/proposals\/\d+\/a\/[0-9a-f]+$/.test(u.pathname)) return;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const hit = await c.match(e.request);
    if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok) c.put(e.request, r.clone());
    return r;
  }));
});
