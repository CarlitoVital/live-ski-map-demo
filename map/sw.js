// The app without a network. The first visit loads as ever; then this keeps what the page used, so that the next
// start needs no network: the page and its code, the map's data and its pictures. Status and weather always come
// from the network when there is one (at most 4 s), else the last ones, and the page says how old they are.
//
// tools/live/build_site.py writes the two versions (a hash of the files) and the list of the code. The code of a
// version is taken in whole or not at all: old and new files never mix. Without the build ("dev") the network
// comes first for everything, so nobody who works on the map gets an old file.
const CODE = 'dev', DATA = 'dev', FILES = [];
const code = `skimap-code-${CODE}`, data = `skimap-data-${DATA}`, live = 'skimap-live', WAIT = 4000;
const root = new URL('./', self.location).href;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => { if (FILES.length) await (await caches.open(code)).addAll(FILES.map((f) => new Request(new URL(f, root), { cache: 'reload' }))); })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('skimap-') && ![code, data, live].includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});
const name = (url) => url.slice(root.length).replace(/[?#].*$/, '');
const store = (n) => (n.startsWith('live/') ? live : n.startsWith('data/') ? data : code);
const key = (url) => new Request(root + (name(url) || 'index.html'));

self.addEventListener('message', (e) => {
  if (e.data?.go) self.skipWaiting();
  if (e.data?.keep) {
    // what the page has loaded, from the browser's own cache; the pictures come in the size this device uses
    e.waitUntil((async () => {
      let kept = 0;
      for (const url of [root, ...e.data.keep]) {
        if (!url.startsWith(root)) continue;
        const cache = await caches.open(store(name(url)));
        if (await cache.match(key(url))) { kept++; continue; }
        try { const res = await fetch(url); if (res.ok) { await cache.put(key(url), res); kept++; } } catch { /* next time */ }
      }
      e.source?.postMessage({ kept });
    })());
  }
});
async function first(req, cache, k, ms) {                       // the network, then what is kept
  try {
    const res = await Promise.race([fetch(req), ...(ms ? [new Promise((_, no) => { setTimeout(() => no(new Error('slow')), ms); })] : [])]);
    if (res.ok) cache.put(k, res.clone());
    return res;
  } catch (err) {
    const old = await cache.match(k);
    if (old) return old;
    if (ms) return fetch(req);                                   // slow, and nothing kept: wait for it after all
    throw err;
  }
}
self.addEventListener('fetch', (e) => {
  const { request: req } = e;
  if (req.method !== 'GET' || !req.url.startsWith(root)) return;
  const n = name(req.url), k = key(req.url);
  e.respondWith((async () => {
    const cache = await caches.open(store(n));
    if (n.startsWith('live/')) return first(req, cache, k, WAIT);
    if ((n.startsWith('data/') ? DATA : CODE) === 'dev') return first(req, cache, k, 0);
    const old = await cache.match(k);
    if (old) return old;
    const res = await fetch(req);
    if (res.ok) cache.put(k, res.clone());
    return res;
  })());
});
