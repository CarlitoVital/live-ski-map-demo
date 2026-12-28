// The page's text, one file per language: lang/en.json and lang/de.json. The address says which (?lang=de),
// else the choice made on this device, else the device's own language, else English. The page's own text goes
// through t(key), the words of the map data (kinds, card labels, categories, the generated station names)
// through term() and placeName(); proper names stay as they are. Switching redraws the text in place.
//
// A language file: {"lang": "de", "locale": "de-CH", "name": "Deutsch", "ui": {key: text},
// "data": {English word or phrase of the data: translation}}. A text may hold {placeholders}.
// "data" may also hold patterns: "{n} seats" (a number before the words), "On-demand bus {n}" (after
// them) and "{x} top station" (a generated name). English needs no "data": the map data is written in English.

export const LANGS = { en: 'English', de: 'Deutsch' };
let en = null, cur = null;
const hooks = [], files = {};

export function deviceLang() {
  return (navigator.languages?.length ? navigator.languages : [navigator.language || 'en']).map((l) => l.slice(0, 2)).find((l) => LANGS[l]) || 'en';
}
export function pickLang() {
  const asked = new URLSearchParams(location.search).get('lang');
  let kept = null;
  try { kept = JSON.parse(localStorage.getItem('skimap.lang')); } catch { /* no storage in this frame */ }
  return LANGS[asked] ? asked : LANGS[kept] ? kept : deviceLang();
}

function get(code) {                       // once per page: the app's shell and the map both ask for it
  return files[code] ??= fetch(new URL(`lang/${code}.json`, import.meta.url), { cache: 'no-cache' }).then((res) => {
    if (!res.ok) throw new Error(`lang/${code}.json: HTTP ${res.status}`);
    return res.json();
  }).catch((e) => { delete files[code]; throw e; });
}
export async function loadLang(code) {
  en ??= await get('en');
  cur = code && code !== 'en' && LANGS[code] ? await get(code).catch((e) => { console.warn('language', e.message); return en; }) : en;
  document.documentElement.lang = cur.lang;
  return cur.lang;
}
export const lang = () => cur.lang;
export const locale = () => cur.locale;

// the page's own text; with no such key, the fallback (layer, group and scenario names come from data)
export function t(key, vars, fallback) {
  let s = cur.ui[key] ?? (cur === en ? undefined : en.ui[key]) ?? fallback;
  if (s == null) { console.warn('no text for', key); s = key; }
  return vars ? s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m)) : s;
}

// a word or phrase of the map data: "Gondola, 8 per cabin", "Kulm (Gondola, bottom); Tomeli (T-bar, top)"
function phrase(s) {
  const d = cur.data;
  if (d[s] != null) return d[s];
  return s.split(', ').map((w) => {
    if (d[w] != null) return d[w];
    const m = /^(\d+) (.+)$/.exec(w) || /^(.+) (\d+)$/.exec(w);      // "6 seats", "On-demand bus 570"
    const p = m && (/^\d/.test(w) ? d[`{n} ${m[2]}`] : d[`${m[1]} {n}`]);
    return p ? p.replace('{n}', /^\d/.test(w) ? m[1] : m[2]) : w;
  }).join(', ');
}
export function term(s) {
  if (s == null || cur === en || !cur.data) return s;
  s = String(s);
  if (cur.data[s] != null) return cur.data[s];
  return s.split('; ').map((part) => {
    const m = /^(.*) \(([^()]+)\)$/.exec(part);
    return m ? `${cur.data[m[1]] ?? m[1]} (${phrase(m[2])})` : phrase(part);
  }).join('; ');
}
// a whole text of the data, only as a whole (the sources in About)
export const exact = (s) => (s == null || cur === en || !cur.data ? s : cur.data[s] ?? s);

// a name the map's build made up: "Tomeli bottom station", "Rope tow top station"
export function placeName(s) {
  if (s == null || cur === en || !cur.data) return s;
  const m = /^(.*) (bottom|top|middle) station$/.exec(s);
  const p = m && cur.data[`{x} ${m[2]} station`];
  return p ? p.replace('{x}', cur.data[m[1]] ?? m[1]) : s;
}

// numbers: Swiss grouping in both languages (2’653 m), as the map data writes them; some engines' tables
// write the apostrophe straight
export const num = (n, digits = 0) => Number(n).toLocaleString('de-CH', { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace(/'/g, '’');
// a date and time in Swiss time, in the page's language
export const swissDate = (ms, o) => new Date(ms).toLocaleString(cur.locale, { timeZone: 'Europe/Zurich', ...o });

// the text in the page itself: data-t="key" sets the text, data-t-attr="aria-label:key;title:key2" attributes
export function applyDom(root = document, vars) {
  for (const el of root.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t, vars);
  for (const el of root.querySelectorAll('[data-t-attr]')) {
    for (const pair of el.dataset.tAttr.split(';')) {
      const [attr, key] = pair.split(':');
      if (attr && key) el.setAttribute(attr.trim(), t(key.trim(), vars));
    }
  }
}

// the parts of the page that write text redraw it when the language changes
export function onLang(fn) { hooks.push(fn); }
export async function setLang(code) {
  await loadLang(code);
  for (const fn of hooks) { try { fn(); } catch (e) { console.error('language', e); } }
  return cur.lang;
}
