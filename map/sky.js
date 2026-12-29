// The weather. Off at the start and after every reload, and it never changes a lift's status: only the
// resort's feed does.
//
// With the switch on, for the hour on the slider (now to +48 h, in hourly steps):
// - the real sun: light and shadows. The shadow map is drawn from the sun's side once each time the
//   sun moves (a minute of clock or a step of the slider), not every frame, so it stays cheap on phones.
// - clouds at their height, at most 60 % opaque and hidden while the camera is inside them; their
//   shadows on the ground and the mountains white inside them (app.js, with the same cloud shapes);
//   the valley fog up to its top.
// - snow, or rain below the snowfall limit, where the radar sees it (now) or the forecast has it
//   (later): flakes or drops close up, a hatch on the terrain from afar.
// - wind and temperature at the summits and the stations, the freezing level as a blue line.
// - a panel: now in the valley and at the top, today and tomorrow, and the avalanche bulletin.
// Status, animation and skiers stay at now, and the slider says so.
// Data: live/weather.json (tools/live/weather.py, MeteoSwiss open data), or the demo scenario's
// weather block, which has the same format. The text is in lang/<code>.json (i18n.js).

import { liveFile } from './shell.js';
import { t, onLang, num, swissDate } from './i18n.js';

const DEG = Math.PI / 180;
const LAT = 46.75, LON = 9.62;           // the map's centre, for the sun
const SPEED = 5;                          // the clouds drift 5x as fast as the wind, like the lifts
const STALE_MIN = 30;                     // weather data older than this says so
const RELOAD_MS = 10 * 60e3;
const MID_H = 4300;                       // the middle cloud layer (m); its height is not in the data
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const fmtM = (m) => `${num(m)}\u00a0m`;                 // no-break spaces: a number and its unit on one line
const fmtT = (t) => `${Math.round(t) < 0 ? '−' : ''}${Math.abs(Math.round(t))}\u00a0°C`;
const compass = (d) => t(`wx.dir${Math.round((((d % 360) + 360) % 360) / 45) % 8}`);   // north, north-east, ...
const WIND_COL = (v) => (v >= 60 ? '#DC2626' : v >= 40 ? '#D97706' : v >= 20 ? '#2563EB' : '#475569');

// The sun's elevation and azimuth (radians; azimuth from north, clockwise) at a time (ms, UTC)
export function sunAt(ms, lat = LAT, lon = LON) {
  const d = ms / 86400000 - 10957.5;                        // days since 2000-01-01 12:00 UTC
  const g = (357.529 + 0.98560028 * d) * DEG;               // mean anomaly
  const L = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const e = (23.439 - 0.00000036 * d) * DEG;                // obliquity
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const ha = (280.46061837 + 360.98564736629 * d + lon) * DEG - ra;   // hour angle
  const phi = lat * DEG;
  const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(ha));
  return { el, az: (az + 2 * Math.PI) % (2 * Math.PI) };
}

export function startSky(live) {
  const { ctx } = live;
  const { THREE, scene, camera, renderer, controls, terrain, terrainMat, F, H, features } = ctx;
  const U = terrainMat.uniforms;
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const [bx0, by0, bx1, by1] = F.bounds;
  let on = false, real = null, realErr = null, slider = 0, view = null, last = { b: null, k: -1, s: -1 };
  const stats = { shadows: 0, cloudTex: 0, markers: 0 };
  ctx.aboutSources?.push(
    { what: 'weather (switch, off at the start)', data: 'MeteoSwiss open data: the local forecasts at the forecast points in the map (ogd-local-forecasting), hourly, 48 h; the automatic stations (ogd-smn), every 10 minutes; the precipitation radar (ogd-radar-precip, RZC), every 5 minutes. Cloud heights estimated from the forecast points; the sun computed for the place and time', licence: 'CC BY 4.0, source: MeteoSwiss' },
  );

  // ---------------------------------------------------------------- the data
  const demoBlock = () => { const w = live.feed()?.demo?.weather; return w && typeof w === 'object' ? w : null; };
  const block = () => demoBlock() || real;
  const val = (b, key, i, k) => { const r = b[key] && b[key][i]; const v = r ? r[k] : null; return v == null ? null : v; };
  async function loadReal() {
    try {
      const res = await liveFile('weather.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const d = await res.json();
      if (!d || !Array.isArray(d.points) || !Array.isArray(d.t) || !d.start) throw new Error('not a forecast');
      real = d;
      realErr = null;
    } catch (e) {
      realErr = e.message;
      console.warn('weather.json', e);
    }
    if (on) update(true);
    dispatchEvent(new Event('skimap-weather'));
  }
  let asked = false;                       // the app's first page shows the numbers without the layer
  setInterval(() => { if ((on || asked) && !document.hidden) loadReal(); }, RELOAD_MS);
  addEventListener('skimap-again', (e) => { if (e.detail.includes('weather.json')) loadReal(); });    // it did not come: no signal (shell.js)
  setInterval(() => { if (on && !document.hidden) update(); }, 60e3);      // the sun moves, the hour passes

  // the hour on the slider: k0 is now, k the hour shown, t its time (now itself at 0)
  function timing(b) {
    const start = Date.parse(b.start), now = live.simNow();
    const k0 = clamp(Math.floor((now - start) / 3600e3), 0, b.n - 1);
    const max = clamp(b.n - 1 - k0, 0, 48);
    const s = Math.min(slider, max);
    return { start, now, k0, max, s, k: k0 + s, t: s ? start + (k0 + s) * 3600e3 : now };
  }
  const swiss = (ms, o) => swissDate(ms, o);                   // Swiss time, in the page's language
  const hhmm = (ms) => swiss(ms, { hour: '2-digit', minute: '2-digit' });
  const dayKey = (ms) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/Zurich' });   // 2026-12-23: a key, not text
  const whenText = (ms) => swiss(ms, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  // the measurement of a station, for a forecast point that is one (now only)
  function measuredAt(b, i) {
    const st = b.points[i].station;
    return st && Array.isArray(b.now) ? b.now.find((s) => s.abbr === st && s.t != null) || null : null;
  }
  function at(b, i, k, tm) {
    const m = tm && tm.s === 0 ? measuredAt(b, i) : null;
    const g = (key) => val(b, key, i, k);
    return {
      t: m?.t ?? g('t'), wind: m?.wind ?? g('wind'), gust: m?.gust ?? g('gust'), dir: m?.dir ?? g('dir'),
      precip: g('precip'), low: g('low'), mid: g('mid'), high: g('high'), sun: g('sun'), measured: m ? m.time : null,
    };
  }
  // the temperature at a height, from the points near it and near that height (inversions included)
  function tempAt(b, k, x, y, h) {
    let S = 0, Sh = 0, St = 0, Shh = 0, Sht = 0;
    for (let i = 0; i < b.points.length; i++) {
      const p = b.points[i], t = val(b, 't', i, k);
      if (t == null) continue;
      const w = Math.exp(-Math.abs(p.h - h) / 700) / (Math.hypot(p.x - x, p.y - y) + 1500) ** 2;
      S += w; Sh += w * p.h; St += w * t; Shh += w * p.h * p.h; Sht += w * p.h * t;
    }
    if (!S) return null;
    const mh = Sh / S, mt = St / S, vh = Shh / S - mh * mh;
    const lapse = vh > 150 ** 2 ? clamp((Sht / S - mh * mt) / vh, -0.011, 0.01) : -0.0065;
    return mt + lapse * (h - mh);
  }
  const snowFall = (b, k) => (b.fzl?.[k] ?? 1500) - 300;      // snow falls to about 300 m below 0 °C
  function lowLayer(b, k) {
    const fog = b.fog_top?.[k] || 0, base = b.cloud_base?.[k] || 0, top = b.cloud_top?.[k] || 0;
    if (fog) return { fog, base: 0, top: 0 };
    if (base) return { fog: 0, base, top: top || Math.max(base + 1200, 3150) };
    return { fog: 0, base: 1900, top: 2700, guessed: true };  // the points show no height: a usual one
  }
  function skyText(c, h, b, k, night) {
    const fog = b.fog_top?.[k];
    if ((c.precip ?? 0) >= 0.2) {
      const snow = h > snowFall(b, k) || (c.t != null && c.t <= 0.5);
      return t(snow ? (c.precip >= 2 ? 'wx.heavySnow' : 'wx.snow') : (c.precip >= 2 ? 'wx.heavyRain' : 'wx.rain'));
    }
    if (fog && h < fog && (c.low ?? 0) >= 60) return t('wx.fog');
    const cover = 1 - (1 - (c.low ?? 0) / 100) * (1 - (c.mid ?? 0) / 100) * (1 - 0.6 * (c.high ?? 0) / 100);
    if (fog && h > fog + 50 && cover < 0.5) return t(night ? 'wx.clearAboveFog' : 'wx.sunnyAboveFog');
    if (cover < 0.15) return t(night ? 'wx.clear' : 'wx.sunny');
    if (cover < 0.45) return t('wx.partly');
    return t(cover < 0.8 ? 'wx.cloudy' : 'wx.overcast');
  }
  function windText(c) {
    if (c.wind == null) return t('wx.noWind');
    if (c.wind < 5) return t('wx.calm');
    const v = { speed: Math.round(c.wind), dir: compass(c.dir ?? 0), gust: Math.round(c.gust ?? 0) };
    return t(c.gust != null && c.gust >= c.wind + 15 ? 'wx.windGusts' : 'wx.wind', v);
  }
  const findPt = (b, ids, pick) => {
    for (const id of ids) { const i = b.points.findIndex((p) => p.id === id); if (i >= 0) return i; }
    return pick();
  };
  const byH = (b, f) => b.points.reduce((best, p, i) => (best < 0 || f(p.h, b.points[best].h) ? i : best), -1);
  const valleyOf = (b) => findPt(b, ['615', '861', '1'], () => byH(b, (h, bh) => h > 1000 && (bh <= 1000 || h < bh)));
  const topOf = (b) => findPt(b, ['688', '691', '580'], () => byH(b, (h, bh) => h > bh));

  // ---------------------------------------------------------------- clouds and precipitation per cell
  // 64 x 64 cells over the map: r low cloud, g middle, b high, a precipitation (sqrt(mm/h / 4))
  const CN = 64, cdata = new Uint8Array(CN * CN * 4);
  const ctex = new THREE.DataTexture(cdata, CN, CN, THREE.RGBAFormat);
  ctex.magFilter = ctex.minFilter = THREE.LinearFilter;
  ctex.needsUpdate = true;
  U.cloudTex.value = ctex;                 // the terrain and the cloud slices read the same cells
  function radarAt(r, x, y) {
    const [x0, y0, x1, y1] = r.bounds;
    const u = ((x - x0) / (x1 - x0)) * r.w - 0.5, v = ((y1 - y) / (y1 - y0)) * r.h - 0.5;
    const i0 = clamp(Math.floor(u), 0, r.w - 1), j0 = clamp(Math.floor(v), 0, r.h - 1);
    const i1 = Math.min(i0 + 1, r.w - 1), j1 = Math.min(j0 + 1, r.h - 1);
    const fu = clamp(u - i0, 0, 1), fv = clamp(v - j0, 0, 1);
    const g = (i, j) => r.mmh[j * r.w + i] ?? 0;
    return (g(i0, j0) * (1 - fu) + g(i1, j0) * fu) * (1 - fv) + (g(i0, j1) * (1 - fu) + g(i1, j1) * fu) * fv;
  }
  function idw(b, key, k, x, y, weight) {
    let sw = 0, sv = 0;
    for (let i = 0; i < b.points.length; i++) {
      const v = val(b, key, i, k);
      if (v == null) continue;
      const p = b.points[i];
      const w = (weight ? weight(p) : 1) / ((p.x - x) ** 2 + (p.y - y) ** 2 + 1.5e6);
      sw += w; sv += w * v;
    }
    return sw > 0 ? sv / sw : 0;
  }
  const precipAt = (b, k, tm, x, y) => (tm.s === 0 && b.radar?.mmh ? radarAt(b.radar, x, y) : idw(b, 'precip', k, x, y));
  function buildCells(b, k, tm, low) {
    // the low layer's cover from the points in it: with a cloud base, those above the base
    const lowW = low.base && !low.guessed ? (p) => (p.h >= low.base - 150 ? 1 : 0.05) : null;
    let cloudy = 0, wet = 0;
    for (let j = 0; j < CN; j++) {
      const y = by0 + ((j + 0.5) / CN) * (by1 - by0);
      for (let i = 0; i < CN; i++) {
        const x = bx0 + ((i + 0.5) / CN) * (bx1 - bx0), o = (j * CN + i) * 4;
        cdata[o] = low.fog ? 0 : clamp(idw(b, 'low', k, x, y, lowW) * 2.55, 0, 255);
        cdata[o + 1] = clamp(idw(b, 'mid', k, x, y) * 2.55, 0, 255);
        cdata[o + 2] = clamp(idw(b, 'high', k, x, y) * 2.55, 0, 255);
        cdata[o + 3] = clamp(Math.sqrt(Math.max(precipAt(b, k, tm, x, y), 0) / 4) * 255, 0, 255);
        cloudy = Math.max(cloudy, cdata[o], cdata[o + 1]);
        wet = Math.max(wet, cdata[o + 3]);
      }
    }
    ctex.needsUpdate = true;
    stats.cloudTex++;
    return { cloudy: cloudy / 255, wet: wet / 255 };
  }

  // ---------------------------------------------------------------- the sun and its shadows
  const SH = ctx.lite ? 1024 : 2048;
  const rt = new THREE.WebGLRenderTarget(SH, SH);
  rt.depthTexture = new THREE.DepthTexture(SH, SH);
  rt.depthTexture.type = THREE.UnsignedIntType;
  const R = Math.hypot(bx1 - bx0, by1 - by0) / 2 + 500, DIST = 40000;
  const sunCam = new THREE.OrthographicCamera(-R, R, R, -R, DIST - R - 4000, DIST + R + 4000);
  const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false });
  const centre = new THREE.Vector3((bx0 + bx1) / 2, 1500, -(by0 + by1) / 2);
  const vSun = new THREE.Vector3(), lastSun = new THREE.Vector3();
  function drawShadow(dir) {
    sunCam.position.copy(centre).addScaledVector(dir, DIST);
    sunCam.up.set(0, 1, 0);
    sunCam.lookAt(centre);
    sunCam.updateMatrixWorld();
    const shown = scene.children.map((o) => o.visible);
    scene.children.forEach((o) => { o.visible = o === terrain; });
    scene.overrideMaterial = depthMat;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(scene, sunCam);
    renderer.setRenderTarget(prev);
    scene.overrideMaterial = null;
    scene.children.forEach((o, i) => { o.visible = shown[i]; });
    U.sunDepth.value = rt.depthTexture;
    U.sunMat.value.multiplyMatrices(sunCam.projectionMatrix, sunCam.matrixWorldInverse);
    U.shadowTexel.value = 1 / SH;
    U.shadowBias.value = (1.5 * 2 * R) / SH / (sunCam.far - sunCam.near);
    U.shadowOn.value = 1;
    lastSun.copy(dir);
    stats.shadows++;
  }
  addEventListener('skimap-redrawn', () => { lastSun.set(0, 0, 0); if (on) update(true); });        // the shadows were in the picture's memory (app.js)
  const cA = new THREE.Color(), cB = new THREE.Color();
  function setLight(b, k, tm) {
    const { el, az } = sunAt(tm.t);
    vSun.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).normalize();
    const se = Math.sin(el);
    let cov = 0, high = 0, n = 0;
    for (let i = 0; i < b.points.length; i++) {
      const lo = val(b, 'low', i, k);
      if (lo == null) continue;
      cov += 1 - (1 - lo / 100) * (1 - (val(b, 'mid', i, k) ?? 0) / 100);
      high += (val(b, 'high', i, k) ?? 0) / 100;
      n++;
    }
    cov = n ? cov / n : 0;
    high = n ? high / n : 0;
    const day = smooth(-0.12, 0.12, se), up = smooth(-0.02, 0.06, se), warm = 1 - smooth(0.03, 0.35, se);
    U.sunCol.value.setRGB(1.0, 0.96 - 0.36 * warm, 0.9 - 0.52 * warm).multiplyScalar(0.85 * up * (1 - 0.35 * high));
    cA.setRGB(0.2, 0.24, 0.34);                                // night: moonlight, readable
    cB.setRGB(0.55, 0.6, 0.68).lerp(cA.clone().setRGB(0.72, 0.74, 0.77), cov);   // day: blue, grey when overcast
    U.skyCol.value.copy(cA).lerp(cB, day);
    U.sunDir.value.copy(vSun);
    U.light.value = 1;
    if (up > 0.001) {
      if (!U.shadowOn.value || vSun.angleTo(lastSun) > 0.25 * DEG) drawShadow(vSun);
    } else {
      U.shadowOn.value = 0;
    }
    root.dataset.sky = se < Math.sin(-6 * DEG) ? 'night' : se < Math.sin(4 * DEG) ? 'dusk' : cov > 0.75 ? 'grey' : 'day';
    return { el, az, cov };
  }

  // ---------------------------------------------------------------- the cloud layers
  // flat slices through the cloud, with the shapes of the terrain shader's cloud shadows
  const clouds = new THREE.Group();
  clouds.visible = false;
  scene.add(clouds);
  const slabGeo = new THREE.PlaneGeometry(bx1 - bx0, by1 - by0).rotateX(-Math.PI / 2).translate((bx0 + bx1) / 2, 0, -(by0 + by1) / 2);
  const LOW_N = ctx.lite ? 2 : 3;
  const slabs = [];
  function slab(layer, seed, alpha) {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: {
        cloudTex: U.cloudTex, cloudB: U.cloudB, cloudOff: U.cloudOff, camPos: U.camPos, fogColor: U.fogColor,
        fogDist: U.fogDist, sunDir: U.sunDir, sunCol: U.sunCol, skyCol: U.skyCol,
        layer: { value: layer }, seed: { value: seed }, alpha: { value: alpha },
      },
      vertexShader: /* glsl */`
        varying vec3 vW;
        void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`
        uniform sampler2D cloudTex; uniform vec4 cloudB; uniform vec2 cloudOff; uniform vec3 camPos, fogColor, sunDir, sunCol, skyCol;
        uniform float fogDist, layer, seed, alpha; varying vec3 vW;
        ${ctx.CLOUD_GLSL}
        void main() {
          vec2 p = vec2(vW.x, -vW.z);
          vec2 uv = (p - cloudB.xy) / (cloudB.zw - cloudB.xy);
          vec4 cv = texture2D(cloudTex, clamp(uv, 0.0, 1.0));
          float d = layer < 0.5 ? cloudAt(p + cloudOff, cv.r) : cloudAt(p + cloudOff * 1.6 + 7000.0, cv.g);
          d *= smoothstep(0.15, 0.65, vnoise(p / 900.0 + seed));     // each slice a little different
          float edge = smoothstep(0.0, 0.06, min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y)));
          float dist = distance(camPos, vW);
          float a = alpha * d * edge * smoothstep(250.0, 1600.0, dist);
          if (a < 0.004) discard;
          vec3 col = (skyCol * 1.3 + sunCol * (0.25 + 0.6 * max(sunDir.y, 0.0))) * (camPos.y < vW.y ? 0.72 : 1.0);
          col *= 1.0 - 0.4 * smoothstep(0.1, 0.6, cv.a);             // dark where it rains or snows
          float f = 1.0 - exp(-pow(dist / fogDist, 2.0));
          gl_FragColor = vec4(mix(col, fogColor, 0.85 * f), a);
          #include <colorspace_fragment>
        }`,
    });
    const m = new THREE.Mesh(slabGeo, mat);
    m.frustumCulled = false;
    m.renderOrder = 4;
    m.userData.layer = layer;
    clouds.add(m);
    slabs.push(m);
  }
  // at most 60 % opaque where all the low slices overlap, 42 % for the middle layer
  for (let i = 0; i < LOW_N; i++) slab(0, i * 3.7, 1 - Math.pow(0.4, 1 / LOW_N));
  slab(1, 11.3, 0.42);
  slabs[slabs.length - 1].position.y = MID_H;

  // ---------------------------------------------------------------- snow and rain, close up
  const PN = ctx.lite ? 2000 : 6000;
  const seeds = new Float32Array(PN * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const pgeo = new THREE.BufferGeometry();
  pgeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PN * 3), 3));
  pgeo.setAttribute('seed', new THREE.BufferAttribute(seeds, 4));
  const PU = {
    center: { value: new THREE.Vector3() }, size: { value: new THREE.Vector3(1, 1, 1) }, time: { value: 0 },
    density: { value: 0 }, snow: { value: 1 }, wind: { value: new THREE.Vector2() }, px: { value: 800 },
  };
  const pmat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: PU,
    vertexShader: /* glsl */`
      attribute vec4 seed; uniform vec3 center, size; uniform float time, density, snow, px; uniform vec2 wind; varying float vA;
      void main() {
        vA = 0.0;
        if (seed.w > density) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        float fall = snow > 0.5 ? 22.0 : 85.0;                     // m/s, sped up so it reads as falling
        vec3 q = seed.xyz * size;
        q.y = mod(q.y - time * fall * (0.8 + 0.4 * seed.w), size.y);
        vec2 sway = snow > 0.5 ? vec2(sin(time * 1.3 + seed.x * 40.0), cos(time * 1.1 + seed.z * 40.0)) * 6.0 : vec2(0.0);
        q.xz = mod(q.xz + vec2(wind.x, -wind.y) * time * 4.0 + sway, size.xz);
        vec3 w = center + q - vec3(size.x, 0.0, size.z) * 0.5;
        vec4 mv = viewMatrix * vec4(w, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = snow > 0.5 ? clamp(px * 2.2 / -mv.z, 1.6, 7.0) : clamp(px * 3.5 / -mv.z, 3.0, 9.0);
        vA = smoothstep(size.y, size.y * 0.8, q.y) * smoothstep(0.0, 40.0, q.y);
      }`,
    fragmentShader: /* glsl */`
      uniform float snow; varying float vA;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c);
        float a = snow > 0.5 ? 1.0 - smoothstep(0.3, 0.5, r)
                             : (1.0 - smoothstep(0.04, 0.12, abs(c.x))) * (1.0 - smoothstep(0.3, 0.5, abs(c.y)));
        a *= vA * (snow > 0.5 ? 0.95 : 0.6);
        if (a < 0.02) discard;
        // a flake: white with a grey rim, so it shows on the snow as well as on the forest
        vec3 col = snow > 0.5 ? mix(vec3(0.6, 0.66, 0.75), vec3(1.0), 1.0 - smoothstep(0.16, 0.4, r)) : vec3(0.78, 0.86, 1.0);
        gl_FragColor = vec4(col, a);
      }`,
  });
  const rain = new THREE.Points(pgeo, pmat);
  rain.frustumCulled = false;
  rain.renderOrder = 6;
  rain.visible = false;
  scene.add(rain);
  const tmp2 = new THREE.Vector2();
  function placeRain() {
    if (!view) { rain.visible = false; return; }
    const tg = controls.target, c = camera.position, dist = c.distanceTo(tg);
    const mm = view.precipAt(tg.x, -tg.z);
    rain.visible = mm > 0.05 && dist < 6500;
    U.hatch.value = clamp(dist / 160, 60, 600);
    U.hatchNear.value = 0;
    if (!rain.visible) return;
    // the flakes fill a box between the camera and the point looked at, from the ground up; the hatch
    // only shows beyond, far off
    const W = clamp(dist * 0.55, 150, 1800), Hh = clamp(dist * 0.45, 120, 1000);
    const bx = c.x + (tg.x - c.x) * 0.35, bz = c.z + (tg.z - c.z) * 0.35;
    const ground = H(bx, -bz);
    PU.center.value.set(bx, ground - 20, bz);
    U.hatchNear.value = dist * 2.2;
    PU.size.value.set(W, Hh, W);
    PU.snow.value = ground + Hh / 2 > view.snowFall ? 1 : 0;
    PU.density.value = clamp(Math.sqrt(mm / 3), 0.08, 1);
    PU.px.value = renderer.getDrawingBufferSize(tmp2).y / (2 * Math.tan((camera.fov * DEG) / 2));
  }

  // ---------------------------------------------------------------- wind and temperature markers
  let marks = [], sitesOf = null;
  function sites(b) {
    if (sitesOf?.b === b) return sitesOf.list;
    // the forecast points that are stations or summits (not the postal codes) at the ski areas' heights,
    // 2 km apart: the valley towns far below have their own forecasts
    const rank = (p) => (p.type === 'poi' ? 1 : 2) * 10000 + p.h;
    const pts = b.points.map((p, i) => ({ ...p, i })).filter((p) => p.type !== 'postal' && p.h >= 1200).sort((a, c) => rank(c) - rank(a));
    const list = [];
    for (const p of pts) if (list.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 2000)) list.push(p);
    // and the top stations of the lifts, 2.5 km from those and from each other
    const tops = features.filter((f) => f.l === 'lift_station' && f.p && f.p[2] > 2250).sort((a, c) => c.p[2] - a.p[2]);
    let n = 0;
    for (const f of tops) {
      if (n < 4 && list.every((q) => Math.hypot(q.x - f.p[0], q.y - f.p[1]) > 2500)) {
        list.push({ name: f.n, x: f.p[0], y: f.p[1], h: f.p[2], i: -1, summit: true });
        n++;
      }
    }
    sitesOf = { b, list };
    return list;
  }
  function siteValues(b, s, k, tm) {
    if (s.i >= 0) return at(b, s.i, k, tm);
    let best = -1, bw = 0;                            // the wind of the point most like this summit
    for (let i = 0; i < b.points.length; i++) {
      const p = b.points[i];
      if (val(b, 'wind', i, k) == null) continue;
      const w = Math.exp(-Math.abs(p.h - s.h) / 400) / (Math.hypot(p.x - s.x, p.y - s.y) + 2000);
      if (w > bw) { bw = w; best = i; }
    }
    const c = best >= 0 ? at(b, best, k, null) : {};
    return { ...c, t: tempAt(b, k, s.x, s.y, s.h), measured: null };
  }
  const SVG = 'http://www.w3.org/2000/svg';
  function markerEl(s, c) {
    const el = document.createElement('div');
    el.className = `wx-mark${s.summit || s.h > 2200 ? ' wx-top' : ''}`;
    const calm = c.wind == null || c.wind < 5;
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '-8 -8 16 16');
    svg.setAttribute('aria-hidden', 'true');
    const shape = document.createElementNS(SVG, calm ? 'circle' : 'path');
    if (calm) { shape.setAttribute('r', '3'); shape.setAttribute('fill', '#94A3B8'); }
    else { shape.setAttribute('d', 'M-7 -5 L7 0 L-7 5 L-3.5 0 Z'); shape.setAttribute('fill', WIND_COL(c.wind)); }
    svg.appendChild(shape);
    const temp = document.createElement('b');
    temp.textContent = c.t == null ? '–' : `${Math.round(c.t) < 0 ? '−' : ''}${Math.abs(Math.round(c.t))}°`;
    const w = document.createElement('span');
    w.textContent = calm ? t('wx.calm') : `${Math.round(c.wind)}\u00a0km/h`;
    el.append(svg, temp, w);
    return { el, arrow: calm ? null : svg };
  }
  function placeMarkers(b, k, tm) {
    ctx.removeMarkers('wx');
    marks = [];
    for (const s of sites(b)) {
      const c = siteValues(b, s, k, tm);
      if (c.t == null && c.wind == null) continue;
      const { el, arrow } = markerEl(s, c);
      const z = H(s.x, s.y) + 30, to = ((c.dir ?? 0) + 180) * DEG;
      marks.push({ x: s.x, y: s.y, z, arrow, dx: Math.sin(to), dy: Math.cos(to), name: s.name, h: s.h, c });
      ctx.addMarker({ el, x: s.x, y: s.y, z, w: 96, h: 24, prio: s.summit || s.h > 2200 ? 9420 : 9400, tag: 'wx' });
    }
    stats.markers = marks.length;
    aimArrows();
  }
  // the arrows point where the wind blows, on screen: the map turns and tilts
  const v0 = new THREE.Vector3(), v1 = new THREE.Vector3();
  function aimArrows() {
    const w = innerWidth / 2, h = innerHeight / 2;
    for (const m of marks) {
      if (!m.arrow) continue;
      v0.set(m.x, m.z, -m.y).project(camera);
      v1.set(m.x + m.dx * 600, m.z, -(m.y + m.dy * 600)).project(camera);
      m.arrow.style.transform = `rotate(${Math.atan2(-(v1.y - v0.y) * h, (v1.x - v0.x) * w).toFixed(3)}rad)`;
    }
  }

  // ---------------------------------------------------------------- the panel and the slider
  const panelEl = document.createElement('div');
  panelEl.id = 'wxPanel';
  panelEl.className = 'wx-panel';
  panelEl.hidden = true;
  // fixed text carries data-t, which app.js redraws when the language changes
  panelEl.innerHTML = `
    <p class="wx-when" id="wxWhen"></p>
    <dl class="wx-rows">
      <div><dt data-t="wx.valley"></dt><dd id="wxValley"></dd></div>
      <div><dt data-t="wx.top"></dt><dd id="wxTop"></dd></div>
    </dl>
    <p id="wxLevels"></p>
    <dl class="wx-rows">
      <div><dt data-t="wx.today"></dt><dd id="wxToday"></dd></div>
      <div><dt data-t="wx.tomorrow"></dt><dd id="wxTomorrow"></dd></div>
    </dl>
    <p class="wx-aval"><span data-t="wx.aval"></span>
      <a href="https://www.slf.ch" target="_blank" rel="noopener noreferrer">slf.ch</a>.</p>
    <p class="live-src" id="wxSrc"></p>`;
  for (const el of panelEl.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  ($('lvWeather')?.closest('label') || $('liveLegend'))?.after(panelEl);
  const bar = document.createElement('div');
  bar.id = 'wxBar';
  bar.className = 'wx-bar';
  bar.hidden = true;
  bar.innerHTML = `
    <label for="wxHour" data-t="wx.slider"></label>
    <input type="range" id="wxHour" min="0" max="48" step="1" value="0">
    <output id="wxHourText" for="wxHour"></output>
    <small data-t="wx.sliderNote"></small>`;
  for (const el of bar.querySelectorAll('[data-t]')) el.textContent = t(el.dataset.t);
  document.body.appendChild(bar);
  ctx.addUi?.(bar);
  $('wxHour').addEventListener('input', (e) => { slider = +e.target.value; update(); });

  function dayText(b, tm, which, vi, ti) {
    const today = dayKey(tm.now), ks = [];
    let target = null;
    for (let k = tm.k0; k < b.n; k++) {
      const key = dayKey(tm.start + k * 3600e3);
      if (which === 0) { if (key === today) ks.push(k); else break; }
      else if (key !== today) {
        target ??= key;
        if (key !== target) break;
        ks.push(k);
      }
    }
    if (!ks.length) return '–';
    const range = (i) => {
      const v = ks.map((k) => val(b, 't', i, k)).filter((x) => x != null);
      return v.length ? (Math.round(Math.min(...v)) === Math.round(Math.max(...v)) ? fmtT(v[0]) : t('wx.range', { min: fmtT(Math.min(...v)), max: fmtT(Math.max(...v)) })) : '?';
    };
    const mm = ks.reduce((s, k) => s + (val(b, 'precip', ti, k) || 0), 0);
    const sunH = ks.reduce((s, k) => s + (val(b, 'sun', vi, k) || 0), 0) / 60;
    const gust = Math.max(0, ...ks.map((k) => val(b, 'gust', ti, k) || 0));
    const topMax = Math.max(...ks.map((k) => val(b, 't', ti, k) ?? -99));
    const wet = mm < 0.5 ? t('wx.dry') : topMax <= 1 ? t('wx.newSnow', { cm: Math.max(1, Math.round(mm)) }) : t('wx.precip', { mm: num(mm, 1) });
    const from = which === 0 && ks.length < 24 ? ` ${t('wx.fromNow')}` : '';
    const light = ks.some((k) => sunAt(tm.start + k * 3600e3).el > 0);
    const sun = !light ? '' : sunH >= 0.5 ? t('wx.sunHours', { h: Math.round(sunH) }) : t('wx.littleSun');
    return [t('wx.dayTemps', { valley: range(vi), top: range(ti) }) + from, wet, sun, gust >= 50 ? t('wx.gustsTop', { speed: Math.round(gust) }) : '']
      .filter(Boolean).join(' · ');
  }
  function sourceText(b) {
    const parts = [t('wx.forecastOf', { time: hhmm(Date.parse(b.run)) })];
    const st = (b.now || []).filter((s) => s.in_map && s.time);
    if (st.length) parts.push(t('wx.measuredAt', { time: hhmm(Math.max(...st.map((s) => Date.parse(s.time)))) }));
    if (b.radar?.time) parts.push(t('wx.radarAt', { time: hhmm(Date.parse(b.radar.time)) }));
    const age = (Date.now() - Date.parse(b.updated)) / 60e3;
    const old = age > STALE_MIN ? ` ${age > 120 ? t('wx.notUpdatedH', { n: Math.round(age / 60) }) : t('wx.notUpdatedM', { n: Math.round(age) })}` : '';
    return `${parts.join(', ')}.${old} ${t('wx.cloudsEst')}`;
  }
  function panel(b, k, tm, sun, low) {
    $('wxWhen').textContent = tm.s ? t('wx.forecastFor', { when: whenText(tm.t) }) : t('wx.now', { time: hhmm(tm.now) });
    const vi = valleyOf(b), ti = topOf(b), night = sun.el < 0;
    const line = (i) => {
      const p = b.points[i], c = at(b, i, k, tm);
      const v = { name: p.name, h: fmtM(p.h), t: c.t == null ? '?' : fmtT(c.t), sky: skyText(c, p.h, b, k, night), wind: windText(c) };
      return c.measured ? t('wx.lineMeasured', { ...v, time: hhmm(Date.parse(c.measured)) }) : t('wx.line', v);
    };
    $('wxValley').textContent = vi >= 0 ? line(vi) : '–';
    $('wxTop').textContent = ti >= 0 ? line(ti) : '–';
    const parts = [];
    if (b.fzl?.[k]) parts.push(t('wx.fzl', { h: fmtM(b.fzl[k]) }));
    if (low.fog) parts.push(t('wx.fogUpTo', { h: fmtM(low.fog) }));
    else if (low.base && !low.guessed && view?.cloudy > 0.3) parts.push(t('wx.inCloud', { h: fmtM(low.base) }));
    $('wxLevels').textContent = parts.join(' · ');
    $('wxToday').textContent = vi >= 0 && ti >= 0 ? dayText(b, tm, 0, vi, ti) : '–';
    $('wxTomorrow').textContent = vi >= 0 && ti >= 0 ? dayText(b, tm, 1, vi, ti) : '–';
    $('wxSrc').textContent = demoBlock() ? t('wx.demo') : sourceText(b);
  }
  function noData() {
    $('wxWhen').textContent = realErr ? t('wx.noData', { error: realErr }) : t('wx.loading');
    for (const id of ['wxValley', 'wxTop', 'wxLevels', 'wxToday', 'wxTomorrow', 'wxSrc']) $(id).textContent = '';
    $('wxHourText').textContent = '';
  }

  // ---------------------------------------------------------------- putting it together
  function update(force) {
    if (!on) return;
    const b = block();
    if (!b) { noData(); clearVisuals(); return; }
    const tm = timing(b), k = tm.k, low = lowLayer(b, k);
    const inp = $('wxHour');
    inp.max = String(tm.max);
    if (+inp.value !== tm.s) inp.value = String(tm.s);
    const label = tm.s ? whenText(tm.t) : t('wx.now', { time: hhmm(tm.now) });
    $('wxHourText').textContent = label;
    inp.setAttribute('aria-valuetext', tm.s ? t('wx.forecastFor', { when: label }) : label);
    let cells = view?.cells;
    if (force || b !== last.b || k !== last.k || tm.s !== last.s || !cells) {
      cells = buildCells(b, k, tm, low);
      placeMarkers(b, k, tm);
      last = { b, k, s: tm.s };
    }
    const sun = setLight(b, k, tm);
    // the wind that moves the clouds: at the top
    const ti = topOf(b);
    const tw = ti >= 0 ? at(b, ti, k, null) : {};
    const to = ((tw.dir ?? 270) + 180) * DEG, ms = (tw.wind ?? 0) / 3.6;
    view = {
      b, k, tm, low, sun, cells, cloudy: cells.cloudy, snowFall: snowFall(b, k),
      wind: { x: Math.sin(to) * ms, y: Math.cos(to) * ms }, precipAt: (x, y) => precipAt(b, k, tm, x, y),
    };
    U.cloudOn.value = 1;
    U.cloudLow.value.set(low.fog ? 0 : low.base, low.fog ? 0 : low.top);
    U.cloudMid.value = MID_H;
    for (let i = 0; i < LOW_N; i++) slabs[i].position.y = low.base + ((i + 0.5) / LOW_N) * (low.top - low.base);
    clouds.visible = true;
    U.frz.value = b.fzl?.[k] || 0;
    U.snowFall.value = view.snowFall;
    U.wetOn.value = cells.wet > 0.02 ? 1 : 0;
    U.valleyFog.value = low.fog && camera.position.y > low.fog + 30 ? low.fog : 0;
    panel(b, k, tm, sun, low);
    placeRain();
    ctx.redraw();
  }
  function clearVisuals() {
    U.light.value = 0; U.shadowOn.value = 0; U.cloudOn.value = 0; U.frz.value = 0; U.wetOn.value = 0; U.valleyFog.value = 0;
    U.hatchNear.value = 0;
    clouds.visible = false;
    rain.visible = false;
    ctx.removeMarkers('wx');
    marks = [];
    view = null;
    last = { b: null, k: -1, s: -1 };
    delete root.dataset.sky;
    ctx.redraw();
  }
  function setOn(v) {
    on = !!v;
    panelEl.hidden = bar.hidden = !on;
    if (on) {
      slider = 0;
      $('wxHour').value = '0';
      if (!real) loadReal();
      update(true);
    } else {
      slider = 0;
      clearVisuals();
      clearText();
    }
  }
  // the hidden panel keeps no text: it fills when the weather is turned on, in the page's language then
  function clearText() {
    for (const id of ['wxWhen', 'wxValley', 'wxTop', 'wxLevels', 'wxToday', 'wxTomorrow', 'wxSrc', 'wxHourText']) $(id).textContent = '';
    $('wxHour').removeAttribute('aria-valuetext');
  }

  // each frame: layers hidden while the camera is inside them; the clouds drift, the snow falls
  let tPrev = 0, clock = 0, lastDraw = 0;
  ctx.frameHooks.push((now, camMoved) => {
    if (!on || !view) { tPrev = now; return false; }
    const dt = tPrev ? Math.min(0.1, (now - tPrev) / 1000) : 0;
    tPrev = now;
    const cy = camera.position.y, low = view.low;
    let changed = false;
    const inLow = low.top > 0 && cy > low.base - 80 && cy < low.top + 80;
    for (const m of slabs) {
      const vis = m.userData.layer === 0 ? low.top > 0 && !inLow : !(cy > MID_H - 150 && cy < MID_H + 150);
      if (m.visible !== vis) { m.visible = vis; changed = true; }
    }
    const fog = low.fog && cy > low.fog + 30 ? low.fog : 0;
    if (U.valleyFog.value !== fog) { U.valleyFog.value = fog; changed = true; }
    if (camMoved) { aimArrows(); placeRain(); }
    const moving = !ctx.reduceMotion && !document.hidden && (view.cloudy > 0.05 || rain.visible);
    if (!moving) return changed;
    if (!camMoved && ctx.lite && now - lastDraw < 32) return changed;   // phones: 30 fps
    clock += dt;
    U.cloudOff.value.x -= view.wind.x * dt * SPEED;
    U.cloudOff.value.y -= view.wind.y * dt * SPEED;
    PU.time.value = clock;
    PU.wind.value.set(view.wind.x, view.wind.y);
    lastDraw = now;
    return true;
  });
  document.addEventListener('visibilitychange', () => { tPrev = 0; });

  // the numbers without the layer: the top, the valley and the next hours, now
  function brief(hours = 5) {
    const b = block();
    if (!b) { if (!asked) { asked = true; if (!real) loadReal(); } return null; }
    asked = true;
    const start = Date.parse(b.start), now = live.simNow();
    if (now > start + b.n * 3600e3) return { old: true };         // the forecast ends before now: no number is better than an old one
    const k0 = clamp(Math.floor((now - start) / 3600e3), 0, b.n - 1), tm = { s: 0, k0, k: k0, start, now, t: now };
    const kind = (c, h, k, ms) => {
      const night = sunAt(ms).el < 0, fog = b.fog_top?.[k], cover = 1 - (1 - (c.low ?? 0) / 100) * (1 - (c.mid ?? 0) / 100) * (1 - 0.6 * (c.high ?? 0) / 100);
      if ((c.precip ?? 0) >= 0.2) return h > snowFall(b, k) || (c.t != null && c.t <= 0.5) ? 'snow' : 'rain';
      if (fog && h < fog && (c.low ?? 0) >= 60) return 'fog';
      return cover < 0.15 || (fog && h > fog + 50 && cover < 0.5) ? (night ? 'moon' : 'sun') : cover < 0.6 && !night ? 'partly' : 'cloud';
    };
    const spot = (i) => { const p = b.points[i], c = at(b, i, k0, tm); return { name: p.name, h: p.h, t: c.t, wind: c.wind, gust: c.gust, sky: skyText(c, p.h, b, k0, sunAt(now).el < 0), windText: windText(c), icon: kind(c, p.h, k0, now) }; };
    const vi = valleyOf(b), ti = topOf(b), next = [];
    if (vi < 0 || ti < 0) return null;
    for (let k = k0 + 1; k <= k0 + hours && k < b.n; k++) { const c = at(b, ti, k, null), ms = start + k * 3600e3; next.push({ time: hhmm(ms), t: c.t, wind: c.wind, icon: kind(c, b.points[ti].h, k, ms) }); }
    return { valley: spot(vi), top: spot(ti), next, tomorrow: dayText(b, tm, 1, vi, ti), demo: !!demoBlock(), source: demoBlock() ? '' : sourceText(b) };
  }
  const api = {
    state: () => ({
      on, slider, k: last.k, demo: !!demoBlock(), loaded: !!real, error: realErr,
      sun: view ? { el: +(view.sun.el / DEG).toFixed(2), az: +(view.sun.az / DEG).toFixed(2) } : null,
      shadow: U.shadowOn.value, shadows: stats.shadows, light: U.light.value,
      low: view ? { ...view.low } : null, fog: U.valleyFog.value, frz: U.frz.value, wet: U.wetOn.value,
      rain: rain.visible, snow: PU.snow.value, clouds: clouds.visible ? slabs.filter((m) => m.visible).length : 0,
      cloudy: view ? +view.cloudy.toFixed(2) : 0, markers: marks.map((m) => ({ name: m.name, h: m.h, t: m.c.t, wind: m.c.wind })),
    }),
    setHour: (s) => { slider = clamp(Math.round(s), 0, 48); update(); },
    sunAt: (ms) => { const s = sunAt(ms); return { el: s.el / DEG, az: s.az / DEG }; },
    reload: loadReal,
    block,
    stats,
  };
  // another language: the panel, the slider and the markers (with the weather off, the panel is empty)
  onLang(() => { if (on) update(true); });
  return { brief, useFeed: () => { last = { b: null, k: -1, s: -1 }; sitesOf = null; update(true); }, setOn, api };
}
