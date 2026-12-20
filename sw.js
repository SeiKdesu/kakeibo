// オフラインで開けるように、アプリのファイルだけを端末にしまっておく。
// 家計簿のデータには触れない（データは IndexedDB にあり、ここでは扱わない）。
const VERSION = '1.0.8';
const CACHE = `kakeibo-app-${VERSION}`;
const FILES = [
  './',
  'index.html',
  'app.css',
  'js/app.js',
  'js/parse.js',
  'js/agent.js',
  'js/db.js',
  'js/backup.js',
  'js/city.js',
  'manifest.webmanifest',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('kakeibo-app-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// 同じサイトのファイルだけを、しまってある版から返す（ほかのサイトへは一切取りに行かない）。
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true })
      .then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : undefined))
      .then((hit) => hit || fetch(req)),
  );
});
