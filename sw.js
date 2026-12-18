// Oba Split offline cache. tools/build_site.py stamps VERSION with a hash of the files,
// so a new release replaces the old cache the next time the app is opened online.
// The receipt reader (vendor/ocr, ~11 MB) is cached the first time it's used, not at install.
const VERSION = '5379d38a2c2d';
const CACHE = 'oba-split-' + VERSION;
const FILES = ["./", "icon-180.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png", "icon.svg", "index.html", "js/app.js", "js/categories.js", "js/crypto.js", "js/csv.js", "js/fx.js", "js/money.js", "js/receipt-parse.js", "js/store.js", "js/sync.js", "js/ui/account.js", "js/ui/charts.js", "js/ui/common.js", "js/ui/convert.js", "js/ui/expense.js", "js/ui/group.js", "js/ui/importer.js", "js/ui/join.js", "js/ui/receipt.js", "js/ui/search.js", "js/ui/settle.js", "manifest.webmanifest", "styles.css", "vendor/jsqr.js", "vendor/noble.js", "vendor/preact-htm.js", "vendor/qrcode.js"];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('oba-split-') && k !== CACHE && k !== 'oba-split-ocr').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// App files: cache first (works with no signal), refreshed in the background. Rates and relays are never cached here.
self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('.apk')) return;
  const ocr = url.pathname.includes('/vendor/ocr/');
  e.respondWith((async () => {
    const c = await caches.open(ocr ? 'oba-split-ocr' : CACHE);
    const hit = await c.match(req, { ignoreSearch: true });
    if (hit && ocr) return hit;
    const net = fetch(req).then(r => { if (r.ok && r.type === 'basic') c.put(req, r.clone()); return r; });
    if (hit) { net.catch(() => {}); return hit; }
    return net;
  })());
});
