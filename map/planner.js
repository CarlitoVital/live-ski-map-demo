// The route planner on the map: its panel, the suggestions, the route as a line, and following it. The network
// and the search are in route.js, the position is in locate.js. All of it runs in the browser: where somebody
// is or wants to go is never sent and never stored. A link holds the two ends, but never the live location.
import { num, onLang, t } from './i18n.js';
import { attach, buildNetwork, nearest, plan, pointAt, reach } from './route.js';

const OFF_ROUTE = 80;                    // m from the route: twice in a row, and it is planned again
const MOVED = 60;                        // m: without a route, only a real move makes a new list of restaurants
const TAGS = ['fastest', 'noBlack', 'blue', 'easiest'];
const TAG_FOR = { 2: ['fastest'], 1: ['noBlack', 'easiest', 'fastest'], 0: ['blue', 'easiest', 'fastest'] };
const LEVEL_LAYER = ['slope_easy', 'slope_intermediate', 'slope_difficult'];
const HUTS = 8;                          // so many restaurants before "show all"
const ICON = {
  lift: '<path d="M2.5 6.6l19-3.4M12 5v3.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7 8.6h10A2 2 0 0 1 19 10.6v6.6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6.6a2 2 0 0 1 2-2zm.4 2.2v3.4h3.8v-3.4zm5.4 0v3.4h3.8v-3.4z" fill="currentColor" fill-rule="evenodd"/>',
  walk: '<circle cx="5" cy="12" r="2" fill="currentColor"/><circle cx="12" cy="12" r="2" fill="currentColor"/><circle cx="19" cy="12" r="2" fill="currentColor"/>',
  pick: '<path d="M12 21.5s6.8-6.3 6.8-11.6a6.8 6.8 0 0 0-13.6 0c0 5.3 6.8 11.6 6.8 11.6z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="9.8" r="2.4" fill="currentColor"/>',
  me: '<circle cx="12" cy="12" r="6.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="2.7" fill="currentColor"/>',
};
const svg = (name, size = 20) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' })) el.setAttribute(k, v);
  el.innerHTML = ICON[name];
  return el;
};
const make = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };

export function startPlanner(live) {
  const { ctx, objs } = live, { features, LAYERS, H } = ctx;
  const $ = (id) => document.getElementById(id), root = document.documentElement;
  const phone = () => innerWidth <= 760;
  const S = { open: false, folded: false, from: null, to: null, max: 2, pace: 'normal', noDrag: false, now: true,
    found: null, pick: 0, picking: null, step: -1, allHuts: false, note: '' };
  let locate = null;                     // set by locate.js

  // ---------------------------------------------------------------- the network, made when it is first needed
  let net = null, huts = null, numbers = null;
  function network() {
    if (net) return net;
    net = buildNetwork(features);
    const seen = [];
    huts = features.map((f, fi) => ({ f, fi })).filter(({ f }) => f.l === 'food_mountain' && f.p)
      .filter(({ f }) => { const twin = seen.some((g) => g.n === f.n && Math.hypot(g.p[0] - f.p[0], g.p[1] - f.p[1]) < 300); if (!twin) seen.push(f); return !twin; })
      .map(({ f, fi }) => ({ fi, ways: attach(net, { x: f.p[0], y: f.p[1], h: f.p[2] }, true) }));
    numbers = new Map();                 // slope number -> its longest piece
    for (const P of net.pieces) for (const n of row(features[P.fi], 'Number').split(', ')) { const old = numbers.get(n.toLowerCase()); if (n && (!old || old.L < P.L)) numbers.set(n.toLowerCase(), P); }
    return net;
  }
  const row = (f, key) => (f.i || []).find(([k]) => k === key)?.[1] || '';
  const isSlope = (fi) => network().pieces.some((P) => P.fi === fi);
  const liftOf = (fi) => network().lifts.find((L) => L.fi === fi);

  // ---------------------------------------------------------------- a start or a goal
  // {x, y, h}, and fi: the feature it is; on: the slope it lies on; node: a station; me: the live location
  const atStation = (L, end) => { const N = net.nodes[L[end]]; return { fi: L.fi, id: L.id, x: N.x, y: N.y, h: N.h, node: L[end] }; };
  function placeOf(fi, spot) {
    const f = features[fi], L = liftOf(fi);
    if (L) return atStation(L, 'bottom');
    if (isSlope(fi)) {
      const mine = network().pieces.filter((P) => P.fi === fi);
      if (spot) {
        const near = mine.map((P) => [nearest(P, spot.x, spot.y, 80), P]).filter(([c]) => c).sort((a, b) => a[0].d - b[0].d)[0];
        if (near) { const [x, y, h] = pointAt(near[1], near[0].s); return { fi, id: f.id, on: fi, spot: true, x, y, h }; }
      }
      const P = mine.sort((a, b) => b.p[2] - a.p[2])[0], [x, y, h] = pointAt(P, 0);
      return { fi, id: f.id, on: fi, x, y, h };
    }
    if (f.p) return { fi, x: f.p[0], y: f.p[1], h: f.p[2] };
    return spot ? { x: spot.x, y: spot.y, h: H(spot.x, spot.y) } : null;
  }
  // my location: on the slope or in the open; on a lift it is the top of that lift
  function placeOfMe(fix) {
    const p = { me: true, x: fix.x, y: fix.y, h: H(fix.x, fix.y) };
    if (network().pieces.some((P) => nearest(P, p.x, p.y, 35))) return p;
    for (const L of net.lifts) {
      if (Math.hypot(L.p[0] - p.x, L.p[1] - p.y) < 60) continue;
      for (let k = 3; k < L.p.length; k += 3) {
        const ax = L.p[k - 3], ay = L.p[k - 2], dx = L.p[k] - ax, dy = L.p[k + 1] - ay, u = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(p.x - ax - u * dx, p.y - ay - u * dy) < 25) return { ...atStation(L, 'top'), me: true };
      }
    }
    return p;
  }
  const slopeText = (f) => { const n = row(f, 'Number'), name = f.n && f.n !== f.k ? f.n : ''; return n ? `${n}${name ? ` ${name}` : ''}` : name || t('route.link'); };
  function label(p) {
    if (!p) return '';
    if (p.me) return t('route.me');
    if (p.fi == null) return t('route.spot', { h: metres(p.h) });
    const f = features[p.fi];
    if (p.on != null) return p.spot ? t('route.spotOn', { name: slopeText(f) }) : slopeText(f);
    return ctx.nameOf(f);
  }

  // ---------------------------------------------------------------- numbers and words
  const metres = (m) => `${num(Math.round(m))}\u00a0m`;
  const far = (m) => (m < 995 ? `${num(Math.max(10, Math.round(m / 10) * 10))}\u00a0m` : `${num(m / 1000, m < 9950 ? 1 : 0)}\u00a0km`);
  const time = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 90 ? t('route.min', { n: m }) : t('route.hmin', { h: Math.floor(m / 60), m: String(m % 60).padStart(2, '0') }); };
  const clock = (s) => live.swissHM(live.simNow() + s * 1000);
  const colour = (level) => t(`diff.${LEVEL_LAYER[level]}`);
  const allOpen = () => !S.now || !live.feed();
  const options = () => ({ pace: S.pace, noDrag: S.noDrag, minute: live.swissMinutes(live.simNow()),
    status: allOpen() ? null : (id, m) => { const o = objs.get(id); return o ? live.effective(o, m) : { s: 'unknown' }; } });
  const chosen = () => S.found?.routes[S.pick] || null;
  const ready = (p) => p?.x != null;       // my location is a start before its first fix is there

  // ---------------------------------------------------------------- the route on the map
  const drawn = [];
  function erase() { for (const o of drawn.splice(0)) { ctx.scene.remove(o); o.geometry.dispose(); } ctx.removeMarkers('route'); ctx.redraw(); }
  const mats = {};
  const mat = (name, color, width, dash, pull) => (mats[name] ??= ctx.under(ctx.lineMaterial(color, width, dash, pull)));
  function line(segments, material, order) {
    if (!segments.length) return;
    const g = new ctx.LineSegmentsGeometry();
    g.setPositions(segments);
    const o = new ctx.LineSegments2(g, material);
    if (material.dashed) o.computeLineDistances();
    o.frustumCulled = false; o.renderOrder = order;
    ctx.scene.add(o); drawn.push(o);
  }
  // a leg's points; a walk follows the ground
  function points(g) {
    if (g.kind !== 'walk') return g.pts;
    const [a, b] = g.pts, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 12)), out = [];
    for (let k = 0; k <= n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, y = a[1] + (b[1] - a[1]) * k / n; out.push([x, y, H(x, y)]); }
    return out;
  }
  const segments = (legs) => { const out = []; for (const g of legs) { const p = points(g); for (let k = 1; k < p.length; k++) out.push(p[k - 1][0], p[k - 1][2] + 1.5, -p[k - 1][1], p[k][0], p[k][2] + 1.5, -p[k][1]); } return out; };
  function flag(place, cls, word) {
    const el = make('span', `rt-flag ${cls}`);
    el.append(make('b', '', word));
    ctx.addMarker({ el, x: place[0], y: place[1], z: place[2] + 3, w: 54, h: 30, prio: 99999, tag: 'route', tip: word });
  }
  function draw() {
    erase();
    const r = chosen();
    if (!S.open) return;
    if (ready(S.from) && !S.from.me) flag([S.from.x, S.from.y, S.from.h], 'rt-start', t('route.flagFrom'));
    if (S.to) flag([S.to.x, S.to.y, S.to.h], 'rt-goal', t('route.flagTo'));
    if (!r) return;
    const step = r.steps[S.step];
    if (step) line(segments(step.legs), mat('step', '#FFD34D', 19, null, 0.9935), 33);
    line(segments(r.legs.filter((g) => g.kind !== 'walk')), mat('band', '#FFFFFF', 12, null, 0.993), 34);
    line(segments(r.legs.filter((g) => g.kind === 'walk')), mat('walkBand', '#FFFFFF', 9, null, 0.993), 34);
    line(segments(r.legs.filter((g) => g.kind === 'walk')), mat('walk', '#5B21B6', 5, [3, 7], 0.9925), 35);
    line(segments(r.legs.filter((g) => g.kind === 'lift')), mat('lift', '#1B1B1B', 6, null, 0.9925), 35);
    LEVEL_LAYER.forEach((l, k) => line(segments(r.legs.filter((g) => g.kind === 'ski' && g.level === k)), mat(l, LAYERS[l].color, 7, null, 0.9925), 36));
    ctx.redraw();
  }
  const everyPoint = (legs) => legs.flatMap(points);
  function fly() {
    const r = chosen(), pts = r ? everyPoint(r.legs) : [S.from, S.to].filter(ready).map((p) => [p.x, p.y, p.h]);
    if (pts.length) ctx.flyTo(ctx.viewFor(pts, { min: r ? 900 : 2500 }));
  }

  // ---------------------------------------------------------------- the panel
  function show(open, { quiet = false } = {}) {      // quiet: the caller searches itself
    if (S.open === open) return;
    S.open = open;
    $('route').hidden = !open;
    root.classList.toggle('routing', open);
    $('routeBtn').setAttribute('aria-expanded', String(open));
    if (!open) stopPicking();
    fold(false);
    ctx.viewShift(); ctx.measureUi();
    if (open) { network(); $('panel').classList.remove('open'); $('layersBtn').setAttribute('aria-expanded', 'false'); if (!quiet) search(); } else erase();
    ctx.saveState();
  }
  function fold(v) {
    const was = S.folded;
    S.folded = v && phone();
    $('route').classList.toggle('folded', S.folded);
    $('rtFold').setAttribute('aria-expanded', String(!S.folded));
    $('rtFold').setAttribute('aria-label', t(S.folded ? 'route.unfold' : 'route.fold'));
    topLine();
    requestAnimationFrame(ctx.measureUi);
    if (phone() && was !== S.folded && chosen() && !nav?.moved) fly();
  }
  // the panel's one line: what it says when it is folded, and while following a route
  function topLine() {
    const r = chosen(), el = $('rtLine');
    const text = S.picking ? t(S.picking === 'from' ? 'route.picking' : 'route.pickingTo')
      : nav?.text || (S.folded && r ? `${time(r.t)} · ${label(S.to)}` : '');
    el.textContent = text;
    el.hidden = !text;
    $('route').classList.toggle('has-line', !!text);
  }
  function setEnd(which, place) {
    S[which] = place;
    if (which === 'to' && S.from?.me && locate?.fix()) S.from = placeOfMe(locate.fix());        // from where I am now
    S.step = -1; S.note = '';
    if (which === 'from' && !place?.me) nav = null;
    show(true, { quiet: true });
    search();
    if (ready(S.from) && S.to) fly();
    ctx.saveState();
  }

  // ---------------------------------------------------------------- search, and what it says
  function search() {
    const from = S.from, to = S.to;
    nav = null;
    S.found = null;
    if (ready(from) && to) {
      S.found = plan(network(), features, from, to, options());
      const want = TAG_FOR[S.max].find((tag) => S.found.routes.some((r) => r.tags.includes(tag)));
      S.found.routes.sort((a, b) => b.tags.includes(want) - a.tags.includes(want) || a.t - b.t);
      S.pick = 0;
      startNav();
    }
    render();
    draw();
  }
  function button(key, fn, cls = '') { const b = make('button', cls, t(key)); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function render() {
    if (!S.open) return;
    for (const w of ['from', 'to']) { const el = $(w === 'from' ? 'rtFrom' : 'rtTo'); if (document.activeElement !== el || S[w]) el.value = label(S[w]); }
    $('rtSwap').disabled = !S.from && !S.to;
    $('rtMe').hidden = !!S.from;
    $('rtOptsNow').textContent = [`${t('route.pace')}: ${t(`route.${S.pace}`)}`, S.noDrag && t('route.noDrag'), S.now && t('route.onlyNow')].filter(Boolean).join(' · ');
    const out = [], msg = $('rtMsg');
    msg.replaceChildren();
    if (S.picking) {
      msg.append(t(S.picking === 'from' ? 'route.picking' : 'route.pickingTo'), ' ', make('small', '', t('route.pickKeys')), button('route.cancel', stopPicking));
    } else if (!S.from) {
      msg.textContent = t('route.start');
    } else if (!ready(S.from)) {
      msg.textContent = t('loc.wait');
    } else if (!S.to) {
      msg.textContent = t('route.goal');
      out.push(...hutList());
    } else if (!S.found?.routes.length) {
      msg.append(...whyNot());
    } else {
      if (S.note) msg.textContent = S.note;
      out.push(suggestions(), ...stepList(chosen()));
      if (allOpen()) out.push(make('p', 'rt-warn', t('route.allOpen')));
      const row2 = make('div', 'rt-row');
      const copy = button('route.copy', () => copyLink(copy));
      row2.append(copy, button('route.clear', () => { S.from = S.to = null; search(); $('rtFrom').focus(); ctx.saveState(); }));
      out.push(row2);
    }
    $('rtOut').replaceChildren(...out);
    topLine();
  }
  function whyNot() {
    const w = S.found?.why, box = [document.createTextNode(t(`route.why.${w}`, { d: far(S.found.far || 0) }))];
    if (w === 'closed') box.push(button('route.planAll', () => { S.now = false; $('rtNow').checked = false; search(); fly(); }));
    if (w === 'drag') box.push(button('route.allowDrag', () => { S.noDrag = false; $('rtNoDrag').checked = false; search(); fly(); }));
    return box;
  }
  function hutList() {
    const list = reach(network(), S.from, huts, { ...options(), max: S.max }), ul = make('ul', 'rt-huts'), out = [make('h3', '', t('route.huts')), ul];
    if (!list.length) return [make('p', '', t('route.hutsNone')), ...(allOpen() ? [] : [button('route.planAll', () => { S.now = false; $('rtNow').checked = false; search(); }, 'rt-wide')])];
    for (const { place, t: s, ski } of S.allHuts ? list : list.slice(0, HUTS)) {
      const li = document.createElement('li'), b = make('button');
      b.type = 'button';
      const what = make('span', 'l-name', ctx.nameOf(features[place.fi])), harder = ski.map((m, k) => (k > S.max && m >= 5 ? `${far(m)} ${colour(k)}` : '')).filter(Boolean).join(', ');
      if (harder) what.append(make('small', '', t('route.with', { what: harder })));
      b.append(what, make('span', 'rt-t', time(s)));
      b.addEventListener('click', () => { setEnd('to', placeOf(place.fi)); $('rtOut').querySelector('input')?.focus(); });
      li.append(b); ul.append(li);
    }
    if (!S.allHuts && list.length > HUTS) { const b = button('route.more', () => { S.allHuts = true; render(); }, 'rt-wide'); b.textContent = t('route.more', { n: list.length }); out.push(b); }
    return out;
  }
  const amounts = (r) => r.ski.map((m, k) => [m, k]).filter(([m]) => m >= 5).map(([m, k]) => `${far(m)} ${colour(k)}`);
  function suggestions() {
    const box = make('div', 'rt-suggs');
    box.setAttribute('role', 'radiogroup');
    box.setAttribute('aria-label', t('route.title'));
    S.found.routes.forEach((r, k) => {
      const lab = make('label', 'rt-sugg'), radio = make('input');
      radio.type = 'radio'; radio.name = 'rtRoute'; radio.checked = k === S.pick;
      radio.addEventListener('change', () => { S.pick = k; S.step = -1; startNav(); renderSteps(); draw(); fly(); topLine(); });
      const head = make('span', 'rs-head');
      const name = TAGS.filter((x) => r.tags.includes(x) && (x !== 'noBlack' || !r.tags.includes('blue'))).map((x, i) => { const s = t(`route.${x}`); return i ? s.charAt(0).toLowerCase() + s.slice(1) : s; }).join(', ');
      head.append(make('b', '', name), make('span', 'rs-min', time(r.t)));
      const there = make('span', '', t('route.arrive', { time: clock(r.t) }));
      there.dataset.arrive = r.t;
      const meta = make('span', 'rs-meta');
      meta.append(there, ` · ${far(r.m)} · ${r.lifts ? (r.lifts === 1 ? t('route.lifts1') : t('route.liftsN', { n: r.lifts })) : t('route.noLift')}${r.walk > 95 ? ` · ${t('route.foot', { m: far(r.walk) })}` : ''}`);
      const bar = make('span', 'rs-bar');
      bar.setAttribute('aria-hidden', 'true');
      r.ski.forEach((m, l) => { if (m >= 5) { const i = make('i', `d${l}`); i.style.flexGrow = String(m); bar.append(i); } });
      lab.append(radio, head, meta, bar, make('span', 'rs-words', amounts(r).join(', ')));
      if (r.tags.includes('easiest')) {
        const hard = r.legs.filter((g) => g.kind === 'ski' && g.level > 0), names = [...new Set(hard.map((g) => `${g.number || g.name || t('route.linkName')} (${colour(g.level)})`))];
        lab.append(make('span', 'rs-hard', t('route.harder', { m: far(hard.reduce((s, g) => s + g.m, 0)), names: names.join(', ') })));
      }
      box.append(lab);
    });
    return box;
  }
  // one step, in words: {title, detail, sign}
  function words(s) {
    if (s.kind === 'ski') {
      const sign = make('span', `sign d${s.level}`, (s.number || '').split(', ')[0]);
      return { title: s.name || (s.number ? t('route.slopeNo', { n: s.number }) : t('route.link')), detail: `${colour(s.level)}, ${s.drop > 4 ? t('route.ski', { m: far(s.m), drop: metres(s.drop) }) : t('route.skiFlat', { m: far(s.m) })}`, sign };
    }
    const sign = make('span', `sign s-${s.kind}`);
    sign.append(svg(s.kind, 18));
    if (s.kind === 'walk') return { title: t('route.walk'), detail: s.climb > 4 ? t('route.walkUp', { m: far(s.m), h: metres(s.climb) }) : far(s.m), sign };
    const lift = s.legs.find((g) => g.kind === 'lift') || s, type = t(`lift.${s.type}`), way = s.up ? 'up' : 'down';
    const later = !allOpen() && lift.wait > 1800 ? objs.get(s.id)?.eff.opens : null;
    return { title: s.name || type, sign, detail: `${s.to ? t(`route.${way}`, { type, to: s.to }) : t(`route.${way}Plain`, { type })}, ${later ? t('route.opensAt', { time: later }) : t('route.wait', { n: Math.round(lift.wait / 60) })}` };
  }
  function stepList(r) {
    if (!r) return [];
    const ol = make('ol', 'rt-steps');
    ol.id = 'rtSteps';
    r.steps.forEach((s, k) => {
      const li = document.createElement('li'), b = make('button', 'rt-step'), w = words(s), what = make('span', 'rt-what');
      b.type = 'button';
      what.append(make('b', '', w.title), make('small', '', w.detail));
      b.append(w.sign, what, make('span', 'rt-t', time(s.t)));
      b.addEventListener('click', () => {
        S.step = S.step === k ? -1 : k;
        mark(); draw();
        ctx.flyTo(ctx.viewFor(everyPoint(S.step < 0 ? r.legs : s.legs), { min: 700 }));
      });
      li.append(b); ol.append(li);
    });
    return [make('h3', '', t('route.steps')), ol];
  }
  function renderSteps() { const old = $('rtSteps'); if (old) { const [, ol] = stepList(chosen()); old.replaceWith(ol); mark(); } }
  // the step that is shown, and the one on which the live location is
  function mark() {
    [...($('rtSteps')?.children || [])].forEach((li, k) => {
      li.classList.toggle('shown', k === S.step);
      li.classList.toggle('done', !!nav && nav.moved && k < nav.step);
      if (nav?.moved && k === nav.step) li.firstChild.setAttribute('aria-current', 'step'); else li.firstChild.removeAttribute('aria-current');
    });
  }

  // ---------------------------------------------------------------- following the route with the live location
  let nav = null;                        // the route's points with the time at each: {pts, step, at, off, moved, text}
  function startNav() {
    nav = null;
    const r = chosen();
    if (!r || !S.from?.me) { topLine(); return; }
    const pts = [];
    let t0 = 0;
    r.steps.forEach((s, k) => s.legs.forEach((g) => {
      const p = points(g), L = [0];
      for (let i = 1; i < p.length; i++) L.push(L[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1], p[i][2] - p[i - 1][2]));
      const wait = g.kind === 'lift' ? g.wait : 0;
      p.forEach((q, i) => pts.push({ x: q[0], y: q[1], h: q[2], step: k, t: t0 + (i ? wait : 0) + (g.t - wait) * (L[i] / (L.at(-1) || 1)) }));
      t0 += g.t;
    }));
    nav = { pts, step: 0, at: 0, off: 0, moved: false, text: '', t: r.t };
    topLine();
  }
  // where a position is on the route: the nearest place from the last one on, a little back included
  function along(x, y) {
    let best = null;
    for (let k = 1; k < nav.pts.length; k++) {
      const a = nav.pts[k - 1], b = nav.pts[k], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
      const u = l2 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)) : 0, d = Math.hypot(x - a.x - u * dx, y - a.y - u * dy);
      const tt = a.t + u * (b.t - a.t), jump = tt < nav.at - 60 ? 60 : tt > nav.at + 600 ? 30 : 0;      // it passes here twice: rather the piece we are on
      if (!best || d + jump < best.d + best.jump) best = { d, jump, t: tt, step: b.step };
    }
    return best;
  }
  function onFix(fix) {
    if (!S.from?.me) return;
    const first = !ready(S.from);
    if (first || !nav) {                 // no route yet, or none possible. Not at every fix: a list that is rebuilt under a finger loses the tap
      if (!first && Math.hypot(fix.x - S.from.x, fix.y - S.from.y) < MOVED) return;
      S.from = placeOfMe(fix); search();
      if (first && S.to) fly();
      return;
    }
    const p = along(fix.x, fix.y);
    if (!p) return;
    if (p.d > OFF_ROUTE + Math.min(60, fix.acc || 0)) {
      if (++nav.off < 2) return;
      const tag = chosen().tags[0];
      S.from = placeOfMe(fix);
      S.note = t('route.off');
      search();
      const k = S.found.routes.findIndex((r) => r.tags.includes(tag));
      if (k > 0) { S.pick = k; startNav(); render(); draw(); }
      return;
    }
    nav.off = 0;
    nav.at = p.t;
    const next1 = nav.step !== p.step || !nav.moved;
    nav.step = p.step;
    nav.moved = nav.moved || p.t > 5;
    if (!nav.moved) return;
    const r = chosen(), left = nav.t - p.t, next = r.steps[p.step + 1];
    if (left < 20) nav.text = `${t('route.arrived')}: ${label(S.to)}`;
    else { const w = next && words(next), sign = w?.sign.textContent; nav.text = `${t('route.left', { time: time(left) })}${next ? ` · ${t('route.next', { step: `${sign && sign !== w.title ? `${sign} ` : ''}${w.title}` })}` : ''}`; }
    topLine(); mark();
    if (next1 && !S.folded) $('rtSteps')?.children[nav.step]?.scrollIntoView({ block: 'nearest' });        // the step one is on, in view
  }

  // ---------------------------------------------------------------- tapping an end on the map
  const cross = make('div');
  cross.id = 'cross';
  document.body.append(cross);
  function startPicking(which) {
    S.picking = which;
    root.classList.add('picking');
    cross.style.left = `${(innerWidth + (phone() ? 0 : $('route').getBoundingClientRect().right)) / 2}px`;
    cross.style.top = `${innerHeight / 2}px`;
    render(); fold(true);
    $('map').focus({ preventScroll: true });
  }
  function stopPicking() {
    if (!S.picking) return;
    S.picking = null;
    root.classList.remove('picking');
    fold(false); render();
  }
  ctx.tapHooks.push(({ fi, ground }) => {
    if (!S.picking) return false;
    const place = fi >= 0 ? placeOf(fi, ground) : ground && { x: ground.x, y: ground.y, h: ground.h };
    if (place) { const which = S.picking; stopPicking(); setEnd(which, place); }
    return true;
  });
  $('map').addEventListener('keydown', (e) => { if (S.picking && e.key === 'Enter') { e.preventDefault(); ctx.tapAt(parseFloat(cross.style.left), parseFloat(cross.style.top)); } });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.picking) stopPicking(); });

  // ---------------------------------------------------------------- the two fields, with suggestions
  const usable = (f, fi) => (f.p ? LAYERS[f.l].kind === 'point' : !!f.g && (!!f.lift || fi >= 0 && /^slope_/.test(f.l) && !f.ol));
  function combo(which) {
    const input = $(which === 'from' ? 'rtFrom' : 'rtTo'), list = $(`${input.id}List`);
    let items = [], at = -1;
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); at = -1; };
    const move = (k) => {
      at = (k + items.length) % items.length;
      [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === at)));
      input.setAttribute('aria-activedescendant', `${list.id}${at}`);
      list.children[at].scrollIntoView({ block: 'nearest' });
    };
    const take = (k) => { const it = items[k]; if (!it) return; close(); it.pick(); };
    function open() {
      const q = input.value.trim();
      items = [];
      if (which === 'from' && !S.from?.me && (q.length < 2 || t('route.me').toLowerCase().includes(q.toLowerCase()))) items.push({ name: t('route.me'), kind: '', icon: svg('me'), pick: useMe });
      const byNo = network() && numbers.get(q.toLowerCase());
      if (byNo) items.push(item(byNo.fi));
      for (const r of ctx.find(q, { max: 8, test: usable, rank: (f) => (which === 'to' && f.l === 'food_mountain' ? 6000 : which === 'from' && (f.lift || f.g) ? 3000 : 0) })) if (r.i !== byNo?.fi) items.push(item(r.i));
      if (!items.length && q.length < 2) { close(); return; }
      list.replaceChildren(...items.map((it, k) => {
        const li = document.createElement('li');
        li.id = `${list.id}${k}`;
        li.setAttribute('role', 'option'); li.setAttribute('aria-selected', 'false');
        const sw = make('span', 'sw'); sw.append(it.icon);
        li.append(sw, make('span', 'r-name', it.name), make('span', 'r-kind', it.kind));
        li.addEventListener('pointerdown', (e) => e.preventDefault());       // the field keeps the focus until the click
        li.addEventListener('click', () => take(k));
        return li;
      }));
      if (!items.length) list.replaceChildren(make('li', '', t('route.none')));
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      if (items.length && q.length > 1) move(0);
    }
    const item = (fi) => ({ name: /^slope_/.test(features[fi].l) ? slopeText(features[fi]) : ctx.nameOf(features[fi]), kind: ctx.layerLabel(features[fi].l), icon: ctx.swatch(features[fi].l, 20), pick: () => setEnd(which, placeOf(fi)) });
    input.addEventListener('focus', () => { input.select(); if (!S[which]) open(); });
    input.addEventListener('input', () => { if (S[which]) { S[which] = null; S.found = null; nav = null; draw(); render(); } open(); });
    input.addEventListener('blur', () => { close(); input.value = label(S[which]); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) open(); if (items.length && !list.hidden) move(at < 0 && e.key === 'ArrowUp' ? -1 : at + (e.key === 'ArrowDown' ? 1 : -1)); }
      else if (e.key === 'Enter') { e.preventDefault(); take(Math.max(at, 0)); }
      else if (e.key === 'Escape' && !list.hidden) { e.stopPropagation(); close(); }
    });
    const pick = $(`${input.id}Pick`);
    pick.append(svg('pick', 22));
    pick.addEventListener('click', () => (S.picking === which ? stopPicking() : startPicking(which)));
  }
  combo('from'); combo('to');

  // ---------------------------------------------------------------- the panel's other controls
  function useMe() {
    S.from = { me: true };
    show(true, { quiet: true });
    $('rtFrom').value = t('route.me');
    const fix = locate?.start();         // the fix it has already, or null: then onFix comes with the first
    if (fix) S.from = placeOfMe(fix);
    search();
    if (fix && S.to) fly();
  }
  // no location: the start is open again
  function lostMe() { if (S.from?.me) { S.from = null; $('rtFrom').value = ''; search(); } }
  $('routeBtn').addEventListener('click', () => { show(!S.open); if (S.open) { if (!S.from && !phone()) $('rtFrom').focus(); } });
  $('rtClose').addEventListener('click', () => { show(false); $('routeBtn').focus(); });
  $('rtFold').addEventListener('click', () => (S.picking ? stopPicking() : fold(!S.folded)));
  $('rtLine').addEventListener('click', () => { if (S.folded) $('rtFold').click(); });
  $('rtMe').addEventListener('click', useMe);
  $('rtSwap').addEventListener('click', () => {
    const { from, to } = S;
    // a goal that was my location can't be: it stays the place where I am now
    S.from = to; S.to = from?.me ? (ready(from) ? { x: from.x, y: from.y, h: from.h } : null) : from;
    S.step = -1; S.note = ''; search(); fly(); ctx.saveState();
  });
  const again = () => { S.step = -1; S.note = ''; search(); if (chosen()) fly(); ctx.saveState(); };
  for (const r of document.querySelectorAll('input[name=rtMax]')) r.addEventListener('change', () => { S.max = +r.value; again(); });
  for (const r of document.querySelectorAll('input[name=rtPace]')) r.addEventListener('change', () => { S.pace = r.value; again(); });
  $('rtNoDrag').addEventListener('change', (e) => { S.noDrag = e.target.checked; again(); });
  $('rtNow').addEventListener('change', (e) => { S.now = e.target.checked; again(); });

  // the card of a place, a slope, a lift or a point: route from here, route to here
  ctx.cardHooks.push((fi) => { $('cardRoute').hidden = fi >= 0 && !usable(features[fi], fi); });
  const cardPlace = () => { const fi = ctx.selected(), g = ctx.pointShown(); return fi >= 0 ? (network(), placeOf(fi, ctx.tappedSpot())) : g ? { x: g.x, y: g.y, h: g.h } : null; };
  for (const [id, which] of [['cardFrom', 'from'], ['cardTo', 'to']]) $(id).addEventListener('click', () => { const p = cardPlace(); if (!p) return; $('cardClose').click(); setEnd(which, p); });

  // ---------------------------------------------------------------- the link: ...&from=x,y,id&to=x,y,id
  const code = (p) => (p && !p.me ? [Math.round(p.x), Math.round(p.y), ...(p.id ? [p.id] : [])].join(',') : '');
  const more = () => {
    if (!S.open) return '';
    const a = code(S.from), b = code(S.to);
    return `${a ? `&from=${a}` : ''}${b ? `&to=${b}` : ''}${S.max < 2 ? `&max=${S.max}` : ''}${S.pace !== 'normal' ? `&pace=${S.pace}` : ''}${S.noDrag ? '&drag=0' : ''}${S.now ? '' : '&open=0'}`;
  };
  ctx.stateHooks.push(more);
  function decodePlace(s) {
    const [xs, ys, id] = (s || '').split(','), x = +xs, y = +ys;
    if (!s || !Number.isFinite(x) || !Number.isFinite(y) || x < ctx.B.x0 || x > ctx.B.x1 || y < ctx.B.y0 || y > ctx.B.y1) return null;
    if (id) { const fi = features.findIndex((f) => f.id === id && f.g && !f.ol); if (fi >= 0) return placeOf(fi, { x, y }); }
    let best = -1, bd = 1.6;
    features.forEach((f, fi) => { if (f.p && usable(f, fi)) { const d = Math.hypot(f.p[0] - x, f.p[1] - y) - (f.l === 'food_mountain' ? 0.5 : 0); if (d < bd) { bd = d; best = fi; } } });
    return best >= 0 ? placeOf(best) : { x, y, h: H(x, y) };
  }
  async function copyLink(b) {
    const link = `${location.origin}${location.pathname}${location.search}#${ctx.linkHash()}`;
    try { await navigator.clipboard.writeText(link); b.textContent = t('route.copied'); setTimeout(() => { b.textContent = t('route.copy'); }, 2500); } catch {
      const p = make('p', 'rt-link', `${t('route.copyBy')} `), i = make('input');       // a frame may refuse the clipboard
      i.readOnly = true; i.value = link; i.setAttribute('aria-label', t('route.copyBy'));
      p.append(i); b.parentElement.after(p); i.focus(); i.select();
    }
  }

  // ---------------------------------------------------------------- the status changed, time passed, another language
  let sig = '';
  function refresh() {
    if (!S.open) return;
    for (const el of $('route').querySelectorAll('[data-arrive]')) el.textContent = t('route.arrive', { time: clock(+el.dataset.arrive) });
    const now = [...objs.values()].map((o) => o.eff.s[0]).join('');
    if (now === sig) return;
    sig = now;
    if (allOpen() || !ready(S.from) || S.picking || $('route').contains(document.activeElement) && document.activeElement.matches('input[type=text]')) return;
    if (nav?.moved) {                    // on the way: only if the rest of it is no longer possible
      const rest = chosen().steps.slice(nav.step), m = live.swissMinutes(live.simNow());
      if (rest.every((s) => s.legs.every((g) => !g.id || live.effective(objs.get(g.id), m).s === 'open'))) return;
      const fix = locate?.fix();
      if (fix) S.from = placeOfMe(fix);
    }
    const tag = chosen()?.tags[0], had = $('rtOut').contains(document.activeElement);
    search();
    if (had) $('rtOut').querySelector('input:checked, button')?.focus({ preventScroll: true });          // the keyboard stays in the panel
    const k = tag ? S.found.routes.findIndex((r) => r.tags.includes(tag)) : -1;
    if (k > 0) { S.pick = k; startNav(); render(); draw(); }
  }
  onLang(() => { fold(S.folded); if (S.open) { render(); mark(); draw(); } else { $('rtOut').replaceChildren(); $('rtMsg').textContent = ''; } });
  fold(false);

  // ---------------------------------------------------------------- start: a link with a route opens it
  const h = new URLSearchParams(ctx.startHash.slice(1));
  if (h.get('to') || h.get('from')) {
    if (/^[01]$/.test(h.get('max'))) { S.max = +h.get('max'); document.querySelector(`input[name=rtMax][value="${S.max}"]`).checked = true; }
    if (['relaxed', 'fast'].includes(h.get('pace'))) { S.pace = h.get('pace'); document.querySelector(`input[name=rtPace][value="${S.pace}"]`).checked = true; }
    if (h.get('drag') === '0') S.noDrag = $('rtNoDrag').checked = true;
    if (h.get('open') === '0') S.now = $('rtNow').checked = false;
    network();
    S.from = decodePlace(h.get('from')); S.to = decodePlace(h.get('to'));
    if (S.from || S.to) { show(true); fly(); }
  }

  return {
    onFix, lostMe, refresh, setLocate: (l) => { locate = l; }, following: () => (nav && S.from?.me ? { pts: nav.pts, at: nav.at, total: nav.t } : null),
    api: { state: S, network, open: () => show(true), close: () => show(false), setEnd, placeOf: (fi, spot) => (network(), placeOf(fi, spot)), route: chosen, search, options, nav: () => nav,
      set: (o) => { Object.assign(S, o); search(); }, link: () => ctx.linkHash() },
  };
}
