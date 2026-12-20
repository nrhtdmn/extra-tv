/* Extra TV — Service Worker (çevrimdışı uygulama kabuğu) */
const VERSION = 'xtv-v2.0.0';
const SHELL_CACHE = `${VERSION}-shell`;
const RUNTIME_CACHE = `${VERSION}-runtime`;

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/css/app.css',
  './assets/js/store.js',
  './assets/js/schedule.js',
  './assets/js/player.js',
  './assets/js/io.js',
  './assets/js/ui.js',
  './assets/js/app.js',
  './assets/js/admin.js',
  './assets/js/pwa.js',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png'
];

// Uygulamanın çalışması için gereken üçüncü taraf kütüphaneler (Tailwind, hls.js, yazı tipi)
const CDN_HOSTS = ['cdn.tailwindcss.com', 'cdn.jsdelivr.net', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() =>
        caches.open(RUNTIME_CACHE).then((cache) =>
          Promise.all(
            [
              'https://cdn.tailwindcss.com',
              'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js'
            ].map((url) => fetch(url, { mode: 'no-cors' }).then((res) => cache.put(url, res)).catch(() => {}))
          )
        )
      )
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

const isMedia = (url, request) =>
  request.headers.has('range') ||
  request.destination === 'video' ||
  request.destination === 'audio' ||
  /\.(m3u8|ts|m4s|mp4|m4v|webm|mov|mkv|mp3|aac|m4a|ogg|oga|opus|wav|flac)(\?|$)/i.test(url.pathname);

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Canlı yayın ve medya akışları asla önbelleğe alınmaz
  if (isMedia(url, request)) return;

  // Sayfa gezintisi: önce ağ, çevrimdışıysa önbellekteki uygulama
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html').then((r) => r || caches.match('./')))
    );
    return;
  }

  const sameOrigin = url.origin === self.location.origin;
  const isCdn = CDN_HOSTS.includes(url.hostname);
  if (!sameOrigin && !isCdn) return;

  // Eskiyi hemen ver, arka planda güncelle (stale-while-revalidate)
  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((res) => {
          if (res && (res.ok || res.type === 'opaque')) {
            const copy = res.clone();
            caches.open(sameOrigin ? SHELL_CACHE : RUNTIME_CACHE).then((c) => c.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
