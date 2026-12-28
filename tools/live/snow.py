"""Snow cover for the live map, once a day: map/live/snow.webp and map/live/snow.json.

    python -I tools/live/update_live.py snow

Where there is snow, for every 20 m pixel of the map (the page adds the open slopes, from the status):
1. The satellite. Sentinel-2 L2A scene classification (SCL, 20 m): Copernicus data, read from the
   open copy on AWS (bucket sentinel-cogs, Element 84), only the map's window of each scene. Per
   pixel, the last clear look in the last 20 days: snow (class 11), or no snow (vegetation 4, not
   vegetated 5, water 6). Clouds (8, 9, 10), cloud shadow (3), terrain shadow (2), unclassified (7)
   and defective pixels are no look. (The Copernicus 60 m snow product, HR-S&I, has stopped; its
   successor HR-WSI is made from these same Sentinel-2 images.)
2. The snow line. MeteoSwiss manual stations (ogd-nime, CC BY) within 15 km that measure snow depth,
   on the last day they all reported: the height that best separates the stations with snow from
   those without, each station weighted by 1 / distance. If they all have snow: below the lowest,
   along their depth gradient (400 m at most).
The page trusts the satellite where its last look is at most 5 days old, unless that look saw no
snow and new snow has fallen since (the stations say so). Everywhere else the snow line decides,
lower on north faces and higher on south faces (app.js, terrain shader).

snow.webp: the map's area (MAP_BOUNDS), 1300 x 1300 px of 20 m, north up, lossless.
    red   255 where the last clear look saw snow
    green 255 where the page should trust that look; 0 where the snow line decides
    blue  days since the last clear look (255: none in 20 days)
snow.json: the dates, the station readings, the snow line and the check below.

The check (printed, and kept in snow.json): on every day of the 20 with at least a quarter of the
map clear, the station snow line of that day against what the satellite saw, on open ground (no
forest, no water); and the best that any single snow line could have done that day. The aim is 90 %.
Where even the best line stays below that, the snow was patchy rather than a line, which
the satellite shows and a line can't: that is why the satellite comes first.
"""
import csv
import datetime as dt
import io
import json
import math
import re
import sys
import time
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform_bounds

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "map"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import map_config as M  # noqa: E402
from livefiles import write_atomic  # noqa: E402
from terrain import Grid  # noqa: E402

ZH = ZoneInfo("Europe/Zurich")
RES = 20.0
B = M.MAP_BOUNDS                                  # LV95 (E0, N0, E1, N1)
NX, NY = int((B[2] - B[0]) / RES), int((B[3] - B[1]) / RES)
S2 = "https://sentinel-cogs.s3.us-west-2.amazonaws.com"
TILE = "32/T/NS"                                  # the Sentinel-2 tile (MGRS 32TNS) that holds the map
DAYS = 20                                         # how far back to look for a clear look
MAX_AGE = 5                                       # the page trusts a look this many days old at most
LOOK = (4, 5, 6, 11)                              # SCL classes that are a clear look; 11 = snow
NIME = "https://data.geo.admin.ch/ch.meteoschweiz.ogd-nime"
NEAR_KM = 15.0
NEW_SNOW_CM = 2                                   # this much new snow since a look: its "no snow" is old
NORTH_SHIFT = 110.0                               # m: the line is this much lower on north faces (app.js)


UA = {"User-Agent": "live-map-job"}               # a plain name: it says nothing about whose job it is


def get(url, timeout=120):
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # network hiccup: retry with backoff
            if attempt == 3:
                raise
            print(f"   retry {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(2 ** attempt)


# ----------------------------------------------------------------------------- the satellite
def scenes(today):
    """Sentinel-2 L2A scenes of the tile from the last DAYS days: [(date, name)], oldest first."""
    start = today - dt.timedelta(days=DAYS)
    out = []
    for y, m in sorted({(start.year, start.month), (today.year, today.month)}):
        xml = get(f"{S2}/?list-type=2&prefix=sentinel-s2-l2a-cogs/{TILE}/{y}/{m}/&delimiter=/").decode()
        for name, ymd in re.findall(r"/(S2[A-D]_32TNS_(\d{8})_\d+_L2A)/</Prefix>", xml):
            d = dt.datetime.strptime(ymd, "%Y%m%d").date()
            if start < d <= today:
                out.append((d, name))
    return sorted(out)


def read_scl(date, name):
    """The scene classification on the map's 20 m grid, row 0 = north (0 = no data)."""
    url = f"/vsicurl/{S2}/sentinel-s2-l2a-cogs/{TILE}/{date.year}/{date.month}/{name}/SCL.tif"
    dst = np.zeros((NY, NX), np.uint8)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_MAX_RETRY="4", GDAL_HTTP_RETRY_DELAY="2"):
        with rasterio.open(url) as src:
            b = transform_bounds("EPSG:2056", src.crs, *B)
            win = src.window(b[0] - 200, b[1] - 200, b[2] + 200, b[3] + 200).round_offsets().round_lengths()
            a = src.read(1, window=win, boundless=True, fill_value=0)
            reproject(a, dst, src_transform=src.window_transform(win), src_crs=src.crs, src_nodata=0,
                      dst_transform=from_origin(B[0], B[3], RES, RES), dst_crs="EPSG:2056", dst_nodata=0,
                      resampling=Resampling.nearest)
    return dst


def satellite(today):
    """Per pixel the last clear look: snow (bool), its day (ordinal, -1 = none); and the clear scenes."""
    snow = np.zeros((NY, NX), bool)
    last = np.full((NY, NX), -1, np.int32)
    seen, clear = [], []
    for date, name in scenes(today):
        try:
            scl = read_scl(date, name)
        except Exception as e:  # one scene missing or broken: use the others
            print(f"   {name}: not read ({e})", file=sys.stderr)
            continue
        ok = np.isin(scl, LOOK)
        share = float(ok.mean())
        print(f"   {name}: clear on {100 * share:.0f} % of the map")
        seen.append({"scene": name, "date": date.isoformat(), "clear": round(share, 3)})
        if not ok.any():
            continue
        snow[ok] = scl[ok] == 11
        last[ok] = date.toordinal()
        if share >= 0.25:
            clear.append((share, date, scl))
    return snow, last, seen, clear


# ----------------------------------------------------------------------------- the stations
def num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def stations():
    """Manual stations within NEAR_KM of the map's centre that measure snow depth, with their days."""
    meta = get(f"{NIME}/ogd-nime_meta_stations.csv").decode("latin-1")
    out = []
    for r in csv.DictReader(io.StringIO(meta), delimiter=";"):
        e, n = num(r["station_coordinates_lv95_east"]), num(r["station_coordinates_lv95_north"])
        if e is None or n is None:
            continue
        km = math.hypot(e - M.ORIGIN_E, n - M.ORIGIN_N) / 1000
        if km > NEAR_KM:
            continue
        abbr = r["station_abbr"]
        text = get(f"{NIME}/{abbr.lower()}/ogd-nime_{abbr.lower()}_d_recent.csv").decode("latin-1")
        days = {}
        for d in csv.DictReader(io.StringIO(text), delimiter=";"):
            day = dt.datetime.strptime(d["reference_timestamp"].strip(), "%d.%m.%Y %H:%M").date()
            days[day] = (num(d.get("hto000d0")), num(d.get("hns000d0")))
        if not any(v[0] is not None for v in days.values()):
            continue                                  # measures no snow depth (Lenzerheide)
        out.append({"abbr": abbr, "name": r["station_name"], "h": num(r["station_height_masl"]),
                    "km": round(km, 1), "days": days})
    return sorted(out, key=lambda s: s["h"])


def line_day(sts, upto):
    """The last day, up to `upto`, on which at least 3 stations reported their snow depth."""
    days = sorted({d for s in sts for d, v in s["days"].items() if v[0] is not None and d <= upto}, reverse=True)
    for d in days:
        if sum(1 for s in sts if s["days"].get(d, (None,))[0] is not None) >= 3:
            return d
    return None


def snow_line(sts, day):
    """The snow line (m) on a day, and how it was found."""
    pts = [(s["h"], s["days"][day][0], 1 / max(s["km"], 3.0), s) for s in sts
           if s["days"].get(day, (None,))[0] is not None]
    pts.sort(key=lambda p: p[0])
    snowy = [p for p in pts if p[1] > 0]
    if len(pts) < 3:
        return None, "too few stations"
    if not snowy:
        return pts[-1][0] + 300, f"no snow at any station, up to {pts[-1][3]['name']} ({pts[-1][0]:.0f} m)"
    if len(snowy) == len(pts):
        (h0, d0), (h1, d1) = pts[0][:2], pts[1][:2]
        drop = min(400.0, d0 / ((d1 - d0) / (h1 - h0))) if h1 > h0 and d1 > d0 else 400.0
        return h0 - drop, f"snow at every station, down to {pts[0][3]['name']} ({h0:.0f} m, {d0:.0f} cm)"
    best = None
    for i in range(len(pts) + 1):                  # the line between pts[i-1] and pts[i]
        cost = sum(p[2] for p in pts[:i] if p[1] > 0) + sum(p[2] for p in pts[i:] if p[1] <= 0)
        lo = pts[i - 1][0] if i > 0 else pts[0][0] - 200
        hi = pts[i][0] if i < len(pts) else pts[-1][0] + 200
        if hi <= lo:
            continue
        if best is None or cost < best[0] - 1e-9:
            best = [cost, [(lo + hi) / 2], i]
        elif abs(cost - best[0]) < 1e-9:
            best[1].append((lo + hi) / 2)
    h = sum(best[1]) / len(best[1])
    below = [p for p in pts if p[0] < h and p[1] <= 0]
    above = [p for p in pts if p[0] > h and p[1] > 0]
    how = (f"between {below[-1][3]['name']} ({below[-1][0]:.0f} m, no snow) and "
           f"{above[0][3]['name']} ({above[0][0]:.0f} m, {above[0][1]:.0f} cm)") if below and above else "best split"
    return h, how


def new_snow_since(sts, day, upto):
    """The most new snow (cm) any station measured after `day`, up to `upto`."""
    return max((sum(v[1] or 0 for d, v in s["days"].items() if day < d <= upto) for s in sts), default=0)


# ----------------------------------------------------------------------------- the check
def centres():
    """Heights and north-ness of the 20 m pixel centres (row 0 = north), as the terrain shader sees them."""
    g = Grid()
    x = B[0] - M.ORIGIN_E + RES * (np.arange(NX) + 0.5)
    y = B[3] - M.ORIGIN_N - RES * (np.arange(NY) + 0.5)
    X, Y = np.meshgrid(x, y)
    h = g.height(X, Y)
    dzy, dzx = np.gradient(h, -RES, RES)            # rows go south: d/dy has a negative step
    inv = 1 / np.sqrt(dzx ** 2 + dzy ** 2 + 1)
    nxz = np.hypot(dzx, dzy) * inv
    steep = np.clip((nxz - 0.05) / 0.30, 0, 1)
    steep = steep * steep * (3 - 2 * steep)
    north = -dzy / np.maximum(np.hypot(dzx, dzy), 1e-6) * steep
    return h, north


def open_ground():
    """Pixels without forest (forest_core.npz: 10 m, row 0 = south), row 0 = north."""
    f = np.load(ROOT / "data" / "forest_core.npz")["forest"].astype(np.float32)
    f = f.reshape(NY, 2, NX, 2).mean(axis=(1, 3))[::-1]
    return f < 0.5


def check(sts, clear, h, north):
    """On each clear day: does the station snow line agree with the satellite on open ground? And how
    well could any single line have done?"""
    og = open_ground()
    out = []
    for share, date, scl in sorted(clear, key=lambda c: c[1], reverse=True):
        day = line_day(sts, date)
        line, how = snow_line(sts, day) if day else (None, "")
        if line is None:
            continue
        look = np.isin(scl, (4, 5, 11)) & og
        sat, hh, nn = (scl == 11)[look], h[look], north[look]
        agree = float(((hh > line - NORTH_SHIFT * nn) == sat).mean())
        best = max((float(((hh > b - NORTH_SHIFT * nn) == sat).mean()), b) for b in range(400, 2401, 25))
        out.append({"day": date.isoformat(), "clear": round(share, 3), "stations_day": day.isoformat(),
                    "line_m": round(line), "pixels": int(look.sum()), "agree": round(agree, 3),
                    "best_line_m": best[1], "best_agree": round(best[0], 3),
                    "satellite_snow": round(float(sat.mean()), 3)})
        verdict = "ok" if agree >= 0.9 else ("below 90 %: patchy snow, no line does better" if best[0] < 0.9
                                              else "BELOW 90 %")
        print(f"   check {date:%d %b} ({100 * share:.0f} % clear): station line {line:.0f} m agrees with the "
              f"satellite on {100 * agree:.1f} % of the open ground; best line {best[1]} m: "
              f"{100 * best[0]:.1f} % ({verdict})")
    return out


# ----------------------------------------------------------------------------- the job
def main(live_dir, cache_dir=None):
    live_dir = Path(live_dir)
    now = dt.datetime.now(ZH)
    today = now.date()
    print("snow: satellite")
    snow, last, seen, clear = satellite(today)
    print("snow: stations")
    sts = stations()
    day = line_day(sts, today)
    line, how = snow_line(sts, day) if day else (None, "no station data")
    print(f"   snow line {line:.0f} m on {day:%d %b}: {how}" if line else f"   no snow line: {how}")

    age = np.where(last >= 0, today.toordinal() - last, 255).astype(np.int32)
    fresh = age <= MAX_AGE
    stale_bare = np.zeros_like(fresh)
    since = {}
    for o in np.unique(last[fresh]):
        d = dt.date.fromordinal(int(o))
        cm = new_snow_since(sts, d, today)
        since[d.isoformat()] = cm
        if cm >= NEW_SNOW_CM:
            stale_bare |= (last == o) & ~snow
    trust = fresh & ~stale_bare
    rgb = np.dstack([snow * 255, trust * 255, np.minimum(age, 255)]).astype(np.uint8)
    live_dir.mkdir(parents=True, exist_ok=True)
    webp = io.BytesIO()
    Image.fromarray(rgb, "RGB").save(webp, "WEBP", lossless=True, quality=100, method=6)
    write_atomic(live_dir / "snow.webp", webp.getvalue())        # the picture first, then the file that dates it

    looks = []
    for o, n in zip(*np.unique(last[last >= 0], return_counts=True)):
        looks.append({"date": dt.date.fromordinal(int(o)).isoformat(), "share": round(n / last.size, 3)})
    h, north = centres()
    out = {
        "updated": now.isoformat(timespec="seconds"),
        "bounds": [B[0] - M.ORIGIN_E, B[1] - M.ORIGIN_N, B[2] - M.ORIGIN_E, B[3] - M.ORIGIN_N],
        "satellite": {
            "source": "Copernicus Sentinel-2 L2A scene classification, via AWS Open Data (Element 84)",
            "looks": sorted(looks, key=lambda q: q["date"], reverse=True),
            "trusted": round(float(trust.mean()), 3), "max_age_days": MAX_AGE, "days": DAYS,
            "new_snow_since_cm": since, "scenes": seen,
        },
        "line": {"m": round(line) if line else None, "date": day.isoformat() if day else None, "how": how,
                 "north_shift_m": NORTH_SHIFT},
        "stations": [{"abbr": s["abbr"], "name": s["name"], "h": s["h"], "km": s["km"], "date": day.isoformat(),
                      "depth_cm": s["days"].get(day, (None, None))[0], "new_cm": s["days"].get(day, (None, None))[1]}
                     for s in sts] if day else [],
        "source": "MeteoSwiss open data (CC BY), manual stations ogd-nime; Copernicus Sentinel-2",
        "check": check(sts, clear, h, north),
    }
    write_atomic(live_dir / "snow.json", json.dumps(out, ensure_ascii=False, indent=1) + "\n")
    kb = (live_dir / "snow.webp").stat().st_size / 1024
    print(f"   snow.webp {kb:.0f} KB; the page trusts the satellite on {100 * trust.mean():.0f} % of the map")
    return out


if __name__ == "__main__":
    main(ROOT / "map" / "live")
