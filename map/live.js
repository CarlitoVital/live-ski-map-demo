// The live layer of the map: which lifts and slopes are open, moving lifts and skiers, snow only
// where there is snow, and the weather. It reads only files next to the page (live/*.json), written
// by tools/live/update_live.py, and asks for new status every 60 s while the page is visible.
// app.js hands over what it needs in ctx. The text is in lang/<code>.json (i18n.js).
import { t, onLang, num, swissDate } from './i18n.js';
import { keepOffline, store } from './shell.js';

const RESORT = 'Arosa Lenzerheide';
const LIFT_L = new Set(['lift_cable_car', 'lift_gondola', 'lift_chair', 'lift_drag', 'lift_carpet', 'lift_funicular']);
const SLOPE_L = new Set(['slope_easy', 'slope_intermediate', 'slope_difficult', 'slope_other', 'ski_route', 'snow_park']);
const TRAIL_L = new Set(['sled', 'nordic', 'winter_hike']);
// the resort counts its cable cars, gondolas, chairlifts and drag lifts (43), not the magic carpets
// and the hotel funicular
const COUNTED = new Set(['cable_car', 'gondola', 'chair_lift', 't-bar', 'platter', 'rope_tow']);
const STATES = new Set(['open', 'closed', 'hold', 'later']);
const STALE_MS = 15 * 60e3, POLL_MS = 60e3;
const LABEL = (s) => t(`state.${s}`);                               // Open, Closed, On hold, Opens later, Unknown
const TYPE = (type) => (type ? t(`lift.${type}`, null, type) : '');   // Cable car, Gondola, ...
const DIFF_L = new Set(['slope_easy', 'slope_intermediate', 'slope_difficult', 'ski_route', 'slope_other', 'snow_park', 'sled', 'nordic', 'winter_hike']);
const DIFF = (l) => (DIFF_L.has(l) ? t(`diff.${l}`) : '');            // blue, red, black, ...

// ------------------------------------------------------------------ Swiss time
const ZH = 'Europe/Zurich';
const hmFmt = new Intl.DateTimeFormat('en-GB', { timeZone: ZH, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ymdFmt = new Intl.DateTimeFormat('en-CA', { timeZone: ZH, year: 'numeric', month: '2-digit', day: '2-digit' });
const offFmt = new Intl.DateTimeFormat('en-US', { timeZone: ZH, timeZoneName: 'longOffset' });
export const swissHM = (ms) => hmFmt.format(ms);                         // "08:42"
export const swissDay = (ms) => swissDate(ms, { day: 'numeric', month: 'short' });   // "21 Dec", "21. Dez."
export function swissMinutes(ms) { const [h, m] = hmFmt.format(ms).split(':').map(Number); return h * 60 + m; }
function zurichOffset(ms) {           // "+01:00"
  const m = /GMT([+-]\d{2}:\d{2})/.exec(offFmt.format(ms));
  return m ? m[1] : '+01:00';
}
const hm = (s) => (typeof s === 'string' && /^\d{1,2}:\d{2}$/.test(s) ? +s.split(':')[0] * 60 + +s.split(':')[1] : null);
// "07:00" (today, Swiss time) or an ISO time
export function parseClock(s) {
  if (!s) return null;
  if (/^\d{1,2}:\d{2}$/.test(s)) {
    const now = Date.now();
    return Date.parse(`${ymdFmt.format(now)}T${s.padStart(5, '0')}:00${zurichOffset(now)}`);
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

export async function startLive(ctx) {
  const { features, on } = ctx;
  const $ = (id) => document.getElementById(id);
  let live = null, anim = null, snow = null, sky = null, planner = null;          // the parts that move, the snow, the weather, the routes (below)
  const stats = { unmatched: 0, applied: 0 };
  ctx.aboutSources?.push({ what: 'lift and slope status, opening hours', data: 'a demo feed made for this prototype (live/status.json), not the real status', licence: 'made up for the demo' });   // translated as data (term)

  // ---------------------------------------------------------------- the map's lifts, slopes and trails
  const objs = new Map();
  const objOf = new Array(features.length);
  features.forEach((f, fi) => {
    if (!f.id || !f.g) return;
    let o = objs.get(f.id);
    if (!o) {
      // a name that is only the kind ("Magic carpet") is no name: the list shows the kind, in the page's language
      o = { id: f.id, feats: [], layers: new Set(), name: f.n && f.n !== f.k ? f.n : null, sa: f.sa || null, length: 0, rec: null, eff: { s: 'unknown' } };
      objs.set(f.id, o);
    }
    o.feats.push(fi);
    o.layers.add(f.l);
    if (f.lift) o.lift = f.lift;
    if (!f.ol) for (const p of f._parts) for (let k = 3; k < p.length; k += 3) o.length += Math.hypot(p[k] - p[k - 3], p[k + 1] - p[k - 2], p[k + 2] - p[k - 1]);
    objOf[fi] = o;
  });
  for (const o of objs.values()) {
    o.kind = [...o.layers].some((l) => LIFT_L.has(l)) ? 'lift' : [...o.layers].some((l) => SLOPE_L.has(l)) ? 'slope' : 'trail';
    o.layer = [...o.layers][0];
    o.counted = o.kind === 'lift' && o.sa === RESORT && COUNTED.has(o.lift.type);
    const fi = o.feats[0], f = features[fi];
    if (o.kind === 'lift') {
      // the middle of the rope, for the state marker; the ends, for the list
      const p = f._parts[0];
      let half = o.length / 2, k = 3;
      for (; k < p.length; k += 3) {
        const d = Math.hypot(p[k] - p[k - 3], p[k + 1] - p[k - 2], p[k + 2] - p[k - 1]);
        if (d >= half) { const t = half / Math.max(d, 1e-6); o.mid = [p[k - 3] + t * (p[k] - p[k - 3]), p[k - 2] + t * (p[k + 1] - p[k - 2]), p[k - 1] + t * (p[k + 2] - p[k - 1])]; break; }
        half -= d;
      }
      o.mid ??= [p[0], p[1], p[2]];
    }
    const bb = ctx.featBox.get(fi);
    o.x = (bb[0] + bb[3]) / 2;
    o.side = o.name === 'Urdenbahn' ? 'Connection' : o.x > 1200 ? 'Arosa' : 'Lenzerheide';
    const nr = (f.i || []).find(([k]) => k === 'Number');
    o.number = nr ? nr[1] : null;
  }
  const statusLayers = Object.keys(ctx.lineLayers).filter((id) => LIFT_L.has(id) || SLOPE_L.has(id) || TRAIL_L.has(id));

  // ---------------------------------------------------------------- the clock (Swiss time)
  // Real time, or a demo scenario's clock, which then runs on from its start; ?clock=07:00 sets it.
  let clock = { base: null, at: 0, run: true };
  const simNow = () => (clock.base == null ? Date.now() : clock.base + (clock.run ? Date.now() - clock.at : 0));
  function setClock(t, run = true) { clock = { base: t, at: Date.now(), run }; }
  const fixed = parseClock(ctx.params.get('clock'));

  // ---------------------------------------------------------------- the feed
  let feed = null, source = null, fetchedAt = 0, failed = false, scenarios = [];
  const settings = {
    status: true, onlyOpen: false,
    anim: !ctx.reduceMotion && !ctx.params.has('still'), weather: false, snow: true,
  };
  async function getJSON(name) {
    const res = await fetch(new URL(name, ctx.LIVE), { cache: 'no-store' });
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    return res.json();
  }
  function valid(d) {
    return d && typeof d === 'object' && Array.isArray(d.lifts) && Array.isArray(d.slopes) && typeof d.updated === 'string';
  }
  function useFeed(d) {
    feed = valid(d) ? d : null;
    for (const o of objs.values()) o.rec = null;
    stats.unmatched = 0;
    if (feed) {
      for (const key of ['lifts', 'slopes', 'trails']) {
        for (const r of feed[key] || []) {
          const o = objs.get(String(r.id));
          if (o) o.rec = r; else stats.unmatched++;
        }
      }
      const demo = feed.demo;
      if (fixed != null) setClock(fixed, false);
      else if (demo && demo.clock) setClock(Date.parse(demo.clock));
      else setClock(null);
    }
    sky?.useFeed(feed);
    apply(true);
  }
  async function load(name = source) {
    source = name;
    try {
      const d = await getJSON(name ? `demo/${name}.json` : 'status.json');
      failed = false;
      fetchedAt = Date.now();
      useFeed(d);
    } catch (e) {
      failed = true;
      console.warn('live status', e.message);
      if (!feed) useFeed(null); else apply(false);
    }
  }
  setInterval(() => { if (!document.hidden && (!store.get('saver') || Date.now() - fetchedAt > 3 * POLL_MS)) load(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - fetchedAt > POLL_MS) load(); });
  setInterval(() => { if (!document.hidden) apply(false); }, 20e3);   // opening hours pass with the clock

  // ---------------------------------------------------------------- states
  let dayOpen = 0, dayClose = 24 * 60;
  function effective(o, t) {
    const r = o.rec;
    if (!feed || !r) return { s: 'unknown' };
    let s = STATES.has(r.state) ? r.state : 'unknown';
    if (o.kind !== 'lift' && (s === 'hold' || s === 'later')) s = 'closed';
    const op = hm(r.opens), cl = hm(r.closes);
    const base = { note: r.note || null, opens: r.opens || null, closes: r.closes || null, groomed: r.groomed || null };
    if (o.kind === 'lift') {
      if (s === 'open' && op != null && t < op) return { ...base, s: 'later', before: true };
      if (s !== 'closed' && s !== 'unknown' && cl != null && t >= cl) return { ...base, s: 'closed', after: true };
      if (s === 'later' && feed.demo && op != null && t >= op) s = 'open';   // the demo clock runs on: it opens
    } else if (s === 'open') {
      const o1 = op ?? dayOpen, c1 = cl ?? dayClose;
      if (t < o1) return { ...base, s: 'closed', before: true, opens: r.opens || hhmm(dayOpen) };
      if (t >= c1) return { ...base, s: 'closed', after: true };
    }
    return { ...base, s, wait: s === 'open' && o.kind === 'lift' && r.wait >= 0 ? r.wait : null };
  }
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const styleOf = (o) => {
    if (!settings.status) return 'normal';
    const s = o.eff.s;
    if (settings.onlyOpen && s !== 'open') return null;
    if (s === 'open') return 'normal';
    return o.kind === 'lift' && (s === 'hold' || s === 'later') ? 'amber' : 'grey';
  };
  let lastSig = '';
  function apply(force) {
    const now = simNow(), tm = swissMinutes(now);      // tm: not t, the page's text
    dayOpen = 24 * 60; dayClose = 0;
    for (const o of objs.values()) {          // the resort's day: from its first lift to its last
      const r = o.rec;
      if (!o.counted || !r || r.state === 'closed') continue;
      const a = hm(r.opens), b = hm(r.closes);
      if (a != null) dayOpen = Math.min(dayOpen, a);
      if (b != null) dayClose = Math.max(dayClose, b);
    }
    if (dayOpen > dayClose) { dayOpen = 8 * 60 + 30; dayClose = 16 * 60 + 30; }
    let sig = `${settings.status}${settings.onlyOpen}`;
    for (const o of objs.values()) { o.eff = effective(o, tm); sig += o.eff.s[0]; }
    stats.applied++;
    summary(now);
    planner?.refresh();
    live?.today?.refresh();
    if (sig === lastSig && !force) return;
    lastSig = sig;
    for (const id of statusLayers) ctx.restyle(id, (fi) => (objOf[fi] ? styleOf(objOf[fi]) : settings.status ? 'grey' : 'normal'));
    markers();
    anim?.update();
    snow?.update();
    if ($('list').open) fillList();
    const sel = ctx.selected();
    if (sel >= 0) cardStatus(sel);
    ctx.redraw();
  }

  // ---------------------------------------------------------------- markers: on hold, opens later, unknown
  const svgNS = 'http://www.w3.org/2000/svg';
  function badge(s, o) {
    const el = document.createElement('span');
    el.className = `st st-${s}`;
    el.setAttribute('aria-hidden', 'true');
    if (s === 'hold') {
      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', '0 0 12 12'); svg.setAttribute('width', 12); svg.setAttribute('height', 12);
      for (const x of [2.5, 7]) {
        const r = document.createElementNS(svgNS, 'rect');
        r.setAttribute('x', x); r.setAttribute('y', 2); r.setAttribute('width', 2.6); r.setAttribute('height', 8); r.setAttribute('fill', '#fff');
        svg.appendChild(r);
      }
      el.appendChild(svg);
    } else if (s === 'later') el.textContent = o.eff.opens || '…';
    else el.textContent = '?';
    return el;
  }
  function markers() {
    ctx.removeMarkers('status');
    if (!settings.status) return;
    for (const o of objs.values()) {
      if (o.kind !== 'lift') continue;
      const s = o.eff.s;
      if (s !== 'hold' && s !== 'later' && s !== 'unknown') continue;
      if (settings.onlyOpen) continue;
      const el = badge(s, o);
      const w = s === 'later' ? 44 : 22;
      ctx.addMarker({ el, fi: o.feats[0], l: features[o.feats[0]].l, x: o.mid[0], y: o.mid[1], z: o.mid[2] + 4,
        w, h: 20, prio: 9500 + (s === 'unknown' ? 0 : 100), tag: 'status', maxDist: s === 'unknown' ? 16000 : 0,
        tip: s === 'later' && o.eff.opens ? t('state.opensAt', { time: o.eff.opens }) : LABEL(s) });
    }
  }

  // ---------------------------------------------------------------- the bar at the top
  function counts() {
    let lifts = 0, open = 0, km = 0, kmOpen = 0;
    for (const o of objs.values()) {
      if (o.counted) { lifts++; if (o.eff.s === 'open') open++; }
      if (o.kind === 'slope' && o.rec) { km += o.length; if (o.eff.s === 'open') kmOpen += o.length; }
    }
    return { lifts, open, km: km / 1000, kmOpen: kmOpen / 1000 };
  }
  function summary(now) {
    const bar = $('liveBar');
    bar.hidden = false;
    const c = counts();
    const demo = feed?.demo;
    $('demoLine').hidden = !demo;
    const parts = [];
    if (feed) {
      const tm = swissMinutes(now);
      parts.push(t('bar.lifts', { open: c.open, lifts: c.lifts }));
      if (c.open === 0 && (tm >= dayClose || tm < dayOpen)) parts.push(t(tm >= dayClose ? 'bar.closedToday' : 'bar.opensAt', { time: hhmm(dayOpen) }));
      else parts.push(t('bar.km', { open: num(c.kmOpen), total: num(c.km) }));
      parts.push(demo ? t(demo.clock ? 'bar.demoClock' : 'bar.now', { time: swissHM(now) }) : t('bar.updated', { time: swissHM(Date.parse(feed.updated)) }));
    }
    $('liveSummary').textContent = feed ? parts.join(' · ') : t('bar.none');
    let warn = '';
    if (!feed) warn = failed ? t('warn.failed') : '';
    else if (!demo && Date.now() - Date.parse(feed.updated) > STALE_MS) warn = t('warn.stale', { day: swissDay(Date.parse(feed.updated)), time: swissHM(Date.parse(feed.updated)) });
    else if (failed) warn = t('warn.refresh');
    $('liveWarn').textContent = warn;
    $('liveWarn').hidden = !warn;
    stats.summary = c;
  }
  function fillScenarios() {
    const sel = $('scenario');
    sel.replaceChildren(...scenarios.map((s) => new Option(t(`scenario.${s.name}`, null, s.title), s.name)));
    sel.value = source || 'today';
  }
  $('scenario').addEventListener('change', async (e) => {
    const name = e.target.value === 'today' ? null : e.target.value;
    const q = new URLSearchParams(location.search);   // keeps ?lang=de; the scenario brings its own clock
    q.delete('clock');
    if (name) q.set('demo', name); else q.delete('demo');
    try { history.replaceState(history.state, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`); } catch { /* a sandboxed frame */ }
    await load(name);
  });
  $('onlyOpen').addEventListener('click', () => {
    settings.onlyOpen = !settings.onlyOpen;
    $('onlyOpen').setAttribute('aria-pressed', String(settings.onlyOpen));
    apply(true);
  });

  // ---------------------------------------------------------------- the card of a lift or slope
  // a feed's note ("wind"), in the page's language where the language file knows it
  const note = (e) => (e.note ? t(`note.${e.note}`, null, e.note) : '');
  const queue = (e) => (Number.isFinite(e.wait) ? t(e.wait < 1 ? 'card.noQueue' : 'card.queue', { n: Math.round(e.wait) }) : '');
  function stateText(o) {
    const e = o.eff, s = e.s;
    if (s === 'unknown') {
      return [LABEL('unknown'), o.sa && o.sa !== RESORT ? t('card.otherArea', { area: o.sa }) : feed ? t('card.notInFeed') : t('card.noStatus')];
    }
    if (s === 'later') return [e.opens ? t('state.opensAt', { time: e.opens }) : LABEL('later'), note(e) || (e.closes ? t('card.until', { time: e.closes }) : '')];
    if (s === 'closed' && e.after) return [t('state.closedToday'), e.opens && o.kind === 'lift' ? t('card.opensTomorrow', { time: e.opens }) : ''];
    if (s === 'closed' && e.before) return [LABEL('closed'), e.opens ? t('card.opensAt', { time: e.opens }) : ''];
    if (s === 'open' && o.kind === 'lift') return [LABEL('open'), [e.opens && e.closes ? `${e.opens}–${e.closes}` : '', queue(e)].filter(Boolean).join(' · ')];
    return [LABEL(s), note(e)];
  }
  function cardStatus(fi) {
    const box = $('cardStatus');
    const o = fi >= 0 ? objOf[fi] : null;
    if (!o || !settings.status) { box.hidden = true; box.replaceChildren(); return; }
    const [head, detail] = stateText(o);
    const pill = document.createElement('span');
    pill.className = `pill st-${o.eff.s}`;
    pill.textContent = head;
    const rows = [pill];
    if (detail) { const d = document.createElement('span'); d.className = 'st-detail'; d.textContent = detail; rows.push(d); }
    const more = [];
    if (o.eff.groomed && o.eff.s === 'open') more.push(t('card.groomed', { time: swissHM(Date.parse(o.eff.groomed)) }));
    if (feed?.demo) more.push(t('live.demo'));
    else if (feed) more.push(t('card.statusOf', { time: swissHM(Date.parse(feed.updated)) }));
    if (more.length) { const p = document.createElement('p'); p.className = 'st-more'; p.textContent = more.join(' · '); rows.push(p); }
    box.replaceChildren(...rows);
    box.hidden = false;
  }
  ctx.cardHooks.push(cardStatus);
  ctx.tipHooks.push((fi) => (fi >= 0 && objOf[fi] && settings.status ? ` · ${stateText(objOf[fi])[0]}` : ''));

  // ---------------------------------------------------------------- the list of lifts and slopes
  let tab = 'lift';
  const SIDES = ['Arosa', 'Connection', 'Lenzerheide'];
  function rowName(o) {
    if (o.kind === 'lift') return o.name || TYPE(o.lift.type);
    const d = DIFF([...o.layers].find((l) => DIFF(l))) || '';
    if (o.name) return o.name;
    return o.number ? t('list.number', { n: o.number }) : t('list.unnamed', { kind: d });
  }
  function rowKind(o) {
    // a lift without a name goes by its type: the second line gives its length, to tell two apart
    if (o.kind === 'lift') return o.name ? TYPE(o.lift.type) : t('list.long', { m: num(Math.round(o.length)) });
    const d = [...o.layers].map((l) => DIFF(l)).filter(Boolean).join(', ');
    return [o.number ? t('list.number', { n: o.number }) : '', d, o.length ? `${num(o.length / 1000, 1)}\u00a0km` : ''].filter(Boolean).join(', ');
  }
  function fillList() {
    const list = [...objs.values()].filter((o) => o.kind === tab && (o.rec || (o.kind === 'lift' && o.sa === RESORT)));
    const shown = settings.onlyOpen ? list.filter((o) => o.eff.s === 'open') : list;
    const c = counts();
    $('listSummary').textContent = feed
      ? [t('bar.lifts', { open: c.open, lifts: c.lifts }), t('bar.km', { open: num(c.kmOpen), total: num(c.km) }),
        feed.demo ? t('live.demo') : '', settings.onlyOpen ? t('list.onlyOpen') : ''].filter(Boolean).join(' · ')
      : t('bar.none');
    const body = [];
    for (const side of SIDES) {
      const rows = shown.filter((o) => o.side === side).sort((a, b) => rowName(a).localeCompare(rowName(b), 'de'));
      if (!rows.length) continue;
      const h = document.createElement('h3'); h.textContent = side === 'Connection' ? t('list.connection') : side;
      const ul = document.createElement('ul');
      for (const o of rows) {
        const li = document.createElement('li');
        const b = document.createElement('button');
        b.type = 'button';
        const [head, detail] = stateText(o);
        const nm = document.createElement('span'); nm.className = 'l-name'; nm.textContent = rowName(o);
        const kd = document.createElement('span'); kd.className = 'l-kind'; kd.textContent = rowKind(o);
        const st = document.createElement('span'); st.className = `pill st-${o.eff.s}`; st.textContent = head;
        const dt = document.createElement('span'); dt.className = 'l-detail'; dt.textContent = detail;
        b.append(nm, st, kd, dt);
        b.setAttribute('aria-label', `${rowName(o)}, ${rowKind(o)}: ${head}${detail ? `, ${detail}` : ''}. ${t('list.show')}`);
        b.addEventListener('click', () => {
          $('list').close();
          ctx.go('map');
          const fi = o.feats[0];
          if (!on[features[fi].l]) { ctx.setLayer(features[fi].l, true); ctx.syncLegend(); }
          ctx.select(fi);
          ctx.zoomTo(fi);
        });
        li.appendChild(b);
        ul.appendChild(li);
      }
      body.push(h, ul);
    }
    if (!body.length) { const p = document.createElement('p'); p.textContent = t('list.empty'); body.push(p); }
    $('listBody').replaceChildren(...body);
  }
  // the tabs: one stop for Tab; the arrow keys, Home and End pick a tab (the ARIA tabs pattern)
  const tabs = { lift: $('tabLifts'), slope: $('tabSlopes'), trail: $('tabTrails') };
  const pick = (k, focus) => {
    tab = k;
    for (const [k2, b2] of Object.entries(tabs)) {
      b2.setAttribute('aria-selected', String(k2 === k));
      b2.tabIndex = k2 === k ? 0 : -1;
    }
    $('listBody').setAttribute('aria-labelledby', tabs[k].id);
    if (focus) tabs[k].focus();
    fillList();
  };
  for (const [k, b] of Object.entries(tabs)) b.addEventListener('click', () => pick(k));
  tabs.lift.parentElement.addEventListener('keydown', (e) => {
    const keys = Object.keys(tabs), i = keys.indexOf(tab);
    const j = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: keys.length - 1 }[e.key];
    if (j == null) return;
    e.preventDefault();
    pick(keys[(j + keys.length) % keys.length], true);
  });
  $('listBtn').addEventListener('click', () => { fillList(); $('list').showModal(); });

  // ---------------------------------------------------------------- the Live group of the legend
  function legend() {
    const box = $('liveLegend');
    const grp = document.createElement('div');
    grp.className = 'grp live-grp';
    const head = document.createElement('div'); head.className = 'grp-head';
    // fixed text carries data-t: app.js redraws it when the language changes; the snow note is snow.js's
    const tx = (tag, key) => { const el = document.createElement(tag); el.dataset.t = key; el.textContent = t(key); return el; };
    const title = tx('h3', 'live.title'); title.className = 'grp-title';
    head.appendChild(title);
    const rows = document.createElement('div'); rows.className = 'rows';
    const sw = (id, label, note, key, fixedNote = true) => {
      const row = document.createElement('label'); row.className = 'row live-row';
      const c = document.createElement('input'); c.type = 'checkbox'; c.id = id; c.checked = settings[key];
      c.addEventListener('change', () => { settings[key] = c.checked; onSetting(key); });
      const lb = document.createElement('span'); lb.className = 'lab';
      lb.appendChild(tx('span', label));
      if (note) { const n = fixedNote ? tx('small', note) : document.createElement('small'); n.id = `${id}Note`; if (!fixedNote) n.textContent = t(note); lb.appendChild(n); }
      row.append(c, lb);
      rows.appendChild(row);
      return row;
    };
    sw('lvStatus', 'live.status', null, 'status');
    const key = document.createElement('ul'); key.className = 'st-key';
    for (const s of ['open', 'closed', 'hold', 'later', 'unknown']) {
      const li = document.createElement('li');
      const line = document.createElement('span'); line.className = `key-line k-${s}`;
      li.appendChild(line);
      if (s === 'hold' || s === 'later' || s === 'unknown') li.appendChild(badge(s, { eff: { opens: '10:30' } }));
      li.appendChild(tx('span', `key.${s}`));
      key.appendChild(li);
    }
    rows.appendChild(key);
    sw('lvAnim', 'live.anim', 'live.animNote', 'anim');
    sw('lvSnow', 'live.snow', 'live.snowNote', 'snow', false);
    sw('lvWeather', 'live.weather', 'live.weatherNote', 'weather');
    grp.append(head, rows);
    box.appendChild(grp);
  }
  function onSetting(key) {
    if (key === 'status' || key === 'onlyOpen') apply(true);
    if (key === 'anim') anim?.update();
    if (key === 'snow') snow?.update();
    if (key === 'weather') sky?.setOn(settings.weather);
    ctx.redraw();
  }
  legend();
  // another language: the bar, the markers, the card's status and the scenario names; the list is a modal
  // dialog, so it is closed then: it fills again when it opens, and keeps no text of the old language
  onLang(() => {
    fillScenarios();
    apply(true);
    if ($('list').open) fillList(); else { $('listBody').replaceChildren(); $('listSummary').textContent = ''; }
  });

  // ---------------------------------------------------------------- the parts that move and the weather
  const api = {
    objs, settings, stats, simNow, feed: () => feed,
    state: (id) => objs.get(id)?.eff, counts, apply,
    setFeed: (d) => { source = undefined; useFeed(d); },
    setScenario: async (name) => { await load(name === 'today' ? null : name); $('scenario').value = name || 'today'; },
    setClock: (s) => { setClock(parseClock(s), false); apply(true); },
    setOnlyOpen: (v) => { settings.onlyOpen = v; $('onlyOpen').setAttribute('aria-pressed', String(v)); apply(true); },
    setSetting: (k, v) => { settings[k] = v; const c = $({ status: 'lvStatus', anim: 'lvAnim', snow: 'lvSnow', weather: 'lvWeather' }[k]); if (c) c.checked = v; onSetting(k); },
    drawn: () => {
      const out = {};
      for (const id of statusLayers) {
        const L = ctx.lineLayers[id];
        out[id] = Object.fromEntries(Object.entries(L.styles).map(([k, v]) => [k, v[0].visible ? v[0].userData.n : 0]));
      }
      return out;
    },
  };
  live = { ctx, objs, objOf, settings, simNow, feed: () => feed, effective, api, swissMinutes, swissHM, stateText, day: () => ({ open: dayOpen, close: dayClose }), sky: () => sky, today: null };
  try { anim = (await import('./anim.js')).startAnim(live); } catch (e) { console.error('animation', e); }
  try { snow = (await import('./snow.js')).startSnow(live); } catch (e) { console.error('snow', e); }
  try { sky = (await import('./sky.js')).startSky(live); } catch (e) { console.error('weather', e); }
  api.anim = anim?.api; api.snow = snow?.api; api.sky = sky?.api;

  // ---------------------------------------------------------------- start
  try { scenarios = await getJSON('demo/index.json'); } catch { scenarios = []; }
  const want = ctx.params.get('demo');
  source = want && scenarios.some((s) => s.name === want) && want !== 'today' ? want : null;
  fillScenarios();
  await load(source);

  // ---------------------------------------------------------------- the route planner and the live location
  try {
    const [P, L] = await Promise.all([import('./planner.js'), import('./locate.js')]);
    planner = P.startPlanner(live);
    const locate = L.startLocate(live, planner);
    planner.setLocate(locate);
    api.planner = planner.api; api.locate = locate.api;
    live.today = (await import('./today.js')).startToday(live, planner, locate);
    api.today = live.today.api;
    if (ctx.phone()) keepOffline();
  } catch (e) { console.error('route planner', e); }
  return api;
}
