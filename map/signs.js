// The signs on the map (LOOK_PROMPT.md): a slope's number in the slope's colour, as on the sign beside it; a
// lift's kind, name and state, as on the boards in the valley: green and a tick, red and a cross. Never by
// colour alone. live.js starts it and calls update() when a state changes; app.js places the signs.
import { t, num, onLang } from './i18n.js';
import { iconSvg } from './icons.js';

const CLASS = { slope_easy: 0, slope_intermediate: 1, slope_difficult: 2, ski_route: 3, slope_other: 4, snow_park: 5 };
// what matters more wins where there is no room, and gets its name from farther away
const RANK = { cable_car: 9450, gondola: 9400, chair_lift: 9100, funicular: 8900, 't-bar': 7900, platter: 7850, rope_tow: 7300, magic_carpet: 7250 };
const NAMED_FROM = { 't-bar': 0.7, platter: 0.7, rope_tow: 0.45, magic_carpet: 0.45 };
const make = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };
const VIEW = 2 * Math.tan(22.5 * Math.PI / 180);         // app.js looks with 45 degrees

// "11, 12", "1;5": a stretch that two slopes share. More than two: the first and how many more.
export const numbers = (s) => String(s).split(/[,;]\s*/).filter(Boolean);
export const numberText = (s) => { const n = numbers(s); return n.length < 3 ? n.join('·') : `${n[0]} +${n.length - 1}`; };
// a slope's sign: round, in its colour, the number in it. The same on the map, on a card, in a list
export function slopeSign(layer, number, extra = '') {
  const text = number ? numberText(number) : '', el = make('span', `ps p${CLASS[layer] ?? 4}${text.length > 2 ? ' long' : ''}${extra && ` ${extra}`}`);
  el.append(make('b', '', text));
  return el;
}
// a lift's sign: square, with what hangs on its rope
export const LIFT = '#7A0C64';
export function liftSign(type, size = 28) { const el = make('span', 'li'); el.append(iconSvg(`l-${type}`, 'currentColor', size)); return el; }
// the sign of a slope with a number or of a lift, for a card, a list, a step; null for anything else
export function signFor(f, size = 26) {
  const number = (f.i || []).find(([k]) => k === 'Number')?.[1];
  return f.lift ? liftSign(f.lift.type, size) : f.l in CLASS && number ? slopeSign(f.l, number) : null;
}
const LAMP = { open: 'M2.6 6.3l2.3 2.3 4.4-5', closed: 'M3.2 3.2l5.6 5.6M8.8 3.2L3.2 8.8', hold: 'M4.2 3.2v5.6M7.8 3.2v5.6' };
export function lamp(state) {
  const el = make('i', `lamp l-${state}`), d = LAMP[state];
  if (!d) { el.textContent = '?'; return el; }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.setAttribute('viewBox', '0 0 12 12'); p.setAttribute('d', d); p.setAttribute('fill', 'none'); p.setAttribute('stroke', '#fff'); p.setAttribute('stroke-width', '2'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round');
  svg.append(p); el.append(svg);
  return el;
}
// "Weisshornbahn 1. Sektion" is too long for a sign
const short = (n) => n.replace(/(\d)\. Sektion$/, '$1').replace(/^Panoramabahn /, '');

export function startSigns(live) {
  const { ctx, objs, objOf, settings } = live, { features } = ctx;
  const all = [], big = ctx.coarse ? 1 : 0, S = big ? 26 : 24;
  const pen = document.createElement('canvas').getContext('2d');
  pen.font = `700 ${big ? 14 : 13}px system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
  const wide = (text) => Math.ceil(pen.measureText(text).width);

  // ---------------------------------------------------------------- where the signs stand
  const row = (f, key) => (f.i || []).find(([k]) => k === key)?.[1];
  const along = (p) => { const s = [0]; for (let k = 3; k < p.length; k += 3) s.push(s[s.length - 1] + Math.hypot(p[k] - p[k - 3], p[k + 1] - p[k - 2])); return s; };
  function at(p, s, d) {
    let k = 1; while (k < s.length - 1 && s[k] < d) k++;
    const u = (d - s[k - 1]) / Math.max(s[k] - s[k - 1], 1e-6), q = 3 * k;
    return [0, 1, 2].map((c) => p[q - 3 + c] + u * (p[q + c] - p[q - 3 + c]));
  }
  // reach: how far away the sign still shows, in screen heights: its stretch must be so many px long
  const add = (o, el, places, reach, more) => { const spots = places.map(([x, y, z]) => [x, y, z + 3]), [x, y, z] = spots[0], m = ctx.addMarker({ el, fi: o.fi, l: features[o.fi].l, x, y, z, tag: 'sign', tip: '', ...(spots[1] && { spots }), ...more }); all.push({ ...o, m, el, reach }); };
  features.forEach((f, fi) => {
    const number = row(f, 'Number');
    if (!(f.l in CLASS) || !f.g || f.ol || !number) return;
    const p = f._parts[0], s = along(p), L = s[s.length - 1];
    if (L < 60) return;
    const w = Math.max(S - 1, wide(numberText(number)) * (big ? 13 / 14 : 12 / 13) + 11);
    // the middle first; near by also the quarters, and so on, while there is room between two
    for (let level = 0; L / 2 ** level >= (level ? 260 : 0) && level < 4; level++) {
      const n = 2 ** level;
      for (let k = level ? 1 : 0; k < (level ? n : 1); k += 2) {
        const el = slopeSign(f.l, number);
        // where its middle is taken, the sign stands a little above or below
        const beside = level ? [k / n, (k + 0.3) / n, (k - 0.3) / n] : [0.5], step = Math.max(70 / L, 0.03);
        for (let u = step; !level && u <= 0.44; u += step) beside.push(0.5 - u, 0.5 + u);
        add({ fi, kind: 'slope', number }, el, beside.map((u) => at(p, s, L * u)), level ? L / n / 190 : Math.max(L, 260) / 50,
          { w, h: S - 1, show: 'grid', prio: 7700 - 60 * level + Math.min(250, L / 12), apart: 130, again: level > 0 });
      }
    }
  });
  for (const o of objs.values()) {
    if (o.kind !== 'lift') continue;
    const fi = o.feats[0], p = features[fi]._parts[0], s = along(p), L = s[s.length - 1], name = o.name ? short(o.name) : '';
    const spots = [[[o.mid, ...[0.4, 0.6, 0.3, 0.7].map((u) => at(p, s, L * u))], 0], ...(L > 500 ? [[[at(p, s, L * 0.14)], 1], [[at(p, s, L * 0.86)], 1]] : [])];
    for (const [q, k] of spots) {
      const el = make('span', 'ls'), more = make('span', 'nm');
      el.append(liftSign(o.lift.type, S), more);
      add({ fi, o, kind: 'lift', name, more }, el, q, k ? L * 0.36 / 230 : Math.max(L, 420) / 40,
        { w: S, h: S, nameW: 0, nameDist: 0, corner: true, nameFirst: !k && RANK[o.lift.type] > 9000, prio: (RANK[o.lift.type] ?? 7200) - 900 * k, same: `lift ${o.id}`, apart: 230, again: k > 0 });
    }
  }
  // the screen's height decides from how far a stretch is long enough
  // (a slope's number not from farther than some 13 km: the whole area is easier to read without)
  const far = () => { for (const a of all) { a.m.maxDist = (a.kind === 'slope' ? Math.min(a.reach, 13.5) : a.reach) * innerHeight / VIEW; if (a.o) a.m.nameDist = Math.min(a.m.maxDist, (big ? 5200 : 7000) * (NAMED_FROM[a.o.lift.type] ?? 1) * innerHeight / 800); } };
  addEventListener('resize', far);
  far();

  // ---------------------------------------------------------------- what they say
  function update() {
    for (const a of all) {
      const o = objOf[a.fi], on = settings.status, s = on ? o?.eff.s || 'unknown' : 'open', { m, el } = a;
      m.off = settings.onlyOpen && on && s !== 'open';
      m.tip = '';
      const key = `${s} ${on} ${o?.eff.opens} ${o?.eff.wait}`;
      if (a.key === key) continue;
      a.key = key;
      el.classList.toggle('shut', s !== 'open' && (a.kind === 'slope' || s === 'closed' || s === 'unknown'));
      if (a.kind === 'slope') {
        el.querySelector('.lamp')?.remove();
        if (s === 'closed') el.append(lamp('closed'));
        m.same = `${a.number} ${s === 'open'}`;
        continue;
      }
      const li = el.firstChild;
      li.querySelector('.lamp, .at')?.remove();
      if (on) li.append(s === 'later' && o.eff.opens ? make('i', 'at', o.eff.opens) : lamp(s === 'later' ? 'hold' : s));
      const wait = s === 'open' && o.eff.wait >= 1 ? t('sign.wait', { n: num(Math.round(o.eff.wait)) }) : '';
      a.more.replaceChildren(...(a.name ? [make('b', '', a.name)] : []), ...(wait ? [make('small', '', wait)] : []));
      m.nameW = a.name || wait ? wide(a.name + (a.name && wait ? '  ' : '') + wait) + 13 : 0;
    }
    ctx.redraw();
  }
  onLang(() => { for (const a of all) a.key = null; update(); });
  // the signs of a route stay bright while the others step back (app.js: dim)
  let marked = new Set();
  function mark(list) { marked = new Set(list); for (const a of all) a.el.classList.toggle('on', marked.has(a.fi)); }
  return { update, api: { mark, all: () => all.map((a) => ({ fi: a.fi, kind: a.kind, number: a.number, name: a.name, shown: a.m.shown, named: a.m.named, shut: a.el.classList.contains('shut'), lamp: a.el.querySelector('.lamp')?.className.slice(7) || (a.el.querySelector('.at') ? 'later' : null), box: a.m.shown ? a.m.box : null, x: a.m.wx, y: -a.m.wz, z: a.m.wy, spot: a.m.spot })) } };
}
