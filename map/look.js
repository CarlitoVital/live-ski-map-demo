// How lifts and slopes are drawn (LOOK_PROMPT.md says why): lines that grow with the zoom, a light edge,
// arrows down the slope, grey dashes for what is closed, colours by steepness on request. The colours
// themselves come with the map's data (LEGEND in tools/map/build_map_data.py). app.js draws with this.

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const GREY = '#87929B', AMBER = '#F0A500', DARK = '#2B2B2B', WHITE = '#FFFFFF';

// ------------------------------------------------------------------ widths
// grow = [a, m, b]: as wide as m metres on the ground, but a to b px. mpp: metres per px where one looks.
export const widthAt = (grow, mpp) => clamp(grow[1] / mpp, grow[0], grow[2]);
// the edge on each side: a hair from afar, 1.4 px near by
export const edgeAt = (w) => clamp(0.55 + w * 0.12, 0.8, 1.4);
export const ARROWS_FROM = 5;            // px: a narrower line has no room for arrows

// ------------------------------------------------------------------ steepness
// The limits of the Swiss guidelines (SKUS): 25 % for blue, 40 % for red. Light is flat, dark is steep, so
// it also reads without colours. Flat matters to snowboarders: there they stop.
export const STEEP = [
  { to: 0.10, color: '#FFF0A6' }, { to: 0.25, color: '#FFB81C' }, { to: 0.40, color: '#F0631A' },
  { to: 0.60, color: '#B01548' }, { to: Infinity, color: '#430C55' },
];
export const steepClass = (g) => STEEP.findIndex((c) => g < c.to);
// The class of each segment of a line (x, y, h, ...), from the drop over about 40 m around its middle, so
// that a bump of the terrain model does not count.
export function steepness(p, reach = 40) {
  const n = p.length / 3, s = new Float64Array(n);
  for (let k = 1; k < n; k++) s[k] = s[k - 1] + Math.hypot(p[3 * k] - p[3 * k - 3], p[3 * k + 1] - p[3 * k - 2]);
  const L = s[n - 1];
  let j = 1;
  const heightAt = (d) => {                // d grows slowly from call to call; look on from there, or back
    while (j < n - 1 && s[j] < d) j++;
    while (j > 1 && s[j - 1] > d) j--;
    const t = clamp((d - s[j - 1]) / Math.max(s[j] - s[j - 1], 1e-6), 0, 1);
    return p[3 * j - 1] + t * (p[3 * j + 2] - p[3 * j - 1]);
  };
  const out = new Uint8Array(Math.max(0, n - 1));
  for (let k = 1; k < n; k++) {
    const m = (s[k] + s[k - 1]) / 2, a = Math.max(0, m - reach / 2), b = Math.min(L, m + reach / 2);
    out[k - 1] = steepClass(Math.abs(heightAt(b) - heightAt(a)) / Math.max(b - a, 1));
  }
  return out;
}

// ------------------------------------------------------------------ arrows down the slope
// A line's data runs downhill. A slope that hardly falls (a link, a flat bit) gets no arrows: there one can
// push either way, and the terrain model could be wrong by that much.
export const FALLS = 0.03, LONG = 100;
export function hasArrows(parts) {
  let L = 0, d = 0;
  for (const p of parts) {
    for (let k = 3; k < p.length; k += 3) L += Math.hypot(p[k] - p[k - 3], p[k + 1] - p[k - 2]);
    d += p[2] - p[p.length - 1];
  }
  return L >= LONG && d / L >= FALLS;
}
// Turns the dashes of three.js' LineMaterial into chevrons, their point first in the direction of the line.
// arrow: x half the line's width, y the spacing (px). Where the line is seen far away or from its end the
// arrows would run into one another: there are none.
export function arrowShader(sh, arrow) {
  sh.uniforms.arrow = arrow;
  sh.fragmentShader = `uniform vec2 arrow;\n${sh.fragmentShader}`
    .replace('if ( vUv.y < - 1.0 || vUv.y > 1.0 ) discard;', 'float shrink = fwidth( vLineDistance );\n\t\t\t\tif ( vUv.y < - 1.0 || vUv.y > 1.0 ) discard;')
    .replace('if ( mod( vLineDistance + dashOffset, dashSize + gapSize ) > dashSize ) discard;',
      'if ( shrink > 1.9 || abs( vUv.x ) > 0.78 || mod( vLineDistance + abs( vUv.x ) * arrow.x * 1.2, arrow.y ) > arrow.x * 0.9 ) discard;');
}
