// Service worker: offline-first cache of the app shell.
// Bump VERSION on every release so phones pick up the new files.
const VERSION = "0.2.0";
const CACHE = `gym-${VERSION}`;
const SHELL = ["./", "index.html", "logic.js", "db.js", "app.js", "style.css", "manifest.webmanifest",
  "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // Apps Script и пр. — мимо кэша
  e.respondWith(caches.match(e.request, { ignoreSearch: true })
    .then((hit) => hit || fetch(e.request)));
});

self.addEventListener("message", (e) => {
  if (e.data === "version") e.source.postMessage({ version: VERSION });
});
