// The route planner's core: the network of slopes and lifts, and the quickest way through it. No screen and
// no network here, so tools/map/check_routes.mjs can test it in Node; planner.js is the panel on the map.
//
// The network comes from features.json. A slope goes down only (a flat link both ways, slowly); slopes join
// where they share a point, cross, or where one ends close to another; a lift goes up, and a gondola, cable
// car or funicular also down. Ski routes, freeride runs and snow parks are never part of it.
// Coordinates as in app.js: local metres x (east), y (north), h (m a.s.l.). Times in seconds.

export { wgs84ToLv95 } from './geo.js';

// ------------------------------------------------------------------ the assumptions, all in one place
export const PACE = {            // km/h on blue, red, black: averages with short stops, not top speeds
  relaxed: [12, 9, 6],
  normal: [20, 18, 14],
  fast: [32, 32, 28],
};
export const LIFTS = {           // v: m/s where the data has no trip time; wait: s in the queue and boarding
  cable_car: { v: 10, wait: 360, down: true },
  funicular: { v: 6, wait: 360, down: true },
  gondola: { v: 6, wait: 180, down: true },
  chair_lift: { v: 2.3, fast: 5, wait: 180 },        // fast: a detachable chair (4 seats or more)
  't-bar': { v: 3, wait: 120 },
  platter: { v: 3, wait: 120 },
  rope_tow: { v: 2, wait: 60 },
  magic_carpet: { v: 0.7, wait: 60 },
};
const BOARD = 30;                // s to board, after the queue that the resort's status gives in minutes
export const DRAG = new Set(['t-bar', 'platter', 'rope_tow']);
const WALK = 3 / 3.6;            // m/s in ski boots
const CLIMB = 9;                 // s for each metre of climb on foot: 400 m an hour, as on Swiss trail signs
const GLIDE = 8 / 3.6;           // m/s on skis over a short flat or falling link
const PUSH = 4 / 3.6;            // m/s where a slope climbs a little
const JOIN = 60;                 // m: a slope that ends this close to another joins it ...
const JOIN_UP = 5;               // ... if there is no more than this to climb,
const JOIN_DOWN = 0.2;           // ... and no more than this fall for each metre (and 3 m): else it is not a link
const STATION = 120;             // m from a slope to a lift station
const NEXT_LIFT = 700;           // m from one station to the next on foot, with at most
const HOME = 1200;                // m from the end of a run home to the next lift or slope
const STATION_UP = 25;           // m to climb: nobody walks up a slope in ski boots
const TWO_WAY = [400, 8];        // a link of at most 400 m whose ends differ by at most 8 m works both ways. The
                                 // ends count, not the way between: a run through a tunnel is drawn over the ridge
const GENTLE = 30;               // %: an unrated link is blue up to this steepest 30 m, else red
const DETOUR = 1.3;              // a walk of more than 150 m goes round houses: longer than the straight line
const FAR = 2500;                // m: no walk longer than this

const onFoot = (d) => (d > 150 ? d * DETOUR : d);
const LEVEL = { slope_easy: 0, slope_intermediate: 1, slope_difficult: 2, slope_other: 0 };   // blue, red, black
const isLift = (f) => f.lift && f.g;

export function decode(g) {      // features.json: decimetres, each point as the difference from the one before
  return g.map((part) => {
    const out = new Float64Array(part.length);
    let x = 0, y = 0, h = 0;
    for (let k = 0; k < part.length; k += 3) {
      x += part[k]; y += part[k + 1]; h += part[k + 2];
      out[k] = x / 10; out[k + 1] = y / 10; out[k + 2] = h / 10;
    }
    return out;
  });
}
const row = (f, key) => (f.i || []).find(([k]) => k === key)?.[1] || '';
const firstNumber = (s) => { const m = /^-?[\d’']+/.exec(s); return m ? +m[0].replace(/[’']/g, '') : null; };

// ------------------------------------------------------------------ the network
export function buildNetwork(features) {
  const net = { pieces: [], lifts: [], nodes: [], stations: [] };
  const node = (x, y, h) => { net.nodes.push({ x, y, h, out: [] }); return net.nodes.length - 1; };

  // slopes, from their higher end down
  features.forEach((f, fi) => {
    if (!(f.l in LEVEL) || !f.g || f.ol) return;
    const level = f.l === 'slope_other' && firstNumber(row(f, 'Steepest 30 m')) >= GENTLE ? 1 : LEVEL[f.l];
    for (let p of f._parts || decode(f.g)) {
      const n = p.length / 3;
      if (n < 2) continue;
      if (p[2] < p[3 * n - 1]) { const q = new Float64Array(p.length); for (let k = 0; k < n; k++) q.set([p[3 * k], p[3 * k + 1], p[3 * k + 2]], 3 * (n - 1 - k)); p = q; }
      const S = new Float64Array(n);
      let box = [Infinity, Infinity, -Infinity, -Infinity];
      for (let k = 0; k < n; k++) {
        const x = p[3 * k], y = p[3 * k + 1];
        box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
        if (!k) continue;
        S[k] = S[k - 1] + Math.hypot(x - p[3 * k - 3], y - p[3 * k - 2], p[3 * k + 2] - p[3 * k - 1]);
      }
      const L = S[n - 1];
      if (L < 6) continue;
      net.pieces.push({ fi, id: f.id, level, p, S, L, box, cuts: [], both: L <= TWO_WAY[0] && p[2] - p[3 * n - 1] <= TWO_WAY[1] });
    }
  });

  // a place on a piece where one can come, leave or turn off: a node of the network
  const cut = (pi, s) => {
    const P = net.pieces[pi];
    s = Math.max(0, Math.min(P.L, s));
    for (const c of P.cuts) if (Math.abs(c.s - s) < 3) return c.n;
    const [x, y, h] = pointAt(P, s), n = node(x, y, h);
    P.cuts.push({ s, n });
    return n;
  };
  // a short way on foot or gliding, in each direction that neither climbs nor falls too much
  const link = (a, b, max, up = JOIN_UP, down = JOIN_DOWN) => {
    const A = net.nodes[a], C = net.nodes[b], d = Math.hypot(A.x - C.x, A.y - C.y), rise = C.h - A.h;
    if (d > max) return false;
    const ok = (r) => d <= 3 || (r > 0 ? r <= up : -r <= 3 + down * d);
    const climb = (r) => (d <= 3 ? 0 : Math.max(0, r));             // two lines through one point: no step between them
    if (ok(rise)) A.out.push({ to: b, walk: onFoot(d), climb: climb(rise) });
    if (ok(-rise)) C.out.push({ to: a, walk: onFoot(d), climb: climb(-rise) });
    return ok(rise) || ok(-rise);
  };

  net.pieces.forEach((P, pi) => { cut(pi, 0); cut(pi, P.L); });
  // ... shared points (OpenStreetMap draws a junction as one point of both lines)
  const byCell = new Map();
  net.pieces.forEach((P, pi) => {
    for (let k = 0; k < P.S.length; k++) {
      const key = `${Math.round(P.p[3 * k])},${Math.round(P.p[3 * k + 1])}`;
      const list = byCell.get(key);
      if (list) list.push([pi, k]); else byCell.set(key, [[pi, k]]);
    }
  });
  for (const list of byCell.values()) {
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      if (list[a][0] === list[b][0]) continue;
      const A = net.pieces[list[a][0]], C = net.pieces[list[b][0]];
      link(cut(list[a][0], A.S[list[a][1]]), cut(list[b][0], C.S[list[b][1]]), 3);
    }
  }
  // ... lines that cross without a common point
  for (let a = 0; a < net.pieces.length; a++) for (let b = a + 1; b < net.pieces.length; b++) {
    const A = net.pieces[a], C = net.pieces[b];
    if (A.box[0] > C.box[2] || C.box[0] > A.box[2] || A.box[1] > C.box[3] || C.box[1] > A.box[3]) continue;
    for (const [sa, sb, dh] of crossings(A, C)) if (dh < 6) link(cut(a, sa), cut(b, sb), 8);
  }
  // ... and ends that stop short of another slope, also where they touch a first one already
  net.pieces.forEach((P, pi) => {
    for (const n of [cut(pi, 0), cut(pi, P.L)]) {
      const N = net.nodes[n], close = [];
      net.pieces.forEach((Q, qi) => { if (qi !== pi) { const c = nearest(Q, N.x, N.y, JOIN); if (c && c.d > 3) close.push([c.d, qi, c.s]); } });
      close.sort((x, y) => x[0] - y[0]);
      for (const [, qi, s] of close.slice(0, 4)) link(n, cut(qi, s), JOIN);
    }
  });

  // lifts, from the lower station up; a station is reached from the slopes and stations around it
  features.forEach((f, fi) => {
    if (!isLift(f)) return;
    let p = (f._parts || decode(f.g))[0];
    const n = p.length / 3, spec = LIFTS[f.lift.type] || LIFTS.chair_lift;
    if (p[2] > p[3 * n - 1]) { const q = new Float64Array(p.length); for (let k = 0; k < n; k++) q.set([p[3 * k], p[3 * k + 1], p[3 * k + 2]], 3 * (n - 1 - k)); p = q; }
    let L = 0;
    for (let k = 1; k < n; k++) L += Math.hypot(p[3 * k] - p[3 * k - 3], p[3 * k + 1] - p[3 * k - 2], p[3 * k + 2] - p[3 * k - 1]);
    // the line hangs on the rope; the ground is where the nearest slope runs, or else as the card says
    const ground = (x, y, card, rope) => {
      let best = null;
      net.pieces.forEach((P) => { const c = nearest(P, x, y, best ? best.d : JOIN); if (c) best = { d: c.d, h: pointAt(P, c.s)[2] }; });
      const h = firstNumber(card) ?? rope;
      return best && Math.abs(best.h - h) < 25 ? best.h : h;
    };
    const bottom = node(p[0], p[1], ground(p[0], p[1], row(f, 'Bottom'), p[2]));
    const top = node(p[3 * n - 3], p[3 * n - 2], ground(p[3 * n - 3], p[3 * n - 2], row(f, 'Top'), p[3 * n - 1]));
    const v = f.lift.type === 'chair_lift' && (f.lift.det || (f.lift.occ || 0) >= 4) ? spec.fast : spec.v;
    const li = net.lifts.length;
    net.lifts.push({ fi, id: f.id, type: f.lift.type, p, L, bottom, top, ride: f.lift.dur || L / v, wait: spec.wait, down: !!spec.down });
    net.nodes[bottom].out.push({ to: top, lift: li, up: true });
    if (spec.down) net.nodes[top].out.push({ to: bottom, lift: li, up: false });
    net.stations.push({ n: bottom, lift: li, end: 'bottom' }, { n: top, lift: li, end: 'top' });
  });
  for (const st of net.stations) {
    const N = net.nodes[st.n], close = [];
    net.pieces.forEach((P, pi) => { const c = nearest(P, N.x, N.y, 300); if (c) close.push([c.d, pi, c.s]); });
    close.sort((a, b) => a[0] - b[0]);
    let got = 0;
    for (const [d, pi, s] of close) if (d <= STATION || (!got && d <= 300)) got += link(st.n, cut(pi, s), 300, STATION_UP, 0.35);
  }
  for (let a = 0; a < net.stations.length; a++) for (let b = a + 1; b < net.stations.length; b++) {
    if (net.stations[a].lift !== net.stations[b].lift) link(net.stations[a].n, net.stations[b].n, NEXT_LIFT, STATION_UP, 0.1);
  }
  // the slope between two places on it
  net.pieces.forEach((P, pi) => {
    P.cuts.sort((x, y) => x.s - y.s);
    for (let k = 1; k < P.cuts.length; k++) {
      const a = P.cuts[k - 1], b = P.cuts[k];
      net.nodes[a.n].out.push({ to: b.n, piece: pi, s0: a.s, s1: b.s, m: metres(P, a.s, b.s) });
      if (P.both) net.nodes[b.n].out.push({ to: a.n, piece: pi, s0: b.s, s1: a.s, m: metres(P, b.s, a.s) });
    }
  });

  // Every slope must lead on to the rest of its ski area, and something must lead to it. Where one does not (the
  // runs home into the villages), it is joined on foot to a place that does: always the shortest walk first, one at
  // a time, as one new link often serves several slopes. What is left are old race starts above everything else:
  // one climbs up to those.
  const longest = new Map();         // ski area -> its longest lift, the place to come from and to get to
  for (const L of net.lifts) { const a = features[L.fi].sa; if (!longest.has(a) || longest.get(a).L < L.L) longest.set(a, L); }
  const outs = net.nodes.map((N) => N.out.map((e) => e.to)), ins = net.nodes.map(() => []);
  outs.forEach((l, n) => { for (const m of l) ins[m].push(n); });
  const flood = (seen, from, next) => { const todo = [from]; seen[from] = 1; while (todo.length) for (const m of next[todo.pop()]) if (!seen[m]) { seen[m] = 1; todo.push(m); } return seen; };
  for (const [area, hub] of longest) {
    const ends = net.pieces.flatMap((P, pi) => (features[P.fi].sa === area ? [[cut(pi, 0), true], [cut(pi, P.L), false]] : []));
    // what leads to the hub, and what the hub leads to; a new link only adds to both
    const leads = flood(new Uint8Array(net.nodes.length), hub.bottom, ins), led = flood(new Uint8Array(net.nodes.length), hub.bottom, outs);
    for (const [max, up, down] of [[HOME, STATION_UP, 0.1], [HOME, STATION_UP, 0.2], [400, 80, 0.4]]) {
      for (;;) {
        let best = null;
        for (const [n, top] of ends) {
          const set = top ? led : leads, N = net.nodes[n];
          if (set[n]) continue;
          for (let m = 0; m < set.length; m++) {
            if (!set[m]) continue;
            const M = net.nodes[m], dx = M.x - N.x, dy = M.y - N.y, d2 = dx * dx + dy * dy;
            if (d2 > max * max || (best && d2 >= best.d * best.d)) continue;
            const d = Math.sqrt(d2), rise = top ? N.h - M.h : M.h - N.h;
            if ((rise > 0 ? rise <= up : -rise <= 3 + down * d)) best = { d, a: top ? m : n, b: top ? n : m };
          }
        }
        if (!best) break;
        const before = [net.nodes[best.a].out.length, net.nodes[best.b].out.length];
        link(best.a, best.b, max, up, down);
        for (const [a, b, k] of [[best.a, best.b, 0], [best.b, best.a, 1]]) {
          if (net.nodes[a].out.length === before[k]) continue;
          outs[a].push(b); ins[b].push(a);
          if (leads[b] && !leads[a]) flood(leads, a, ins);
          if (led[a] && !led[b]) flood(led, b, outs);
        }
      }
    }
  }
  return net;
}

export function pointAt(P, s) {
  const { S, p } = P;
  let lo = 0, hi = S.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
  const u = Math.max(0, Math.min(1, (s - S[lo]) / ((S[hi] - S[lo]) || 1)));
  return [0, 1, 2].map((c) => p[3 * lo + c] + u * (p[3 * hi + c] - p[3 * lo + c]));
}
// the nearest place on a piece, within r: {s, d}
export function nearest(P, x, y, r) {
  if (x < P.box[0] - r || x > P.box[2] + r || y < P.box[1] - r || y > P.box[3] + r) return null;
  let best = null, b2 = r * r;                  // squared: this runs a million times while the network is built
  for (let k = 1; k < P.S.length; k++) {
    const ax = P.p[3 * k - 3], ay = P.p[3 * k - 2], dx = P.p[3 * k] - ax, dy = P.p[3 * k + 1] - ay, L2 = dx * dx + dy * dy;
    const u = L2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)) : 0;
    const ex = x - ax - u * dx, ey = y - ay - u * dy, d2 = ex * ex + ey * ey;
    if (d2 <= b2) { b2 = d2; best = { s: P.S[k - 1] + u * (P.S[k] - P.S[k - 1]), d: 0 }; }
  }
  if (best) best.d = Math.sqrt(b2);
  return best;
}
function crossings(A, C) {
  const out = [];
  for (let i = 1; i < A.S.length; i++) {
    const ax = A.p[3 * i - 3], ay = A.p[3 * i - 2], bx = A.p[3 * i], by = A.p[3 * i + 1];
    const x0 = Math.min(ax, bx), x1 = Math.max(ax, bx), y0 = Math.min(ay, by), y1 = Math.max(ay, by);
    if (x0 > C.box[2] || x1 < C.box[0] || y0 > C.box[3] || y1 < C.box[1]) continue;
    for (let j = 1; j < C.S.length; j++) {
      const cx = C.p[3 * j - 3], cy = C.p[3 * j - 2], dx = C.p[3 * j], dy = C.p[3 * j + 1];
      if (Math.min(cx, dx) > x1 || Math.max(cx, dx) < x0 || Math.min(cy, dy) > y1 || Math.max(cy, dy) < y0) continue;
      const den = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
      if (Math.abs(den) < 1e-9) continue;
      const u = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / den, v = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / den;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;
      const ha = A.p[3 * i - 1] + u * (A.p[3 * i + 2] - A.p[3 * i - 1]), hc = C.p[3 * j - 1] + v * (C.p[3 * j + 2] - C.p[3 * j - 1]);
      out.push([A.S[i - 1] + u * (A.S[i] - A.S[i - 1]), C.S[j - 1] + v * (C.S[j] - C.S[j - 1]), Math.abs(ha - hc)]);
    }
  }
  return out;
}
// metres of a piece between two places on it: falling well (8 % and more), falling a little, flat, climbing
function metres(P, s0, s1) {
  const m = [0, 0, 0, 0], back = s1 < s0, a = Math.min(s0, s1), b = Math.max(s0, s1);
  for (let k = 1; k < P.S.length; k++) {
    const lo = Math.max(a, P.S[k - 1]), hi = Math.min(b, P.S[k]), d = hi - lo;
    if (d <= 0) continue;
    const fall = (P.p[3 * k - 1] - P.p[3 * k + 2]) / ((P.S[k] - P.S[k - 1]) || 1) * (back ? -1 : 1);
    m[fall >= 0.08 ? 0 : fall >= 0.03 ? 1 : fall >= -0.01 ? 2 : 3] += d;
  }
  return m;
}

// ------------------------------------------------------------------ seconds
const skiTime = (m, level, pace) => { const v = PACE[pace][level] / 3.6; return m[0] / v + m[1] / (0.75 * v) + m[2] / (0.4 * v) + m[3] / PUSH; };
// gliding where it falls or is flat and short, on foot where it climbs or gets long
const walkTime = (d, climb) => (climb > 1 || d > 150 ? d / WALK : d / GLIDE) + climb * CLIMB;

// ------------------------------------------------------------------ a start or goal, tied to the network
// at: {x, y, h}; with `on` (a piece's feature index) it lies on that slope. ways: on a piece at s, or at a node.
export function attach(net, at, goal = false) {
  const ways = [];
  const add = (w, x, y, h) => {
    const up = goal ? at.h - h : h - at.h;
    ways.push({ ...w, walk: onFoot(Math.hypot(x - at.x, y - at.y)), climb: Math.max(0, up), x, y, h });
  };
  if (at.node != null) return [{ n: at.node, walk: 0, climb: 0, x: at.x, y: at.y, h: at.h }];
  const near = [];
  net.pieces.forEach((P, pi) => { const c = nearest(P, at.x, at.y, at.on != null ? 60 : 150); if (c) near.push({ pi, ...c }); });
  near.sort((a, b) => a.d - b.d);
  // somebody on a slope goes on from there, not across to the next one
  if (!goal && near[0]?.d < 20) near.splice(near.findIndex((c) => c.d > 30) < 0 ? near.length : near.findIndex((c) => c.d > 30));
  for (const c of near) {
    if (at.on != null && net.pieces[c.pi].fi !== at.on && c.d > 25) continue;    // on this slope, or one that runs along it
    const [x, y, h] = pointAt(net.pieces[c.pi], c.s);
    if (Math.abs(h - at.h) <= 6 + 0.4 * c.d) add({ pi: c.pi, s: c.s }, x, y, h);
  }
  if (ways.length && (at.on != null || (!goal && near[0].d < 20))) return ways;
  for (const st of net.stations) {
    const N = net.nodes[st.n];
    if (Math.hypot(N.x - at.x, N.y - at.y) <= 500) add({ n: st.n }, N.x, N.y, N.h);
  }
  if (!ways.length) {                 // far from everything: on foot to the nearest few
    const far = [];
    net.pieces.forEach((P, pi) => { const c = nearest(P, at.x, at.y, FAR / DETOUR); if (c) far.push([c.d, { pi, s: c.s }, ...pointAt(P, c.s)]); });
    for (const st of net.stations) { const N = net.nodes[st.n], d = Math.hypot(N.x - at.x, N.y - at.y); if (d < FAR / DETOUR) far.push([d, { n: st.n }, N.x, N.y, N.h]); }
    far.sort((a, b) => a[0] - b[0]);
    for (const [, w, x, y, h] of far.slice(0, 6)) add(w, x, y, h);
  }
  return ways;
}
export function distanceToNetwork(net, x, y) {
  let d = Infinity;
  for (const P of net.pieces) { const c = nearest(P, x, y, Math.min(d, 1e5)); if (c) d = c.d; }
  for (const st of net.stations) d = Math.min(d, Math.hypot(net.nodes[st.n].x - x, net.nodes[st.n].y - y));
  return d;
}

// ------------------------------------------------------------------ the quickest way (Dijkstra, with the clock)
// opt: {pace, max: hardest level allowed (0 blue, 1 red, 2 black), noDrag, status, minute, easiest}
//   status(id, minute, kind) says what a lift or slope is then: {s: 'open' | 'closed' | 'hold' | 'later' | 'unknown', opens};
//   without it everything counts as open. minute: the time of day at the start.
//   easiest: where blue only is impossible, the way a family would take: a metre of red counts like 2 more
//   seconds, a metre of black like 20, and time on foot counts double.
class Heap {
  constructor() { this.a = []; }
  push(k, v) { const a = this.a; let i = a.length; a.push([k, v]); while (i) { const p = (i - 1) >> 1; if (a[p][0] <= k) break; a[i] = a[p]; i = p; } a[i] = [k, v]; }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= a.length) break; if (c + 1 < a.length && a[c + 1][0] < a[c][0]) c++; if (a[c][0] >= last[0]) break; a[i] = a[c]; i = c; } a[i] = last; }
    return top;
  }
  get size() { return this.a.length; }
}
// seconds in the queue and boarding: the status's own minutes where it has them, else the type's estimate
const queue = (L, st) => (Number.isFinite(st?.wait) ? st.wait * 60 + BOARD : L.wait);
const toMinutes = (s) => (typeof s === 'string' && /^\d{1,2}:\d{2}$/.test(s) ? +s.split(':')[0] * 60 + +s.split(':')[1] : null);

function search(net, starts, goals, opt) {
  const N = net.nodes.length, START = N, GOAL = N + 1;
  const cost = new Float64Array(N + 2).fill(Infinity), time = new Float64Array(N + 2), via = new Array(N + 2), done = new Uint8Array(N + 2);
  const { pace = 'normal', max = 2, noDrag = false, status = null, minute = 0, easiest = false } = opt;
  const slopeOpen = new Map();
  const isOpen = (P, t) => {
    if (!status) return true;
    const m = Math.floor((minute * 60 + t) / 600), k = `${P.id} ${m}`;           // looked up once per 10 minutes
    let v = slopeOpen.get(k);
    if (v === undefined) slopeOpen.set(k, v = status(P.id, minute + t / 60, 'slope').s === 'open');
    return v;
  };
  // an edge's seconds when it is taken at t (s after the start), or null
  const seconds = (e, t) => {
    if (e.piece != null) {
      const P = net.pieces[e.piece];
      return P.level > max || !isOpen(P, t) ? null : skiTime(e.m, P.level, pace);
    }
    if (e.lift != null) {
      const L = net.lifts[e.lift];
      if (noDrag && DRAG.has(L.type)) return null;
      let wait = L.wait;
      if (status) {
        const st = status(L.id, minute + t / 60, 'lift');
        wait = queue(L, st);
        if (st.s === 'later') {                       // it opens later today: wait for it
          const at = toMinutes(st.opens);
          if (at == null) return null;
          wait += Math.max(0, (at - minute) * 60 - t);
        } else if (st.s !== 'open') return null;
      }
      return wait + L.ride;
    }
    return walkTime(e.walk, e.climb);
  };
  const extra = (e, s) => {                           // what makes a way "harder", for the easiest one
    if (!easiest) return 0;
    if (e.walk != null) return s;
    return e.piece == null ? 0 : Math.abs(e.s1 - e.s0) * [0, 2, 20][net.pieces[e.piece].level];
  };
  // the goal's ways in: from the place before it on its slope, or from a node
  const into = new Map();
  const enter = (n, edges) => { const l = into.get(n); if (l) l.push(edges); else into.set(n, [edges]); };
  for (const g of goals || []) {
    const foot = { walk: g.walk, climb: g.climb, to: GOAL };
    if (g.n != null) { enter(g.n, [foot]); continue; }
    const P = net.pieces[g.pi];
    const before = P.cuts.filter((c) => c.s <= g.s + 0.5).pop(), after = P.cuts.find((c) => c.s >= g.s - 0.5);
    if (before) enter(before.n, [{ piece: g.pi, s0: before.s, s1: g.s, m: metres(P, before.s, g.s) }, foot]);
    if (P.both && after) enter(after.n, [{ piece: g.pi, s0: after.s, s1: g.s, m: metres(P, after.s, g.s) }, foot]);
  }
  const heap = new Heap();
  const relax = (from, to, edges) => {
    let t = time[from], c = cost[from];
    for (const e of edges) { const s = seconds(e, t); if (s == null) return; t += s; c += s + extra(e, s); }
    if (c < cost[to] - 1e-9) { cost[to] = c; time[to] = t; via[to] = { from, edges }; heap.push(c, to); }
  };
  cost[START] = 0; done[START] = 1;
  for (const s of starts) {
    const foot = { walk: s.walk, climb: s.climb };
    if (s.n != null) { relax(START, s.n, [foot]); continue; }
    const P = net.pieces[s.pi];
    const next = P.cuts.find((c) => c.s > s.s + 0.5), prev = P.cuts.filter((c) => c.s < s.s - 0.5).pop(), here = P.cuts.find((c) => Math.abs(c.s - s.s) <= 0.5);
    if (here) relax(START, here.n, [foot]);
    if (next) relax(START, next.n, [foot, { piece: s.pi, s0: s.s, s1: next.s, m: metres(P, s.s, next.s) }]);
    if (P.both && prev) relax(START, prev.n, [foot, { piece: s.pi, s0: s.s, s1: prev.s, m: metres(P, s.s, prev.s) }]);
    for (const g of goals || []) {                    // the goal is on the same slope, further down
      if (g.pi === s.pi && (g.s >= s.s || P.both)) relax(START, GOAL, [foot, { piece: s.pi, s0: s.s, s1: g.s, m: metres(P, s.s, g.s) }, { walk: g.walk, climb: g.climb }]);
    }
  }
  while (heap.size) {
    const [c, u] = heap.pop();
    if (done[u] || c > cost[u] + 1e-9) continue;
    done[u] = 1;
    if (u === GOAL) break;
    for (const e of net.nodes[u].out) if (!done[e.to]) relax(u, e.to, [e]);
    for (const edges of into.get(u) || []) relax(u, GOAL, edges);
  }
  return { cost, time, via, GOAL, START };
}

// ------------------------------------------------------------------ a route: its pieces, steps and sums
function route(net, r, end) {
  if (!Number.isFinite(r.cost[end])) return null;
  const edges = [];
  for (let u = end; u !== r.START; u = r.via[u].from) edges.unshift(...r.via[u].edges);
  return edges;
}
// a line's points between two places on it
function stretch(P, s0, s1) {
  const back = s1 < s0, a = Math.min(s0, s1), b = Math.max(s0, s1), pts = [pointAt(P, a)];
  for (let k = 0; k < P.S.length; k++) if (P.S[k] > a + 0.1 && P.S[k] < b - 0.1) pts.push([P.p[3 * k], P.p[3 * k + 1], P.p[3 * k + 2]]);
  pts.push(pointAt(P, b));
  return back ? pts.reverse() : pts;
}
function describe(net, features, edges, from, to, opt) {
  const pace = opt.pace || 'normal', legs = [];
  let t = 0, here = [from.x, from.y, from.h];
  for (const e of edges) {
    if (e.piece != null) {
      const P = net.pieces[e.piece], s = skiTime(e.m, P.level, pace), pts = stretch(P, e.s0, e.s1), f = features[P.fi];
      if (Math.abs(e.s1 - e.s0) < 0.6) continue;
      legs.push({ kind: 'ski', fi: P.fi, id: P.id, level: P.level, unrated: f.l === 'slope_other', name: f.n && f.n !== f.k ? f.n : '', number: row(f, 'Number'),
        m: Math.abs(e.s1 - e.s0), drop: pts[0][2] - pts[pts.length - 1][2], t: s, pts });
      t += s; here = pts[pts.length - 1];
    } else if (e.lift != null) {
      const L = net.lifts[e.lift], f = features[L.fi], pts = [];
      for (let k = 0; k < L.p.length; k += 3) pts.push([L.p[k], L.p[k + 1], L.p[k + 2]]);
      if (!e.up) pts.reverse();
      let wait = L.wait;
      if (opt.status) { const st = opt.status(L.id, opt.minute + t / 60, 'lift'), at = st.s === 'later' ? toMinutes(st.opens) : null; wait = queue(L, st); if (at != null) wait += Math.max(0, (at - opt.minute) * 60 - t); }
      const end = net.nodes[e.up ? L.top : L.bottom];
      legs.push({ kind: 'lift', fi: L.fi, id: L.id, type: L.type, up: e.up, name: f.n && f.n !== f.k ? f.n : '', to: (row(f, e.up ? 'Top' : 'Bottom').split(' · ')[1] || '').trim(),
        m: L.L, wait, ride: L.ride, t: wait + L.ride, pts });
      t += wait + L.ride; here = [end.x, end.y, end.h];
    } else {
      const s = walkTime(e.walk, e.climb);
      legs.push({ kind: 'walk', m: e.walk, climb: e.climb, t: s, pts: [here, here], glide: !(e.climb > 1 || e.walk > 150) });
      t += s;
    }
  }
  // walks end where the next leg begins, or at the goal
  legs.forEach((g, k) => {
    if (g.kind !== 'walk') return;
    const next = legs.slice(k + 1).find((x) => x.kind !== 'walk');
    g.pts = [k ? legs[k - 1].pts.at(-1) : [from.x, from.y, from.h], next ? next.pts[0] : [to.x, to.y, to.h]];
  });
  // walks in a row are one walk
  const joinedLegs = [];
  for (const g of legs) {
    const p = joinedLegs[joinedLegs.length - 1];
    if (g.kind === 'walk' && p?.kind === 'walk') { p.m += g.m; p.climb += g.climb; p.t += g.t; p.pts = [p.pts[0], g.pts[1]]; p.glide = p.glide && g.glide; } else joinedLegs.push(g);
  }
  const all = joinedLegs.filter((g) => g.kind !== 'walk' || g.m > 0.5);
  const sum = { t: 0, m: 0, ski: [0, 0, 0], lift: 0, lifts: 0, walk: 0, climb: 0, drag: 0 };
  for (const g of all) {
    sum.t += g.t; sum.m += g.m;
    if (g.kind === 'ski') sum.ski[g.level] += g.m;
    else if (g.kind === 'lift') { sum.lift += g.m; sum.lifts++; if (DRAG.has(g.type)) sum.drag++; } else { sum.walk += g.m; sum.climb += g.climb; }
  }
  return { ...sum, legs: all, steps: steps(all) };
}
// What one reads on the mountain: one step for each slope or lift. A slope goes on as one step while a number or
// a name stays the same ("20b", then "25, 20b", then "20b"). Bits too short for a line of their own join their
// neighbour: a link or a piece of slope under 80 m, if it is no harder; a walk to a lift under 100 m.
function steps(legs) {
  const words = (x) => (x ? x.split(', ') : []);
  const shared = (a, b) => words(a).filter((w) => words(b).includes(w)).join(', ');
  const same = (a, b) => a.kind === 'ski' && b.kind === 'ski' && a.level === b.level
    && (a.number || b.number ? shared(a.number, b.number) : a.name || b.name ? shared(a.name, b.name) : true);
  const flat = (s) => (s.kind === 'walk' ? s.climb < 5 : s.kind === 'ski' && !s.level);
  // b's pieces go into a, in front of a's own or behind them; a keeps its name
  const into = (a, b, front) => { a.m += b.m; a.t += b.t; a.drop = (a.drop || 0) + (b.drop || 0); a.legs = front ? [...b.legs, ...a.legs] : [...a.legs, ...b.legs]; if (a.kind === 'walk') a.climb += b.climb || 0; };
  let out = legs.map((g) => ({ ...g, legs: [g] }));
  const pass = (test) => {            // test(step, before, after) says where a step goes: 'before', 'after' or nowhere
    for (let k = 0; k < out.length; k++) {
      const s = out[k], where = out.length > 1 && test(s, out[k - 1], out[k + 1]);
      if (!where) continue;
      if (where === 'before') into(out[k - 1], s, false); else into(out[k + 1], s, true);
      out.splice(k, 1); k = Math.max(-1, k - 2);
    }
  };
  const goesOn = (s, a) => {
    if (!a || !(same(a, s) || (a.kind === 'walk' && s.kind === 'walk'))) return null;
    a.number = shared(a.number, s.number) || a.number; a.name = shared(a.name, s.name) || a.name;
    return 'before';
  };
  const easier = (s, x) => x?.kind === 'ski' && x.level >= s.level;
  pass((s, a, b) => (s.kind === 'walk' && s.m < 40 && flat(s) ? (b ? 'after' : 'before') : null));
  // a gap in the data of one and the same slope is no walk
  pass((s, a, b) => (s.kind === 'walk' && s.m < 200 && flat(s) && a && b && (a.number || a.name) && same(a, b) ? 'before' : null));
  pass(goesOn);
  pass((s, a, b) => (s.kind === 'ski' && s.m < (s.name || s.number ? 40 : 80) ? (easier(s, b) ? 'after' : easier(s, a) ? 'before' : !s.level && a?.kind === 'walk' ? 'before' : !s.level && b?.kind === 'walk' ? 'after' : null) : null));
  pass((s, a, b) => (s.kind === 'walk' && s.m < 100 && flat(s) && b?.kind === 'lift' ? 'after' : null));
  pass(goesOn);
  return out;
}

// ------------------------------------------------------------------ what the panel asks for
// The one quickest way with these options, or null.
export function quickest(net, features, from, to, opt = {}, starts = attach(net, from), goals = attach(net, to, true)) {
  const r = search(net, starts, goals, opt), edges = route(net, r, r.GOAL);
  return edges && describe(net, features, edges, from, to, opt);
}
// The suggestions from one place to another: the fastest, without black, blue only, or the easiest there is.
export function plan(net, features, from, to, opt = {}) {
  const starts = attach(net, from), goals = attach(net, to, true);
  if (!starts.length || !goals.length) return { routes: [], why: !goals.length ? 'goalFar' : 'startFar', far: distanceToNetwork(net, goals.length ? from.x : to.x, goals.length ? from.y : to.y) };
  const find = (extra) => quickest(net, features, from, to, { ...opt, ...extra }, starts, goals);
  const routes = [];
  const add = (r, tag) => {
    if (!r) return;
    const key = (x) => x.legs.map((g) => `${g.kind}${g.id || ''}${Math.round(g.m)}`).join();
    const old = routes.find((x) => key(x) === key(r));
    if (old) old.tags.push(tag); else routes.push({ ...r, tags: [tag] });
  };
  const fastest = find({ max: 2 });
  add(fastest, 'fastest');
  if (fastest) {
    add(find({ max: 1 }), 'noBlack');
    const blue = find({ max: 0 });
    if (blue) add(blue, 'blue'); else add(find({ max: 2, easiest: true }), 'easiest');
    // an easier way that takes less than a minute more is the better one: the harder one is no choice then
    const hard = (r) => r.ski[2] * 10 + r.ski[1];
    for (let k = 0; k < routes.length; k++) {
      const better = routes.find((r) => r !== routes[k] && r.t - routes[k].t < 60 && hard(r) < hard(routes[k]) && r.ski[2] <= routes[k].ski[2]);
      if (better) { better.tags.unshift(...routes[k].tags); routes.splice(k, 1); k = -1; }
    }
    // and an "easiest" way that spares less than a quarter of the harder metres is not worth its detour: the
    // quicker one is as easy as it gets
    const e = routes.find((r) => r.tags.includes('easiest')), q = e && routes.find((r) => r !== e && r.t <= e.t && hard(e) > 0.75 * hard(r));
    if (q) { q.tags.push(...e.tags); routes.splice(routes.indexOf(e), 1); }
  }
  if (!routes.length) {
    // why not: with everything open there would be a way, or there is none at all
    const o = { ...opt, status: null, noDrag: false };
    const r = search(net, starts, goals, o);
    const w = opt.noDrag ? search(net, starts, goals, { ...opt, noDrag: false }) : null;
    return { routes, why: w && Number.isFinite(w.cost[w.GOAL]) ? 'drag' : Number.isFinite(r.cost[r.GOAL]) ? 'closed' : 'none' };
  }
  return { routes, why: null };
}
// The way home: the last minute of the day at which one can set off here and still get there, with the way one
// takes then: {minute, r, lift, closes}. lift: the one that decides, the way reaches it just before it closes.
// minute null: there is no way any more, not even now; always: none of it closes (a walk through the village).
// opt as for plan(), with status and minute (now).
const NIGHT = 20 * 60;
export function latest(net, features, from, to, opt) {
  const starts = attach(net, from), goals = attach(net, to, true), GOAL = net.nodes.length + 1;
  const can = (m) => { const r = search(net, starts, goals, { ...opt, minute: m }); return Number.isFinite(r.cost[GOAL]); };
  if (!starts.length || !goals.length || !can(opt.minute)) return { minute: null, r: null };
  let a = opt.minute, b = NIGHT;
  if (a >= b || can(b)) return { minute: b, always: true, r: quickest(net, features, from, to, opt, starts, goals) };
  while (b - a > 1) { const m = Math.floor((a + b) / 2); if (can(m)) a = m; else b = m; }
  const r = quickest(net, features, from, to, { ...opt, minute: a }, starts, goals);
  let t = 0, lift = null, closes = null, slack = Infinity;
  for (const g of r.legs) {
    if (g.kind === 'lift') { const c = toMinutes(opt.status(g.id, a + t / 60, 'lift').closes), s = c == null ? Infinity : c - a - t / 60; if (s < slack) { slack = s; lift = g; closes = c; } }
    t += g.t;
  }
  return { minute: a, r, lift, closes };
}
// How long to each of many places (the restaurants) from here: [{place, t, ski: metres of blue, red, black}],
// nearest first. places: [{ways}], ways from attach(net, at, true), kept from call to call. Where the hardest slope
// allowed does not get there, it is the easiest way that does, with its metres of harder slopes.
export function reach(net, from, places, opt = {}) {
  const starts = attach(net, from), pace = opt.pace || 'normal', out = [];
  const round = (o, list) => {
    const r = search(net, starts, null, o), left = [];
    for (const place of list) {
      let best = null;
      for (const g of place.ways) {
        const foot = walkTime(g.walk, g.climb), P = g.n == null ? net.pieces[g.pi] : null, n = P ? P.cuts.filter((x) => x.s <= g.s + 0.5).pop()?.n : g.n;
        if (n == null || !Number.isFinite(r.cost[n]) || (P && P.level > (o.max ?? 2))) continue;
        if (P && o.status && o.status(P.id, o.minute + r.time[n] / 60, 'slope').s !== 'open') continue;
        const last = P ? metres(P, P.cuts.find((c) => c.n === n).s, g.s) : null, t = r.time[n] + (P ? skiTime(last, P.level, pace) : 0) + foot;
        if (!best || t < best.t) best = { place, t, n, last: P && [P.level, last.reduce((a, b) => a + b)] };
      }
      if (!best) { left.push(place); continue; }
      const ski = [0, 0, 0];
      if (best.last) ski[best.last[0]] += best.last[1];
      for (let u = best.n; u !== r.START; u = r.via[u].from) for (const e of r.via[u].edges) if (e.piece != null) ski[net.pieces[e.piece].level] += Math.abs(e.s1 - e.s0);
      out.push({ place, t: best.t, ski });
    }
    return left;
  };
  const left = round(opt, places);
  if (left.length && (opt.max ?? 2) < 2) round({ ...opt, max: 2, easiest: true }, left);
  return out.sort((a, b) => a.t - b.t);
}
