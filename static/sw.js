/* Alerta Hídrica Formosa — Offline Service Worker (v3.4.3) */
const SHELL_CACHE = "ahf-shell-v3.4.3";
const DATA_CACHE = "ahf-data-v3.4.3";

const APP_SHELL = [
  "/",
  "/static/styles.css?v=3.4.3",
  "/static/app.js?v=3.4.3",
  "/static/firebase-client.js?v=3.4.3",
  "/static/manifest.json",
  "/static/favicon.svg",
  "/static/apple-touch-icon.png",
  "/static/pwa-192x192.png",
  "/static/pwa-512x512.png",
  "/static/pwa-maskable-512x512.png",
];

const CACHEABLE_API_PREFIXES = [
  "/api/emergency",
  "/api/regions",
  "/api/live/all",
  "/api/geojson/",
  "/api/barrios/ranking",
  "/api/audit",
  "/api/overlay/",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== SHELL_CACHE && k !== DATA_CACHE)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isCacheableApi(url) {
  if (url.pathname.startsWith("/api/assistant")) return false;
  if (url.pathname.startsWith("/api/reports/classify")) return false;
  return CACHEABLE_API_PREFIXES.some((p) => url.pathname.startsWith(p));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache Firebase config stale across deploys
  if (url.pathname === "/firebase-applet-config.json") {
    event.respondWith(
      fetch(req).catch(() => caches.match(req))
    );
    return;
  }

  // Network-first for critical read-only API data so emergency info works offline
  if (isCacheableApi(url)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(DATA_CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const hit = await caches.match(req);
          if (hit) return hit;
          return new Response(
            JSON.stringify({ offline: true, error: "Sin conexión. Mostrando datos locales disponibles." }),
            { status: 503, headers: { "Content-Type": "application/json" } }
          );
        })
    );
    return;
  }

  // Navigation requests: network-first, fall back to cached shell "/"
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((c) => c.put("/", copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const hit = (await caches.match(req)) || (await caches.match("/"));
          if (hit) return hit;
          return new Response(
            `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sin conexión — Alerta Hídrica Formosa</title></head><body style="font-family:sans-serif;padding:24px;background:#0b1324;color:#f8fafc;"><h1>Sin conexión</h1><p>No hay acceso a internet en este momento. Teléfonos de emergencia en Formosa: <strong>Policía 911 · SIPEC 107 · Defensa Civil 103 · Prefectura 106 · Bomberos 100</strong>.</p><button onclick="location.reload()" style="padding:10px 16px;font-weight:700;">Reintentar</button></body></html>`,
            { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } }
          );
        })
    );
    return;
  }

  // Static assets: stale-while-revalidate
  if (url.pathname.startsWith("/static/")) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const net = fetch(req)
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached);
        return cached || net;
      })
    );
  }
});
