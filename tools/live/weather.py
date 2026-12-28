"""Weather for the live map, every 10 minutes: map/live/weather.json (MeteoSwiss open data, CC BY 4.0).

    python -I tools/live/update_live.py weather

weather.json has the format of the demo weather blocks (update_live.py, weather_block): hourly values
at the MeteoSwiss forecast points in the map, from this hour to +48 h,
    t (°C), wind and gust (km/h), dir (° the wind comes from), precip (mm in the hour),
    low, mid, high (cloud cover, %), sun (minutes of sunshine in the hour),
and for each hour the freezing level (fzl, m) and, where the points show them, the top of the valley
fog (fog_top) and the base of the clouds on the mountains (cloud_base). Next to these:
    now     the latest 10-minute readings of the automatic stations in and near the map (ogd-smn)
    radar   the precipitation rate the radar sees now (ogd-radar-precip, RZC: 5 minutes, 1 km)
    check   the forecast for this hour against what the stations measure

Sources, all on data.geo.admin.ch:
- ogd-local-forecasting: the local forecasts, renewed every hour, one CSV of about 33 MB per parameter
  for all of Switzerland. The job reads them only when a new forecast is out (the cache keeps the last
  one), and no more of them than it needs. The two sorted by time: up to +48 h, a third of the file. The
  eight sorted by point: whole the first time, 240 MB in all; from then on only the pieces with the map's
  points, 8 MB, since the points keep their order from forecast to forecast.
- ogd-smn: <station>/ogd-smn_<station>_t_now.csv, the last day in 10-minute steps.
- ogd-radar-precip: the day's item; its latest rzc*.h5 (ODIM HDF5 on the Swiss grid, LV95, 1 km).

Fog and clouds by height. The local forecasts give each point's cloud cover, not the cloud's height.
A point inside a cloud forecasts low cloud, a point above it a clear sky. So, as the snow line in
snow.py, the height that best splits the cloudy points (low cloud >= 70 %) from the clear ones
(<= 30 %), or, if no such split holds, from all the others (< 70 %):
- cloudy below, clear above (an inversion): the top of the valley fog, fog_top;
- clear below, cloudy above: the mountains are in the cloud from there up, cloud_base.
At least 85 % of the points must be on the right side, or there is none. These are estimates from
about 70 points. The 1 km model ICON-CH1 has the cloud base and the visibility, but its files are on
a host this job can't reach yet (rgw.cscs.ch).
"""
import csv
import datetime as dt
import io
import json
import statistics
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from itertools import groupby
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "map"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import map_config as M  # noqa: E402
from snow import UA, ZH, get, num  # noqa: E402  (the same download helper)
from livefiles import write_atomic  # noqa: E402

UTC = dt.timezone.utc
GEO = "https://data.geo.admin.ch"
STAC = f"{GEO}/api/stac/v1/collections"
LF = "ch.meteoschweiz.ogd-local-forecasting"
SMN = "ch.meteoschweiz.ogd-smn"
RADAR = "ch.meteoschweiz.ogd-radar-precip"
B = M.MAP_BOUNDS                                  # LV95 (E0, N0, E1, N1)
HOURS = 49                                        # this hour and the next 48
SPARE = 3                                         # read a few hours more, so the cache lasts the hour
PARAMS = {                                        # weather.json: local forecast parameter, scale, decimals
    "t": ("tre200h0", 1, 1), "wind": ("fu3010h0", 1, 0), "gust": ("fu3010h1", 1, 0),
    "dir": ("dkl010h0", 1, 0), "precip": ("rre150h0", 1, 1), "low": ("nprolohs", 100, 0),
    "mid": ("npromths", 100, 0), "high": ("nprohihs", 100, 0), "sun": ("sre000h0", 1, 0),
    "fzl": ("zprfr0hs", 1, 0),
}
STATIONS = ("ARO", "VAB", "CHU", "WFJ", "PMA")    # in the map, at its edge, and two summits near it
TYPES = {"1": "station", "2": "postal", "3": "poi"}
WET, AGREE = 70, 0.85                             # low cloud % for cloudy; the share that must agree
DRY = (30, WET - 0.1)                             # clear: first strictly, then everything not cloudy
MARGIN = 16 * 1024                                # read this many bytes around a point's expected place


def stac_assets(path):
    return json.loads(get(f"{STAC}/{path}")).get("assets", {})


def utc_key(t):
    return t.strftime("%Y%m%d%H%M")


# ----------------------------------------------------------------------------- the local forecast
def points():
    """The forecast points in the map: {(id, type): {...}}."""
    text = get(f"{GEO}/{LF}/ogd-local-forecasting_meta_point.csv").decode("latin-1")
    out = {}
    for r in csv.DictReader(io.StringIO(text), delimiter=";"):
        e, n = num(r["point_coordinates_lv95_east"]), num(r["point_coordinates_lv95_north"])
        if e is None or n is None or not (B[0] <= e <= B[2] and B[1] <= n <= B[3]):
            continue
        out[(r["point_id"], r["point_type_id"])] = {
            "id": r["point_id"], "name": r["point_name"], "type": TYPES.get(r["point_type_id"], "point"),
            "x": round(e - M.ORIGIN_E), "y": round(n - M.ORIGIN_N), "h": num(r["point_height_masl"]),
            "station": r.get("station_abbr") or None,
        }
    return out


def forecast_run(now):
    """The newest local forecast that has every parameter: (run 'YYYYMMDDHHMM', {param: url})."""
    for day in (now.date(), now.date() - dt.timedelta(days=1)):
        try:
            assets = stac_assets(f"{LF}/items/{day:%Y%m%d}-ch")
        except Exception as e:                    # the day's item is not there yet
            print(f"   no forecast item for {day}: {e}", file=sys.stderr)
            continue
        runs = {}
        for name, a in assets.items():
            parts = name.split(".")               # vnut12.lssw.<run>.<param>.csv
            if len(parts) == 5 and parts[0] == "vnut12" and parts[4] == "csv":
                runs.setdefault(parts[2], {})[parts[3]] = a["href"]
        for run in sorted(runs, reverse=True):
            if all(p[0] in runs[run] for p in PARAMS.values()):
                return run, runs[run]
    raise RuntimeError("no local forecast with all its parameters")


def read_whole(url, keys, start, end):
    """A parameter from the start of its file: the values, {'id|type': {'YYYYMMDDHHMM': value}} for the
    points, start <= time < end (UTC); where the points are; and the bytes read.

    Some files are sorted by time, then by point (tre200h0, zprfr0hs): stop at `end`. The others
    by point, in no order this job can predict: stop once every point of the map has been read, and
    note where each is, {'size': bytes, 'at': {'id|type': [first byte, end]}}, for read_pieces()."""
    for attempt in range(4):
        out, done, by_time, last, first, at = {}, set(), None, None, {}, {}
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=120) as r:
                size = int(r.headers.get("Content-Length") or 0)
                text = io.TextIOWrapper(r, encoding="latin-1", newline="")
                pos = len(next(text))             # point_id;point_type_id;Date;<param>
                for line in text:
                    here, pos = pos, pos + len(line)
                    f = line.rstrip("\r\n").split(";")
                    if len(f) < 4:
                        continue
                    key = (f[0], f[1])
                    if last is not None and by_time is None and (key != last[0]) != (f[2] != last[1]):
                        by_time = f[2] == last[1]  # the point changed, the time didn't: sorted by time
                    if by_time and f[2] >= end:
                        break
                    if by_time is False and last is not None and key != last[0] and last[0] in keys:
                        done.add(last[0])         # a point of the map is complete
                        at["|".join(last[0])] = [first[last[0]], here]
                        if len(done) == len(keys):
                            break
                    last = (key, f[2])
                    if key in keys:
                        first.setdefault(key, here)
                        if start <= f[2] < end:
                            out.setdefault("|".join(key), {})[f[2]] = num(f[3])
                else:                             # the end of the file ends its last point too
                    if by_time is False and last[0] in keys:
                        at["|".join(last[0])] = [first[last[0]], pos]
            return out, {"size": size, "at": at} if by_time is False and size and at else None, pos
        except Exception as e:
            if attempt == 3:
                raise
            print(f"   retry {attempt + 1}: {e}", file=sys.stderr)
            time.sleep(2 ** attempt)


def read_pieces(url, keys, start, end, seen):
    """The same as read_whole() for a file sorted by point, from only the pieces that hold the map's points.
    `seen` says where they were in the forecast before; the numbers' widths shift them a little, so each
    piece takes in MARGIN more on both sides. None if a point isn't there, whole and with about as many rows
    as before: then read it all."""
    def fetch(span):
        a, b = span
        req = urllib.request.Request(url, headers={**UA, "Range": f"bytes={a}-{b - 1}"})
        with urllib.request.urlopen(req, timeout=60) as r:
            raw = r.read() if r.status == 206 else b""
        return raw if len(raw) == b - a else None

    with urllib.request.urlopen(urllib.request.Request(url, headers=UA, method="HEAD"), timeout=60) as r:
        size = int(r.headers["Content-Length"])
    spans = []
    for a, b in sorted(seen["at"].values()):
        a = max(0, int(a * size / seen["size"]) - MARGIN)
        b = min(size, int(b * size / seen["size"]) + MARGIN)
        if spans and a <= spans[-1][1]:
            spans[-1][1] = max(b, spans[-1][1])   # near the point before: one piece for both
        else:
            spans.append([a, b])
    with ThreadPoolExecutor(6) as pool:
        raws = list(pool.map(fetch, spans))
    out, at = {}, {}
    for (a, b), raw in zip(spans, raws):
        if raw is None:
            return None
        rows, pos, lines = [], a, raw.split(b"\n")
        for i, line in enumerate(lines):          # the first and the last line are cut, unless the file is
            f = line.decode("latin-1").rstrip("\r").split(";")
            if len(f) == 4 and (i or not a) and (i < len(lines) - 1 or b == size):
                rows.append(((f[0], f[1]), f[2], f[3], pos, pos + len(line) + 1))
            pos += len(line) + 1
        for key, block in groupby(rows, key=lambda row: row[0]):
            block = list(block)
            if key not in keys:
                continue
            if (block[0] is rows[0] and a) or (block[-1] is rows[-1] and b < size):
                return None                       # it may go on outside the piece
            name, hours = "|".join(key), {t: num(v) for _, t, v, _, _ in block if start <= t < end}
            here, before = [block[0][3], block[-1][4]], seen["at"].get(name)
            if not before or not 0.5 < (here[1] - here[0]) / (before[1] - before[0]) < 2:
                return None                       # not the point's usual number of rows: another layout
            at[name] = here
            if hours:
                out[name] = hours
    if at.keys() != seen["at"].keys():
        return None
    return out, {"size": size, "at": at}, sum(b - a for a, b in spans)


def forecast(now, pts, cache_dir):
    """The forecast values for HOURS hours from this hour, at the points, and its run."""
    start = now.replace(minute=0, second=0, microsecond=0)
    run, urls = forecast_run(now)
    keys = set(pts)
    cache = Path(cache_dir) / "weather" / f"forecast_{run}.json" if cache_dir else None
    want = [utc_key(start + dt.timedelta(hours=k)) for k in range(HOURS)]
    if cache and cache.exists():
        data = json.loads(cache.read_text())
        if data["hours"][0] <= want[0] and data["hours"][-1] >= want[-1]:
            print(f"   forecast {run}: from the cache")
            return run, start, data["values"]
    end = utc_key(start + dt.timedelta(hours=HOURS + SPARE))
    places = Path(cache_dir) / "weather" / "places.json" if cache_dir else None
    names = sorted("|".join(k) for k in keys)
    where = json.loads(places.read_text()) if places and places.exists() else {}
    if where.get("points") != names:              # none yet, or MeteoSwiss changed the points of the map
        where = {"points": names, "files": {}}
    values, read, whole = {}, 0, 0
    for key, (param, _, _) in PARAMS.items():
        got = None
        if param in where["files"]:
            try:
                got = read_pieces(urls[param], keys, want[0], end, where["files"][param])
            except Exception as e:                # as for a point that isn't where it was: read it all
                print(f"   {param} in pieces: {e}", file=sys.stderr)
        if got is None:
            whole += 1
            got = read_whole(urls[param], keys, want[0], end)
        values[key], where["files"][param], n = got
        read += n
    where["files"] = {k: v for k, v in where["files"].items() if v}
    print(f"   forecast {run}: {len(PARAMS)} parameters up to +{HOURS - 1 + SPARE} h, {read / 1e6:.0f} MB read "
          f"({len(PARAMS) - whole} of them in pieces)")
    if cache:
        cache.parent.mkdir(parents=True, exist_ok=True)
        hours = sorted({h for v in values.values() for p in v.values() for h in p})
        cache.write_text(json.dumps({"run": run, "hours": hours, "values": values}))
        places.write_text(json.dumps(where))
        for old in cache.parent.glob("forecast_*.json"):
            if old != cache:
                old.unlink()
    return run, start, values


# ----------------------------------------------------------------------------- fog and clouds
def layers(h, low):
    """(fog_top, cloud_base) in m for one hour, from the points' heights and low cloud (%)."""
    for dry in DRY:
        got = split(h, low, dry)
        if got != (None, None):
            return got
    return None, None


def split(h, low, dry):
    pts = sorted((hh, c) for hh, c in zip(h, low) if c is not None and (c >= WET or c <= dry))
    n = len(pts)
    wet = sum(1 for _, c in pts if c >= WET)
    if n < 6 or wet < 2 or n - wet < 2:
        return None, None
    best = {"fog": [0, []], "base": [0, []]}
    for i in range(1, n):                         # a split between pts[i - 1] and pts[i]
        lo, hi = pts[i - 1][0], pts[i][0]
        if hi <= lo:
            continue
        s = (lo + hi) / 2
        score = {"fog": sum(c >= WET for _, c in pts[:i]) + sum(c <= dry for _, c in pts[i:]),
                 "base": sum(c <= dry for _, c in pts[:i]) + sum(c >= WET for _, c in pts[i:])}
        for k, v in score.items():
            if v > best[k][0]:
                best[k] = [v, [s]]
            elif v == best[k][0]:
                best[k][1].append(s)
    f, b = best["fog"][0] / n, best["base"][0] / n
    if f >= AGREE and f > b:
        return round(statistics.mean(best["fog"][1])), None
    if b >= AGREE and b > f:
        return None, round(statistics.mean(best["base"][1]))
    return None, None


# ----------------------------------------------------------------------------- measured now
def station_meta():
    text = get(f"{GEO}/{SMN}/ogd-smn_meta_stations.csv").decode("latin-1")
    return {r["station_abbr"]: r for r in csv.DictReader(io.StringIO(text), delimiter=";")}


def stations_now():
    meta = station_meta()
    out = []
    for abbr in STATIONS:
        r = meta.get(abbr)
        if not r:
            continue
        try:
            text = get(f"{GEO}/{SMN}/{abbr.lower()}/ogd-smn_{abbr.lower()}_t_now.csv").decode("latin-1")
        except Exception as e:
            print(f"   {abbr}: {e}", file=sys.stderr)
            continue
        rows = [d for d in csv.DictReader(io.StringIO(text), delimiter=";") if num(d.get("tre200s0")) is not None]
        if not rows:
            continue
        last, hour = rows[-1], rows[-6:]
        t = dt.datetime.strptime(last["reference_timestamp"].strip(), "%d.%m.%Y %H:%M").replace(tzinfo=UTC)
        e, n = num(r["station_coordinates_lv95_east"]), num(r["station_coordinates_lv95_north"])
        out.append({
            "abbr": abbr, "name": r["station_name"], "x": round(e - M.ORIGIN_E), "y": round(n - M.ORIGIN_N),
            "h": num(r["station_height_masl"]), "in_map": B[0] <= e <= B[2] and B[1] <= n <= B[3],
            "time": t.astimezone(ZH).isoformat(timespec="minutes"),
            "t": num(last["tre200s0"]), "rh": num(last.get("ure200s0")), "td": num(last.get("tde200s0")),
            "wind": num(last.get("fu3010z0")), "gust": num(last.get("fu3010z1")), "dir": num(last.get("dkl010z0")),
            "precip_1h": round(sum(num(d.get("rre150z0")) or 0 for d in hour), 1),
            "sun_1h": round(sum(num(d.get("sre000z0")) or 0 for d in hour)),
            "snow_cm": num(last.get("htoauts0")),
        })
    return out


def radar(now):
    """The latest radar precipitation rate over the map (mm/h, 1 km cells, rows from the north)."""
    import h5py
    import pyproj
    for day in (now.date(), now.date() - dt.timedelta(days=1)):
        try:
            assets = stac_assets(f"{RADAR}/items/{day:%Y%m%d}-ch")
        except Exception as e:
            print(f"   no radar item for {day}: {e}", file=sys.stderr)
            continue
        names = sorted(k for k in assets if k.startswith("rzc") and k.endswith(".h5"))
        if not names:
            continue
        raw = get(assets[names[-1]]["href"])
        with h5py.File(io.BytesIO(raw), "r") as f:
            where = dict(f["where"].attrs)
            what = {k: (v.decode() if isinstance(v, bytes) else v) for k, v in f["dataset1/what"].attrs.items()}
            dwhat = dict(f["dataset1/data1/what"].attrs)
            data = f["dataset1/data1/data"][()].astype(np.float64)
        proj = where["projdef"].decode() if isinstance(where["projdef"], bytes) else where["projdef"]
        x0, y1 = pyproj.Transformer.from_crs("EPSG:4326", proj, always_xy=True).transform(
            where["UL_lon"], where["UL_lat"])
        res = float(where["xscale"])
        x0, y1 = round(x0 / res) * res, round(y1 / res) * res
        c0, r0 = int(round((B[0] - x0) / res)), int(round((y1 - B[3]) / res))
        nx, ny = int(round((B[2] - B[0]) / res)), int(round((B[3] - B[1]) / res))
        sub = data[r0:r0 + ny, c0:c0 + nx] * float(dwhat.get("gain", 1.0)) + float(dwhat.get("offset", 0.0))
        if sub.shape != (ny, nx):
            raise RuntimeError(f"radar window {sub.shape}, expected {(ny, nx)}")
        t = dt.datetime.strptime(what["enddate"] + what["endtime"], "%Y%m%d%H%M%S").replace(tzinfo=UTC)
        cells = [None if not np.isfinite(v) else (0 if v < 0.05 else round(float(v), 1)) for v in sub.ravel()]
        return {"time": t.astimezone(ZH).isoformat(timespec="minutes"), "product": "RZC", "file": names[-1],
                "res": res, "w": nx, "h": ny, "bounds": local_bounds(), "mmh": cells}
    return None


def local_bounds():
    return [B[0] - M.ORIGIN_E, B[1] - M.ORIGIN_N, B[2] - M.ORIGIN_E, B[3] - M.ORIGIN_N]


# ----------------------------------------------------------------------------- main
def main(live_dir, cache_dir=None):
    live_dir = Path(live_dir)
    now = dt.datetime.now(UTC)
    print("weather: forecast points")
    pts = points()
    keys = sorted(pts, key=lambda k: -(pts[k]["h"] or 0))
    run, start, values = forecast(now, pts, cache_dir)
    hours = [utc_key(start + dt.timedelta(hours=k)) for k in range(HOURS)]
    keys = [k for k in keys if f"{k[0]}|{k[1]}" in values["t"]]
    seen, plist = set(), []
    for k in keys:                                 # a point that is in the file twice (two types): once
        if k[0] in seen:
            continue
        seen.add(k[0])
        plist.append(k)

    def series(key, k):
        _, scale, dec = PARAMS[key]
        v = values[key].get(f"{k[0]}|{k[1]}", {})
        return [None if v.get(h) is None else round(v[h] * scale, dec) if dec else round(v[h] * scale) for h in hours]

    out = {
        "kind": "live",
        "run": dt.datetime.strptime(run, "%Y%m%d%H%M").replace(tzinfo=UTC).astimezone(ZH).isoformat(timespec="minutes"),
        "start": start.astimezone(ZH).isoformat(timespec="seconds"), "step_h": 1, "n": HOURS,
        "points": [{k2: pts[k][k2] for k2 in ("id", "name", "type", "x", "y", "h", "station")} for k in plist],
    }
    for key in PARAMS:
        if key != "fzl":
            out[key] = [series(key, k) for k in plist]
    fz = [series("fzl", k) for k in plist]
    out["fzl"] = [round(statistics.median(c)) if (c := [r[i] for r in fz if r[i] is not None]) else None
                  for i in range(HOURS)]
    hs = [pts[k]["h"] for k in plist]
    out["fog_top"], out["cloud_base"], out["cloud_top"] = [], [], []
    for i in range(HOURS):
        fog, base = layers(hs, [row[i] for row in out["low"]])
        out["fog_top"].append(fog)
        out["cloud_base"].append(base)
        out["cloud_top"].append(None)             # above the highest point: unknown
    print("weather: stations now")
    out["now"] = stations_now()
    print("weather: radar")
    try:
        out["radar"] = radar(now)
    except Exception as e:                         # no radar: the page uses the forecast's precipitation
        print(f"   radar: {e}", file=sys.stderr)
        out["radar"] = None
    out["check"] = []
    for s in out["now"]:
        k = next((i for i, p in enumerate(plist) if pts[p]["station"] == s["abbr"]), None)
        if k is not None and out["t"][k][0] is not None:
            out["check"].append({"abbr": s["abbr"], "measured_t": s["t"], "forecast_t": out["t"][k][0],
                                 "measured_wind": s["wind"], "forecast_wind": out["wind"][k][0]})
    out["updated"] = dt.datetime.now(ZH).isoformat(timespec="seconds")
    out["source"] = ("MeteoSwiss open data (CC BY 4.0): local forecasts (ogd-local-forecasting), automatic "
                     "stations (ogd-smn), precipitation radar (ogd-radar-precip, RZC)")
    live_dir.mkdir(parents=True, exist_ok=True)
    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    write_atomic(live_dir / "weather.json", text + "\n")

    fogs = [(hours[i], v) for i, v in enumerate(out["fog_top"]) if v]
    bases = [(hours[i], v) for i, v in enumerate(out["cloud_base"]) if v]
    print(f"   {len(plist)} points, {HOURS} hours from {out['start'][:16]}, forecast of {out['run'][:16]}; "
          f"freezing level now {out['fzl'][0]} m")
    print(f"   fog top in {len(fogs)} hours ({', '.join(f'{h[6:8]}. {h[8:10]}h {v} m' for h, v in fogs[:4])}"
          f"{' ...' if len(fogs) > 4 else ''}); cloud base in {len(bases)} hours")
    for c in out["check"]:
        print(f"   {c['abbr']} now: measured {c['measured_t']} °C, {c['measured_wind']} km/h; "
              f"forecast {c['forecast_t']} °C, {c['forecast_wind']} km/h")
    r = out["radar"]
    if r:
        wet = [v for v in r["mmh"] if v]
        print(f"   radar {r['time'][11:16]}: precipitation on {len(wet)} of {len(r['mmh'])} km², "
              f"at most {max(wet, default=0)} mm/h")
    print(f"   weather.json {len(text) / 1024:.0f} KB")
    return out


if __name__ == "__main__":
    main(ROOT / "map" / "live", ROOT / ".cache" / "live")
