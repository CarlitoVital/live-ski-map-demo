// Moving lifts and skiers, from the live status.
// Carriers move only on open lifts, in their opening hours: cabins and chairs go round the loop at the
// lift's speed and spacing (from its trip time, capacity and seats where OpenStreetMap has them, else
// defaults by type); the cable cars and funiculars shuttle two cabins that meet halfway and wait at
// the stations. On hold, carriers stand still. Closed or after hours, only the shuttles' cabins are
// shown, parked in the stations. Skiers carve down the open slopes, never uphill: wide turns where a
// slope falls straight down the hill, none where it crosses a hillside. Decoration, as the legend says.
// Everything moves 5 times faster than real. Far away, carriers stay at least 3 px big, skiers 4 px.

const SPEED = 5;                      // times real speed
const MIN_PX = 3, MIN_PX_SKIER = 4;
const SKIER_RANGE = 4000;            // m from the camera
const MIN_GAP_PX = 7;                // far away, show fewer carriers so the dots stay apart
const KMH = 1 / 3.6;
// defaults when OpenStreetMap has no trip time or capacity: speed m/s, a carrier every s
const DEFAULTS = {
  gondola: { v: 6, every: 15 }, chair_detachable: { v: 5, every: 8 }, chair_fixed: { v: 2.3, every: 7 },
  't-bar': { v: 3, every: 6 }, platter: { v: 3, every: 5 }, rope_tow: { v: 2, every: 4 },
  cable_car: { v: 10, wait: 90 }, funicular: { v: 6, wait: 60 },
};
const SEATS = { 't-bar': 2, platter: 1, rope_tow: 1 };
const SKIER = {   // km/h, turn half-width m, turn length m
  slope_easy: [25, 9, 70], slope_intermediate: [35, 7, 52], slope_difficult: [45, 4.5, 34],
  slope_other: [25, 3, 60], snow_park: [25, 5, 40], ski_route: [35, 6, 45],
};
const JACKETS = ['#D62828', '#1D4ED8', '#F59E0B', '#15803D', '#7C3AED', '#EA580C', '#0E7490', '#DB2777', '#111827', '#FACC15'];

function rnd(i, salt) {   // a stable number in [0, 1)
  let h = (i * 374761393 + salt * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function startAnim(live) {
  const { ctx, objs, settings } = live;
  const { THREE, scene, camera, H, features } = ctx;

  // ---------------------------------------------------------------- carrier and skier shapes
  // boxes: [width (across), height, depth (along the travel), centre x, y, z, colour]; origin: where
  // the carrier hangs on the rope (or stands on the track); +z: the direction of travel
  function shape(parts) {
    const pos = [], nrm = [], col = [];
    for (const [w, h, d, cx, cy, cz, c] of parts) {
      const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      g.translate(cx, cy, cz);
      pos.push(...g.attributes.position.array);
      nrm.push(...g.attributes.normal.array);
      const cc = new THREE.Color(c);
      for (let k = 0; k < g.attributes.position.count; k++) col.push(cc.r, cc.g, cc.b);
      g.dispose();
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return geo;
  }
  const W = '#FFFFFF', DARK = '#2B3036', GLASS = '#3A4652';
  const SHAPES = {
    cabin: { size: 3.0, parts: [[0.12, 2.4, 0.12, 0, -1.2, 0, DARK], [2.0, 1.5, 2.0, 0, -3.25, 0, W], [2.02, 0.7, 2.02, 0, -2.7, 0, GLASS], [1.7, 0.15, 1.7, 0, -2.4, 0, DARK]] },
    tram: { size: 7.0, parts: [[0.5, 0.6, 3.2, 0, -0.3, 0, DARK], [0.25, 4.2, 0.25, 0, -2.4, 0, DARK], [3.0, 2.0, 7.2, 0, -6.6, 0, W], [3.02, 1.0, 7.22, 0, -5.6, 0, GLASS], [3.2, 0.3, 7.4, 0, -4.9, 0, DARK]] },
    chair: { size: 3.0, parts: [[0.1, 2.6, 0.1, 0, -1.3, 0, DARK], [3.2, 0.18, 0.75, 0, -2.75, 0.05, W], [3.2, 0.8, 0.14, 0, -2.3, -0.32, W], [3.3, 0.08, 0.08, 0, -1.75, 0.45, DARK]] },
    tbar: { size: 2.5, parts: [[0.09, 3.6, 0.09, 0, 1.4, 0, DARK], [1.1, 0.12, 0.14, 0, -0.35, 0, W], [0.3, 0.3, 0.3, 0, 3.2, 0, DARK]] },
    funi: { size: 9.0, parts: [[2.6, 2.6, 8.5, 0, 1.6, 0, W], [2.62, 0.9, 8.52, 0, 2.2, 0, GLASS], [2.4, 0.3, 8.0, 0, 0.15, 0, DARK]] },
    skier: { size: 1.8, minPx: MIN_PX_SKIER, parts: [[0.5, 0.62, 0.32, 0, 1.12, 0, W], [0.42, 0.66, 0.3, 0, 0.45, 0.05, DARK], [0.26, 0.26, 0.26, 0, 1.6, 0, DARK],
      [0.09, 0.04, 1.7, -0.13, 0.03, 0.1, DARK], [0.09, 0.04, 1.7, 0.13, 0.03, 0.1, DARK]] },
  };
  const mat = (def) => new THREE.ShaderMaterial({
    transparent: true,                     // drawn after the lines, so the cabins hang in front of their rope
    uniforms: { pxScale: { value: 0.001 }, minPx: { value: def.minPx || MIN_PX }, size: { value: def.size },
      lightDir: { value: new THREE.Vector3(-0.45, 0.75, -0.48).normalize() },
      fogColor: { value: ctx.terrainMat.uniforms.fogColor.value }, fogDist: { value: 70000 } },
    vertexShader: /* glsl */`
      attribute vec3 iPos; attribute float iYaw; attribute vec3 iCol; attribute vec3 color;
      uniform float pxScale, minPx, size; uniform vec3 lightDir;
      varying vec3 vC; varying float vL; varying vec3 vW;
      void main() {
        float d = distance(cameraPosition, iPos);
        float s = max(1.0, minPx * d * pxScale / size);     // never smaller than minPx on screen
        float c = cos(iYaw), sn = sin(iYaw);
        vec3 p = position * s;
        p = vec3(c * p.x + sn * p.z, p.y, -sn * p.x + c * p.z);
        vec3 n = vec3(c * normal.x + sn * normal.z, normal.y, -sn * normal.x + c * normal.z);
        vL = 0.58 + 0.42 * max(dot(n, lightDir), 0.0);
        vC = color * iCol;
        vW = iPos + p;
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 fogColor; uniform float fogDist;
      varying vec3 vC; varying float vL; varying vec3 vW;
      void main() {
        float f = 1.0 - exp(-pow(distance(cameraPosition, vW) / fogDist, 2.0));
        gl_FragColor = vec4(mix(vC * vL, fogColor, 0.85 * f), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const groups = {};
  function group(name, max) {
    const def = SHAPES[name];
    const geo = shape(def.parts);
    const iPos = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const iYaw = new THREE.InstancedBufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    const iCol = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPos', iPos); geo.setAttribute('iYaw', iYaw); geo.setAttribute('iCol', iCol);
    geo.instanceCount = 0;
    const m = mat(def);
    const mesh = new THREE.Mesh(geo, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 40;
    scene.add(mesh);
    groups[name] = { geo, iPos, iYaw, iCol, mesh, max, n: 0, m };
    return groups[name];
  }

  // ---------------------------------------------------------------- lift tracks
  const tracks = [];
  for (const o of objs.values()) {
    if (o.kind !== 'lift') continue;
    const type = o.lift.type;
    if (type === 'magic_carpet') continue;
    const p = features[o.feats[0]]._parts[0];
    let pts = [];
    for (let k = 0; k < p.length; k += 3) pts.push([p[k], p[k + 2], -p[k + 1]]);    // three.js coords
    if (pts[0][1] > pts[pts.length - 1][1]) pts = pts.reverse();                       // bottom to top
    const n = pts.length;
    const S = new Float64Array(n), NX = new Float32Array(n), NZ = new Float32Array(n), YAW = new Float32Array(n);
    for (let k = 1; k < n; k++) S[k] = S[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1], pts[k][2] - pts[k - 1][2]);
    for (let k = 0; k < n - 1; k++) {
      const dx = pts[k + 1][0] - pts[k][0], dz = pts[k + 1][2] - pts[k][2], l = Math.hypot(dx, dz) || 1;
      NX[k] = -dz / l; NZ[k] = dx / l;                 // to the right of the way up
      YAW[k] = Math.atan2(dx, dz);
    }
    NX[n - 1] = NX[n - 2]; NZ[n - 1] = NZ[n - 2]; YAW[n - 1] = YAW[n - 2];
    const L = S[n - 1];
    const spec = o.lift;
    let cls, v, every, wait = 0, side;
    const tripV = spec.dur ? L / spec.dur : null;
    if (type === 'cable_car' || type === 'funicular') {
      cls = type === 'cable_car' ? 'tram' : 'funi';
      v = tripV || DEFAULTS[type].v;
      wait = DEFAULTS[type].wait;
      side = type === 'cable_car' ? 5 : 1.8;
    } else {
      const key = type === 'chair_lift' ? (spec.det || (spec.occ || 0) >= 4 ? 'chair_detachable' : 'chair_fixed') : type;
      const d = DEFAULTS[key] || DEFAULTS.gondola;
      v = tripV || d.v;
      const seats = spec.occ || SEATS[type];
      every = spec.cap && seats ? 3600 * seats / spec.cap : d.every;
      cls = type === 'gondola' ? 'cabin' : type === 'chair_lift' ? 'chair' : 'tbar';
      side = type === 'gondola' ? 3.2 : type === 'chair_lift' ? 2.6 : 1.4;
    }
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]), zs = pts.map((q) => q[2]);
    const box = new THREE.Box3(new THREE.Vector3(Math.min(...xs) - 30, Math.min(...ys) - 30, Math.min(...zs) - 30),
      new THREE.Vector3(Math.max(...xs) + 30, Math.max(...ys) + 30, Math.max(...zs) + 30));
    const t = { o, type, cls, pts, S, NX, NZ, YAW, L, v, every, wait, side, box, shuttle: !!wait };
    t.count = t.shuttle ? 2 : Math.max(2, Math.round(2 * L / (v * every)));
    tracks.push(t);
  }
  const max = {};
  for (const t of tracks) max[t.cls] = (max[t.cls] || 0) + t.count;
  for (const [cls, n] of Object.entries(max)) group(cls, n + 4);
  const colours = { cabin: new THREE.Color('#C1272D'), tram: new THREE.Color('#C1272D'), chair: new THREE.Color('#3B4652'),
    tbar: new THREE.Color('#D97706'), funi: new THREE.Color('#C1272D') };

  // where on the track: d from the bottom along the way up (side +1) or down (side -1)
  const P = { x: 0, y: 0, z: 0, yaw: 0 };
  function at(t, d, dir) {
    const S = t.S;
    d = Math.max(0, Math.min(t.L, d));
    let lo = 0, hi = S.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= d) lo = m; else hi = m; }
    const a = t.pts[lo], b = t.pts[hi], u = (d - S[lo]) / ((S[hi] - S[lo]) || 1);
    const off = dir * t.side;
    P.x = a[0] + u * (b[0] - a[0]) + off * t.NX[lo];
    P.y = a[1] + u * (b[1] - a[1]);
    P.z = a[2] + u * (b[2] - a[2]) + off * t.NZ[lo];
    P.yaw = t.YAW[lo] + (dir < 0 ? Math.PI : 0);
    return P;
  }
  const ease = (u) => u * u * (3 - 2 * u);
  // the two shuttle cabins at time ts (s): wait at the bottom, ride up, wait at the top, ride down
  function shuttle(t, ts) {
    const T = t.L / t.v, period = 2 * (T + t.wait);
    const u = ((ts % period) + period) % period;
    let d;
    if (u < t.wait) d = 0;
    else if (u < t.wait + T) d = t.L * ease((u - t.wait) / T);
    else if (u < 2 * t.wait + T) d = t.L;
    else d = t.L * (1 - ease((u - 2 * t.wait - T) / T));
    return d;
  }

  // ---------------------------------------------------------------- skier paths
  const paths = [];
  for (const o of objs.values()) {
    if (o.kind !== 'slope') continue;
    for (const fi of o.feats) {
      const f = features[fi];
      if (f.ol || !SKIER[f.l]) continue;
      for (const p of f._parts) {
        let pts = [];
        for (let k = 0; k < p.length; k += 3) pts.push([p[k], p[k + 1], p[k + 2]]);   // local x, y, h
        if (pts.length < 2) continue;
        if (pts[0][2] < pts[pts.length - 1][2]) pts = pts.reverse();                     // from the top
        const n = pts.length, S = new Float64Array(n);
        for (let k = 1; k < n; k++) S[k] = S[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
        const L = S[n - 1];
        if (L < 100 || pts[0][2] - pts[n - 1][2] < 15) continue;     // too short, or flat: no skiers
        const [kmh, amp, wave] = SKIER[f.l];
        const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
        const per = f.l === 'ski_route' ? 300 : 150;
        paths.push({ o, l: f.l, pts, S, L, kmh, amp, wave, lim: turnWidth(pts, S, wave), n: Math.max(1, Math.floor(L / per)),
          cx: (Math.min(...xs) + Math.max(...xs)) / 2, cy: (Math.min(...ys) + Math.max(...ys)) / 2,
          r: Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2, seed: paths.length });
      }
    }
  }
  // How wide the turns may be along a line, so that no turn climbs: a turn of half-width a and length w
  // swings across a hillside of side slope g, and climbs it at up to a·g·2π/w per metre along the line.
  // Keep that under 60 % of the line's own fall: wide turns where the line falls straight down the slope,
  // none where it crosses a hillside or runs flat. Narrowest within half a turn, widening 0.15 m per m.
  function turnWidth(pts, S, wave) {
    const n = pts.length, hl = pts.map((q) => H(q[0], q[1])), w0 = 0.8 * wave, lim = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1), ds = S[b] - S[a] || 1;
      const ux = (pts[b][0] - pts[a][0]) / ds, uy = (pts[b][1] - pts[a][1]) / ds;
      const fall = Math.max(0, (hl[a] - hl[b]) / ds), x = pts[k][0], y = pts[k][1];
      const side = Math.abs(H(x + uy * 6, y - ux * 6) - H(x - uy * 6, y + ux * 6)) / 12;
      lim[k] = Math.min(20, 0.6 * fall * w0 / (2 * Math.PI * Math.max(side, 1e-3)));
    }
    const out = new Float32Array(n), half = 0.6 * wave;
    for (let k = 0, lo = 0; k < n; k++) {
      while (S[lo] < S[k] - half) lo++;
      let m = lim[k];
      for (let j = lo; j < n && S[j] <= S[k] + half; j++) m = Math.min(m, lim[j]);
      out[k] = m;
    }
    for (let k = 1; k < n; k++) out[k] = Math.min(out[k], out[k - 1] + 0.15 * (S[k] - S[k - 1]));
    for (let k = n - 2; k >= 0; k--) out[k] = Math.min(out[k], out[k + 1] + 0.15 * (S[k + 1] - S[k]));
    return out;
  }
  const skierMax = ctx.lite ? 150 : 400;
  const skiers = group('skier', skierMax);
  const skierAt = new Float64Array(skierMax * 2);   // each skier's path and place on it (for the checks)
  const jacket = JACKETS.map((c) => new THREE.Color(c));
  function pathAt(p, s, out) {
    const S = p.S;
    let lo = 0, hi = S.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
    const a = p.pts[lo], b = p.pts[hi], seg = (S[hi] - S[lo]) || 1, u = (s - S[lo]) / seg;
    out.x = a[0] + u * (b[0] - a[0]); out.y = a[1] + u * (b[1] - a[1]);
    out.dx = (b[0] - a[0]) / seg; out.dy = (b[1] - a[1]) / seg;
    out.lim = p.lim[lo] + u * (p.lim[hi] - p.lim[lo]);
    return out;
  }

  // ---------------------------------------------------------------- each frame
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4();
  const stats = { carriers: 0, moving: 0, skiers: 0, frames: 0, ms: [], lastDraw: 0 };
  let motion = new Map();       // track -> 'run' | 'hold' | 'park' | 'none'
  let staticDirty = true;
  const t0 = performance.now();
  function liftMotion(t) {
    const s = t.o.eff.s;
    if (s === 'open') return 'run';
    if (s === 'hold') return 'hold';
    if ((s === 'closed' || s === 'later') && t.shuttle) return 'park';
    return 'none';
  }
  function update() {         // after a status change
    motion = new Map(tracks.map((t) => [t, liftMotion(t)]));
    staticDirty = true;
    ctx.redraw();
  }
  const Q = { x: 0, y: 0, dx: 0, dy: 0, lim: 0 };
  function place(now) {
    const animate = settings.anim;
    const tAnim = animate ? (now - t0) / 1000 * SPEED : 0;
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pv);
    const cam = camera.position;
    const pxScale = 2 * Math.tan(camera.fov * Math.PI / 360) / innerHeight;
    for (const g of Object.values(groups)) { g.n = 0; g.m.uniforms.pxScale.value = pxScale; }
    let moving = 0, inView = false;
    for (const t of tracks) {
      const mo = motion.get(t) || 'none';
      const g = groups[t.cls];
      t.first = g.n; t.placed = 0;
      if (mo === 'none') continue;
      const far = t.box.distanceToPoint(cam);
      if (ctx.lite && far > 20000) continue;
      const ts = mo === 'run' ? tAnim : 0;
      const seen = frustum.intersectsBox(t.box);
      if (mo === 'run' && animate && seen) inView = true;
      if (mo === 'run') moving += t.count;
      const put = (q, k) => {
        const i = g.n++;
        g.iPos.array[i * 3] = q.x; g.iPos.array[i * 3 + 1] = q.y; g.iPos.array[i * 3 + 2] = q.z;
        g.iYaw.array[i] = q.yaw;
        const c = colours[t.cls];
        const shade = 0.88 + 0.12 * rnd(k, 7);
        g.iCol.array[i * 3] = c.r * shade; g.iCol.array[i * 3 + 1] = c.g * shade; g.iCol.array[i * 3 + 2] = c.b * shade;
      };
      if (t.shuttle) {
        const d = mo === 'park' ? 0 : shuttle(t, ts);
        put(at(t, d, 1), 0);
        put(at(t, t.L - d, -1), 1);
        t.placed = 2;
        continue;
      }
      const loop = 2 * t.L, gap = loop / t.count;
      const step = Math.max(1, Math.ceil(MIN_GAP_PX * Math.max(far, 1) * pxScale / gap));   // far away: every step-th one
      for (let k = 0; k < t.count; k += step) {
        const d = (k * gap + t.v * ts) % loop;
        put(d < t.L ? at(t, d, 1) : at(t, loop - d, -1), k);
      }
      t.placed = g.n - t.first;
    }
    // skiers: only on open slopes, while the animation runs, near the camera
    if (animate) {
      const cx = cam.x, cy = -cam.z;
      const near = [];
      for (const p of paths) {
        if (p.o.eff.s !== 'open') continue;
        const dist = Math.hypot(p.cx - cx, p.cy - cy) - p.r;
        if (dist > SKIER_RANGE * (ctx.lite ? 0.6 : 1)) continue;
        near.push([dist, p]);
      }
      near.sort((a, b) => a[0] - b[0]);
      for (const [, p] of near) {
        for (let k = 0; k < p.n && skiers.n < skierMax; k++) {
          const r1 = rnd(p.seed * 31 + k, 1), r2 = rnd(p.seed * 31 + k, 2), r3 = rnd(p.seed * 31 + k, 3);
          const v = p.kmh * KMH * (0.8 + 0.4 * r1) * SPEED;
          const s = (r2 * p.L + v * (now - t0) / 1000) % p.L;
          pathAt(p, s, Q);
          const w = p.wave * (0.8 + 0.4 * r3), ph = 2 * Math.PI * s / w + r3 * 6.283;
          const amp = Math.min(p.amp * (0.7 + 0.6 * r1), Q.lim);
          const lat = amp * Math.sin(ph), dlat = amp * Math.cos(ph) * 2 * Math.PI / w;
          const x = Q.x + Q.dy * lat, y = Q.y - Q.dx * lat;     // to the right of the way down
          const h = H(x, y) + (ctx.lite ? 1.0 : 0.05);   // phones draw a coarser terrain mesh
          const i = skiers.n++;
          skierAt[i * 2] = p.seed; skierAt[i * 2 + 1] = s;
          skiers.iPos.array[i * 3] = x; skiers.iPos.array[i * 3 + 1] = h; skiers.iPos.array[i * 3 + 2] = -y;
          const mx = Q.dx + Q.dy * dlat, my = Q.dy - Q.dx * dlat;   // heading, with the turn
          skiers.iYaw.array[i] = Math.atan2(mx, -my);
          const c = jacket[(p.seed * 7 + k * 3) % jacket.length];
          skiers.iCol.array[i * 3] = c.r; skiers.iCol.array[i * 3 + 1] = c.g; skiers.iCol.array[i * 3 + 2] = c.b;
          if (!inView) {
            const sx = x - cx, sy = y - cy;
            if (sx * sx + sy * sy < SKIER_RANGE * SKIER_RANGE) inView = frustum.containsPoint(new THREE.Vector3(x, h, -y));
          }
        }
      }
    }
    for (const g of Object.values(groups)) {
      g.geo.instanceCount = g.n;
      for (const a of [g.iPos, g.iYaw, g.iCol]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, g.n * a.itemSize);
        a.needsUpdate = true;
      }
      g.mesh.visible = g.n > 0;
    }
    stats.carriers = Object.entries(groups).filter(([k]) => k !== 'skier').reduce((s, [, g]) => s + g.n, 0);
    stats.moving = moving;
    stats.skiers = skiers.n;
    return inView;
  }
  let animating = false, fixedNow = null;   // fixedNow: a set time, for recording a clip frame by frame
  ctx.frameHooks.push((now, camMoved) => {
    if (fixedNow != null) now = fixedNow;
    const wantMotion = settings.anim && !document.hidden;
    if (!camMoved && !staticDirty && !(wantMotion && animating)) return false;
    if (!camMoved && !staticDirty && ctx.lite && now - stats.lastDraw < 32) return false;   // phones: 30 fps
    staticDirty = false;
    animating = place(now) && wantMotion;
    if (stats.lastDraw) {
      stats.ms.push(now - stats.lastDraw);
      if (stats.ms.length > 120) stats.ms.shift();
    }
    stats.lastDraw = now;
    stats.frames++;
    return true;
  });
  // when the animation is switched on, or the tab comes back, start drawing again
  document.addEventListener('visibilitychange', () => { staticDirty = true; ctx.redraw(); });

  const api = {
    stats,
    frameMs: () => { const a = stats.ms.slice(-60).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : null; },
    tracks: () => tracks.map((t) => ({ id: t.o.id, name: t.o.name, cls: t.cls, count: t.count, v: t.v, L: t.L, motion: motion.get(t) })),
    // carrier positions of one lift now, and their distance to its line (for the checks)
    carriers: (id) => {
      const t = tracks.find((q) => q.o.id === id);
      if (!t) return null;
      const g = groups[t.cls], out = [];
      for (let i = t.first; i < t.first + t.placed; i++) out.push([g.iPos.array[i * 3], g.iPos.array[i * 3 + 1], g.iPos.array[i * 3 + 2]]);
      return { motion: motion.get(t), side: t.side, L: t.L, v: t.v, every: t.every, count: t.count, shuttle: t.shuttle, pts: t.pts, carriers: out };
    },
    // skier positions now: x, h, z, their path, and how far down it they are (m)
    skiers: () => {
      const out = [];
      for (let i = 0; i < skiers.n; i++) out.push([skiers.iPos.array[i * 3], skiers.iPos.array[i * 3 + 1], skiers.iPos.array[i * 3 + 2], skierAt[i * 2], skierAt[i * 2 + 1]]);
      return out;
    },
    paths: () => paths.filter((p) => p.o.eff.s === 'open').map((p) => ({ id: p.o.id, seed: p.seed, L: p.L, amp: p.amp, S: Array.from(p.S), lim: Array.from(p.lim), pts: p.pts })),
    place: (now) => place(now ?? performance.now()),
    setTime: (ms) => { fixedNow = ms; staticDirty = true; ctx.redraw(); },   // null: back to the clock
  };
  update();
  return { update, api };
}
