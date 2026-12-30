// The app's pages that need the map's data: today (open lifts, queues, the weather, the last way home), a meeting
// point to send, the day's sums, the settings; and a position in words for the emergency page. All of it is worked
// out on the phone. It keeps the choices and the sums there, never a position; one leaves only in a message that
// the visitor sends.
import { LANGS, lang, num, onLang, placeName, setLang, swissDate, t } from './i18n.js';
import { CONFIG, addSub, appState, button, fillSub, go, goesOn, hideToast, install, isOn, make, onTab, phone, placeWords, share, store, tell, toast, webPage, where } from './shell.js';
import { latest, nearest } from './route.js';

const RESERVE = 15, WARN = 45;           // min: kept in hand before the last way home; the first message before that
const NEAR = 300;                        // m from the slopes and lifts: closer, my location counts as the start
const QUEUES = 4;                        // so many waiting times on the first page
// where people start from and go home to: the valley stations, by village
const HOMES = [['Weisshornbahn 1. Sektion', 'Arosa'], ['Hörnli-Express', 'Arosa'], ['Kulm', 'Arosa'], ['Rothorn 1', 'Lenzerheide'], ['Fadail I', 'Lenzerheide'],
  ['Obertor', 'Valbella'], ['Heimberg', 'Parpan'], ['Panoramabahn Heidbüel', 'Churwalden']];
const ACROSS = { Arosa: 'Rothorn 1', Lenzerheide: 'Weisshornbahn 1. Sektion' };      // without a position: from the other valley's main lift
const LEVEL = { slope_easy: 0, slope_intermediate: 1, slope_difficult: 2, slope_other: 0 };

const SVG = (body, cls = '') => { const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); el.setAttribute('viewBox', '0 0 24 24'); el.setAttribute('aria-hidden', 'true'); if (cls) el.setAttribute('class', cls); el.innerHTML = body; return el; };
const cloud = '<path d="M7 18.5a4.3 4.3 0 0 1-.5-8.6 5.6 5.6 0 0 1 10.8 1.2A3.8 3.8 0 0 1 17 18.5z" fill="currentColor"/>';
const high = '<path d="M7 14.5a3.8 3.8 0 0 1-.4-7.6 5.2 5.2 0 0 1 10 1A3.4 3.4 0 0 1 16.6 14.5z" fill="currentColor"/>';
const rays = '<g stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 1.8v2.6M12 19.6v2.6M1.8 12h2.6M19.6 12h2.6M4.8 4.8l1.8 1.8M17.4 17.4l1.8 1.8M4.8 19.2l1.8-1.8M17.4 6.6l1.8-1.8"/></g>';
const SKY = {
  sun: () => SVG(`<circle cx="12" cy="12" r="4.8" fill="currentColor"/>${rays}`, 'ic-sun'),
  moon: () => SVG('<path d="M19.5 14.6A8.2 8.2 0 0 1 9.4 4.5a8.2 8.2 0 1 0 10.1 10.1z" fill="currentColor"/>', 'ic-moon'),
  partly: () => SVG(`<g class="ic-sun"><circle cx="8.4" cy="8" r="4" fill="currentColor"/></g>${cloud}`, 'ic-cloud'),
  cloud: () => SVG(cloud, 'ic-cloud'),
  fog: () => SVG(`${high}<path d="M4 18h16M6.5 21.4h11" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`, 'ic-cloud'),
  snow: () => SVG(`<g class="ic-cloud">${high}</g><g stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M7.5 17.2v4M5.8 18.2l3.4 2M9.2 18.2l-3.4 2M15.5 17.2v4M13.8 18.2l3.4 2M17.2 18.2l-3.4 2"/></g>`, 'ic-wet'),
  rain: () => SVG(`<g class="ic-cloud">${high}</g><path d="M8 17l-1.4 4M12.6 17l-1.4 4M17.2 17l-1.4 4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`, 'ic-wet'),
};
const ICON = {
  list: '<path d="M4 6h2.5M4 12h2.5M4 18h2.5M10 6h10M10 12h10M10 18h10" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/>',
  meet: '<circle cx="8" cy="7.4" r="3.3" fill="currentColor"/><circle cx="16.4" cy="8.4" r="2.7" fill="currentColor"/><path d="M1.8 19.5c0-4 2.6-6.6 6.2-6.6s6.2 2.6 6.2 6.6zM15.7 19.5h6.5c0-3.4-2.2-6-5.6-6-.7 0-1.4.1-2 .4a8.7 8.7 0 0 1 1.1 5.600z" fill="currentColor"/>',
  day: '<path d="M3 20l5-9 4 5 3.2-6L21 20z" fill="currentColor"/><path d="M4 5.500h9M10 2.500l3.5 3-3.5 3" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  gear: '<path d="M4 7h9M17.5 7H20M4 17h2.500M11 17h9" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="15.3" cy="7" r="2.7" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="8.7" cy="17" r="2.7" fill="none" stroke="currentColor" stroke-width="2.4"/>',
  home: '<path d="M2.5 11.500L12 3.500l9.5 8V21h-6.700v-6h-5.600v6H2.500z" fill="currentColor"/>',
  me: '<circle cx="12" cy="12" r="6.6" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="12" r="2.7" fill="currentColor"/><path d="M12 1.500v4M12 18.500v4M1.5 12h4M18.5 12h4" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  pick: '<path d="M12 22s7-6.5 7-12a7 7 0 0 0-14 0c0 5.5 7 12 7 12z" fill="none" stroke="currentColor" stroke-width="2.4"/><circle cx="12" cy="9.8" r="2.7" fill="currentColor"/>',
};
export const icon = (name) => SVG(ICON[name]);

export function startToday(live, planner, locate) {
  const { ctx, objs } = live, { features, LAYERS, H, F } = ctx, P = planner.api;
  const $ = (id) => document.getElementById(id);
  const byName = new Map([...objs.values()].filter((o) => o.kind === 'lift' && o.name).map((o) => [o.name, o]));
  const now = () => live.swissMinutes(live.simNow()), hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;
  const far = (m) => (m < 995 ? `${num(Math.max(5, Math.round(m / 10) * 10))}\u00a0m` : `${num(m / 1000, 1)}\u00a0km`);
  const deg = (v) => (v == null ? '–' : `${Math.round(v) < 0 ? '−' : ''}${Math.abs(Math.round(v))}°`);
  const row = (f, key) => (f.i || []).find(([k]) => k === key)?.[1] || '';

  // ---------------------------------------------------------------- a position in words
  // {slope: "Slope 13, blue", main, near, h}: the slope or the lift one is on, and how far from the nearest station or hut
  const slopeName = (f) => { const n = row(f, 'Number').replace(/;/g, ', '); return n ? t('place.slope', { n }) : f.n && f.n !== f.k ? f.n : t('route.link'); };
  let marks = null;
  function describe(x, y) {
    const { pieces, lifts } = P.network(), h = H(x, y);
    let s = null;
    for (const piece of pieces) { const c = nearest(piece, x, y, s ? s.d : 600); if (c && (!s || c.d < s.d)) s = { d: c.d, piece }; }
    const f = s && features[s.piece.fi], colour = s && t(`diff.${['slope_easy', 'slope_intermediate', 'slope_difficult'][s.piece.level]}`);
    let main = '', on = null;
    if (!s || s.d > 25) {
      for (const L of lifts) for (let k = 3; k < L.p.length && !on; k += 3) {
        const ax = L.p[k - 3], ay = L.p[k - 2], dx = L.p[k] - ax, dy = L.p[k + 1] - ay, u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(x - ax - u * dx, y - ay - u * dy) < 20) on = L;
      }
    }
    if (on) main = t('place.lift', { name: ctx.nameOf(features[on.fi]) });
    else if (s) main = s.d <= 25 ? t('place.on', { slope: slopeName(f), colour }) : t('place.off', { d: far(s.d), slope: slopeName(f) });
    marks ??= features.filter((g) => g.p && g.n && (g.l === 'lift_station' || g.l === 'food_mountain'));
    let m = null;
    for (const g of marks) { const d = Math.hypot(g.p[0] - x, g.p[1] - y); if (d < (m ? m.d : 1500)) m = { d, g }; }
    const dh = m && h - m.g.p[2], name = m && placeName(m.g.n);
    const near = !m ? '' : m.d < 35 ? t('place.at', { name }) : t(Math.abs(dh) < Math.max(12, m.d * 0.08) ? 'place.beside' : dh < 0 ? 'place.below' : 'place.above', { d: far(m.d), name });
    const B = ctx.B, inside = x > B.x0 && x < B.x1 && y > B.y0 && y < B.y1;
    return { main: main.charAt(0).toUpperCase() + main.slice(1), near, h: inside ? h : null };
  }
  placeWords((E, N) => describe(E - F.origin[0], N - F.origin[1]), () => { const f = locate.fix(); return f && (!f.example || live.feed()?.demo) ? { E: f.x + F.origin[0], N: f.y + F.origin[1], lat: f.lat, lon: f.lon, acc: f.acc, time: f.time, example: !!f.example } : null; });

  // ---------------------------------------------------------------- the way home
  // home: {lift: name} of a valley station, or {x, y, h, name} of a place chosen on the map
  const homeName = (h) => (h.lift ? `${HOMES.find(([n]) => n === h.lift)?.[1] || ''}, ${h.lift}` : h.name || t('route.spot', { h: `${num(Math.round(h.h))}\u00a0m` }));
  const liftPlace = (name) => { const o = byName.get(name); return o ? P.placeOf(o.feats[0]) : null; };
  const homePlace = (h) => (h?.lift ? liftPlace(h.lift) : h ? { x: h.x, y: h.y, h: h.h, fi: h.fi } : null);
  let way = null, wayFor = '', wayFeed = null;
  const statusAt = (id, m) => { const o = objs.get(id); return o ? live.effective(o, m) : { s: 'unknown' }; };
  function wayHome(force) {
    const home = store.get('home'), to = homePlace(home);
    if (!to || !live.feed()) { way = null; return null; }
    const fix = locate.fix(), here = fix && !P.away(fix, NEAR) ? P.placeOfMe(fix) : null, key = [JSON.stringify(home), here ? `${Math.round(here.x / 100)},${Math.round(here.y / 100)}` : '', now(), P.state.max, JSON.stringify(P.options())].join();
    if (!force && way && key === wayFor && wayFeed === live.feed()) return way;                  // once a minute, or after 100 m
    wayFor = key; wayFeed = live.feed();
    const side = to.x > 1200 ? 'Arosa' : 'Lenzerheide', from = here || liftPlace(ACROSS[side]), m = now(), o = P.options();
    if (m >= live.day().close) { way = { over: true }; return way; }
    const opt = { ...o, max: P.state.max, status: statusAt, minute: m };
    let r = latest(P.network(), features, from, to, opt);
    if (r.minute == null && (opt.max < 2 || o.noDrag)) r = latest(P.network(), features, from, to, { ...opt, max: 2, noDrag: false });
    way = { ...r, here: !!here, from: here ? '' : HOMES.find(([n]) => n === ACROSS[side])[1], last: r.minute, by: r.minute == null || r.always ? null : Math.floor((r.minute - RESERVE) / 5) * 5 };
    return way;
  }
  // where nobody says when the lifts close: how long the way takes, and no word about how late one may leave
  const hereNow = () => { const fix = locate.fix(); return fix && !P.away(fix, NEAR) ? P.placeOfMe(fix) : null; };
  const across = (home) => HOMES.find(([n]) => n === ACROSS[(homePlace(home)?.x || 0) > 1200 ? 'Arosa' : 'Lenzerheide'])[1];
  let ride = null, rideFor = '';
  function rideHome(home) {
    const to = homePlace(home), here = hereNow(), key = [JSON.stringify(home), here ? `${Math.round(here.x / 100)},${Math.round(here.y / 100)}` : '', P.state.max, JSON.stringify(P.options())].join();
    if (!to) return null;
    if (key !== rideFor) { rideFor = key; const r = P.quick(here || liftPlace(ACROSS[to.x > 1200 ? 'Arosa' : 'Lenzerheide']), to); ride = r ? Math.max(1, Math.round(r.t / 60)) : null; }
    return ride;
  }
  function goHome() {
    const to = homePlace(store.get('home'));
    if (!to) { go('today', 'home'); return; }
    go('route');
    P.goTo(to);
  }
  const told = new Set();
  let planned = '';
  function planMessage() {
    if (!CONFIG.app) return;
    const at = way && way.here && !way.over && !way.always && way.last != null ? way.by : null, key = `${at}`;
    if (key === planned) return;
    planned = key;
    const ms = (m) => live.simNow() + (m - now()) * 60e3;
    for (const [id, m, text] of [[11, at == null ? null : at - 30, 'home.soonMsg'], [12, at, 'home.nowMsg']]) tell(m != null && m > now() ? t(text, { time: hm(way.by), last: hm(way.last) }) : '', id, m != null && m > now() ? ms(m) : null);
  }
  function warnHome() {
    planMessage();
    if (!way || way.over || way.always || !way.here) return;              // only for somebody who is on the mountain
    const m = now(), key = way.last == null ? 'gone' : m >= way.by ? 'now' : m >= way.by - WARN + RESERVE ? 'soon' : '';
    if (!key || told.has(key)) return;
    told.add(key);
    toast(key === 'gone' ? t('home.gone') : t(key === 'now' ? 'home.nowMsg' : 'home.soonMsg', { time: hm(way.by), last: hm(way.last) }), key === 'gone' ? { stay: true, aloud: true } : { label: t('home.go'), fn: goHome, stay: true, aloud: true });
  }

  // ---------------------------------------------------------------- today
  // the page is drawn again every 20 s: what says the same stays in place, for a finger on it and for a screen reader
  const fill = (box, ...nodes) => { const next = box.cloneNode(false); next.append(...nodes); if (!box.isEqualNode(next)) box.replaceChildren(...next.childNodes); };
  const head = (key) => make('h2', '', t(key));
  function showLift(o) { go('map'); const fi = o.feats[0]; if (!ctx.on[features[fi].l]) { ctx.setLayer(features[fi].l, true); ctx.syncLegend(); } ctx.select(fi); ctx.zoomTo(fi); }
  const three = (id, big, small, label, cls = '') => { const b = $(id), n = make('b', '', big); if (small) n.append(make('small', '', small)); fill(b, n, make('span', '', label)); if (b.className !== cls) b.className = cls; };
  function draw() {
    if (!phone()) return;
    const feed = live.feed(), c = live.api.counts(), m = now(), day = live.day(), closed = !!feed && c.open === 0 && (m >= day.close || m < day.open), w = live.sky()?.brief(), clock = live.swissHM(live.simNow());
    const demo = !!feed?.demo, warn = $('liveWarn').hidden ? '' : $('liveWarn').textContent;
    // the strip over the map says the same in one line
    $('stripText').textContent = live.plain ? t('plain.short') : feed ? (closed ? t('today.closed') : t('today.liftsShort', { open: c.open, lifts: c.lifts })) : t('bar.none');
    $('stripMore').textContent = live.plain ? t('plain.boards') : warn || [demo ? t('live.demo') : '', feed ? t(demo ? 'bar.now' : 'bar.updated', { time: demo ? clock : live.swissHM(Date.parse(feed.updated)) }) : ''].filter(Boolean).join(' · ');
    if (where().tab !== 'today') return;
    $('tdDemo').hidden = !demo;
    if (live.plain) three('tdLifts', w?.top?.wind != null ? String(Math.round(w.top.wind)) : '–', '', t('plain.wind'));
    else if (feed) three('tdLifts', String(c.open), `/${c.lifts}`, t('today.lifts')); else three('tdLifts', '–', '', t('today.lifts'));
    three('tdTemp', w?.top ? deg(w.top.t) : '–', '', w?.top ? w.top.name : t('today.top'));
    const home = store.get('home'), h = wayHome();
    if (!home) three('tdHome', '?', '', t('home.choose'));
    else if (live.plain) { const min = rideHome(home); three('tdHome', min == null ? '–' : String(min), min == null ? '' : `\u00a0${t('plain.min')}`, t('plain.home')); }
    else if (!h || h.over) three('tdHome', '–', '', t('today.home'));
    else if (h.always) three('tdHome', '✓', '', t('home.any'));
    else if (h.last == null) three('tdHome', '!', '', t('home.goneShort'), 'gone');
    else three('tdHome', hm(h.by), '', h.here ? t('today.home') : t('home.from', { place: h.from }), h.here && m >= h.by - WARN + RESERVE ? 'late' : '');
    const st = $('tdState'), km = t('bar.km', { open: num(c.kmOpen), total: num(c.km) }), when = demo ? t('bar.now', { time: clock }) : feed ? t('bar.updated', { time: live.swissHM(Date.parse(feed.updated)) }) : '';
    fill(st, make('span', '', live.plain ? t('plain.text') : feed ? (closed ? t(m >= day.close ? 'bar.closedToday' : 'bar.opensAt', { time: hm(day.open) }) : [km, when].join(' · ')) : t('bar.none')), ...(warn ? [document.createElement('br'), make('span', 'warn', warn)] : []));
    drawMeet(); drawWay(h, home); drawQueues(closed); drawWeather(w);
    const tile = (name, key, fn) => { const b = button('', '', fn); b.append(icon(name), make('span', '', t(key))); return b; };
    fill($('tdTiles'), tile('list', 'today.all', () => $('listBtn').click()), tile('meet', 'meet.title', () => go('today', 'meet')), tile('day', 'day.title', () => go('today', 'day')), tile('gear', 'set.title', () => go('today', 'settings')));
  }
  function drawWay(h, home) {
    const box = $('tdWay');
    if (live.plain && home) {
      const min = rideHome(home);
      fill(box, head('home.way'), make('p', '', homeName(home)), make('p', '', min == null ? t('plain.noWay') : t(hereNow() ? 'plain.wayHere' : 'plain.wayFrom', { min, place: across(home) })), button('main', t('home.go'), goHome));
      return;
    }
    if (!home || !h || h.over) { fill(box); return; }
    const p = h.always ? t('home.always') : h.last == null ? t('home.gone') : `${t(h.here ? 'home.byHere' : 'home.byFrom', { time: hm(h.by), place: h.from })} ${h.lift ? t('home.why', { n: RESERVE, last: hm(h.last), lift: h.lift.name || t(`lift.${h.lift.type}`), closes: hm(h.closes) }) : t('home.whyPlain', { n: RESERVE, last: hm(h.last) })}`;
    fill(box, head('home.way'), make('p', '', homeName(home)), make('p', h.last == null ? 'warn' : '', p), ...(h.last == null ? [] : [button('main', t('home.go'), goHome)]));
  }
  const marked = () => store.get('marked', []).map((id) => objs.get(id)).filter(Boolean);
  function drawQueues(closed) {
    const mine = marked(), rest = [...objs.values()].filter((o) => o.counted && o.eff.s === 'open' && o.eff.wait > 0 && !mine.includes(o)).sort((a, b) => b.eff.wait - a.eff.wait).slice(0, Math.max(0, QUEUES - mine.length));
    const box = $('tdQueues');
    if (!mine.length && (closed || !rest.length)) { fill(box); return; }
    const line = (o) => {
      const b = button('queue', '', () => showLift(o)), e = o.eff, wait = e.s === 'open' && e.wait != null;
      b.append(make('b', '', o.name || t(`lift.${o.lift.type}`)), make('span', 'val', wait ? t('route.min', { n: Math.round(e.wait) }) : live.stateText(o)[0]));
      if (wait) { const bar = make('span', 'bar'), i = make('i', e.wait >= 10 ? 'busy' : ''); i.style.width = `${Math.min(100, Math.max(3, e.wait / 20 * 100))}%`; bar.append(i); b.append(bar); } else { const d = live.stateText(o)[1]; if (d) b.append(make('small', '', d)); }
      return b;
    };
    fill(box, ...(mine.length ? [head('today.mine'), ...mine.map(line)] : []), ...(rest.length && !closed ? [head('today.queues'), ...rest.map(line)] : []));
  }
  function drawWeather(w) {
    const box = $('tdWeather');
    if (!w) { fill(box); return; }
    if (w.old) { fill(box, head('today.weather'), make('p', '', t('today.noWeather'))); return; }
    const spot = (p) => { const d = make('div'); d.append(SKY[p.icon](), make('b', '', deg(p.t)), make('span', '', `${p.name} ${num(Math.round(p.h))}\u00a0m`)); return d; };
    const nowBox = make('div', 'wx-now');
    nowBox.append(spot(w.top), spot(w.valley));
    const hours = make('ol', 'wx-hours');
    for (const x of w.next) { const li = make('li'); li.append(make('span', '', x.time), SKY[x.icon](), make('span', '', deg(x.t)), make('small', '', x.wind == null ? '' : `${Math.round(x.wind)}\u00a0km/h`)); hours.append(li); }
    const snow = live.feed()?.snow;
    fill(box, head('today.weather'), nowBox, make('p', '', `${w.top.sky}, ${w.top.windText}`), hours,
      ...(snow ? [make('p', '', t('today.snow', { top: num(snow.mountain_cm), valley: num(snow.valley_cm), fresh: num(snow.new_24h_cm) }))] : []),
      make('p', '', `${t('wx.tomorrow')}: ${w.tomorrow}`), make('p', 'fine', w.demo ? t('wx.demo') : w.source));
  }

  // ---------------------------------------------------------------- a meeting point: a place and a time, as a link
  const M = { place: null, at: null };
  const ymd = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/Zurich' });
  const whenText = (d, time) => (d === ymd(live.simNow()) ? time : `${swissDate(Date.parse(`${d}T12:00:00Z`), { weekday: 'short', day: 'numeric', month: 'numeric' })}, ${time}`);
  function meetFromLink() {
    const m = /[#&]meet=(-?\d+),(-?\d+),(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?:,([\w-]+))?/.exec(ctx.startHash);
    if (!m) return;
    const place = P.decode(`${m[1]},${m[2]}${m[5] ? `,${m[5]}` : ''}`);
    if (!place) return;
    store.set('meet', { x: place.x, y: place.y, h: place.h, id: m[5] || null, day: m[3], time: m[4] });
    if (!history.state?.sub) go('today', 'meet');
  }
  const meetPlace = (m) => P.decode(`${Math.round(m.x)},${Math.round(m.y)}${m.id ? `,${m.id}` : ''}`);
  const meetNow = () => { const m = store.get('meet'); return m && m.day >= ymd(live.simNow()) ? m : null; };
  const toMeet = (m) => { go('route'); P.goTo(meetPlace(m)); };
  function drawMeet() {
    const m = meetNow(), box = $('tdMeet');
    if (!m) { fill(box); return; }
    const b = button('main', `${t('meet.at', { place: P.label(meetPlace(m)), time: whenText(m.day, m.time) })}`, () => go('today', 'meet'));
    fill(box, b);
  }
  const rowsOf = (list) => { const ul = make('ul', 'rows'); for (const x of list) { const li = make('li'); li.append(x); ul.append(li); } return ul; };
  const rowButton = (ico, title, small, val, fn) => { const b = button('', '', fn), i = make('span', 'ico'); if (ico) i.append(ico); b.append(i, make('b', '', title)); if (small) b.append(make('small', '', small)); if (val) b.append(make('span', 'val', val)); return b; };
  addSub('meet', 'meet.title', (body) => {
    const m = meetNow(), out = [];
    if (m && !M.place) {
      const place = meetPlace(m), box = make('div', 'box'), fix = locate.fix(), r = fix ? P.quick(P.placeOfMe(fix), place) : null;
      box.append(make('p', 'sos-main', P.label(place)), make('p', 'sos-near', whenText(m.day, m.time)));
      if (r) box.append(make('p', '', t('meet.from', { min: Math.max(1, Math.round(r.t / 60)) })));
      out.push(box, button('main', t('route.toHere'), () => toMeet(m)), button('plain', t('meet.send'), () => send(place, m.day, m.time)), button('plain', t('meet.delete'), () => { store.set('meet', null); fillSub(); }));
      body.replaceChildren(...out);
      return;
    }
    if (!M.place) {
      const fix = locate.fix(), list = [];
      list.push(rowButton(icon('me'), t('route.me'), fix ? describe(fix.x, fix.y).main : t('meet.meHint'), '', () => { const f = locate.fix() || locate.start(); if (f) { M.place = { x: f.x, y: f.y, h: H(f.x, f.y) }; fillSub(); } else waitForFix = true; }));
      list.push(rowButton(icon('pick'), t('meet.onMap'), t('meet.onMapHint'), '', () => go('map')));
      for (const { fi, t: s } of P.huts(locate.fix() ? 6 : 60)) list.push(rowButton(ctx.swatch('food_mountain', 34), ctx.nameOf(features[fi]), '', s ? P.time(s) : '', () => { M.place = P.placeOf(fi); fillSub(); }));
      out.push(make('p', '', t('meet.where')), rowsOf(list));
      body.replaceChildren(...out);
      return;
    }
    if (M.at == null) M.at = Math.min(23 * 60, Math.ceil((now() + 30) / 15) * 15);
    const step = make('div', 'step'), time = make('output', '', hm(M.at)), less = button('', '−', () => { M.at = Math.max(0, M.at - 15); time.textContent = hm(M.at); }), plus = button('', '+', () => { M.at = Math.min(24 * 60 - 15, M.at + 15); time.textContent = hm(M.at); });
    less.setAttribute('aria-label', t('meet.earlier')); plus.setAttribute('aria-label', t('meet.later'));
    step.append(less, time, plus);
    const box = make('div', 'box');
    box.append(make('p', 'sos-main', P.label(M.place)), make('p', '', describe(M.place.x, M.place.y).main));
    out.push(box, make('p', '', t('meet.when')), step, button('main', t('meet.send'), () => send(M.place, ymd(live.simNow()), hm(M.at))), button('plain', t('meet.other'), () => { M.place = null; fillSub(); }));
    body.replaceChildren(...out);
  });
  let waitForFix = false;
  async function send(place, day, time) {
    const id = place.id || '', link = `${webPage()}#meet=${Math.round(place.x)},${Math.round(place.y)},${day}T${time}${id ? `,${id}` : ''}`;
    store.set('meet', { x: place.x, y: place.y, h: place.h, id: id || null, day, time });
    M.place = null; M.at = null;
    const done = await share(`${t('meet.message', { place: P.label(place), time: whenText(day, time) })}\n${link}`);
    if (done !== 'closed') fillSub();
    return link;
  }
  function meetHere(place) { M.place = place; M.at = null; go('today', 'meet'); }

  // ---------------------------------------------------------------- my day: sums only, from the positions while the app is open
  const D = { last: null, on: null, ride: 0, counted: false, example: null };
  // on which lift's line a position lies, and how far along it from the bottom
  function onLift(x, y) {
    let best = null;
    for (const L of P.network().lifts) {
      let along = 0;
      for (let k = 3; k < L.p.length; k += 3) {
        const ax = L.p[k - 3], ay = L.p[k - 2], dx = L.p[k] - ax, dy = L.p[k + 1] - ay, len = Math.hypot(dx, dy), u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (len * len || 1))), d = Math.hypot(x - ax - u * dx, y - ay - u * dy);
        if (d < (best ? best.d : 25)) best = { L, s: along + u * len, d };
        along += len;
      }
    }
    return best;
  }
  const blank = () => ({ m: 0, down: 0, lifts: {}, slopes: {} });
  const dayOf = () => (D.example ? D.example : store.get('days', {})[ymd(Date.now())] || blank());
  function track(fix) {
    if (!!fix.example !== !!D.example) { D.example = fix.example ? blank() : null; D.last = null; }
    if (fix.acc > 60) return;
    const h = H(fix.x, fix.y), old = D.last, at = { x: fix.x, y: fix.y, h, time: fix.time };
    if (!old) { D.last = at; return; }
    const d = Math.hypot(at.x - old.x, at.y - old.y), dh = h - old.h;
    if (d < Math.max(10, fix.acc * 0.6)) return;                          // standing, or only the noise of the position
    D.last = at;
    const dt = (fix.time - old.time) / 1000;
    if (dt > 600 || d > 2000 || d > (fix.example ? 500 : 40) * Math.max(1, dt)) { D.on = null; return; }     // the app was closed in between, or the position jumped
    const was = D.on, on = D.on = onLift(at.x, at.y), all = D.example ? null : store.get('days', {}), sum = dayOf();
    let s = null;
    for (const piece of P.network().pieces) { const c = nearest(piece, at.x, at.y, s ? s.d : 30); if (c && (!s || c.d < s.d)) s = { d: c.d, piece }; }
    // riding: up along the lift's line, or down it where there is no slope. The ground under a cabin says nothing.
    const ds = on && was?.L === on.L ? on.s - was.s : 0, riding = on && (ds > 3 || (ds < -3 && on.L.down && !s));
    if (riding) {
      if (D.lift !== on.L.id) { D.lift = on.L.id; D.ride = 0; D.counted = false; }
      D.ride += Math.abs(ds);
      if (!D.counted && D.ride > on.L.L * 0.35) { D.counted = true; sum.lifts[on.L.id] = (sum.lifts[on.L.id] || 0) + 1; }
    } else if (dh < 3) {
      if (ds < -3) D.lift = null;                                           // skiing down beside the lift: the next ride is a new one
      sum.m += Math.hypot(d, dh); sum.down += Math.max(0, -dh);
      if (s) { const f = features[s.piece.fi], k = row(f, 'Number') || f.id; sum.slopes[k] = Math.round((sum.slopes[k] || 0) + d); if (d > 0 && !on) D.lift = null; }
    }
    if (all) { all[ymd(Date.now())] = sum; for (const k of Object.keys(all).sort().slice(0, -60)) delete all[k]; store.set('days', all); }
    if (where().sub === 'day') fillSub();
  }
  addSub('day', 'day.title', (body) => {
    const s = dayOf(), slopes = Object.entries(s.slopes).filter(([, m]) => m >= 60).map(([k]) => k), rides = Object.values(s.lifts).reduce((a, b) => a + b, 0), out = [];
    const grid = make('div', 'big3'), cell = (v, key) => { const c = make('div'); c.append(make('b', '', v), make('span', '', t(key))); grid.append(c); };
    cell(`${num(Math.round(s.down))}\u00a0m`, 'day.down'); cell(`${num(s.m / 1000, 1)}\u00a0km`, 'day.km'); cell(num(rides), 'day.lifts'); cell(num(slopes.length), 'day.slopes');
    if (D.example) out.push(make('strong', 'demo-tag', t('loc.exampleOn')));
    out.push(grid);
    const names = slopes.map((k) => (features.some((f) => f.id === k) ? features.find((f) => f.id === k).n : k)).sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
    if (names.length || rides) { const box = make('div', 'box'); if (names.length) box.append(make('p', '', t('day.which', { slopes: names.join(', ') }))); if (rides) box.append(make('p', '', Object.entries(s.lifts).map(([id, n]) => `${objs.get(id)?.name || t(`lift.${objs.get(id)?.lift.type}`)}${n > 1 ? ` ×${n}` : ''}`).join(', '))); out.push(box); }
    const days = Object.values(store.get('days', {}));
    if (days.length > 1) out.push(make('p', '', t('day.season', { days: days.length, down: num(Math.round(days.reduce((a, d) => a + d.down, 0))), km: num(days.reduce((a, d) => a + d.m, 0) / 1000, 0) })));
    const counting = CONFIG.app && isOn('day');
    out.push(make('p', '', t(CONFIG.app ? (counting ? 'day.noteApp' : 'day.offApp') : locate.fix() ? 'day.note' : 'day.off')));
    if (counting) out.push(button('plain', t('day.stop'), () => { goesOn('day', false); fillSub(); }));
    else if (CONFIG.app || !locate.fix()) out.push(button('main', t(CONFIG.app ? 'day.startApp' : 'day.start'), () => { goesOn('day', true); locate.start(); go('map'); }));
    if (s.m > 100) out.push(button(locate.fix() ? 'main' : 'plain', t('day.share'), () => share(t('day.message', { down: num(Math.round(s.down)), km: num(s.m / 1000, 1), lifts: rides, slopes: slopes.length }))));
    body.replaceChildren(...out);
  });

  // ---------------------------------------------------------------- home, and the settings
  addSub('home', 'home.title', (body) => {
    const set = (h) => { store.set('home', h); told.clear(); wayHome(true); go('today'); draw(); }, cur = store.get('home');
    const list = HOMES.filter(([n]) => byName.has(n)).map(([n, village]) => { const b = rowButton(icon('home'), village, n, '', () => set({ lift: n })); b.setAttribute('aria-pressed', String(cur?.lift === n)); return b; });
    list.push(rowButton(icon('pick'), t('home.onMap'), t('home.onMapHint'), '', () => go('map')));
    body.replaceChildren(make('p', '', t('home.where')), rowsOf(list));
  });
  const setSaver = (v) => { dispatchEvent(new CustomEvent('skimap-saver', { detail: v })); };
  addEventListener('skimap-saver', (e) => { live.api.setSetting('anim', !e.detail && !ctx.reduceMotion && !ctx.params.has('still')); if (where().sub === 'settings') setTimeout(fillSub); });
  addSub('settings', 'set.title', (body) => {
    const sw = (title, small, on, fn) => { const b = rowButton(null, title, small, '', () => { fn(!on); fillSub(); }); b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(on)); b.append(make('span', 'switch')); return b; };
    const a = appState(), home = store.get('home'), out = [], demo = live.feed()?.demo;
    const list = [rowButton(icon('home'), t('home.title'), home ? homeName(home) : t('home.choose'), '', () => go('today', 'home')),
      sw(t('set.voice'), t('set.voiceNote'), !!store.get('voice'), (v) => { store.set('voice', v || null); P.voice(); }),
      sw(t('set.saver'), t('set.saverNote'), !!store.get('saver'), setSaver)];
    out.push(rowsOf(list), make('h2', '', t('set.lang')));
    out.push(rowsOf(Object.entries(LANGS).map(([code, name]) => { const b = rowButton(null, name, '', '', async () => { store.set('lang', code); const q = new URLSearchParams(location.search); q.delete('lang'); try { history.replaceState(history.state, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`); } catch { /* a sandboxed frame */ } await setLang(code); }); b.lang = code; b.setAttribute('aria-pressed', String(lang() === code)); return b; })));
    if (!a.standalone) {
      out.push(make('h2', '', t('set.app')));
      if (a.install) out.push(button('main', t('set.install'), install)); else out.push(make('p', '', t(/iPhone|iPad/.test(navigator.userAgent) ? 'set.installIos' : 'set.installMenu')));
    }
    out.push(make('p', 'fine', t(a.offline ? 'set.offline' : 'set.offlineNot')));
    if (demo) {
      out.push(make('h2', '', t('live.scenario')), make('p', '', t('set.demoNote')));
      out.push(rowsOf([...$('scenario').options].map((o) => { const b = rowButton(null, o.textContent, '', '', async () => { $('scenario').value = o.value; $('scenario').dispatchEvent(new Event('change')); setTimeout(fillSub, 900); }); b.setAttribute('aria-pressed', String(o.selected)); return b; })));
    }
    out.push(make('h2', '', t('set.data')), make('p', '', t('set.dataNote')), button('plain', t('set.clear'), () => { store.clear(); told.clear(); D.last = null; setSaver(null); toast(t('set.cleared')); fillSub(); }), button('plain', t('foot.about'), () => $('aboutBtn').click()), button('plain', t('foot.privacy'), () => go('today', 'privacy')));
    if (CONFIG.version) out.push(make('p', 'fine', `${CONFIG.name || ''} ${CONFIG.version}`));
    body.replaceChildren(...out);
  });

  // the privacy page, in the page's language
  addSub('privacy', 'foot.privacy', async (body) => {
    body.replaceChildren(make('p', '', t('load.start')));
    try {
      const doc = new DOMParser().parseFromString(await (await fetch(new URL('./privacy.html', import.meta.url))).text(), 'text/html');
      const part = document.importNode(doc.querySelector(`section[lang=${lang()}]`), true);
      part.querySelectorAll('h1, .other').forEach((x) => x.remove());
      body.replaceChildren(part);
    } catch { body.replaceChildren(make('p', '', t('plain.noPage'))); }
  });

  // ---------------------------------------------------------------- marked lifts, and a message when one opens or closes
  const markBtn = $('cardMark');
  function markState() {
    const o = live.objOf[ctx.selected()], on = !!o && store.get('marked', []).includes(o.id);
    markBtn.hidden = o?.kind !== 'lift' || !o.rec;
    markBtn.setAttribute('aria-pressed', String(on));
    markBtn.textContent = t(on ? 'card.marked' : 'card.mark');
    homeBtn.hidden = meetBtn.hidden = $('cardRoute').hidden;
  }
  const place = () => P.cardPlace(), homeBtn = button('app-only', t('home.here'), () => { const p = place(); if (p) { const fi = ctx.selected(); store.set('home', { x: p.x, y: p.y, h: p.h, fi: p.fi, name: fi >= 0 ? ctx.nameOf(features[fi]) : '' }); told.clear(); wayHome(true); toast(t('home.set')); ctx.select(-1); } });
  const meetBtn = button('app-only', t('meet.here'), () => { const p = place(); if (p) { ctx.select(-1); meetHere(p); } });
  markBtn.after(meetBtn, homeBtn);
  markBtn.addEventListener('click', () => { const o = live.objOf[ctx.selected()], list = store.get('marked', []); store.set('marked', list.includes(o.id) ? list.filter((x) => x !== o.id) : [...list, o.id]); markState(); });
  ctx.cardHooks.push(markState);
  let seen = null;
  function watchMarked() {
    const cur = new Map(marked().map((o) => [o.id, o.eff.s]));
    if (seen) for (const [id, s] of cur) { const was = seen.get(id); if (was && was !== s && was !== 'unknown' && s !== 'unknown' && (s === 'open' || was === 'open')) toast(t(s === 'open' ? 'today.opened' : 'today.shut', { lift: objs.get(id).name || t(`lift.${objs.get(id).lift.type}`), state: live.stateText(objs.get(id))[0] }), { aloud: true, stay: true }); }
    seen = cur;
  }

  // ---------------------------------------------------------------- keeping it fresh
  function refresh() { if (!phone()) return; watchMarked(); wayHome(); warnHome(); draw(); }
  onTab((tab, sub) => { if (tab === 'today' && !sub) draw(); if (tab !== 'today' || sub !== 'meet') M.place = null; });
  addEventListener('skimap-weather', draw);
  onLang(() => { markState(); meetBtn.textContent = t('meet.here'); homeBtn.textContent = t('home.here'); draw(); });
  $('tdLifts').addEventListener('click', () => $('listBtn').click());
  $('tdTemp').addEventListener('click', () => $('tdWeather').scrollIntoView({ behavior: ctx.reduceMotion ? 'auto' : 'smooth' }));
  $('tdHome').addEventListener('click', goHome);
  $('stripBtn').addEventListener('click', () => go('today'));
  if (store.get('saver')) setSaver(true);
  meetFromLink();
  refresh();
  return {
    refresh, home: () => homePlace(store.get('home')), homeName: () => { const h = store.get('home'); return h ? homeName(h) : ''; },
    onFix: (fix) => {
      if (!phone()) return;                // a computer counts and keeps nothing
      track(fix);
      if (waitForFix && where().sub === 'meet') { M.place = { x: fix.x, y: fix.y, h: H(fix.x, fix.y) }; fillSub(); }
      waitForFix = false;
      refresh();
    },
    api: { describe, wayHome: () => wayHome(true), day: dayOf, track, meet: meetHere, send, store, draw, hideToast, told },
  };
}
