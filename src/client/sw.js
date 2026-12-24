// Lets the app open without a connection. The build fills in the two constants.
// It never stores API answers: workspace data is kept separately and removed at logout.
const VERSION = "__VERSION__";
const FILES = __FILES__;
const CACHE = `boithok-${VERSION}`;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

async function openPage(request) {
  const kept = () => caches.match("/", { cacheName: CACHE });
  const slow = new Promise((resolve) => setTimeout(resolve, 4000)).then(kept);
  try {
    return (await Promise.race([fetch(request), slow])) ?? (await fetch(request));
  } catch {
    return (await kept()) ?? Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
  if (request.mode === "navigate") event.respondWith(openPage(request));
  else event.respondWith(caches.match(request, { cacheName: CACHE }).then((kept) => kept ?? fetch(request)));
});
