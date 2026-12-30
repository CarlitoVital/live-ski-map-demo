// The app on a phone: four big tabs, taps that forgive a gloved or shaking finger, the emergency page, messages,
// speech, and what the device remembers. It starts before the map and works without it: the emergency page needs
// no map data, no WebGL and no network. On a wide screen all of this stays hidden (app.css), and the map is as ever.
import { applyDom, lang, loadLang, num, onLang, pickLang, swissDate, t } from './i18n.js';
import { wgs84ToLv95 } from './geo.js';

const $ = (id) => document.getElementById(id), root = document.documentElement;
export const params = new URLSearchParams(location.search);
// What this copy is. The page says nothing; the app for the stores (mobile/) has a line in its head:
//   <meta name="skimap" content='{"app": true, "feed": "none", "live": "https://.../live/", "web": "https://.../"}'>
// app: it runs in the app: no service worker, nothing to install. feed "none": nobody tells this copy what is
// open, so it does not pretend to know (?feed=none shows that on the page). live: where the weather, the snow
// and the status come from. web: the address in the links one sends.
export const CONFIG = (() => {
  let c = {};
  try { c = JSON.parse(document.querySelector('meta[name="skimap"]')?.content || '{}'); } catch (e) { console.warn('skimap', e.message); }
  if (params.get('feed') === 'none') c.feed = 'none';
  return c;
})();
export const webPage = () => CONFIG.web || `${location.origin}${location.pathname}${location.search}`;
// A file of the live folder. The app takes it from its server; without a network the last one counts, at the very
// first start the one it came with. The page says how old they are. (On the page the service worker does this.)
const LIVE = new URL(CONFIG.live || './live/', import.meta.url);
export async function liveFile(name, cache = 'no-cache') {
  if (!CONFIG.live) {
    if (!navigator.onLine) soon(name);
    return fetch(new URL(name, LIVE), { cache }).catch((e) => { soon(name); throw e; });
  }
  const key = `skimap.file.${name}`;
  try {
    const res = await fetch(new URL(name, LIVE), { cache, signal: AbortSignal.timeout(20000) });
    if (res.ok) {
      const b = await res.clone().blob(), r = new FileReader();
      r.onload = () => { try { localStorage.setItem(key, r.result); } catch { /* full: it goes on without */ } };
      r.readAsDataURL(b);
    }
    if (res.ok || res.status === 404) { missed.delete(name); if (!missed.size) tries = 0; return res; }
  } catch { /* no network */ }
  soon(name);
  let old = null;
  try { old = localStorage.getItem(key); } catch { /* none kept */ }
  return fetch(old || new URL(`./live/${name}`, import.meta.url));
}
// What did not come, for want of a signal, is asked for again: after 20 s, 40 s, 80 s ..., and at once when the signal
// is back. Who needs the file listens for 'skimap-again', with the names.
const missed = new Set();
let tries = 0, waiting = 0;
function again() {
  clearTimeout(waiting); waiting = 0;
  if (document.hidden) { document.addEventListener('visibilitychange', again, { once: true }); return; }
  const names = [...missed];
  missed.clear();
  if (names.length) dispatchEvent(new CustomEvent('skimap-again', { detail: names }));
}
function soon(name) { missed.add(name); if (!waiting) waiting = setTimeout(again, 20e3 * 2 ** Math.min(tries++, 4)); }
addEventListener('online', () => { if (missed.size) { tries = 0; setTimeout(again, 500); } });

// What the visitor asked for and wants to go on when the screen is off: 'guide' (being led), 'day' (counting the
// day). And what they should hear of then. The app listens (mobile/src/native.js); a browser stops with the screen.
const doing = new Set();
export function goesOn(what, on) { if (on) doing.add(what); else doing.delete(what); dispatchEvent(new CustomEvent('skimap-on', { detail: [...doing] })); }
export const isOn = (what) => doing.has(what);
export const tell = (text, id = 1, at = null) => dispatchEvent(new CustomEvent('skimap-tell', { detail: { text, id, at } }));
export const make = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };
export const button = (cls, text, fn) => { const b = make('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };

// a phone, upright or on its side; app.css begins with the same line
const PHONE = matchMedia('(max-width: 760px), (max-height: 540px) and (pointer: coarse)');
export const phone = () => PHONE.matches;

// ------------------------------------------------------------------ what the device remembers
// Settings, home, the marked lifts, a meeting point, the day's sums. Never where the visitor was.
const PRE = 'skimap.', memory = new Map();
export const store = {
  get(k, other = null) {
    if (memory.has(k)) return memory.get(k);
    let v = other;
    try { const s = localStorage.getItem(PRE + k); if (s != null) v = JSON.parse(s); } catch { /* no storage in this frame */ }
    memory.set(k, v);
    return v;
  },
  set(k, v) {
    memory.set(k, v);
    try { if (v == null) localStorage.removeItem(PRE + k); else localStorage.setItem(PRE + k, JSON.stringify(v)); } catch { /* it lasts until the page closes */ }
  },
  clear() {
    memory.clear();
    try { for (const k of Object.keys(localStorage)) if (k.startsWith(PRE)) localStorage.removeItem(k); } catch { /* nothing was kept */ }
  },
};

// ------------------------------------------------------------------ the four tabs, and the pages above them
const TABS = ['today', 'map', 'route', 'sos'], SETTLE = 350;       // ms after a change of page in which a tap is a bounce
const S = { tab: 'today', sub: null, at: -1e9, full: false };
const tabHooks = [], subs = {};
export const onTab = (fn) => tabHooks.push(fn);                    // fn(tab, sub, same): same is a tap on the open tab
export const where = () => ({ tab: S.tab, sub: S.sub });
// what is to be seen of the map: 0 all of it; 1 a strip, it draws only when something changed; 2 nothing, it rests
export const covered = () => (!phone() ? 0 : S.sub || S.tab === 'sos' || (S.tab === 'route' && S.full) ? 2 : S.tab === 'today' ? 1 : 0);
// the route planner fills the screen while one chooses a goal
export function setFull(v) { if (S.full !== v) { S.full = v; S.at = performance.now(); } root.classList.toggle('full', v); }
export function addSub(name, title, fill) { subs[name] = { title, fill }; }
const keep = (push) => { try { history[push ? 'pushState' : 'replaceState']({ tab: S.tab, sub: S.sub }, ''); } catch { /* a sandboxed frame */ } };
export function go(tab, sub = null, { push = true } = {}) {
  const same = tab === S.tab && sub === S.sub;
  S.tab = tab; S.sub = sub;
  if (!same) { S.at = performance.now(); if (phone()) keep(push); }                // a wide screen has no pages to go back to
  root.dataset.tab = tab;
  root.toggleAttribute('data-sub', !!sub);
  for (const id of ['today', 'sos']) $(id).hidden = tab !== id || !!sub;
  $('sub').hidden = !sub;
  if (sub && phone()) { fillSub(); $('sub').scrollTop = 0; $('subTitle').focus({ preventScroll: true }); }
  for (const b of $('bar').children) if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  if (tab === 'sos' && !sub) sosOpen(); else sosClose();
  for (const fn of tabHooks) fn(tab, sub, same);
}
export function fillSub() {
  const p = subs[S.sub];
  if (!p) return;
  $('subTitle').textContent = t(p.title);
  p.fill($('subBody'));
}
export function back() { if (history.state?.sub && history.length > 1) history.back(); else go(S.tab); }
addEventListener('popstate', (e) => { if (e.state?.tab) go(e.state.tab, e.state.sub, { push: false }); });
// another link pasted into the open page: start again with it
addEventListener('hashchange', () => { if (!history.state && /[#&](meet|from|to|tab)=/.test(location.hash)) location.reload(); });
function firstTab() {
  const h = new URLSearchParams(location.hash.slice(1)), asked = h.get('tab');
  if (TABS.includes(history.state?.tab)) return history.state.tab;                 // the page was loaded again
  return TABS.includes(asked) ? asked : h.get('to') || h.get('from') ? 'route' : h.has('meet') ? 'today' : h.has('v') ? 'map' : 'today';
}

// ------------------------------------------------------------------ taps with a glove, or with cold fingers
// A browser drops a tap that slips more than about 15 px, and a trembling finger taps twice. So on a phone: a
// finger that slips up to SLIP still counts, wherever it leaves the button; a tap just after the page has changed
// does not, nor does a second one on the same spot (but for the buttons one taps again and again: zoom, the time).
// On a page that scrolls the browser takes the finger over
// after some 15 px (pointercancel): there a short nudge of up to NUDGE is still a tap, anything more scrolls.
const SLIP = 38, HOLD = 2500, BOUNCE = 400, NUDGE = 26, SHORT = 300;       // px (6 mm), ms, ms, px (4 mm), ms
const TAP = 'button, a[href], summary, label, [role=option]', AGAIN = '#zoomIn, #zoomOut, .step button';
let press = null, recent = null, counted = { x: 0, y: 0, at: -1e9 }, down = { el: null, at: -1e9 };       // down: where the last finger came down
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' || !e.isPrimary || !phone()) return;
  const el = e.target.closest?.(TAP) || null;
  down = { el, at: performance.now() };
  press = recent = el && !el.disabled ? { el, x: e.clientX, y: e.clientY, at: performance.now(), early: performance.now() - S.at < SETTLE, done: 0 } : null;
  if (press && !press.early) el.classList.add('pressed');
}, true);
const release = () => { const p = press; press = null; if (p) setTimeout(() => p.el.classList.remove('pressed'), 130); return p; };
const tapNow = (p) => setTimeout(() => { if (!p.done) { p.made = true; p.el.click(); } }, 45);        // the browser's own click comes first, if it comes
document.addEventListener('pointercancel', () => { const p = release(); if (p) p.taken = true; }, true);
document.addEventListener('touchend', (e) => {
  const p = recent, c = e.changedTouches[0];
  if (p?.taken && !p.early && !p.done && performance.now() - p.at < SHORT && Math.hypot(c.clientX - p.x, c.clientY - p.y) <= NUDGE) { p.taken = false; tapNow(p); }
}, { capture: true, passive: true });
document.addEventListener('pointerup', (e) => {
  if (e.pointerType !== 'touch' || !e.isPrimary) return;
  const p = release();
  if (!p || p.early || Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLIP || performance.now() - p.at > HOLD) return;
  tapNow(p);
}, true);
document.addEventListener('click', (e) => {
  const p = recent, stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  // a sheet that opens under the finger: the browser's click of that same tap would press a button in it
  if (e.isTrusted && e.detail && performance.now() - down.at < HOLD && phone()) { const el = e.target.closest?.(TAP); if (el && el !== down.el) { stop(); return; } }
  if (!p || !p.el.contains(e.target) || performance.now() - p.at > HOLD + 500) return;
  if (p.early || (p.made && e.isTrusted)) { stop(); return; }                       // a bounce, or the browser's click after ours
  if (p.done && e.target === p.el) return;
  if (!p.done) {
    const now = performance.now();
    p.done = now;
    if (p.at - counted.at < BOUNCE && Math.hypot(p.x - counted.x, p.y - counted.y) < 40 && !p.el.matches(AGAIN)) { stop(); return; }
    counted = { x: p.x, y: p.y, at: now };
    navigator.vibrate?.(12);
  }
}, true);

// ------------------------------------------------------------------ messages, speech, the screen
let toastTimer = 0;
export function hideToast() { clearTimeout(toastTimer); $('toast').hidden = true; }
export function toast(text, { label = '', fn = null, stay = false, aloud = false } = {}) {
  if (!phone()) return;
  const box = $('toast');
  box.replaceChildren(make('p', '', text));
  if (label) box.append(button('main', label, () => { hideToast(); fn?.(); }));
  box.append(button('plain', t('app.ok'), hideToast));
  box.hidden = false;
  clearTimeout(toastTimer);
  if (!stay) toastTimer = setTimeout(hideToast, 8000);
  if (aloud) speak(text);
  if (document.hidden && (stay || aloud)) tell(text.replace(/\u00a0/g, ' '));
}
export function speak(text) {
  if (!store.get('voice') || !window.speechSynthesis) return false;
  const u = new SpeechSynthesisUtterance(text.replace(/\u00a0/g, ' '));
  u.lang = lang() === 'de' ? 'de-DE' : 'en-GB';
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
  return true;
}
let lock = null, wanted = false;                                   // the screen stays on while somebody is guided
export async function awake(on) {
  wanted = on;
  try {
    if (on && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } else if (!on && lock) await lock.release();
  } catch { /* not offered here, or the battery is low */ }
}
document.addEventListener('visibilitychange', () => { if (wanted && !document.hidden) awake(true); });
// to the phone's own share sheet; without one, to the clipboard
export async function share(text) {
  if (navigator.share) { try { await navigator.share({ text }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'closed'; } }
  try { await navigator.clipboard.writeText(text); toast(t('app.copied')); return 'copied'; } catch { toast(text, { stay: true }); return 'shown'; }
}

// ------------------------------------------------------------------ the emergency page
// Its own watch on the position, so that it works without the map; what the map knows already shows at once. The
// demo's example position never shows without saying so.
const sos = { watch: null, fix: null, state: null, words: null, known: null };
export function placeWords(fn, known) { sos.words = fn; sos.known = known; if (S.tab === 'sos') sosDraw(); }
function sosOpen() {
  sosDraw();
  if (sos.watch == null) navigator.permissions?.query({ name: 'geolocation' }).then((p) => { if (p.state === 'granted' && S.tab === 'sos') sosWatch(); }, () => {});
}
function sosClose() { if (sos.watch != null) navigator.geolocation.clearWatch(sos.watch); sos.watch = null; }
function sosWatch() {
  if (!navigator.geolocation) { sos.state = 'loc.no'; sosDraw(); return; }
  if (sos.watch != null) return;
  sos.state = 'loc.wait';
  sosDraw();
  sos.watch = navigator.geolocation.watchPosition((p) => {
    const c = p.coords, [E, N] = wgs84ToLv95(c.latitude, c.longitude);
    sos.fix = { lat: c.latitude, lon: c.longitude, E, N, acc: c.accuracy, h: c.altitude, time: p.timestamp || Date.now() };
    sos.state = null;
    sosDraw();
  }, (e) => { if (e.code === 1) { sosClose(); sos.state = 'loc.denied'; } else if (!sos.fix) sos.state = 'loc.none'; sosDraw(); }, { enableHighAccuracy: true, maximumAge: 60000, timeout: 30000 });
}
// {main: "Slope 13, blue", near: "250 m below ...", coord, more, text}
export function sosPlace(f = sos.fix) {
  if (!f) return null;
  // the map's words and heights only where the map is, Swiss coordinates only in Switzerland: elsewhere they mean nothing
  const swiss = f.E > 2480e3 && f.E < 2840e3 && f.N > 1070e3 && f.N < 1300e3;
  const w = sos.words?.(f.E, f.N) || {}, h = w.h ?? f.h, clock = Date.now() - f.time > 120e3 ? swissDate(f.time, { hour: '2-digit', minute: '2-digit' }) : '';      // the time only of an old one
  const gps = f.lat != null ? `${f.lat.toFixed(5)}, ${f.lon.toFixed(5)}` : '', coord = swiss || !gps ? `${num(Math.round(f.E))} / ${num(Math.round(f.N))}` : gps;
  const more = [coord === gps ? '' : gps, h != null ? `${num(Math.round(h))}\u00a0m` : '', f.acc ? t('sos.exact', { m: num(Math.max(1, Math.round(f.acc))) }) : '', clock].filter(Boolean).join(' · ');
  return { main: w.main || '', near: w.near || '', coord, more, text: [t('sos.message'), [w.main, w.near].filter(Boolean).join(', '), `${coord === gps ? 'GPS' : t('card.lv95')}: ${coord}`, more].filter(Boolean).join('\n') };
}
function sosDraw() {
  const known = sos.known?.(), use = sos.fix && !(known && !known.example && known.time > sos.fix.time + 5000) ? sos.fix : known, example = use?.example, p = sosPlace(use);
  const box = $('sosPlace').cloneNode(false), put = () => { if (!$('sosPlace').isEqualNode(box)) $('sosPlace').replaceChildren(...box.childNodes); };       // what says the same stays
  const ask = button('main', t(sos.state === 'loc.wait' ? 'loc.wait' : 'sos.show'), sosWatch);
  if (!p) { box.replaceChildren(...(sos.state && sos.state !== 'loc.wait' ? [make('p', '', t(sos.state))] : []), ask); put(); return; }
  const send = button('main', t('sos.send'), () => share(example ? `${t('loc.exampleOn')}\n${p.text}` : p.text));
  box.replaceChildren(...(example ? [make('p', 'demo-tag', t('loc.exampleOn'))] : []), ...(p.main ? [make('p', 'sos-main', p.main)] : []), ...(p.near ? [make('p', 'sos-near', p.near)] : []),
    make('p', 'sos-coord', p.coord), make('p', 'sos-more', p.more), send, ...(example ? [ask] : []));
  put();
}

// the piste rescue's own number, from <meta name="patrol" content="+41 81 ...">: then its button comes first
const patrol = document.querySelector('meta[name="patrol"]')?.content.trim() || '';
function patrolButton() {
  if (!/^\+?[\d ]{3,}$/.test(patrol)) return;
  const a = make('a', 'call'), text = make('span'), first = document.querySelector('#sos .call');
  a.href = `tel:${patrol.replace(/ /g, '')}`; a.id = 'sosPatrolCall';
  text.append(make('b', '', t('sos.callPatrol')), make('small', '', patrol));
  a.append(first.querySelector('svg').cloneNode(true), text);
  $('sosPatrolCall')?.remove();
  document.querySelector('#sos .call').before(a);
  document.querySelector('.patrol').hidden = true;
}

// ------------------------------------------------------------------ on the home screen, and without a network
const app = { install: null, offline: false, update: null };
export const appState = () => ({ ...app, ...(CONFIG.app && { offline: true }), standalone: !!CONFIG.app || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true });
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); app.install = e; if (S.sub === 'settings') fillSub(); });
export async function install() { const e = app.install; app.install = null; e?.prompt(); await e?.userChoice; if (S.sub === 'settings') fillSub(); }
const own = new URL('./', import.meta.url).href;
// after the page has loaded: the service worker keeps what it used, so that the next start works without a network
export function keepOffline() {
  if (!app.worker) return;
  navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ keep: performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(own) && !/\/live\//.test(u)) }));
}
async function startWorker() {
  // only on a phone; on a developer's own computer only when asked (?sw), so that no old file comes back while working
  if (CONFIG.app || !phone() || !('serviceWorker' in navigator) || !isSecureContext || (/^(localhost|127\.|\[::1\])/.test(location.hostname) && !params.has('sw'))) return;
  try {
    const reg = await navigator.serviceWorker.register(new URL('sw.js', import.meta.url));
    app.worker = true;
    const fresh = (w) => w?.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) { app.update = w; toast(t('app.update'), { label: t('app.restart'), fn: () => w.postMessage({ go: true }), stay: true }); }
    });
    fresh(reg.installing);
    reg.addEventListener('updatefound', () => fresh(reg.installing));
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.kept != null) { app.offline = true; if (S.sub === 'settings') fillSub(); } });
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (app.update) location.reload(); });
  } catch (e) { console.warn('offline', e.message); }
}
// the map can't start (no WebGL, no data): the first page says so; the emergency page works all the same
addEventListener('skimap-failed', () => { $('tdState').textContent = t('app.failed'); });
// the map's code did not even begin: a browser too old for it, or a file that got lost on the way
export const begun = { map: false };
const langP = loadLang(pickLang());
addEventListener('load', async () => {
  if (begun.map) return;
  await langP.catch(() => {});
  dispatchEvent(new Event('skimap-failed'));
  const key = HTMLScriptElement.supports?.('importmap') ? 'load.files' : 'load.old';
  $('loadText').dataset.t = key; $('loadText').textContent = t(key); $('tdState').textContent += ` ${t(key)}`;
});

// ------------------------------------------------------------------ start
for (const b of $('bar').children) b.addEventListener('click', () => go(b.dataset.tab));
$('subBack').addEventListener('click', back);
$('heroMap').addEventListener('click', () => go('map'));
langP.then(() => {
  for (const id of ['bar', 'today', 'sos', 'sub']) applyDom($(id));
  patrolButton();
  onLang(() => { patrolButton(); sosDraw(); if (S.sub) fillSub(); });
  go(firstTab(), null, { push: false });
  keep(false);
  startWorker();
}, (e) => console.warn('language', e.message));
navigator.getBattery?.().then((b) => {
  let asked = false;
  const low = () => {
    if (asked || b.charging || b.level > 0.3 || store.get('saver')) return;
    asked = true;
    toast(t('app.battery', { n: Math.round(b.level * 100) }), { label: t('app.saverOn'), fn: () => dispatchEvent(new CustomEvent('skimap-saver', { detail: true })), stay: true });
  };
  b.addEventListener('levelchange', low);
  setTimeout(low, 20e3);
}, () => {});
