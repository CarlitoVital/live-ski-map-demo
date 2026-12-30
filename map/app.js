// Arosa Lenzerheide 3D map. Plain ES modules and three.js, no build step.
// Coordinates: local metres, x = E - 2'765'000, y = N - 1'180'000 (north), h = m a.s.l.
// In three.js: X = x, Y = h, Z = -y.
import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { iconSprite, iconSvg } from './icons.js';
import { loadLang, setLang, onLang, applyDom, t, term, exact, placeName, num, lang, pickLang, deviceLang, LANGS } from './i18n.js';
import { begun, CONFIG, covered, go, make, onTab, phone, store, toast } from './shell.js';
import { signFor } from './signs.js';
import { AMBER, ARROWS_FROM, DARK, GREY, STEEP, WHITE, arrowShader, edgeAt, hasArrows, steepness, widthAt } from './look.js';
begun.map = true;

{
const $ = (id) => document.getElementById(id);
const DATA = new URL('./data/', import.meta.url);
const params = new URLSearchParams(location.search);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const coarse = matchMedia('(pointer: coarse)').matches;
const lite = params.has('lite') || CONFIG.app || (coarse && Math.min(screen.width, screen.height) < 820);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const DEG = Math.PI / 180;
// "Prototype by ...", from <meta name="author">; while that is empty or a [placeholder], the page names nobody
const author = document.querySelector('meta[name="author"]')?.content.trim() || '';
if (!author || /^\[.*\]$/.test(author)) for (const el of document.querySelectorAll('[data-t-unnamed]')) el.dataset.t = el.dataset.tUnnamed;
// a copy that does not know what is open says so, and is no demo
if (CONFIG.feed === 'none') for (const el of document.querySelectorAll('[data-t-plain]')) el.dataset.t = el.dataset.tPlain;
if (CONFIG.app) for (const el of document.querySelectorAll('.not-app')) el.remove();
const langP = loadLang(pickLang());
let langReady = false;
langP.then(() => { langReady = true; applyDom(document, { author }); document.title = t('page.title'); }, () => {});

document.body.insertAdjacentHTML('afterbegin', iconSprite());

// ------------------------------------------------------------------ loading
const prog = {};
function showProgress(key, got, total) {
  prog[key] = [got, total || got];
  let g = 0, tot = 0;
  for (const [a, b] of Object.values(prog)) { g += a; tot += Math.max(a, b); }
  $('loadBar').style.width = `${(100 * g / Math.max(tot, 1)).toFixed(1)}%`;
  if (langReady) $('loadText').textContent = t('load.progress', { got: num(g / 1e6, 1), total: num(tot / 1e6, 1) });
}
async function fetchBytes(name, expect) {
  const res = await fetch(new URL(name, DATA));
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const total = +res.headers.get('Content-Length') || expect;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    showProgress(name, got, total);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
async function loadTexture(name, expect) {
  const bytes = await fetchBytes(name, expect);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
  const tex = await new THREE.TextureLoader().loadAsync(url);
  URL.revokeObjectURL(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// ------------------------------------------------------------------ renderer and camera
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (e) {
  await langP.catch(() => {});
  $('loadText').textContent = langReady ? t('load.webgl') : 'This map needs WebGL, which this browser or device does not offer.';
  dispatchEvent(new Event('skimap-failed'));
  throw e;
}
// A phone may take the picture away while the app is in a pocket, and give it back afterwards. three.js then sets itself
// up again, but everything has to be drawn anew. If it never comes back, only a new start helps.
let lost = 0;
const lostFor = () => { if (!lost || document.hidden) return; if (phone()) toast(t('app.lost'), { label: t('app.restart'), fn: () => location.reload(), stay: true }); else location.reload(); };
renderer.domElement.addEventListener('webglcontextlost', () => { clearTimeout(lost); lost = setTimeout(lostFor, 8000); });
renderer.domElement.addEventListener('webglcontextrestored', () => { clearTimeout(lost); lost = 0; dispatchEvent(new Event('skimap-redrawn')); dirty = true; });
document.addEventListener('visibilitychange', () => { if (lost && !document.hidden) { clearTimeout(lost); lost = setTimeout(lostFor, 8000); } });
const pixels = () => Math.min(devicePixelRatio, store.get('saver') ? 1 : lite ? 1.5 : 2);      // fewer when the battery should last
renderer.setPixelRatio(pixels());
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x000000, 0);
$('map').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 5, 150000);
const controls = new MapControls(camera, renderer.domElement);
Object.assign(controls, {
  enableDamping: !reduceMotion, dampingFactor: 0.1, screenSpacePanning: false, zoomToCursor: true,
  minDistance: 120, maxDistance: 52000, maxPolarAngle: 82 * DEG, zoomSpeed: 1.1,
  keyRotateSpeed: 3,                       // Shift and the arrow keys: about 35° a second held down
});
// the arrow keys move the map while it has the focus (Tab to it, or click it); not while a field, a slider
// or a list does
controls.listenToKeyEvents($('map'));
renderer.domElement.addEventListener('pointerdown', () => { if (document.activeElement !== $('map')) $('map').focus({ preventScroll: true }); });

function loadFailed(e) {
  $('loadText').textContent = langReady ? t('load.failed', { error: e.message }) : `The map's data could not be loaded (${e.message}). Reload the page to try again.`;
  $('loadBar').style.width = '0';
  dispatchEvent(new Event('skimap-failed'));
  throw e;
}
const [F, terrainBytes] = await Promise.all([
  fetchBytes('features.json', 1.6e6).then((b) => JSON.parse(new TextDecoder().decode(b))),
  fetchBytes('terrain.txt', 2.1e6),
]).catch(loadFailed);
await langP.catch(loadFailed);
const ovTexP = loadTexture(lite ? 'overview_2k.webp' : 'overview.webp', lite ? 1.3e6 : 4.2e6);

// ------------------------------------------------------------------ terrain heights
const T = F.terrain;
const NX = T.nx, NY = T.ny;
const Z = new Float32Array(NX * NY);
{
  // terrain.txt (tools/map/build_map_data.py): one line per row from the south; each value is the
  // difference from left + below - below-left, one character for -44..44, else '!' and 3 base-89 digits
  const digit = new Int32Array(128).fill(-1);
  for (let c = 35, k = 0; c < 127; c++) if (c !== 92) digit[c] = k++;
  const b = terrainBytes, q = new Int32Array(NX * NY);
  let p = 0;
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      while (b[p] < 33) p++;                    // line ends
      let r;
      if (b[p] === 33) { r = digit[b[p + 1]] * 7921 + digit[b[p + 2]] * 89 + digit[b[p + 3]] - 352484; p += 4; }
      else { r = digit[b[p]] - 44; p++; }
      const k = j * NX + i;
      q[k] = r + (j === 0 ? (i === 0 ? 0 : q[k - 1]) : i === 0 ? q[k - NX] : q[k - 1] + q[k - NX] - q[k - NX - 1]);
      Z[k] = T.offset + q[k] * T.step;
    }
  }
}
// Height of the mesh at local x, y: the same triangles as the mesh (cells split SW-NE).
function H(x, y) {
  const fx = clamp((x - T.x0) / T.res, 0, NX - 1), fy = clamp((y - T.y0) / T.res, 0, NY - 1);
  const i = Math.min(fx | 0, NX - 2), j = Math.min(fy | 0, NY - 2);
  const u = fx - i, v = fy - j, k = j * NX + i;
  const z00 = Z[k], z10 = Z[k + 1], z01 = Z[k + NX], z11 = Z[k + NX + 1];
  return u >= v ? z00 + u * (z10 - z00) + v * (z11 - z10) : z00 + v * (z01 - z00) + u * (z11 - z01);
}
const B = { x0: F.bounds[0], y0: F.bounds[1], x1: F.bounds[2], y1: F.bounds[3] };

// ------------------------------------------------------------------ terrain mesh
// The textures are a winter relief, lit from the north-west. The live map (live.js) can take the
// snow away where there is none, add it where the texture has none, and light the terrain with the
// real sun; with its uniforms at their defaults the map looks exactly as the textures.
const fogColor = new THREE.Color();
// noise and cloud shapes: the terrain shader (cloud shadows, mountains in the cloud) and the cloud layers
// in sky.js use the same, so the shadows fall where the clouds are
const CLOUD_GLSL = /* glsl */`
    float hash(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
    float vnoise(vec2 q) {
      vec2 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float fbm(vec2 q) {
      float a = 0.5, s = 0.0;
      for (int k = 0; k < 4; k++) { s += a * vnoise(q); q = q * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
      return s / 0.9375;
    }
    // cloud density (0..1) at q (local m) for a cloud cover (0..1)
    float cloudAt(vec2 q, float cover) {
      if (cover < 0.02) return 0.0;
      return smoothstep(1.06 - cover - 0.14, 1.06 - cover + 0.14, fbm(q / 2400.0)) * smoothstep(0.02, 0.2, cover);
    }`;
const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
blank.needsUpdate = true;
const terrainMat = new THREE.ShaderMaterial({
  uniforms: {
    ov: { value: null }, de: { value: null }, useDe: { value: 0 },
    ovB: { value: new THREE.Vector4(...F.bounds) }, deB: { value: new THREE.Vector4(...F.detail_bounds) },
    fogColor: { value: fogColor }, fogDist: { value: 70000 }, camPos: { value: camera.position },
    // snow: 0 = as the texture; 1 = snow from the snow line, the satellite mask and the open slopes
    snowOn: { value: 0 }, snowLine: { value: 1000 }, snowBand: { value: 90 },
    slopeMask: { value: blank }, slopeB: { value: new THREE.Vector4(...F.detail_bounds) },
    satMask: { value: blank }, satOn: { value: 0 }, satB: { value: new THREE.Vector4(...F.bounds) },
    // the snow-free textures (bake_textures.py, *_bare): shown where the snow mask says no snow
    ovBare: { value: blank }, deBare: { value: blank }, useBare: { value: 0 },
    // weather light: 0 = printed-map light (the texture's); 1 = the sun, the sky and shadows
    light: { value: 0 }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(1, 1, 1) },
    skyCol: { value: new THREE.Color(0.5, 0.55, 0.6) }, shadowOn: { value: 0 }, sunDepth: { value: blank },
    sunMat: { value: new THREE.Matrix4() }, shadowTexel: { value: 1 / 2048 }, shadowBias: { value: 0.0006 },
    valleyFog: { value: 0 }, valleyFogCol: { value: new THREE.Color(0.93, 0.94, 0.95) }, valleyFogA: { value: 0.6 },
    // weather clouds (sky.js): cover per cell (r low, g mid, b high, a precipitation), their drift and
    // heights; the freezing level line; the precipitation hatch
    cloudTex: { value: blank }, cloudB: { value: new THREE.Vector4(...F.bounds) }, cloudOn: { value: 0 },
    cloudOff: { value: new THREE.Vector2() }, cloudLow: { value: new THREE.Vector2() }, cloudMid: { value: 4300 },
    cloudCol: { value: new THREE.Color(0.9, 0.91, 0.93) }, frz: { value: 0 }, wetOn: { value: 0 },
    snowFall: { value: 1000 }, hatch: { value: 90 }, hatchNear: { value: 0 },
  },
  vertexShader: /* glsl */`
    varying vec3 vW; varying vec3 vN;
    void main() { vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; vN = normal; gl_Position = projectionMatrix * viewMatrix * w; }`,
  fragmentShader: /* glsl */`
    uniform sampler2D ov, de, slopeMask, satMask, sunDepth, ovBare, deBare, cloudTex; uniform vec4 ovB, deB, slopeB, satB, cloudB;
    uniform float useDe, fogDist, snowOn, snowLine, snowBand, satOn, light, shadowOn, shadowTexel, shadowBias, valleyFog, useBare;
    uniform float valleyFogA, cloudOn, cloudMid, frz, wetOn, snowFall, hatch, hatchNear;
    uniform vec2 cloudOff, cloudLow;
    uniform vec3 fogColor, camPos, sunDir, sunCol, skyCol, valleyFogCol, cloudCol; uniform mat4 sunMat;
    varying vec3 vW; varying vec3 vN;
    ${CLOUD_GLSL}
    // How well a texture colour (sRGB) is a surface between its shadow colour a and lit colour b
    // (bake_textures.py), blended with forest (fraction f) at the same light t, as the bake blends
    // them at forest edges and in clearings. 1 = exactly; t and f out.
    float onMix(vec3 c, vec3 a, vec3 b, out float t, out float f) {
      const vec3 fa = vec3(0.106, 0.180, 0.129), fb = vec3(0.310, 0.439, 0.322);   // forest: shadow, lit
      vec3 ab = b - a;
      t = clamp(dot(c - a, ab) / dot(ab, ab), 0.0, 1.0);
      f = 0.0;
      for (int k = 0; k < 2; k++) {
        vec3 s = a + t * ab, d = fa + t * (fb - fa) - s;
        f = clamp(dot(c - s, d) / max(dot(d, d), 1e-5), 0.0, 1.0);
        vec3 u = (c - f * (fa + t * (fb - fa))) / max(1.0 - f, 0.05);    // the surface's part
        t = clamp(dot(u - a, ab) / dot(ab, ab), 0.0, 1.0);
      }
      return 1.0 - smoothstep(0.03, 0.075, distance(c, mix(a + t * ab, fa + t * (fb - fa), f)));
    }
    float shadowAt(vec3 w, float ndl) {
      vec4 s = sunMat * vec4(w, 1.0);
      vec3 q = s.xyz / s.w * 0.5 + 0.5;
      if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 1.0;
      // shadowBias is about one map texel in depth; it grows with the slope's tangent to the sun, as the
      // neighbouring taps lie that much deeper on a slope the sun grazes, so lit slopes don't shadow themselves
      float b = shadowBias * (1.5 + min(sqrt(max(1.0 - ndl * ndl, 0.0)) / max(ndl, 0.05), 8.0));
      float lit = 0.0;
      for (int k = 0; k < 4; k++) {
        vec2 o = vec2(k == 1 ? 1.0 : k == 3 ? -1.0 : 0.0, k == 0 ? 1.0 : k == 2 ? -1.0 : 0.0) * shadowTexel;
        lit += q.z - b > texture2D(sunDepth, q.xy + o).r ? 0.0 : 1.0;
      }
      return lit / 4.0;
    }
    vec4 cloudCover(vec2 q) { return texture2D(cloudTex, (q - cloudB.xy) / (cloudB.zw - cloudB.xy)); }
    void main() {
      vec2 p = vec2(vW.x, -vW.z);
      vec2 uo = (p - ovB.xy) / (ovB.zw - ovB.xy);
      vec3 c = texture2D(ov, uo).rgb;
      vec2 ud = (p - deB.xy) / (deB.zw - deB.xy);
      vec3 cd = texture2D(de, clamp(ud, 0.0, 1.0)).rgb;
      float e = min(min(ud.x, ud.y), min(1.0 - ud.x, 1.0 - ud.y));
      float wDe = useDe * smoothstep(0.0, 0.015, e);
      c = mix(c, cd, wDe);
      vec3 N = normalize(vN);
      if (snowOn > 0.5) {
        // where is snow: the snow line, lower on north faces, higher on south faces ...
        float steep = smoothstep(0.05, 0.35, length(N.xz));
        float northness = -N.z / max(length(N.xz), 1e-4) * steep;
        float n = (vnoise(p / 220.0) - 0.5) * 110.0 + (vnoise(p / 50.0) - 0.5) * 36.0;
        float s = smoothstep(-snowBand, snowBand, vW.y + n - (snowLine - 110.0 * northness));
        // ... the satellite, where it saw the ground recently (g = 1) ...
        vec4 sat = texture2D(satMask, (p - satB.xy) / (satB.zw - satB.xy));
        s = mix(s, sat.r, satOn * sat.g);
        // ... and the open slopes, always white
        vec2 us = (p - slopeB.xy) / (slopeB.zw - slopeB.xy);
        if (us.x > 0.0 && us.x < 1.0 && us.y > 0.0 && us.y < 1.0) s = max(s, texture2D(slopeMask, us).r);
        vec3 cs = pow(c, vec3(1.0 / 2.2));
        const vec3 snowA = vec3(0.557, 0.616, 0.714), snowB = vec3(1.0);
        const vec3 valA = vec3(0.545, 0.529, 0.482), valB = vec3(0.886, 0.871, 0.827);
        // the winter texture has no snow on the valley floors (below 1000 m): add it where the mask
        // says snow. Only that low, so the grey rock above is never taken for valley floor.
        float tV, fV;
        float kV = onMix(cs, valA, valB, tV, fV) * (1.0 - smoothstep(1050.0, 1200.0, vW.y));
        cs += kV * s * (1.0 - fV) * (mix(snowA, snowB, tV) - mix(valA, valB, tV));
        if (useBare < 0.5) {
          // until the snow-free textures have loaded: swap the texture's snow for meadow by colour,
          // keeping the forest's share of a blended pixel
          float tS, fS;
          float kS = onMix(cs, snowA, snowB, tS, fS);
          float alp = smoothstep(1700.0, 2300.0, vW.y);
          vec3 meadow = mix(mix(vec3(0.36, 0.353, 0.27), vec3(0.725, 0.706, 0.557), tS),
                            mix(vec3(0.353, 0.333, 0.302), vec3(0.702, 0.667, 0.596), tS), alp);
          cs += kS * (1.0 - s) * (1.0 - fS) * (meadow - mix(snowA, snowB, tS));
        }
        c = pow(clamp(cs, 0.0, 1.0), vec3(2.2));
        if (useBare > 0.5) {
          // no snow: the snow-free texture, baked from the same relief, forest, roads and buildings
          vec3 b = mix(texture2D(ovBare, uo).rgb, texture2D(deBare, clamp(ud, 0.0, 1.0)).rgb, wDe);
          c = mix(b, c, s);
        }
      }
      if (light > 0.5) {
        // undo the printed-map light (as baked: mostly from the north-west, 45 degrees up), then light
        // with the sky and the sun
        float nw = 0.6 * max(dot(N, vec3(-0.5, 0.7071, -0.5)), 0.0) + 0.2 * max(dot(N, vec3(-0.7071, 0.7071, 0.0)), 0.0)
                 + 0.2 * max(dot(N, vec3(0.0, 0.7071, -0.7071)), 0.0);
        float before = 0.6 + 0.4 * pow(clamp(nw / 0.7071 / 1.25, 0.0, 1.0), 0.8);
        float direct = max(dot(N, sunDir), 0.0);
        if (shadowOn > 0.5 && direct > 0.0) direct *= shadowAt(vW, direct);
        if (cloudOn > 0.5 && direct > 0.0 && sunDir.y > 0.02) {
          // the clouds' shadows: where the ray to the sun crosses each cloud layer
          vec2 sd = vec2(sunDir.x, -sunDir.z) / sunDir.y;
          float hl = 0.5 * (cloudLow.x + cloudLow.y);
          vec2 ql = p + sd * clamp(hl - vW.y, 0.0, 9000.0), qm = p + sd * clamp(cloudMid - vW.y, 0.0, 14000.0);
          float dl = cloudLow.y > 0.0 && vW.y < hl ? cloudAt(ql + cloudOff, cloudCover(ql).r) : 0.0;
          float dm = cloudAt(qm + cloudOff * 1.6 + 7000.0, cloudCover(qm).g);
          direct *= (1.0 - 0.85 * dl) * (1.0 - 0.6 * dm) * (1.0 - 0.3 * cloudCover(p).b);
        }
        vec3 lit = skyCol * (0.75 + 0.25 * N.y) + sunCol * direct;
        c = c / before * lit;
      }
      if (cloudOn > 0.5 && cloudLow.y > cloudLow.x && vW.y > cloudLow.x - 60.0 && vW.y < cloudLow.y) {
        // the mountains inside the low cloud: white where the cloud is
        float inside = smoothstep(cloudLow.x - 60.0, cloudLow.x + 120.0, vW.y) * (1.0 - smoothstep(cloudLow.y - 150.0, cloudLow.y, vW.y));
        c = mix(c, cloudCol, 0.55 * inside * cloudAt(p + cloudOff, cloudCover(p).r));
      }
      if (wetOn > 0.5) {
        // where it rains or snows: a hatch, white above the snowfall limit, blue below; not near the
        // camera when the flakes or drops are drawn there
        float wet = smoothstep(0.03, 0.3, cloudCover(p).a);
        if (hatchNear > 0.0) wet *= smoothstep(0.7 * hatchNear, 1.3 * hatchNear, distance(camPos, vW));
        float stripe = smoothstep(0.32, 0.46, abs(fract((p.x - p.y) / hatch) - 0.5));
        float wetAll = smoothstep(0.03, 0.3, cloudCover(p).a);
        c = mix(c, vec3(0.8, 0.83, 0.88), 0.22 * wetAll);           // the grey of falling snow or rain
        c = mix(c, vW.y > snowFall ? vec3(0.95, 0.97, 1.0) : vec3(0.33, 0.55, 0.96), 0.4 * wet * stripe);
      }
      if (frz > 0.0) {
        // the freezing level: a thin blue line, about 2 px wide at any zoom
        float d = abs(vW.y - frz), w = max(fwidth(vW.y), 0.4);
        c = mix(c, vec3(0.12, 0.5, 0.95), 0.9 * (1.0 - smoothstep(0.8 * w, 1.8 * w, d)));
      }
      if (valleyFog > 0.0) {
        float fog = smoothstep(valleyFog + 25.0, valleyFog - 70.0, vW.y + (vnoise(p / 400.0) - 0.5) * 60.0);
        c = mix(c, valleyFogCol, valleyFogA * fog);
      }
      float f = 1.0 - exp(-pow(distance(camPos, vW) / fogDist, 2.0));
      gl_FragColor = vec4(mix(c, fogColor, 0.85 * f), 1.0);
      #include <colorspace_fragment>
    }`,
});
const terrain = new THREE.Group();
scene.add(terrain);
{
  const CH = 100;
  const S = lite ? 2 : 1;                       // phones: a 40 m mesh, a quarter of the triangles
  const GX = Math.floor((NX - 1) / S), GY = Math.floor((NY - 1) / S);
  for (let cj = 0; cj < GY; cj += CH) {
    for (let ci = 0; ci < GX; ci += CH) {
      const w = Math.min(CH, GX - ci), h = Math.min(CH, GY - cj);
      const pos = new Float32Array((w + 1) * (h + 1) * 3);
      const nrm = new Float32Array((w + 1) * (h + 1) * 3);
      let k = 0;
      for (let j = 0; j <= h; j++) {
        for (let i = 0; i <= w; i++) {
          const gi = (ci + i) * S, gj = (cj + j) * S;
          // the normal from the whole grid, so the chunks join without a seam in the light
          const i0 = Math.max(gi - 1, 0), i1 = Math.min(gi + 1, NX - 1), j0 = Math.max(gj - 1, 0), j1 = Math.min(gj + 1, NY - 1);
          const dzx = (Z[gj * NX + i1] - Z[gj * NX + i0]) / ((i1 - i0) * T.res);
          const dzy = (Z[j1 * NX + gi] - Z[j0 * NX + gi]) / ((j1 - j0) * T.res);
          const inv = 1 / Math.hypot(dzx, 1, dzy);
          nrm[k] = -dzx * inv; nrm[k + 1] = inv; nrm[k + 2] = dzy * inv;
          pos[k++] = T.x0 + gi * T.res; pos[k++] = Z[gj * NX + gi]; pos[k++] = -(T.y0 + gj * T.res);
        }
      }
      const idx = new Uint16Array(w * h * 6);
      k = 0;
      for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
          const a = j * (w + 1) + i, b = a + 1, c = a + w + 1, d = c + 1;   // a=SW b=SE c=NW d=NE
          idx[k++] = a; idx[k++] = b; idx[k++] = d; idx[k++] = a; idx[k++] = d; idx[k++] = c;
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.computeBoundingSphere();
      terrain.add(new THREE.Mesh(g, terrainMat));
    }
  }
  // the sides of the block, so the map reads as a cut-out of the landscape
  const base = 250;
  const sideMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const along = (n) => [...Array(Math.floor((n - 1) / S) + 1).keys()].map((k) => k * S);
  const edges = [
    along(NX).map((i) => [i, 0]), along(NX).map((i) => [i, GY * S]),
    along(NY).map((j) => [0, j]), along(NY).map((j) => [GX * S, j]),
  ];
  const top = new THREE.Color('#a89c90'), bot = new THREE.Color('#5f554c');
  for (const e of edges) {
    const pos = [], col = [], idx = [];
    e.forEach(([i, j], n) => {
      const x = T.x0 + i * T.res, z = -(T.y0 + j * T.res);
      pos.push(x, Z[j * NX + i], z, x, base, z);
      col.push(top.r, top.g, top.b, bot.r, bot.g, bot.b);
      if (n) idx.push(2 * n - 2, 2 * n - 1, 2 * n, 2 * n - 1, 2 * n + 1, 2 * n);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    terrain.add(new THREE.Mesh(g, sideMat));
  }
}

// ------------------------------------------------------------------ layers
const LAYERS = F.layers;
const defaultOn = Object.fromEntries(Object.entries(LAYERS).map(([id, L]) => [id, !!L.on]));
const on = { ...defaultOn };
const features = F.features;

function decode(g) {
  return g.map((part) => {
    const out = new Float32Array(part.length);
    let x = 0, y = 0, h = 0;
    for (let k = 0; k < part.length; k += 3) {
      x += part[k]; y += part[k + 1]; h += part[k + 2];
      out[k] = x / 10; out[k + 1] = y / 10; out[k + 2] = h / 10;
    }
    return out;
  });
}

const lineMats = [];
// One material for a line. grow: the line widens with the zoom (look.js), and this is one part of it: its
// 'edge', its 'core', what is drawn 'inside' it, its 'arrows', or the 'halo' around what is selected.
// All lines are drawn after the terrain, in the order of their renderOrder, and hide nothing: a slope that
// crosses another looks like a printed one, whichever is a metre higher.
function lineMaterial(color, width, dash, pull = 0.996, grow = null) {
  const arrows = grow?.part === 'arrows';
  const m = new LineMaterial({ color, linewidth: width, worldUnits: false, transparent: true, depthWrite: false, dashed: !!dash || arrows,
    dashSize: dash ? dash[0] : 1, gapSize: dash ? dash[1] : 1 });
  m.resolution.set(innerWidth, innerHeight);
  m.userData = { px: dash ? [...dash] : null, grow, arrow: { value: new THREE.Vector2(3, 60) } };
  // pull the line a little towards the camera so the terrain never hides it where it lies on it
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('vec4 end = modelViewMatrix * vec4( instanceEnd, 1.0 );',
      `vec4 end = modelViewMatrix * vec4( instanceEnd, 1.0 );\n\t\t\tstart.xyz *= ${pull}; end.xyz *= ${pull};`);
    if (arrows) arrowShader(sh, m.userData.arrow);
  };
  m.customProgramCacheKey = () => `pull ${pull}${arrows ? ' arrows' : ''}`;
  lineMats.push(m);
  return m;
}
let mpp = 20;                              // metres per CSS pixel where one looks; afterMove() keeps it
function sizeLines() {
  for (const m of lineMats) {
    const { px, grow, arrow } = m.userData;
    if (grow) {
      const w = widthAt(grow.grow, mpp), part = grow.part;
      m.linewidth = part === 'edge' ? w + 2 * edgeAt(w) : part === 'halo' ? w + 2 * edgeAt(w) + 9 : part === 'inside' ? w * grow.k : w + (grow.plus || 0);
      if (part === 'arrows') { m.visible = w >= ARROWS_FROM; arrow.value.set(w / 2, clamp(w * 10, 52, 84)); }
      else if (px) { m.dashSize = px[0] * w; m.gapSize = px[1] * w; }        // dashes as long as so many widths
    }
    if (m.dashed) m.dashScale = 1 / mpp;
  }
}
const under = (m) => m;                    // (lines never hide what is drawn after them)
const lineLayers = {};      // id -> {objs, pos (three coords, 6 per segment), feat}
const featBox = new Map();  // feature index -> [minx, miny, minh, maxx, maxy, maxh]
features.forEach((f, fi) => {
  if (!f.g) return;
  const parts = decode(f.g);
  f._parts = parts;
  const L = lineLayers[f.l] ??= { pos: [], feat: [] };
  const bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    // the outline of a wide slope is not drawn: the slope has its line inside it (snow.js fills it with snow)
    for (let k = 0; k + 5 < p.length && !f.ol; k += 3) {
      L.pos.push(p[k], p[k + 2], -p[k + 1], p[k + 3], p[k + 5], -p[k + 4]);
      L.feat.push(fi);
    }
    for (let k = 0; k < p.length; k += 3) {
      bb[0] = Math.min(bb[0], p[k]); bb[1] = Math.min(bb[1], p[k + 1]); bb[2] = Math.min(bb[2], p[k + 2]);
      bb[3] = Math.max(bb[3], p[k]); bb[4] = Math.max(bb[4], p[k + 1]); bb[5] = Math.max(bb[5], p[k + 2]);
    }
  }
  featBox.set(fi, bb);
});
const lineOrder = ['rail_line', 'bus_line', 'nordic', 'winter_hike', 'sled', 'freeride', 'slope_other', 'ski_route', 'slope_easy',
  'slope_intermediate', 'slope_difficult', 'snow_park', 'lift_drag', 'lift_carpet', 'lift_funicular', 'lift_chair',
  'lift_gondola', 'lift_cable_car'];
// A line layer is drawn in up to three styles: as the legend defines it; amber (a lift on hold or
// opening later today); grey and dashed (closed, or no status). live.js says which feature gets which.
const lineHidden = new Uint8Array(features.length);   // 1: hidden by "only what's open"
// How the slopes are coloured: by difficulty, as on the signs, or by steepness; shapes: also told apart by form
const look = { steep: false, shapes: false };
const isSlope = (id) => LAYERS[id].arrows != null;
function styleDef(id, style) {
  const def = LAYERS[id];
  // amber: black and amber stripes, like a barrier tape (no other layer looks like it)
  if (style === 'amber') return { ...def, color: AMBER, dash: null, inside: { color: '#1B1B1B', k: 1, dash: [2, 2] }, arrows: 0 };
  if (style === 'grey') return def.grow ? { ...def, color: GREY, dash: [2.6, 1.9], grow: def.grow.map((v) => v * 0.7), outline: '#F4F6F8', arrows: 0 } : { ...def, color: GREY, width: Math.max(1.4, def.width * 0.5) };
  if (look.steep && isSlope(id)) return { ...def, color: WHITE, steep: true, outline: DARK, arrows: 0 };
  if (look.shapes && id === 'slope_difficult') return { ...def, inside: { color: WHITE, k: 0.3 } };
  return def.inner ? { ...def, inside: { color: def.inner, width: def.width * 0.45, dash: [7, 7] } } : def;     // railway: white dashes inside the dark line
}
let dimmed = false;                        // while a route is shown it has to stand out: the others turn pale
const PALE = new THREE.Color('#EDF1F5');
// (paler, not transparent: where the pieces of a line overlap, a transparent one gets darker spots)
function shade(m) { m.color.set(m.userData.base); if (dimmed && !m.vertexColors) m.color.lerp(PALE, 0.62); m.opacity = dimmed && m.vertexColors ? 0.45 : 1; }
// What lies on what: all edges, what is closed, the lines, what is inside them, the arrows; then the same for the lifts
const LEVEL = { edge: 10, grey: 12, core: 14, inside: 16, arrows: 18 };
function makeStyle(L, style) {
  const def = styleDef(L.id, style), up = L.id.startsWith('lift_') ? 10 : 0, rank = Math.max(0, lineOrder.indexOf(L.id)) / 10;
  const part = (p, k) => (def.grow ? { grow: def.grow, part: p, k } : null), objs = [];
  const add = (level, m) => {
    m.userData.layer = L.id; m.userData.base = m.color.getHex();
    const o = new LineSegments2(new LineSegmentsGeometry(), m);
    o.renderOrder = level + up + rank; o.frustumCulled = false; o.userData.n = 0;
    scene.add(o); objs.push(o);
    return o;
  };
  if (def.outline) add(LEVEL.edge, lineMaterial(def.outline, def.width + 2.6, null, 0.996, part('edge')));
  const core = lineMaterial(def.color, def.width, def.dash, 0.996, part('core'));
  core.vertexColors = !!def.steep;
  add(LEVEL[style === 'grey' ? 'grey' : 'core'], core);
  if (def.inside) add(LEVEL.inside, lineMaterial(def.inside.color, def.inside.width || def.width, def.inside.dash, 0.996, part('inside', def.inside.k)));
  objs.arrows = def.arrows ? add(LEVEL.arrows, lineMaterial(def.color === '#FFC800' ? DARK : WHITE, def.width, null, 0.996, part('arrows'))) : null;
  objs.steep = !!def.steep;
  for (const o of objs) shade(o.material);
  return objs;
}
function dropStyle(L, style) {
  for (const o of L.styles[style] || []) { scene.remove(o); o.geometry.dispose(); o.material.dispose(); lineMats.splice(lineMats.indexOf(o.material), 1); }
  delete L.styles[style];
}
const steepRGB = STEEP.map((c) => new THREE.Color(c.color).toArray());
// Draw each feature of a layer in the style styleOf(feature index) gives: 'normal', 'amber', 'grey',
// or null (hidden).
function restyle(id, styleOf) {
  const L = lineLayers[id];
  if (!L) return;
  L.styleOf = styleOf;
  const parts = { normal: [], amber: [], grey: [] }, arrows = [], colours = [], steep = look.steep && isSlope(id);
  for (let s = 0, o = 0, prev = -1, st = null, arrow = false, cls = null, at = 0; s < L.feat.length; s++, o += 6) {
    const fi = L.feat[s];
    if (fi !== prev) {                     // a feature's segments follow one another
      prev = fi; st = styleOf(fi); lineHidden[fi] = st ? 0 : 1; at = 0;
      const f = features[fi];
      arrow = st === 'normal' && (f._arrows ??= hasArrows(f._parts));
      cls = steep && st === 'normal' ? (f._steep ??= f._parts.flatMap((p) => [...steepness(p)])) : null;
    }
    if (!st) continue;
    const a = parts[st];
    for (let k = 0; k < 6; k++) a.push(L.pos[o + k]);
    if (arrow) for (let k = 0; k < 6; k++) arrows.push(L.pos[o + k]);
    if (cls) { const c = steepRGB[cls[at]]; colours.push(...c, ...c); }
    at++;
  }
  for (const style of ['normal', 'amber', 'grey']) {
    const P = parts[style];
    if (!L.styles[style] && !P.length) continue;
    const S = L.styles[style] ??= makeStyle(L, style);
    const fill = (objs, P, C) => {
      const geo = new LineSegmentsGeometry(), old = new Set(objs.map((o) => o.geometry));
      geo.setPositions(P.length ? P : [0, 0, 0, 0, 0, 0]);
      if (C) geo.setColors(C.length ? C : [0, 0, 0, 0, 0, 0]);
      for (const o of objs) { o.geometry = geo; o.userData.n = P.length / 6; }
      objs.find((o) => o.material.dashed)?.computeLineDistances();
      for (const g of old) g.dispose();
    };
    fill(S.filter((o) => o !== S.arrows), P, S.steep ? colours : null);
    if (S.arrows) fill([S.arrows], arrows);
  }
  L.objs = Object.values(L.styles).flat();
  for (const o of L.objs) o.visible = on[id] && o.userData.n > 0;
  sizeLines();
  dirty = true;
}
for (const [id, L] of Object.entries(lineLayers)) {
  L.id = id;
  L.pos = new Float32Array(L.pos);
  L.feat = Int32Array.from(L.feat);
  L.styles = {};
}
function setLook(to) {
  Object.assign(look, to);
  document.documentElement.classList.toggle('shapes', look.shapes);
  for (const [id, L] of Object.entries(lineLayers)) if (isSlope(id)) { dropStyle(L, 'normal'); restyle(id, L.styleOf || (() => 'normal')); }
}
function dim(v) {
  if (v === dimmed) return;
  dimmed = v;
  for (const m of lineMats) if (m.userData.layer) shade(m);
  document.documentElement.classList.toggle('dimmed', v);
  dirty = true;
}

// ------------------------------------------------------------------ names and kinds, in the page's language
// the words of the data go through term(); a name stays, unless the build made it up ("X top station")
const VOCAB = new Set(['Difficulty', 'Grooming', 'Shape', 'Type', 'Lifts', 'Track', 'Fee', 'Wheelchair', 'Source', 'Line']);
// a name that is only the kind (450 railway segments are called "Railway", 3 carpets "Magic carpet") is the kind
const nameText = (f) => (!f.n ? '' : f.n === f.k ? term(f.n) : placeName(f.n));
const nameOf = (f) => nameText(f) || term(f.k);
// a number and its unit stay on one line: 1’742 m, 18 % (10°)
const nb = (s) => String(s).replace(/(\d) (?=[A-Za-z%°²])/g, '$1\u00a0');
const layerLabel = (id) => t(`layer.${id}`, null, LAYERS[id].label);
const groupLabel = (g) => t(`group.${g.id}`, null, g.label);
const rowText = ([k, v]) => [term(k), nb(VOCAB.has(k) ? term(v) : v)];
const relabels = [];                    // text to redraw when the language changes
const relabel = (fn) => { relabels.push(fn); fn(); };

// ------------------------------------------------------------------ points and labels (HTML)
const poiBox = $('pois');
const pois = [];
const SMALL = new Set(['lift_station', 'pt_bus', 'toilets', 'atm', 'ev']);
features.forEach((f, fi) => {
  if (!f.p) return;
  const def = LAYERS[f.l];
  const el = document.createElement('button');
  el.type = 'button';
  let size, label = null;
  if (def.kind === 'label') {
    el.className = f.l === 'lake' ? 'lbl lake' : `lbl s${f.s || 1}`;
    el.textContent = f.n;
    size = f.l === 'lake' ? 12.5 : [12, 12, 14, 18][f.s || 1];
  } else {
    el.className = `poi ${SMALL.has(f.l) ? 'small' : ''} ${f.l === 'peak' || f.l === 'pass' ? 'peak' : ''}`;
    el.appendChild(iconSvg(def.icon, def.color, SMALL.has(f.l) ? 18 : 26));
    label = document.createElement('span');
    label.className = 'name';
    relabel(() => { label.textContent = f.t || nameText(f); });
    label.style.display = 'none';
    el.appendChild(label);
  }
  relabel(() => el.setAttribute('aria-label', `${nameOf(f)}, ${term(f.k)}`));
  el.tabIndex = -1;                       // reached from the search and the map, not by tabbing through hundreds
  el.addEventListener('click', (ev) => { ev.stopPropagation(); select(fi); });
  poiBox.appendChild(el);
  pois.push({
    fi, f, el, label, l: f.l, kind: def.kind, size, always: !!def.named,
    wx: f.p[0], wy: f.p[2], wz: -f.p[1], maxDist: def.maxDist || 0,
    prio: (def.rank || 0) * 100 + (f.r || 0), shown: false, named: false,
    chars: (f.t || f.n || '').length,
  });
});

// Markers: HTML elements at a point of the map, placed and decluttered with the points above.
// live.js uses them for the signs of lifts and slopes, temperatures and wind. x, y, z: where (local m,
// z = height); w, h: the box on screen (px); fi: the feature they belong to, or -1; same, apart: not twice
// within so many px; nameW, nameDist: with a name beside it (the class 'named'), so wide, from that near;
// spots: other places it may take ([x, y, z] each, its own first); corner: its CSS margins centre it.
function addMarker(m) {
  const p = {
    fi: -1, l: null, off: false, w: 24, h: 24, prio: 9000, ...m, kind: 'marker', always: false, maxDist: m.maxDist || 0,
    wx: m.x, wy: m.z, wz: -m.y, shown: false, named: false, chars: 0, spot: 0, spots: m.spots?.map(([x, y, z]) => [x, z, -y]),
  };
  p.el.classList.add('marker');
  p.el.style.display = 'none';
  poiBox.appendChild(p.el);
  pois.push(p);
  if (p.tag !== 'route') fresh = true;
  dirty = true;
  return p;
}
function removeMarkers(tag) {
  for (let k = pois.length - 1; k >= 0; k--) {
    if (pois[k].kind === 'marker' && pois[k].tag === tag) { pois[k].el.remove(); pois.splice(k, 1); if (tag !== 'route') fresh = true; }
  }
  dirty = true;
}
const v3 = new THREE.Vector3();
let selected = -1;
const uiBlocks = ['panel', 'route', 'tools', 'card', 'layersBtn', 'attrib', 'locMsg', 'strip', 'bar', 'toast', 'heroName', 'osBar'].map($).concat([...document.querySelectorAll('#top > *')]);
let uiRects = [];
function measureUi() {
  uiRects = uiBlocks.map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height)   // hidden ones have no size
    .map((r) => [r.left - 4, r.top - 4, r.right + 4, r.bottom + 4]);
  // the credits wrap on narrower screens: the legend, the card and the weather bar stand on them
  const foot = Math.ceil($('attrib').getBoundingClientRect().height);
  if (foot) document.documentElement.style.setProperty('--foot-h', `${foot}px`);
  dirty = true;
}
const uiObserver = new ResizeObserver(measureUi);
for (const el of uiBlocks) uiObserver.observe(el);
addEventListener('resize', measureUi);
// a panel added later (the weather bar): no icons or names under it
function addUi(el) { uiBlocks.push(el); uiObserver.observe(el); measureUi(); }
function occluded(p, dist) {
  const c = camera.position;
  const n = clamp((dist / 70) | 0, 8, 56);
  const stop = 1 - Math.min(0.5, 80 / dist);
  for (let k = 1; k < n; k++) {
    const t = k / n;
    if (t > stop) break;
    const x = c.x + (p.wx - c.x) * t, y = c.y + (p.wy - c.y) * t, z = c.z + (p.wz - c.z) * t;
    if (H(x, -z) > y + 2) return true;
  }
  return false;
}
function hidePoi(p) { if (p.shown) { p.el.style.display = 'none'; p.shown = false; } }
// boxes already taken on screen, in a grid of 64 px cells so each test looks at a few boxes only
const CELL = 64;
function gridAdd(b, grid) {
  for (let gx = Math.floor(b[0] / CELL); gx <= Math.floor(b[2] / CELL); gx++)
    for (let gy = Math.floor(b[1] / CELL); gy <= Math.floor(b[3] / CELL); gy++) {
      const k = gx * 4096 + gy;
      const list = grid.get(k);
      if (list) list.push(b); else grid.set(k, [b]);
    }
}
function gridFree(b, grid) {
  for (let gx = Math.floor(b[0] / CELL); gx <= Math.floor(b[2] / CELL); gx++)
    for (let gy = Math.floor(b[1] / CELL); gy <= Math.floor(b[3] / CELL); gy++) {
      const list = grid.get(gx * 4096 + gy);
      if (list) for (const o of list) if (b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) return false;
    }
  return true;
}
const pm = new THREE.Matrix4();
// the selected feature's icon always shows; markers of no feature (fi -1) are not 'selected' when nothing is
const isSel = (p) => selected >= 0 && p.fi === selected && !p.again;     // again: another sign of the same thing
let poiRun = 0;
// What one has seen stays while one zooms in: a sign that is shown gives way only to a much more important one
// (p.stays). Another layer or other markers start afresh: what one sees depends on the view, not on the way there.
const STAY = 1500;
let fresh = false;
const weight = (p) => p.prio + (p.stays ? STAY : 0);
// how wide a text comes out, measured once it is needed
const pen = document.createElement('canvas').getContext('2d'), FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
function textWidth(text, weight, size, italic) { pen.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${FONT}`; return pen.measureText(text).width; }
const nameRoom = (p) => (p.kind === 'marker' ? p.nameW || 0 : p.kind === 'point' && p.chars ? (p.wide ??= textWidth(p.label.textContent, 600, 12, p.always) + 6) : 0);
function updatePois() {
  const t0 = performance.now();
  poiRun++;
  const W = innerWidth, Hh = innerHeight;
  const c = camera.position;
  const e = pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
  // where a point of the map is on the screen; false if it is not, or too far away
  const see = (p) => {
    const dx = p.wx - c.x, dy = p.wy - c.y, dz = p.wz - c.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (p.maxDist && dist > p.maxDist && !isSel(p)) return false;
    const w = e[3] * p.wx + e[7] * p.wy + e[11] * p.wz + e[15];
    if (w <= 0) return false;
    const nx = (e[0] * p.wx + e[4] * p.wy + e[8] * p.wz + e[12]) / w;
    const ny = (e[1] * p.wx + e[5] * p.wy + e[9] * p.wz + e[13]) / w;
    if (nx < -1.05 || nx > 1.05 || ny < -1.05 || ny > 1.05) return false;
    p.sx = (nx + 1) / 2 * W; p.sy = (1 - ny) / 2 * Hh; p.dist = dist; p.seen = poiRun;
    return true;
  };
  for (const p of pois) { p.stays = p.shown && !fresh; if (fresh && p.spots) [p.wx, p.wy, p.wz] = p.spots[p.spot = 0]; }
  fresh = false;
  const cands = [];
  for (const p of pois) if (!(p.off || (p.l && !on[p.l])) && (p.spots || see(p))) cands.push(p); else hidePoi(p);
  cands.sort((a, b) => isSel(b) - isSel(a) || weight(b) - weight(a));
  const twins = new Map();                 // where a sign that may stand several times stands already
  const grid = new Map(), held = new Map();
  for (const b of uiRects) gridAdd(b, grid);
  const inside = (b) => b[0] >= 2 && b[2] <= W - 2 && gridFree(b, grid);
  const near = (p) => p.always || isSel(p) || p.dist < (p.kind === 'marker' ? p.nameDist : 1600) * (p.named ? 1.08 : 1);
  const plain = (p) => {                   // its box without a name
    let w, h;
    if (p.kind === 'label') { w = p.wide ??= textWidth(p.f.n, p.f.s === 1 || p.l === 'lake' ? 600 : 700, p.size, p.l === 'lake') * 1.02 + 6; h = p.size * 1.35; } else if (p.kind === 'marker') { w = p.w; h = p.h; } else w = h = (SMALL.has(p.l) ? 18 : 26) + 4;
    return [p.sx - w / 2, p.sy - h / 2, p.sx + w / 2, p.sy + h / 2];
  };
  // the signs that are there already: a new name must not push one away
  for (const p of cands) if (p.stays && see(p)) gridAdd(plain(p), held);
  const roomFor = (b) => inside(b) && gridFree(b, held);
  // the box it gets where it is now, or null: a name that is there already is part of it
  const boxHere = (p) => {
    if (p.same && !isSel(p) && twins.get(p.same)?.some(([x, y]) => Math.hypot(x - p.sx, y - p.sy) < p.apart)) return null;
    let box = plain(p);
    // one that is there may lie 3 px over another before it goes
    const slack = p.stays ? 3 : 0, free = (b) => gridFree([b[0] + slack, b[1] + slack, b[2] - slack, b[3] - slack], grid);
    p.withName = false;
    const more = nameRoom(p);
    if (more && (p.always || (p.stays && p.named && near(p)))) {
      const all = p.flip ? [box[0] - more, box[1], box[2], box[3]] : [box[0], box[1], box[2] + more, box[3]];
      if (p.always || (all[0] >= 2 && all[2] <= W - 2 && free(all))) { box = all; p.withName = true; }
    }
    return isSel(p) || (free(box) && !occluded(p, p.dist)) ? box : null;
  };
  // a name goes to the right of its sign, or to its left
  const addName = (p) => {
    const more = nameRoom(p);
    if (p.withName || !more || !near(p)) return;
    const b = p.box, right = [b[2], b[1], b[2] + more, b[3]], left = [b[0] - more, b[1], b[0], b[3]];
    const flip = p.kind === 'marker' && !roomFor(right) && roomFor(left), part = flip ? left : right;
    if (!isSel(p) && !roomFor(part)) return;
    gridAdd(part, grid);
    p.box = flip ? [left[0], b[1], b[2], b[3]] : [b[0], b[1], right[2], b[3]];
    p.withName = true;
    if (p.kind === 'marker' && flip !== !!p.flip) { p.flip = flip; p.el.classList.toggle('flip', flip); }
  };
  const placed = [];
  for (const p of cands) {
    let box = null;
    if (!p.spots) box = boxHere(p);
    else {
      // a slope's sign may stand elsewhere on its slope; where it stands comes first, so that it does not wander
      let k = p.spot;
      for (let j = 0; j < p.spots.length && !box; j++) {
        k = j === 0 ? p.spot : j <= p.spot ? j - 1 : j;
        [p.wx, p.wy, p.wz] = p.spots[k];
        if (see(p)) box = boxHere(p);
      }
      if (box) p.spot = k; else [p.wx, p.wy, p.wz] = p.spots[p.spot];
    }
    if (!box) { hidePoi(p); continue; }
    if (p.same) { const w = twins.get(p.same); if (w) w.push([p.sx, p.sy]); else twins.set(p.same, [[p.sx, p.sy]]); }
    gridAdd(box, grid);
    p.box = box;
    placed.push(p);
    if (p.nameFirst) addName(p);           // the big lifts: a name rather than one more number
  }
  for (const p of placed) addName(p);      // the others where there is room left
  for (const p of placed) {
    if (!p.shown) { p.el.style.display = p.show || 'block'; p.shown = true; }
    if (p.withName !== p.named) { if (p.label) p.label.style.display = p.withName ? 'block' : 'none'; else if (p.nameW != null) p.el.classList.toggle('named', p.withName); p.named = p.withName; }
    const tx = p.sx.toFixed(1), ty = p.sy.toFixed(1);
    if (tx !== p.tx || ty !== p.ty) {
      p.tx = tx; p.ty = ty;
      p.el.style.transform = p.kind !== 'point' && !p.corner ? `translate(${tx}px, ${ty}px) translate(-50%, -50%)` : `translate(${tx}px, ${ty}px)`;
    }
  }
  stats.pois = placed.length;
  stats.poiMs = +(performance.now() - t0).toFixed(2);
}

// ------------------------------------------------------------------ picking
const raycaster = new THREE.Raycaster();
function groundAt(sx, sy) {
  raycaster.setFromCamera(new THREE.Vector2(sx / innerWidth * 2 - 1, -(sy / innerHeight) * 2 + 1), camera);
  const o = raycaster.ray.origin, d = raycaster.ray.direction;
  let t = 0, prev = 0;
  const above = (s) => o.y + d.y * s - H(o.x + d.x * s, -(o.z + d.z * s));
  if (above(0) < 0) return null;
  while (t < 160000) {
    prev = t;
    t += Math.max(4, t * 0.01);
    if (above(t) < 0) {
      let a = prev, b = t;
      for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (above(m) < 0) b = m; else a = m; }
      const s = (a + b) / 2;
      return { t: s, x: o.x + d.x * s, y: -(o.z + d.z * s), h: o.y + d.y * s };
    }
  }
  return null;
}
// the icon or name under the pointer: the one whose box holds the point, nearest its centre
function pickPoi(sx, sy, pad) {
  let best = null, bestD = Infinity;
  for (const p of pois) {
    if (!p.shown || !p.box) continue;
    const b = p.box;
    if (sx < b[0] - pad || sx > b[2] + pad || sy < b[1] - pad || sy > b[3] + pad) continue;
    const d = Math.hypot(sx - p.sx, sy - p.sy);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}
const pvm = new THREE.Matrix4();
function pickLine(sx, sy, maxPx, each = null) {      // each(fi, px): every line within maxPx
  pvm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const e = pvm.elements, W = innerWidth, Hh = innerHeight;
  const ground = groundAt(sx, sy);
  const limit = ground ? ground.t + 40 : Infinity;
  const c = camera.position;
  let best = -1, bestD = maxPx;
  for (const [id, L] of Object.entries(lineLayers)) {
    if (!on[id]) continue;
    const P = L.pos;
    for (let s = 0, o = 0; s < L.feat.length; s++, o += 6) {
      if (lineHidden[L.feat[s]]) continue;
      const w1 = e[3] * P[o] + e[7] * P[o + 1] + e[11] * P[o + 2] + e[15];
      const w2 = e[3] * P[o + 3] + e[7] * P[o + 4] + e[11] * P[o + 5] + e[15];
      if (w1 <= 0 || w2 <= 0) continue;
      const x1 = ((e[0] * P[o] + e[4] * P[o + 1] + e[8] * P[o + 2] + e[12]) / w1 + 1) * 0.5 * W;
      const y1 = (1 - (e[1] * P[o] + e[5] * P[o + 1] + e[9] * P[o + 2] + e[13]) / w1) * 0.5 * Hh;
      const x2 = ((e[0] * P[o + 3] + e[4] * P[o + 4] + e[8] * P[o + 5] + e[12]) / w2 + 1) * 0.5 * W;
      const y2 = (1 - (e[1] * P[o + 3] + e[5] * P[o + 4] + e[9] * P[o + 5] + e[13]) / w2) * 0.5 * Hh;
      const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
      const t = L2 > 0 ? clamp(((sx - x1) * dx + (sy - y1) * dy) / L2, 0, 1) : 0;
      const d = Math.hypot(sx - x1 - t * dx, sy - y1 - t * dy);
      if (d < (each ? maxPx : bestD)) {
        const wx = P[o] + t * (P[o + 3] - P[o]), wy = P[o + 1] + t * (P[o + 4] - P[o + 1]), wz = P[o + 2] + t * (P[o + 5] - P[o + 2]);
        if (Math.hypot(wx - c.x, wy - c.y, wz - c.z) <= limit) { each?.(L.feat[s], d); if (d < bestD) { bestD = d; best = L.feat[s]; } }
      }
    }
  }
  return best;
}

// ------------------------------------------------------------------ info card and selection
const cardHooks = [], tipHooks = [], frameHooks = [];   // live.js adds to the card, the tooltip and each frame
const fmtH = (v) => `${num(v)}\u00a0m`;
let halo = null;
const haloMat = lineMaterial('#ffd34d', 10, null);
const LIFT_ICON = { lift_cable_car: 'cable_car', lift_gondola: 'gondola', lift_chair: 'chair_lift', lift_drag: 't-bar', lift_carpet: 'magic_carpet', lift_funicular: 'funicular' };
// a feature's sign, else its layer's picture; and the layer's picture, as the legend shows it
const picture = (fi, size) => signFor(features[fi], size) || swatch(features[fi].l, size);
function swatch(id, size = 20) {
  const def = LAYERS[id];
  if (id in LIFT_ICON) return iconSvg(`l-${LIFT_ICON[id]}`, def.color, Math.max(size, 24));
  if (def.kind === 'point') return iconSvg(def.icon, def.color, size);
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', 30); svg.setAttribute('height', 14); svg.setAttribute('viewBox', '0 0 30 14');
  svg.setAttribute('aria-hidden', 'true');
  if (def.kind === 'label') {
    const t = document.createElementNS(ns, 'text');
    t.setAttribute('x', 15); t.setAttribute('y', 12); t.setAttribute('text-anchor', 'middle');
    t.setAttribute('font-size', 12); t.setAttribute('font-weight', 700); t.setAttribute('fill', def.color);
    if (id === 'lake') t.setAttribute('font-style', 'italic');
    t.textContent = 'Aa';
    svg.appendChild(t);
    return svg;
  }
  const mk = (color, w, dash) => {
    const l = document.createElementNS(ns, 'line');
    l.setAttribute('x1', 2); l.setAttribute('y1', 7); l.setAttribute('x2', 28); l.setAttribute('y2', 7);
    l.setAttribute('stroke', color); l.setAttribute('stroke-width', w);
    if (dash) l.setAttribute('stroke-dasharray', dash.join(' '));
    svg.appendChild(l);
  };
  // as on the map: the light edge has a grey one here, or it would not show on a white panel
  if (def.outline) { mk(def.outline === WHITE ? '#8B98A3' : def.outline, def.width + 3.6); if (def.outline === WHITE) mk(WHITE, def.width + 2); }
  mk(def.color, def.width + (def.inner ? 0.6 : 0), def.dash);
  if (def.inner) mk(def.inner, def.width * 0.45, [4, 4]);
  if (def.arrows) {
    const c = document.createElementNS(ns, 'path');
    c.setAttribute('d', 'M13.6 5.3L16.2 7l-2.6 1.7'); c.setAttribute('fill', 'none'); c.setAttribute('stroke-width', 1.3);
    c.setAttribute('stroke', def.outline === WHITE ? WHITE : DARK);
    svg.appendChild(c);
  }
  return svg;
}
let pointShown = null;                  // the point card's place, to redraw it in another language
function select(fi) {
  selected = fi;
  if (tapped && tapped.fi !== fi) tapped = null;
  pointShown = null;
  if (halo) { scene.remove(halo); halo.geometry.dispose(); halo = null; }
  for (const p of pois) p.el.classList.toggle('sel', p.fi === fi);
  if (fi < 0) { $('card').hidden = true; dirty = true; return; }
  const f = features[fi];
  const def = LAYERS[f.l];
  if (f._parts) {
    const pos = [];
    for (const p of f._parts) for (let k = 0; k + 5 < p.length; k += 3) pos.push(p[k], p[k + 2], -p[k + 1], p[k + 3], p[k + 5], -p[k + 4]);
    const g = new LineSegmentsGeometry();
    g.setPositions(pos);
    haloMat.userData.grow = def.grow ? { grow: def.grow, part: 'halo' } : null;
    haloMat.linewidth = def.width + 7;
    sizeLines();
    halo = new LineSegments2(g, haloMat);
    halo.renderOrder = 5;
    halo.frustumCulled = false;
    scene.add(halo);
  }
  $('cardSwatch').replaceChildren(picture(fi, 26));
  $('cardKind').textContent = layerLabel(f.l);
  $('cardTitle').textContent = nameOf(f);
  const rows = [];
  for (const row of f.i || []) {
    const [k, v] = rowText(row);
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    rows.push(dt, dd);
  }
  if (f.p && !(f.i || []).some(([k]) => k === 'Height')) {
    const dt = document.createElement('dt'); dt.textContent = term('Height');
    const dd = document.createElement('dd'); dd.textContent = fmtH(f.p[2]);
    rows.push(dt, dd);
  }
  $('cardRows').replaceChildren(...rows);
  for (const h of cardHooks) h(fi);
  const link = $('cardLink');
  if (f.w && /^https?:\/\//.test(f.w)) { link.href = f.w; link.hidden = false; } else { link.hidden = true; link.removeAttribute('href'); }
  $('cardZoom').hidden = false;
  $('cardAlso').hidden = true;
  $('card').hidden = false;
  $('card').scrollTop = 0;
  dirty = true;
  if (phone()) requestAnimationFrame(reveal);
  saveState();
}
function showPointCard(g) {
  select(-1);
  for (const h of cardHooks) h(-1);
  pointShown = g;
  $('cardSwatch').replaceChildren();
  $('cardKind').textContent = t('card.point');
  $('cardTitle').textContent = fmtH(g.h);
  const E = Math.round(g.x + F.origin[0]), N = Math.round(g.y + F.origin[1]);
  const rows = [[term('Height'), fmtH(g.h)], [t('card.lv95'), `${num(E)} / ${num(N)}`]];
  $('cardRows').replaceChildren(...rows.flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
  $('cardLink').hidden = true;
  $('cardZoom').hidden = true;
  $('cardAlso').hidden = true;
  $('card').hidden = false;
}
$('cardClose').addEventListener('click', () => select(-1));
$('cardZoom').addEventListener('click', () => { if (selected >= 0) zoomTo(selected); });

// ------------------------------------------------------------------ camera moves
const spherical = new THREE.Spherical();
let anim = null;
function view() {
  const off = camera.position.clone().sub(controls.target);
  spherical.setFromVector3(off);
  return { x: controls.target.x, y: -controls.target.z, d: spherical.radius, pol: spherical.phi, az: spherical.theta };
}
function flyTo(to, ms = 1400) {
  const from = view();
  let daz = (to.az ?? from.az) - from.az;
  daz = Math.atan2(Math.sin(daz), Math.cos(daz));
  const end = { x: to.x ?? from.x, y: to.y ?? from.y, d: to.d ?? from.d, pol: to.pol ?? from.pol, az: from.az + daz };
  anim = { from, end, t0: performance.now(), ms: reduceMotion ? 1 : ms };
}
function applyView(s) {
  controls.target.set(s.x, H(s.x, s.y), -s.y);
  spherical.set(s.d, s.pol, s.az);
  camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(spherical));
  camera.lookAt(controls.target);
}
function stepAnim(now) {
  const k = clamp((now - anim.t0) / anim.ms, 0, 1);
  const e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
  const a = anim.from, b = anim.end;
  const lg = Math.exp(Math.log(a.d) + (Math.log(b.d) - Math.log(a.d)) * e);
  applyView({ x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, d: lg, pol: a.pol + (b.pol - a.pol) * e, az: a.az + (b.az - a.az) * e });
  if (k >= 1) anim = null;
  return true;
}
// on a phone the card covers the lower half: what it is about moves into the part that stays free
function reveal() {
  if (!phone() || covered() || selected < 0) return;
  const f = features[selected], bb = featBox.get(selected), at = tapped ? [tapped.x, tapped.y, tapped.h] : f.p || [(bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2, (bb[2] + bb[5]) / 2];
  const [x0, y0, x1, y1] = freeRect(1);
  v3.set(at[0], at[2], -at[1]).project(camera);
  const sx = (v3.x + 1) / 2 * innerWidth, sy = (1 - v3.y) / 2 * innerHeight;
  if (v3.z < 1 && sx > x0 - 20 && sx < x1 + 20 && sy > y0 - 20 && sy < y1 + 10) return;
  flyTo({ ...viewFor([at], { min: view().d, pol: view().pol }), d: view().d }, 450);
}
// As on a painted panorama one looks up the slope: the lift runs up the picture, the piste comes down towards one
function facing(f) {
  if (!f._parts || !(isSlope(f.l) || f.l.startsWith('lift_'))) return undefined;
  const p = f._parts[0], n = p.length, [a, b] = p[2] >= p[n - 1] ? [0, n - 3] : [n - 3, 0], dx = p[b] - p[a], dy = p[b + 1] - p[a + 1];
  return p[a + 2] - p[b + 2] > 15 && Math.hypot(dx, dy) > 60 ? Math.atan2(dx, -dy) : undefined;
}
function zoomTo(fi) {
  const f = features[fi], az = facing(f);
  if (phone()) {                           // into the part above the card, once it is open
    const pts = f.p ? [f.p] : f._parts.flatMap((p) => { const out = []; for (let k = 0; k < p.length; k += 3) out.push([p[k], p[k + 1], p[k + 2]]); return out; });
    requestAnimationFrame(() => requestAnimationFrame(() => flyTo(viewFor(pts, { min: f.p ? (LAYERS[f.l].kind === 'label' ? 5000 : 1500) : 900, az: az ?? view().az }))));
    return;
  }
  if (f.p) {
    const d = LAYERS[f.l].kind === 'label' ? 5000 : 1500;
    flyTo({ x: f.p[0], y: f.p[1], d, pol: Math.min(view().pol, 60 * DEG) });
  } else {
    const bb = featBox.get(fi);
    const ext = Math.max(bb[3] - bb[0], bb[4] - bb[1], 300);
    flyTo({ x: (bb[0] + bb[3]) / 2, y: (bb[1] + bb[4]) / 2, d: clamp(ext * 1.7, 700, 30000), pol: Math.min(view().pol, 55 * DEG), ...(az != null && { az }) });
  }
}
// the panel on the left of a wide screen: the legend, or the route planner in its place
const leftEdge = () => (!phone() ? Math.max($('panel').getBoundingClientRect().right, $('route').getBoundingClientRect().right) : 0);
function freeRect(flags = 1) {
  // with room for the flags at the start and the goal, 54 px wide, above the point
  const seen = (sel) => [...document.querySelectorAll(sel)].map((el) => el.getBoundingClientRect()).filter((r) => r.width);
  if (phone()) {                           // between what lies at the top and at the bottom, or beside it
    let [x0, y0, x1, y1] = [0, 0, innerWidth, innerHeight];
    for (const r of seen('#bar, #route, #card, #tools, #strip, #osBar')) {
      if (r.width > innerWidth * 0.8) { if (r.top + r.bottom < innerHeight * 0.6) y0 = Math.max(y0, r.bottom); else y1 = Math.min(y1, r.top); } else if (r.height > innerHeight * 0.8 || (r.width > innerWidth * 0.4 && r.height > innerHeight * 0.4 && innerWidth > innerHeight)) { if (r.left < 20) x0 = Math.max(x0, r.right); else x1 = Math.min(x1, r.left); }
    }
    if (!(y1 - y0 > 90 && x1 - x0 > 90)) [x0, y0, x1, y1] = [0, 0, innerWidth, innerHeight / 2];
    return [x0 + 40 * flags, y0 + 46 * flags, x1 - 40 * flags, y1 - 18 * flags];
  }
  const top = seen('#top > *');
  return [leftEdge() + 44, Math.max(0, ...top.map((r) => r.bottom)) + 34, innerWidth - 100, innerHeight - $('attrib').getBoundingClientRect().height - 24];
}
// The view that shows all these points ([x, y, h]) in the free part of the screen, from the side one looks from now.
const fitCam = new THREE.PerspectiveCamera();
function viewFor(pts, { pol = Math.min(view().pol, 48 * DEG), az = view().az, min = 700 } = {}) {
  const [x0, y0, x1, y1] = freeRect(), w = Math.max(60, x1 - x0), h = Math.max(60, y1 - y0);
  const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
  let x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
  let d = clamp(2 * Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), min, 40000);
  fitCam.copy(camera, false);
  // step by step, and the best of them: the ground under the point one looks at goes up and down, so it can swing
  let best = null;
  for (let k = 0; k < 60; k++) {
    const at = new THREE.Vector3(x, H(x, y), -y);
    fitCam.position.copy(at).add(new THREE.Vector3().setFromSpherical(new THREE.Spherical(d, pol, az)));
    fitCam.lookAt(at);
    fitCam.updateMatrixWorld();
    let a = Infinity, b = Infinity, c = -Infinity, e = -Infinity, behind = false;
    for (const q of pts) {
      const v = v3.set(q[0], q[2], -q[1]).applyMatrix4(fitCam.matrixWorldInverse);
      if (v.z > -1) { behind = true; break; }
      v.applyMatrix4(fitCam.projectionMatrix);
      const sx = (v.x + 1) / 2 * innerWidth, sy = (1 - v.y) / 2 * innerHeight;
      a = Math.min(a, sx); c = Math.max(c, sx); b = Math.min(b, sy); e = Math.max(e, sy);
    }
    if (behind) { d *= 1.6; continue; }
    const fit = Math.max((c - a) / w, (e - b) / h), over = Math.max(0, x0 - a, c - x1, y0 - b, e - y1), score = over * 100 + d / 100, soft = k < 8 ? 1 : 0.45;
    if (!best || score < best.score) best = { score, x, y, d };
    if (k > 15 && over < 1 && (fit > 0.9 || d <= min)) break;
    const mpp = 2 * d * Math.tan(camera.fov * DEG / 2) / innerHeight;
    const right = ((a + c) / 2 - (x0 + x1) / 2) * mpp * soft, back = ((b + e) / 2 - (y0 + y1) / 2) * mpp * soft / Math.max(0.35, Math.cos(pol));
    x += Math.cos(az) * right + Math.sin(az) * back;
    y += Math.sin(az) * right - Math.cos(az) * back;
    d = clamp(d * clamp(fit, 0.55, 1.8) ** soft, min, 45000);
  }
  if (best) ({ x, y, d } = best);
  return { x: clamp(x, B.x0, B.x1), y: clamp(y, B.y0, B.y1), d, pol, az };
}
function home() {
  const free = innerWidth - leftEdge();
  const half = Math.atan(Math.tan(camera.fov * DEG / 2) * free / innerHeight);     // half the horizontal view angle
  return { x: 0, y: -300, d: clamp(6800 / Math.tan(half), 21000, 40000), pol: 52 * DEG, az: -12 * DEG };
}

// ------------------------------------------------------------------ legend
// The views: what a skier needs (what the map starts with), a day on foot or on a sledge, the way here, everything
const VIEWS = [...(F.views || []), { id: 'all', layers: Object.keys(LAYERS) }];
const usable = (id) => LAYERS[id].count > 0;
const viewNow = () => VIEWS.find((v) => Object.keys(LAYERS).every((id) => !usable(id) || on[id] === v.layers.includes(id)))?.id || null;
function setView(name) {
  const v = VIEWS.find((x) => x.id === name);
  if (!v) return;
  for (const id in LAYERS) setLayer(id, v.layers.includes(id));
  syncLegend(); saveState();
}
const VIEW_ICON = { ski: ['ski_school', '#1160C4'], winter: ['sled', '#9C5221'], travel: ['bus', '#A87E00'], all: ['layers', '#4B5B6B'] };
function buildViews() {
  $('views').replaceChildren(...VIEWS.map((v) => {
    const b = make('button'), text = make('span');
    b.type = 'button'; b.dataset.view = v.id;
    b.append(iconSvg(...VIEW_ICON[v.id], 26), text);
    relabel(() => { text.textContent = t(`view.${v.id}`); });
    b.addEventListener('click', () => setView(v.id));
    return b;
  }));
  // the slopes' colours: as on the signs, or by steepness; and whether their form tells them apart as well
  const box = make('fieldset', 'seg'), legend = make('legend'), key = make('ol', 'steep-key'), row = make('label', 'row live-row'), c = make('input'), lb = make('span', 'lab'), l1 = make('span'), l2 = make('small');
  box.id = 'lookSeg';
  box.append(legend);
  for (const k of ['sign', 'steep']) {
    const l = make('label'), i = make('input'), s = make('span');
    i.type = 'radio'; i.name = 'look'; i.value = k; i.checked = (k === 'steep') === look.steep;
    i.addEventListener('change', () => { setLook({ steep: k === 'steep' }); syncLook(); saveState(); });
    relabel(() => { s.textContent = t(`look.${k}`); });
    l.append(i, s); box.append(l);
  }
  c.type = 'checkbox'; c.id = 'lookShapes';
  c.addEventListener('change', () => { setLook({ shapes: c.checked }); syncLook(); saveState(); });
  lb.append(l1, l2); row.append(c, lb);
  relabel(() => {
    legend.textContent = t('look.title'); l1.textContent = t('look.shapes'); l2.textContent = t('look.shapesNote');
    for (const ol of [key, $('steepKey')]) ol.replaceChildren(...STEEP.map((s, k) => {
      const li = make('li', '', k === 0 ? t('look.flat') : t(k < STEEP.length - 1 ? 'look.upTo' : 'look.over', { n: num((k < STEEP.length - 1 ? s : STEEP[k - 1]).to * 100) }));
      li.style.setProperty('--c', s.color);
      return li;
    }));
  });
  $('lookBox').append(box, key, row);
}
function syncLook() {
  for (const i of document.getElementsByName('look')) i.checked = (i.value === 'steep') === look.steep;
  $('lookShapes').checked = look.shapes;
  for (const el of document.querySelectorAll('.steep-key')) el.hidden = !look.steep;
  for (const id in LAYERS) if (isSlope(id)) $(`l-${id}`)?.closest('.row').querySelector('.sw').replaceChildren(swatch(id));
}
function syncLegend() {
  const v = viewNow();
  for (const b of $('views').children) b.setAttribute('aria-pressed', String(b.dataset.view === v));
  for (const g of F.groups) {
    const ids = g.layers.filter((id) => LAYERS[id].count > 0);
    const k = ids.filter((id) => on[id]).length;
    const cb = $(`g-${g.id}`);
    cb.checked = k === ids.length; cb.indeterminate = k > 0 && k < ids.length;
    for (const id of ids) {
      $(`l-${id}`).checked = on[id];
      $(`l-${id}`).closest('.row').classList.toggle('off', !on[id]);
    }
  }
}
function setLayer(id, value) {
  if (on[id] !== value) fresh = true;
  on[id] = value;
  for (const o of lineLayers[id]?.objs || []) o.visible = value && o.userData.n > 0;
  if (!value && selected >= 0 && features[selected].l === id) select(-1);
  dirty = true;
}
function buildLegend() {
  buildViews();
  const box = $('legend');
  for (const g of F.groups) {
    const grp = document.createElement('div');
    grp.className = 'grp';
    const head = document.createElement('div');
    head.className = 'grp-head';
    const lab = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.id = `g-${g.id}`;
    cb.addEventListener('change', () => {
      // whatever of the group shows goes away; if nothing shows, all of it comes
      const any = g.layers.some((id) => usable(id) && on[id]);
      for (const id of g.layers) if (usable(id)) setLayer(id, !any);
      syncLegend(); saveState();
    });
    const gl = document.createTextNode('');
    lab.append(cb, gl);
    const tg = document.createElement('button');
    tg.type = 'button'; tg.className = 'grp-toggle'; tg.textContent = '▾';
    relabel(() => { gl.textContent = groupLabel(g); tg.setAttribute('aria-label', t('layers.toggle', { group: groupLabel(g) })); });
    tg.setAttribute('aria-expanded', 'true');
    tg.addEventListener('click', () => {
      grp.classList.toggle('closed');
      tg.setAttribute('aria-expanded', String(!grp.classList.contains('closed')));
    });
    head.append(lab, tg);
    const rows = document.createElement('div');
    rows.className = 'rows';
    for (const id of g.layers) {
      const def = LAYERS[id];
      if (!def.count) continue;
      const row = document.createElement('label');
      row.className = 'row';
      const c = document.createElement('input');
      c.type = 'checkbox'; c.id = `l-${id}`;
      c.addEventListener('change', () => { setLayer(id, c.checked); syncLegend(); saveState(); });
      const sw = document.createElement('span'); sw.className = 'sw'; sw.appendChild(swatch(id));
      const lb = document.createElement('span'); lb.className = 'lab';
      relabel(() => { lb.textContent = layerLabel(id); });
      const cn = document.createElement('span'); cn.className = 'cnt';
      relabel(() => { cn.textContent = def.km ? nb(`${num(def.km, def.km < 10 ? 1 : 0)} km`) : num(def.count); });     // kilometres say more than pieces
      row.append(c, sw, lb, cn);
      rows.appendChild(row);
    }
    grp.append(head, rows);
    box.appendChild(grp);
  }
  $('allOff').addEventListener('click', () => { for (const id in LAYERS) setLayer(id, false); syncLegend(); saveState(); });
  const btn = $('layersBtn');
  for (const b of [btn, $('layersBig')]) b.addEventListener('click', () => {
    const open = $('panel').classList.toggle('open');
    btn.setAttribute('aria-expanded', String(open));
  });
  $('panelClose').addEventListener('click', () => { $('panel').classList.remove('open'); btn.setAttribute('aria-expanded', 'false'); });
}

// ------------------------------------------------------------------ search
const norm = (s) => (s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const otherNames = (f) => (f.i || []).filter(([k]) => k === 'Other names').map(([, v]) => v).join(' ');
let index = [];
relabel(() => {
  index = features.map((f, i) => ({ i, key: norm(`${f.n || ''} ${nameText(f)} ${f.t || ''} ${otherNames(f)}`) })).filter((x) => x.key.trim());
});
let results = [], cursor = -1;
// the features whose name matches, best first; test: only these; rank: a bonus for some
function find(text, { max = 10, test = null, rank = null } = {}) {
  const q = norm(text.trim()), seen = new Set();
  if (q.length < 2) return [];
  return index.filter((x) => x.key.includes(q) && (!test || test(features[x.i], x.i)))
    .map((x) => ({ ...x, s: (x.key.startsWith(q) ? 2 : x.key.includes(` ${q}`) ? 1 : 0) * 1e4 + (LAYERS[features[x.i].l].rank || 30) * 10 - x.key.length / 10 + (rank ? rank(features[x.i]) : 0) }))
    .sort((a, b) => b.s - a.s)
    .filter((x) => { const k = `${features[x.i].n}|${features[x.i].l}`; if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, max);
}
function runSearch() {
  const list = $('results');
  if (norm($('q').value.trim()).length < 2) { list.hidden = true; results = []; return; }
  results = find($('q').value);
  cursor = results.length ? 0 : -1;
  list.replaceChildren(...results.map((r, k) => {
    const f = features[r.i];
    const li = document.createElement('li');
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(k === cursor));
    const nm = document.createElement('span'); nm.className = 'r-name'; nm.textContent = nameOf(f);
    const kd = document.createElement('span'); kd.className = 'r-kind'; kd.textContent = layerLabel(f.l);
    const sw = document.createElement('span'); sw.className = 'sw'; sw.appendChild(picture(r.i, 24));
    li.append(sw, nm, kd);
    li.addEventListener('click', () => pickResult(k));
    return li;
  }));
  if (!results.length) {
    const li = document.createElement('li'); li.textContent = t('search.none'); list.replaceChildren(li);
  }
  list.hidden = false;
}
function pickResult(k) {
  const r = results[k];
  if (!r) return;
  const f = features[r.i];
  if (!on[f.l]) { setLayer(f.l, true); syncLegend(); }
  select(r.i);
  zoomTo(r.i);
  $('results').hidden = true;
  $('q').blur();
}
$('q').addEventListener('input', runSearch);
$('q').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!results.length) return;
    cursor = (cursor + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length;
    [...$('results').children].forEach((li, k) => li.setAttribute('aria-selected', String(k === cursor)));
  } else if (e.key === 'Enter') { pickResult(Math.max(cursor, 0)); }
  else if (e.key === 'Escape') { $('q').value = ''; $('results').hidden = true; }
  e.stopPropagation();
});
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.search')) $('results').hidden = true; });

// ------------------------------------------------------------------ tooltip
const tip = $('tip');
function hideTip() { tip.hidden = true; }

// ------------------------------------------------------------------ pointer on the map
const canvas = renderer.domElement;
const SLIP = coarse ? 22 : 6, QUICK = 400;     // px and ms: a finger that slips a little still taps
let down = null, hoverT = 0, touches = 0, multi = false;
const tapHooks = [];                    // a hook that returns true has used the tap
let tapped = null;                      // the last tap on a line: {fi, x, y, h}, the exact spot on the slope
canvas.addEventListener('pointerdown', (e) => {
  touches++;
  if (touches > 1) multi = true;          // a pinch or a two-finger turn is not a tap
  down = { x: e.clientX, y: e.clientY, at: performance.now() };
  hideTip();
});
const pointerEnd = () => { touches = Math.max(0, touches - 1); if (!touches) { multi = false; } };
canvas.addEventListener('pointercancel', () => { pointerEnd(); down = null; });
canvas.addEventListener('pointerup', (e) => {
  const wasMulti = multi;
  pointerEnd();
  if (!down || wasMulti) { down = null; return; }
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), long = performance.now() - down.at;
  down = null;
  if (moved > (long < QUICK ? SLIP : 6)) return;
  tapAt(e.clientX, e.clientY);
});
// what lies within REACH of a tap on a phone, nearest first: icons, names and lines, each once
const REACH = 30;                       // px: 5 mm
function around(sx, sy) {
  const near = new Map(), put = (fi, d) => { if (fi >= 0 && d <= REACH && !(near.get(fi) <= d)) near.set(fi, d); };
  for (const p of pois) {                  // also those that gave way to another icon: they are what one can't hit
    if (p.shown && p.box) put(p.fi, Math.hypot(Math.max(p.box[0] - sx, 0, sx - p.box[2]), Math.max(p.box[1] - sy, 0, sy - p.box[3])));
    else if (p.kind === 'point' && !p.off && on[p.l] && p.seen === poiRun) put(p.fi, Math.hypot(p.sx - sx, p.sy - sy));
  }
  pickLine(sx, sy, REACH, put);
  const seen = new Set();
  return [...near].sort((a, b) => a[1] - b[1]).map(([fi]) => fi).filter((fi) => { const k = alsoText(fi); if (seen.has(k)) return false; seen.add(k); return true; });
}
const alsoText = (fi) => { const f = features[fi], nr = (f.i || []).find(([k]) => k === 'Number'); return nr ? `${nr[1]} ${layerLabel(f.l)}` : nameOf(f); };
function showAlso(list) {
  const box = $('cardAlso');
  box.hidden = !list.length;
  box.replaceChildren(...(list.length ? [make('p', '', t('card.also'))] : []), ...list.map((fi) => {
    const f = features[fi], b = make('button');
    b.type = 'button';
    b.append(picture(fi, 28), make('span', '', alsoText(fi)));
    b.addEventListener('click', () => { select(fi); showAlso(list.filter((x) => x !== fi)); $('card').scrollTop = 0; });
    return b;
  }));
}
function tapAt(sx, sy) {
  const poi = pickPoi(sx, sy, phone() ? 14 : coarse ? 6 : 1), fi = poi ? poi.fi : pickLine(sx, sy, phone() ? REACH : coarse ? 16 : 9);
  const g = groundAt(sx, sy);
  tapped = null;
  for (const h of tapHooks) if (h({ fi, poi: !!poi, ground: g })) return;
  const more = phone() ? around(sx, sy).filter((x) => x !== fi && features[x].id !== (features[fi]?.id ?? -1) && (fi < 0 || alsoText(x) !== alsoText(fi))).slice(0, 4) : [];
  if (poi) { if (fi >= 0) select(fi); else if (poi.onClick) poi.onClick(); showAlso(more); return; }
  if (fi >= 0) { tapped = g && { fi, x: g.x, y: g.y, h: g.h }; select(fi); showAlso(more); return; }
  if (g) showPointCard(g); else select(-1);
}
canvas.addEventListener('pointermove', (e) => {
  if (down || coarse || anim) return;
  const now = performance.now();
  if (now - hoverT < 70) return;
  hoverT = now;
  const poi = pickPoi(e.clientX, e.clientY, 1);
  const fi = poi ? poi.fi : pickLine(e.clientX, e.clientY, 8);
  if (fi >= 0 || poi?.tip) {
    const f = features[fi];
    tip.textContent = fi < 0 ? poi.tip : poi?.tip ? `${nameOf(f)} · ${poi.tip}` : `${nameOf(f)} · ${poi ? term(f.k) : layerLabel(f.l)}`;
    for (const h of tipHooks) tip.textContent += h(fi);
    tip.style.left = `${Math.min(e.clientX + 14, innerWidth - 220)}px`;
    tip.style.top = `${e.clientY + 12}px`;
    tip.hidden = false;
    canvas.style.cursor = 'pointer';
  } else { hideTip(); canvas.style.cursor = ''; }
});
canvas.addEventListener('pointerleave', hideTip);

// ------------------------------------------------------------------ tool buttons
$('zoomIn').addEventListener('click', () => flyTo({ d: Math.max(controls.minDistance, view().d / 1.8) }, 500));
$('zoomOut').addEventListener('click', () => flyTo({ d: Math.min(controls.maxDistance, view().d * 1.8) }, 500));
$('north').addEventListener('click', () => flyTo({ az: 0 }, 800));
$('tilt').addEventListener('click', () => flyTo({ pol: view().pol > 10 * DEG ? 0.001 : 55 * DEG }, 900));
$('home').addEventListener('click', () => flyTo(home(), 1500));
// + and − zoom while the map has the focus (the arrow keys move it: MapControls)
$('map').addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '+' || e.key === '=') { $('zoomIn').click(); e.preventDefault(); }
  else if (e.key === '-' || e.key === '−' || e.key === '_') { $('zoomOut').click(); e.preventDefault(); }
});

// ------------------------------------------------------------------ the language
// The button names the other language, in that language. The address keeps it (?lang=de), not the device.
function langButton() {
  const other = lang() === 'en' ? 'de' : 'en';
  $('langBtn').lang = other;
  $('langBtn').hidden = !LANGS[other];
}
langButton();
$('langBtn').addEventListener('click', async () => {
  const code = await setLang(lang() === 'en' ? 'de' : 'en');
  const q = new URLSearchParams(location.search);
  if (code === deviceLang()) q.delete('lang'); else q.set('lang', code);
  try { history.replaceState(history.state, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`); } catch { /* a sandboxed frame */ }
});
onLang(() => {
  applyDom(document, { author });
  document.title = t('page.title');
  langButton();
  for (const fn of relabels) fn();
  for (const p of pois) if (p.kind === 'point') p.wide = null;       // another language, other widths
  // what is open redraws; what is hidden keeps no text of the old language (it fills again when it opens)
  if (selected >= 0) select(selected);
  else if (pointShown && !$('card').hidden) showPointCard(pointShown);
  else { for (const id of ['cardKind', 'cardTitle']) $(id).textContent = ''; $('cardRows').replaceChildren(); for (const h of cardHooks) h(-1); }
  if (!$('results').hidden && $('q').value.trim()) runSearch(); else $('results').replaceChildren();
  hideTip(); tip.textContent = '';
  $('sources').replaceChildren();          // About fills it when it opens
  dirty = true;
});
const aboutSources = [];   // live.js and its layers add their sources here
let manP = null;
$('aboutBtn').addEventListener('click', async () => {
  manP ??= fetch(new URL('manifest.json', DATA)).then((r) => r.json()).then((m) => m.sources)
    .catch(() => { manP = null; return []; });
  $('sources').replaceChildren(...[...await manP, ...aboutSources].map((s) => {
    const li = document.createElement('li');
    li.textContent = `${exact(s.what)}: ${exact(s.data)} (${exact(s.licence)})`;
    return li;
  }));
  $('about').showModal();
});

// ------------------------------------------------------------------ link state (#v=x,y,d,az,pol&off=..&on=..)
let saveT = 0;
const startHash = location.hash, stateHooks = [];     // the link as it came; hooks return more of it ("&to=..")
function linkHash() {
  const s = view();
  const v = viewNow(), off = v ? [] : Object.keys(LAYERS).filter((id) => defaultOn[id] && !on[id]);
  const xon = v ? [] : Object.keys(LAYERS).filter((id) => !defaultOn[id] && on[id]);
  let h = `v=${s.x.toFixed(0)},${s.y.toFixed(0)},${s.d.toFixed(0)},${(s.az / DEG).toFixed(0)},${(s.pol / DEG).toFixed(0)}`;
  if (off.length) h += `&off=${off.join(',')}`;
  if (xon.length) h += `&on=${xon.join(',')}`;
  if (v && v !== 'ski') h += `&view=${v}`;
  const l = Object.keys(look).filter((k) => look[k]);
  if (l.length) h += `&look=${l.join(',')}`;
  for (const more of stateHooks) h += more();
  return h;
}
// A phone keeps what its owner chose to see; a link says it for everyone else.
function keep() { if (phone()) { store.set('layers', viewNow() === 'ski' ? null : viewNow() || Object.keys(LAYERS).filter((id) => on[id])); store.set('look', look.steep || look.shapes ? { ...look } : null); } }
function saveState() {
  keep();
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    try { history.replaceState(history.state, '', `#${linkHash()}`); } catch { /* a sandboxed frame may refuse; the map still works */ }
  }, 400);
}
function loadState() {
  const h = new URLSearchParams(location.hash.slice(1)), said = ['view', 'on', 'off'].some((k) => h.has(k));
  const kept = !said && phone() ? store.get('layers') : null, ids = Array.isArray(kept) ? kept : VIEWS.find((v) => v.id === (said ? h.get('view') : kept))?.layers;
  if (ids) for (const id in LAYERS) on[id] = ids.includes(id);
  const l = h.has('look') ? Object.fromEntries(h.get('look').split(',').map((k) => [k, true])) : (phone() && store.get('look')) || {};
  look.steep = !!l.steep; look.shapes = !!l.shapes;
  document.documentElement.classList.toggle('shapes', look.shapes);
  for (const id of (h.get('off') || '').split(',')) if (id in LAYERS) on[id] = false;
  for (const id of (h.get('on') || '').split(',')) if (id in LAYERS) on[id] = true;
  const v = (h.get('v') || '').split(',').map(Number);
  if (v.length === 5 && v.every(Number.isFinite)) {
    return { x: clamp(v[0], B.x0, B.x1), y: clamp(v[1], B.y0, B.y1), d: clamp(v[2], 120, 52000), az: v[3] * DEG, pol: clamp(v[4], 0, 82) * DEG };
  }
  return home();
}
controls.addEventListener('end', saveState);

// ------------------------------------------------------------------ theme: the haze matches the sky
function readFog() {
  const probe = document.createElement('span');
  probe.style.color = 'var(--sky2)';
  document.body.appendChild(probe);
  fogColor.set(getComputedStyle(probe).color);
  probe.remove();
  dirty = true;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readFog);
new MutationObserver(readFog).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-sky'] });

// ------------------------------------------------------------------ frame loop
let dirty = true;
const stats = { frames: 0, pois: 0 };
const hud = {};
const shift = new THREE.Vector3();
function constrain() {
  // keep the point we orbit around on the ground and inside the map; the camera moves with it
  const t = controls.target;
  shift.set(clamp(t.x, B.x0, B.x1) - t.x, 0, clamp(t.z, -B.y1, -B.y0) - t.z);
  const gh = H(t.x + shift.x, -(t.z + shift.z));
  if (Math.abs(t.y - gh) > 0.5) shift.y = (gh - t.y) * 0.35;
  if (shift.lengthSq() > 0) { t.add(shift); camera.position.add(shift); dirty = true; }
}
function viewShift() {
  // the legend covers the left of wide screens: move the centre of the view to the middle of the free space;
  // on a phone the middle of what the app leaves free, on its first page the strip at the top
  let x = -leftEdge() / 2, y = 0;
  if (phone()) {
    const hero = $('heroMap').getBoundingClientRect(), [x0, y0, x1, y1] = covered() === 1 && hero.height ? [hero.left, 0, hero.right, hero.bottom] : freeRect(0);
    x = innerWidth / 2 - (x0 + x1) / 2; y = innerHeight / 2 - (y0 + y1) / 2;
  }
  camera.setViewOffset(innerWidth, innerHeight, x, y, innerWidth, innerHeight);
  dirty = true;
}
function afterMove() {
  const c = camera.position;
  const gh = H(c.x, -c.z);
  if (c.y < gh + 25) { c.y = gh + 25; camera.lookAt(controls.target); }
  const above = Math.max(10, c.y - gh);
  camera.near = clamp(above * 0.08, 1.5, 400);
  camera.far = 160000;
  camera.updateProjectionMatrix();
  const d = controls.target.distanceTo(c);
  mpp = 2 * d * Math.tan(camera.fov * DEG / 2) / innerHeight;
  sizeLines();
  const v = view();
  const needle = `rotate(${(v.az / DEG).toFixed(1)}deg)`, tilt = v.pol > 10 * DEG ? '2D' : '3D';
  if (needle !== hud.needle) { hud.needle = needle; $('needle').style.transform = needle; document.documentElement.classList.toggle('turned', Math.abs(Math.atan2(Math.sin(v.az), Math.cos(v.az))) > 15 * DEG); }
  if (tilt !== hud.tilt) { hud.tilt = tilt; $('tilt').textContent = tilt; }
}
function frame(now) {
  requestAnimationFrame(frame);
  const cover = covered();
  if (cover === 2) return;                 // a page of the app lies over the whole map: it rests
  let moving = false;
  if (anim) moving = stepAnim(now);
  else { constrain(); moving = controls.update(); }
  const camMoved = moving || dirty;
  if (camMoved) afterMove();
  let draw = camMoved;
  if (!cover) for (const h of frameHooks) draw = h(now, camMoved) || draw;   // a hook that moved something asks for a frame
  if (draw) {
    renderer.render(scene, camera);
    if (camMoved) updatePois();
    stats.frames++;
    dirty = false;
  }
}
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  viewShift();
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  for (const m of lineMats) m.resolution.set(innerWidth, innerHeight);
  dirty = true;
});

// ------------------------------------------------------------------ start
buildLegend();
viewShift();
const start = loadState();
for (const id in lineLayers) restyle(id, () => 'normal');
for (const id in LAYERS) setLayer(id, on[id]);
syncLegend(); syncLook();
readFog();
applyView(start);
controls.update();
const ovP = ovTexP.then((tex) => { terrainMat.uniforms.ov.value = tex; $('loading').classList.add('done'); dirty = true; requestAnimationFrame(frame); });
// the sharp ski-area texture
const detailP = ovP.then(() => loadTexture(lite ? 'detail_2k.webp' : 'detail.webp', lite ? 1.3e6 : 4.6e6)).then((tex) => {
  terrainMat.uniforms.de.value = tex;
  terrainMat.uniforms.useDe.value = 1;
  dirty = true;
  stats.detail = true;
}).catch((e) => console.warn('detail texture', e));
// the snow-free textures: only when the live map's snow layer asks for them (map/snow.js), and only
// after the sharp texture, so they never slow it down
let bareP = null;
function loadBare() {
  bareP ??= detailP.then(() => Promise.all([
    loadTexture(lite ? 'overview_bare_2k.webp' : 'overview_bare.webp', lite ? 0.7e6 : 2.5e6),
    loadTexture(lite ? 'detail_bare_2k.webp' : 'detail_bare.webp', lite ? 0.7e6 : 2.5e6),
  ])).then(([o, d]) => {
    terrainMat.uniforms.ovBare.value = o;
    terrainMat.uniforms.deBare.value = d;
    terrainMat.uniforms.useBare.value = 1;
    dirty = true;
    return true;
  }).catch((e) => { console.warn('snow-free textures', e); bareP = null; return false; });
  return bareP;
}

// the live layer: status, animation, snow and weather (live.js)
const ctx = {
  THREE, scene, camera, renderer, controls, terrain, terrainMat, F, features, LAYERS, lineLayers, H, on, stats, B,
  lite, coarse, reduceMotion, DATA, params, featBox,
  restyle, look, setLook, dim, addMarker, removeMarkers, select, zoomTo, setLayer, syncLegend, saveState, view, measureUi,
  redraw: () => { dirty = true; }, selected: () => selected, cardHooks, tipHooks, frameHooks, decodeParts: (f) => f._parts,
  loadBare, aboutSources, CLOUD_GLSL, addUi,
  // for the route planner and the live location (planner.js, locate.js)
  searchIcon: () => { const s = $('findBtn').firstElementChild.cloneNode(true); s.setAttribute('width', 40); s.setAttribute('height', 40); return s; },
  LineSegments2, LineSegmentsGeometry, lineMaterial, under, flyTo, viewFor, viewShift, freeRect, find, nameOf, layerLabel, swatch, picture, tapHooks, tapAt, groundAt,
  phone, go,
  tappedSpot: () => (tapped && tapped.fi === selected ? tapped : null), pointShown: () => pointShown, startHash, stateHooks, linkHash,
};

// for tests and the curious: window.__map
window.__map = {
  ready: false, stats, on, layers: LAYERS, features,
  setLayer: (id, v) => { setLayer(id, v); syncLegend(); }, setView, viewNow, look, setLook: (v) => { setLook(v); syncLook(); saveState(); }, mpp: () => mpp,
  view, flyTo: (s) => { anim = null; applyView({ ...view(), ...s }); controls.update(); dirty = true; },
  shownPois: () => pois.filter((p) => p.shown).map((p) => p.l),
  poiScreen: (l) => pois.filter((p) => p.shown && p.l === l).map((p) => [p.fi, p.sx, p.sy]),
  height: H, select, render: () => { dirty = true; }, pickAt: (x, y) => pickLine(x, y, 9),
  styleOf: (fi) => lineLayers[features[fi].l]?.styleOf?.(fi), arrows: (fi) => features[fi]._arrows ?? null,
  marks: () => pois.filter((p) => p.shown).map((p) => ({ kind: p.kind, l: p.l, fi: p.fi, name: p.el.textContent, box: p.box, prio: p.prio, named: p.named })),
  afresh: () => { fresh = dirty = true; },
  place: () => { afterMove(); camera.updateMatrixWorld(); updatePois(); },      // the signs for this view, without drawing it
  hidden: (x, y, h) => occluded({ wx: x, wy: h, wz: -y }, camera.position.distanceTo(v3.set(x, h, -y))), uiRects: () => uiRects, renderer,
  lineVisible: (id) => (lineLayers[id] ? lineLayers[id].objs.some((o) => o.visible) : null),   // drawn in any style
  project: (x, y, h) => { v3.set(x, h, -y).project(camera); return [(v3.x + 1) / 2 * innerWidth, (1 - v3.y) / 2 * innerHeight]; },
};
// the app's tabs: another one shows another part of the map
onTab((tab, sub, same) => {
  if (tab !== 'map' || same) { $('panel').classList.remove('open'); $('layersBtn').setAttribute('aria-expanded', 'false'); document.documentElement.classList.remove('searching'); }
  if (tab === 'map' && same) select(-1);
  requestAnimationFrame(() => { viewShift(); measureUi(); });
});
$('findBtn').addEventListener('click', () => { document.documentElement.classList.add('searching'); $('q').value = ''; $('q').focus(); });
$('q').addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== $('q')) document.documentElement.classList.remove('searching'); }, 250));
addEventListener('skimap-saver', (e) => { store.set('saver', e.detail || null); renderer.setPixelRatio(pixels()); renderer.setSize(innerWidth, innerHeight); dirty = true; });
try {
  const { startLive } = await import('./live.js');
  window.__map.live = await startLive(ctx);
} catch (e) {
  console.error('The live layer could not start:', e);
}
await ovP.catch(loadFailed);
window.__map.ready = true;
}
