// Snow where there is snow. With the switch on, the terrain shader (app.js) shows the winter texture
// where the mask says snow and the snow-free one (baked from the same relief) where it says none. The
// mask, per pixel, in this order:
//   1. open slopes are white, 40 m wide with soft edges (made or natural snow): from the status
//   2. the satellite's last clear look, where it is at most 5 days old: live/snow.webp
//   3. everywhere else, the snow line from the MeteoSwiss stations (live/snow.json), lower on north
//      faces and higher on south faces
// Both files come from the job (tools/live/snow.py), once a day. A demo scenario brings its own snow
// line and leaves the satellite out: the satellite shows today, not the scenario's day.

import { liveFile } from './shell.js';
import { t, onLang, num, locale } from './i18n.js';

const fmtDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtM = (m) => `${num(Math.round(m / 10) * 10)}\u00a0m`;   // a no-break space: 1’220 m on one line
const RELOAD_MS = 3 * 3600 * 1000;      // the job runs once a day; look again every 3 hours

export function startSnow(live) {
  const { ctx, objs, settings } = live;
  const { THREE, terrainMat, features, F } = ctx;
  const U = terrainMat.uniforms;
  ctx.aboutSources?.push(
    { what: 'snow line', data: 'MeteoSwiss open data, snow depth and new snow at the manual stations within 15 km (ogd-nime), daily', licence: 'CC BY 4.0, source: MeteoSwiss' },
    { what: 'snow on the ground', data: 'Copernicus Sentinel-2 L2A scene classification, tile 32TNS, the last clear look of each 20 m cell', licence: 'free and open, contains modified Copernicus Sentinel data 2026' },
  );

  // ---------------------------------------------------------------- 1. the open slopes, on a canvas
  // over the ski area (the detail texture's bounds); row 0 = north, as the texture is flipped
  const SB = F.detail_bounds;
  const PX = ctx.lite ? 1024 : 2048;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PX;
  const g = canvas.getContext('2d');
  const slopeTex = new THREE.CanvasTexture(canvas);
  slopeTex.colorSpace = THREE.NoColorSpace;
  U.slopeB.value.set(SB[0], SB[1], SB[2], SB[3]);
  const kx = PX / (SB[2] - SB[0]), ky = PX / (SB[3] - SB[1]);
  // prepared today; where nobody says so, all slopes of the resort
  const snowy = (o) => o.kind === 'slope' && (live.plain ? !!o.sa : o.rec && o.rec.state !== 'closed');
  let slopeSig = null;
  function drawSlopes() {
    const list = [...objs.values()].filter(snowy);
    const sig = list.map((o) => o.id).join();
    if (sig === slopeSig) return;
    slopeSig = sig;
    g.globalAlpha = 1;
    g.fillStyle = '#000';
    g.fillRect(0, 0, PX, PX);
    g.lineCap = g.lineJoin = 'round';
    g.strokeStyle = g.fillStyle = '#fff';
    for (const [w, a] of [[80, 0.22], [60, 0.4], [40, 1]]) {     // soft edges, then the 40 m core
      g.globalAlpha = a;
      g.lineWidth = w * kx;
      for (const o of list) {
        g.beginPath();
        for (const fi of o.feats) {
          for (const p of features[fi]._parts) {
            for (let k = 0; k < p.length; k += 3) {
              const X = (p[k] - SB[0]) * kx, Y = (SB[3] - p[k + 1]) * ky;
              if (k) g.lineTo(X, Y); else g.moveTo(X, Y);
            }
          }
        }
        g.stroke();
        if (features[o.feats[0]].ol && a === 1) g.fill('evenodd');      // a piste area: all of it, but the woods inside
      }
    }
    slopeTex.needsUpdate = true;
  }

  // ---------------------------------------------------------------- 2. and 3. satellite and stations
  let info = null, satTex = null, failed = false, loadedAt = 0, loading = null;
  async function loadReal() {
    if (loading) return loading;
    loading = (async () => {
      try {
        const res = await liveFile('snow.json');
        if (!res.ok) throw new Error(`snow.json: ${res.status}`);
        const next = await res.json();
        const img = await liveFile('snow.webp');
        if (!img.ok) throw new Error(`snow.webp: ${img.status}`);
        // through a blob: URL, as the map's textures: some pages may show images only from blob: and data:
        const url = URL.createObjectURL(await img.blob());
        let tex;
        try { tex = await new THREE.TextureLoader().loadAsync(url); } finally { URL.revokeObjectURL(url); }
        tex.colorSpace = THREE.NoColorSpace;
        satTex?.dispose();
        satTex = tex;
        info = next;
        failed = false;
      } catch (e) {
        console.warn('Snow data could not be loaded:', e);
        failed = !info;
      }
      loadedAt = Date.now();
      loading = null;
      update();
    })();
    return loading;
  }
  addEventListener('skimap-again', (e) => { if (e.detail.some((n) => n.startsWith('snow.'))) loadReal(); });                 // it did not come: no signal (shell.js)
  // which snow: a demo scenario's line, or today's satellite and stations
  function source() {
    const demo = live.feed()?.demo;
    if (demo && demo.scenario !== 'today') {
      return demo.snow_line ? { line: demo.snow_line, sat: false, text: t('snow.demoLine', { h: fmtM(demo.snow_line) }) } : null;
    }
    if (!info) return null;
    const looks = (info.satellite?.looks || []).filter((q) => q.share >= 0.01).slice(0, 3).map((q) => fmtDay(q.date));
    const sat = satTex && looks.length ? t('snow.sat', { days: looks.join(', ') }) : t('snow.noSat');
    const line = info.line?.m ? t('snow.line', { day: fmtDay(info.line.date), h: fmtM(info.line.m) }) : t('snow.noLine');
    return { line: info.line?.m ?? null, sat: !!satTex, text: `${sat} · ${line}` };
  }

  // the station depths and the resort's report, under the switch
  const row = document.getElementById('lvSnow')?.closest('label');
  const more = document.createElement('details');
  more.className = 'live-more';
  more.innerHTML = '<summary data-t="snow.depths"></summary><ul></ul><p class="live-src"></p>';
  more.querySelector('summary').textContent = t('snow.depths');
  row?.after(more);
  function fillMore(src) {
    const ul = more.querySelector('ul');
    ul.replaceChildren();
    const add = (text) => { const li = document.createElement('li'); li.textContent = text; ul.appendChild(li); };
    const feed = live.feed();
    const r = feed?.snow;
    if (r) {
      add(t(feed.demo ? 'snow.reportDemo' : 'snow.report', { valley: r.valley_cm ?? '?', mountain: r.mountain_cm ?? '?', new: r.new_24h_cm ?? 0 }));
    }
    const st = (info?.stations || []).filter((s) => s.depth_cm != null).sort((a, b) => b.h - a.h);
    for (const s of st) add(t(s.new_cm ? 'snow.stationNew' : 'snow.station', { name: s.name, h: `${num(s.h)}\u00a0m`, depth: s.depth_cm, new: s.new_cm }));
    more.querySelector('.live-src').textContent = info
      ? t('snow.src', { day: fmtDay(info.line?.date || info.updated.slice(0, 10)) }) + (src && !src.sat ? ` ${t('snow.demoOwn')}` : '')
      : t('snow.noStations');
    more.hidden = !settings.snow || (!r && !st.length);
  }

  // ---------------------------------------------------------------- apply
  const note = () => document.getElementById('lvSnowNote');
  function update() {
    if (settings.snow && !info && !failed && !loading) loadReal();
    else if (settings.snow && info && Date.now() - loadedAt > RELOAD_MS) loadReal();
    const src = settings.snow ? source() : null;
    const on = !!(src && src.line != null);
    U.snowOn.value = on ? 1 : 0;
    if (on) {
      ctx.loadBare?.();                  // the snow-free textures, once (app.js)
      drawSlopes();
      U.slopeMask.value = slopeTex;
      U.snowLine.value = src.line;
      U.satOn.value = src.sat ? 1 : 0;
      if (src.sat) {
        U.satMask.value = satTex;
        U.satB.value.set(...info.bounds);
      }
    }
    const n = note();
    if (n) {
      n.textContent = !settings.snow ? t('snow.off')
        : on ? src.text
        : loading ? t('snow.loading')
        : t('snow.none');
    }
    fillMore(src);
    ctx.redraw();
  }

  const api = {
    info: () => info,
    source,
    state: () => ({ on: U.snowOn.value, line: U.snowLine.value, sat: U.satOn.value, bare: U.useBare.value,
      slopes: slopeSig ? slopeSig.split(',').filter(Boolean).length : 0 }),
    canvas,
    reload: loadReal,
  };
  update();
  onLang(update);
  return { update, api };
}
