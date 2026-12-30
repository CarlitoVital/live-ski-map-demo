// The visitor's live location: a blue dot, a ring for its accuracy, an arrow while they move. Only a tap on the
// button asks the browser for it, and it stays in the browser: it is not sent, not stored, and not in a link.
// Who is far from the mountain can try an example location instead; in the demo anybody can. It is always marked as one.
import { num, onLang, t } from './i18n.js';
import { wgs84ToLv95 } from './route.js';

const WEAK = 150;                        // m: a position less exact than this doesn't replace a better one of the last minute
const EXAMPLE = [2994, 4580];            // on the red slope 10, just below the Weisshorn summit (local metres)
const EXAMPLE_SPEED = 10;                // the example follows a route this many times faster than real

export function startLocate(live, planner) {
  const { ctx } = live, { H, B, F } = ctx;
  const $ = (id) => document.getElementById(id), btn = $('locate'), msg = $('locMsg');
  const S = { on: false, follow: false, fix: null, example: false };
  let watch = null, timer = 0, dot = null, ring = null, shownMsg = null;

  const mayTry = (key) => !!live.feed()?.demo || key === 'loc.outside';       // the example: outside the map, or in the demo

  // ---------------------------------------------------------------- what the message says
  function say(key, vars, { example = false, keep = false } = {}) {
    shownMsg = key ? { key, vars, example, keep } : null;
    msg.replaceChildren();
    msg.hidden = !key;
    msg.classList.toggle('quiet', /^loc\.exampleO|^loc\.exampleR/.test(key || ''));        // only a label: the app shows it small
    if (!key) { ctx.measureUi(); planner.locSaid(); return; }
    const p = document.createElement('p');
    p.textContent = t(key, vars);
    msg.append(p);
    if (example && mayTry(key)) msg.append(button(t('loc.example'), startExample));
    const x = button('×', () => say(null));
    x.className = 'loc-x'; x.setAttribute('aria-label', t('loc.close'));
    msg.append(x);
    ctx.measureUi();
    planner.locSaid();
  }
  function button(text, fn) { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.addEventListener('click', fn); return b; }

  // ---------------------------------------------------------------- the dot and the ring
  function draw() {
    const f = S.fix;
    ctx.removeMarkers('me');
    dot = null;
    if (ring) { ctx.scene.remove(ring); ring.geometry.dispose(); ring = null; }
    if (!f) { ctx.redraw(); return; }
    const el = document.createElement('span');
    el.className = `me${S.example ? ' me-example' : ''}`;
    el.append(document.createElement('i'), document.createElement('b'));     // the arrow, the dot
    dot = ctx.addMarker({ el, x: f.x, y: f.y, z: H(f.x, f.y) + 2, w: 26, h: 26, prio: 100000, tag: 'me', tip: t(S.example ? 'loc.exampleOn' : 'loc.me') });
    if (f.acc > 12) {
      const pos = [], at = (k) => { const a = k / 72 * 2 * Math.PI, x = f.x + f.acc * Math.cos(a), y = f.y + f.acc * Math.sin(a); return [x, H(x, y) + 2, -y]; };
      for (let k = 0; k < 72; k++) pos.push(...at(k), ...at(k + 1));
      const g = new ctx.LineSegmentsGeometry();
      g.setPositions(pos);
      ring = new ctx.LineSegments2(g, ringMat ??= ctx.under(ctx.lineMaterial('#1A73E8', 2.5, null, 0.993)));
      ring.frustumCulled = false; ring.renderOrder = 37;
      ctx.scene.add(ring);
    }
    turn();
    ctx.redraw();
  }
  let ringMat = null, seenAz = null;
  // the arrow points along the way one moves, on the turned map
  function turn() {
    if (!dot) return;
    const f = S.fix, arrow = dot.el.firstChild, moving = f.heading != null && f.speed > 0.6;
    arrow.hidden = !moving;
    if (moving) arrow.style.transform = `rotate(${f.heading + ctx.view().az * 180 / Math.PI}deg)`;
  }
  ctx.frameHooks.push((now, moved) => { if (moved && dot) { const az = ctx.view().az; if (az !== seenAz) { seenAz = az; turn(); } } return false; });

  // ---------------------------------------------------------------- a new position
  function take(fix) {
    const old = S.fix;
    if (old && !fix.example && fix.acc > WEAK && old.acc < fix.acc && fix.time - old.time < 60e3) return;
    // how far outside the map
    const dx = Math.max(B.x0 - fix.x, 0, fix.x - B.x1), dy = Math.max(B.y0 - fix.y, 0, fix.y - B.y1), out = Math.hypot(dx, dy);
    if (out > 0) { stop(); say('loc.outside', { km: num(Math.max(0.1, out / 1000), out < 9950 ? 1 : 0) }, { example: true }); return; }
    // no heading from the device: from the last two positions
    if (fix.heading == null && old) { const d = Math.hypot(fix.x - old.x, fix.y - old.y), s = (fix.time - old.time) / 1000; if (d > Math.max(4, fix.acc / 3)) { fix.heading = (Math.atan2(fix.x - old.x, fix.y - old.y) * 180 / Math.PI + 360) % 360; fix.speed = s > 0 ? d / s : 1; } }
    S.fix = fix;
    draw();
    if (S.example) say(planner.following() ? 'loc.exampleRoute' : 'loc.exampleOn', { n: EXAMPLE_SPEED });
    else if (fix.acc > WEAK) say('loc.weak', { m: `${num(Math.round(fix.acc / 10) * 10)}\u00a0m` });
    else if (shownMsg) say(null);
    if (S.follow) { const v = ctx.view(); ctx.flyTo({ x: fix.x, y: fix.y, d: old ? v.d : Math.min(v.d, 3200) }, old ? 700 : 1400); }
    planner.onFix(fix);
    live.today?.onFix(fix);
    buttonState();
  }
  function onPosition(p) {
    const c = p.coords, [E, N] = wgs84ToLv95(c.latitude, c.longitude);
    take({ x: E - F.origin[0], y: N - F.origin[1], acc: c.accuracy || 0, heading: Number.isFinite(c.heading) ? c.heading : null, speed: c.speed || 0, time: p.timestamp || Date.now(), lat: c.latitude, lon: c.longitude });
  }
  // Refused: off again. Not found, or late: in a gondola or between walls that is normal, so the watch goes on and
  // the dot stays where it was; only without any position yet does it say so.
  function onError(e) {
    if (e.code === 1) { stop(); planner.lostMe(); say('loc.denied', null, { example: true }); } else if (!S.fix) say('loc.none', null, { example: true });
  }

  // ---------------------------------------------------------------- on and off
  function start() {
    S.follow = !planner.following();
    if (S.on) { buttonState(); return S.fix; }
    if (!navigator.geolocation) { planner.lostMe(); say('loc.no', null, { example: true }); return null; }
    S.on = true;
    say('loc.wait');
    buttonState();
    watch = navigator.geolocation.watchPosition(onPosition, onError, { enableHighAccuracy: true, maximumAge: 3000, timeout: 25000 });
    return null;
  }
  function stop() {
    if (watch != null) navigator.geolocation.clearWatch(watch);
    clearInterval(timer);
    watch = null; timer = 0;
    Object.assign(S, { on: false, follow: false, fix: null, example: false });
    draw(); buttonState(); say(null);
  }
  function buttonState() {
    btn.setAttribute('aria-pressed', String(S.on));
    btn.classList.toggle('follow', S.on && S.follow);
    const key = S.on && S.follow && !planner.guiding() ? 'loc.off' : 'loc.btn';
    btn.title = t(key); btn.setAttribute('aria-label', t(key));
  }
  // off: on. On, but the map was moved away: back to the dot. On and in the middle: off
  btn.addEventListener('click', () => {
    if (!S.on) start();
    // (while one is guided it only brings the map back)
    else if (S.fix && (!S.follow || planner.guiding())) { S.follow = true; ctx.flyTo({ x: S.fix.x, y: S.fix.y, d: Math.min(ctx.view().d, 3200) }); buttonState(); } else { stop(); planner.lostMe(); }
  });
  ctx.controls.addEventListener('start', () => { if (S.follow && S.fix) { S.follow = false; buttonState(); } });      // moved by hand

  // ---------------------------------------------------------------- the example location
  // It stands on a slope until a route starts from it; then it skis that route, faster than real.
  function startExample() {
    stop();
    S.on = S.example = true; S.follow = !planner.following();
    let at = EXAMPLE, last = performance.now();
    const step = () => {
      const now = performance.now(), dt = (now - last) / 1000, way = planner.following();
      last = now;
      if (way && way.at < way.total) {
        const s = Math.min(way.total, way.at + dt * EXAMPLE_SPEED), k = Math.max(1, way.pts.findIndex((p) => p.t >= s)), a = way.pts[k - 1], b = way.pts[k];
        const u = b.t > a.t ? (s - a.t) / (b.t - a.t) : 1;
        at = [a.x + u * (b.x - a.x), a.y + u * (b.y - a.y)];
      }
      take({ x: at[0], y: at[1], acc: 9, heading: null, speed: 0, time: Date.now(), example: true });
    };
    step();
    timer = setInterval(() => { if (!document.hidden) step(); }, 1000);
    if (!planner.following()) planner.exampleReady?.();
  }
  onLang(() => { buttonState(); if (shownMsg) say(shownMsg.key, shownMsg.vars, shownMsg); });
  buttonState();
  // the app: near the ground and on the dot while one is guided
  function follow(d) { S.follow = true; buttonState(); if (S.fix) ctx.flyTo({ x: S.fix.x, y: S.fix.y, d }); }
  const overview = () => { if (S.follow) { S.follow = false; buttonState(); } };
  // why there is no position, for the route planner's page: {text, example: may one be offered}
  const problem = () => (shownMsg && !S.fix && shownMsg.key !== 'loc.wait' ? { text: t(shownMsg.key, shownMsg.vars), example: shownMsg.example && mayTry(shownMsg.key) } : null);
  return { start, stop, problem, fix: () => S.fix, api: { state: S, example: startExample, follow, overview, stop, message: () => (msg.hidden ? '' : msg.textContent) } };
}
