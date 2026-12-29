"""The live map's job. It writes the small files the page polls, in map/live/.

    python -I tools/live/update_live.py demo      # ids.csv, demo/<scenario>.json, status.json
    python -I tools/live/update_live.py weather   # weather.json from MeteoSwiss open data
    python -I tools/live/update_live.py snow      # snow.webp and snow.json: satellite and stations
    python -I tools/live/update_live.py check [feed.json]   # feed against the id table

On a schedule: status every minute (the demo's: every 10), weather every 10, snow once a day. Every file
says when it was made. The page reads only these files, from its own site: it never calls another one.

Status. Until the resort's own status system is connected, status.json is a demo: a typical
day on the real clock. demo/<scenario>.json are the scenarios of the page's menu, each with its own
clock and weather. All demo files carry a "demo" block, and the page then says "Demo, not the
real status". The ids in status.json are the map's ids (OpenSkiMap ids, 10 characters, in
features.json). When the resort's feed arrives, from_resort() translates its ids with ids.csv.

The feed format (the contract with the resort; times are Swiss time):
  {"updated": "2026-12-21T08:42:00+01:00",
   "lifts":  [{"id": "...", "state": "open|closed|hold|later", "opens": "08:30", "closes": "16:15",
               "note": "wind", "wait": 8}],
   "slopes": [{"id": "...", "state": "open|closed", "groomed": "2026-12-21T05:30+01:00"}],
   "trails": [{"id": "...", "state": "open|closed", "opens": "09:00", "closes": "22:00"}],
   "snow":   {"valley_cm": 50, "mountain_cm": 95, "new_24h_cm": 16}}
A lift or slope missing from the feed is "unknown" on the map, never "open". Slopes and trails
without hours open with the first lift and close with the last. "wait" is optional: the minutes in the
queue now, at an open lift. The page shows them, and the route planner uses them in place of its estimate.
"""
import csv
import datetime as dt
import hashlib
import io
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[2]
MAP = ROOT / "map"
LIVE = MAP / "live"
CACHE = ROOT / ".cache" / "live"
ZH = ZoneInfo("Europe/Zurich")

sys.path.insert(0, str(Path(__file__).resolve().parent))
from livefiles import write_atomic  # noqa: E402  (tools/live/livefiles.py)

RESORT = "Arosa Lenzerheide"

LIFT_LAYERS = {"lift_cable_car", "lift_gondola", "lift_chair", "lift_drag", "lift_carpet", "lift_funicular"}
SLOPE_LAYERS = {"slope_easy", "slope_intermediate", "slope_difficult", "slope_other", "ski_route", "snow_park"}
TRAIL_LAYERS = {"sled", "nordic", "winter_hike"}
# The resort counts 43 lifts: its cable cars, gondolas, chairlifts and drag lifts. It leaves out the
# magic carpets and the Tschuggen Express funicular (a hotel's), and so does the map's count.
COUNTED = {"cable_car", "gondola", "chair_lift", "t-bar", "platter", "rope_tow"}
# Demo opening hours (Swiss time) by lift type: not the resort's timetable.
HOURS = {"cable_car": ("08:15", "16:30"), "gondola": ("08:30", "16:30"), "chair_lift": ("08:45", "16:15"),
         "t-bar": ("09:00", "16:00"), "platter": ("09:00", "16:00"), "rope_tow": ("09:00", "16:00"),
         "magic_carpet": ("09:00", "16:00"), "funicular": ("08:00", "17:00")}
HOURS_BY_NAME = {"Urdenbahn": ("08:45", "16:00"), "Rothorn 2": ("08:45", "16:00")}
# Demo queues: minutes at the busiest hour, by lift, else by type; and how full each hour is (rush in the
# morning, quiet at lunch, the way home). Made up, like the hours.
QUEUE = {"cable_car": 8, "gondola": 6, "chair_lift": 4, "t-bar": 2, "platter": 2, "rope_tow": 1, "funicular": 3}
QUEUE_BY_NAME = {"Rothorn 1": 14, "Urdenbahn": 12, "Weisshornbahn 1. Sektion": 11, "Weisshornbahn 2. Sektion": 9,
                 "Hörnli-Express": 9, "Weisshorn Speed": 8, "Panoramabahn Heidbüel": 7, "Kulm": 6}
RUSH = [(8.25, .5), (9.5, 1), (10.5, .9), (12, .45), (13, .4), (14, .7), (15.25, .8), (16.5, .4)]


# ----------------------------------------------------------------------------- the map's objects
def decode(g):
    out = []
    for part in g:
        x = y = h = 0
        pts = []
        for k in range(0, len(part), 3):
            x += part[k]
            y += part[k + 1]
            h += part[k + 2]
            pts.append((x / 10, y / 10, h / 10))
        out.append(pts)
    return out


def plen(p):
    return sum(math.dist(a, b) for a, b in zip(p, p[1:]))


def info(f, key):
    for k, v in f.get("i", []):
        if k == key:
            return v
    return None


def load_objects():
    """Lifts, slopes and trails of the map, by id (one object may be several features)."""
    F = json.loads((MAP / "data" / "features.json").read_text())
    objs = {}
    for f in F["features"]:
        if "id" not in f or f["l"] == "freeride":       # tours nobody marks or secures: the resort says nothing about them
            continue
        o = objs.setdefault(f["id"], {"id": f["id"], "layers": [], "name": f["n"], "sa": f.get("sa"),
                                      "number": info(f, "Number"), "length": 0.0, "pts": [], "outline": True})
        o["layers"].append(f["l"])
        parts = decode(f["g"])
        if not f.get("ol"):
            o["outline"] = False
            o["length"] += sum(plen(p) for p in parts)
        o["pts"] += [q for p in parts for q in p]
        if "lift" in f:
            o["lift"] = f["lift"]
            p = parts[0]
            o["bottom"], o["top"] = (p[0], p[-1]) if p[0][2] <= p[-1][2] else (p[-1], p[0])
    for o in objs.values():
        o["layers"] = sorted(set(o["layers"]))
        L = set(o["layers"])
        o["kind"] = "lift" if L & LIFT_LAYERS else "slope" if L & SLOPE_LAYERS else "trail"
        pts = o["pts"]
        o["x"] = sum(p[0] for p in pts) / len(pts)
        o["y"] = sum(p[1] for p in pts) / len(pts)
        if "top" not in o:
            o["top"] = max(pts, key=lambda p: p[2])
            o["bottom"] = min(pts, key=lambda p: p[2])
        o["side"] = "Connection" if o["name"] == "Urdenbahn" else "Arosa" if o["x"] > 1200 else "Lenzerheide"
    lifts = [o for o in objs.values() if o["kind"] == "lift"]
    for o in objs.values():
        # the nearest lift: the one that brings skiers to this slope's top, roughly
        if o["kind"] == "lift":
            o["resort"] = o["sa"] == RESORT
            continue
        tx, ty = o["top"][0], o["top"][1]
        best, bd = None, 1e9
        for lf in lifts:
            for p in lf["pts"]:
                d = math.hypot(p[0] - tx, p[1] - ty)
                if d < bd:
                    best, bd = lf, d
        o["near_lift"], o["near_d"] = best["id"], bd
        if o["sa"]:
            o["resort"] = o["sa"] == RESORT
        else:   # no ski area in OpenSkiMap: the resort's if its nearest lift is, and not far off
            o["resort"] = best["sa"] == RESORT and bd < (1500 if o["kind"] == "slope" else 3000)
    return objs


def write_ids(objs):
    """map/live/ids.csv: every lift, slope and trail of the map. Fill in resort_id by hand."""
    LIVE.mkdir(parents=True, exist_ok=True)
    rows = sorted(objs.values(), key=lambda o: ({"lift": 0, "slope": 1, "trail": 2}[o["kind"]],
                                                not o["resort"], o["side"], o["name"] or "~", o["id"]))
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["resort_id", "map_id", "kind", "layers", "name", "number", "ski_area", "side",
                "in_resort", "counted", "length_m", "bottom_m", "top_m"])
    for o in rows:
        counted = o["kind"] == "lift" and o["resort"] and o["lift"]["type"] in COUNTED
        w.writerow(["", o["id"], o["kind"], " ".join(o["layers"]), o["name"], o["number"] or "", o["sa"] or "",
                    o["side"], "yes" if o["resort"] else "no", "yes" if counted else "",
                    round(o["length"]), round(o["bottom"][2]), round(o["top"][2])])
    (LIVE / "ids.csv").write_text(buf.getvalue())
    c = Counter((o["kind"], o["resort"]) for o in objs.values())
    print(f"   ids.csv: {len(rows)} rows; in the resort: {c[('lift', True)]} lifts, {c[('slope', True)]} slopes, "
          f"{c[('trail', True)]} trails; elsewhere: {c[('lift', False)]} lifts, {c[('slope', False)]} slopes, "
          f"{c[('trail', False)]} trails")


# ----------------------------------------------------------------------------- demo scenarios
def rnd(*key):
    """A stable number in [0, 1) for this key: the demo files only change when the map does."""
    return int(hashlib.sha1("|".join(map(str, key)).encode()).hexdigest()[:8], 16) / 2 ** 32


def iso(d):
    return d.isoformat(timespec="seconds")


def lift_hours(o, closes_late=None):
    opens, closes = HOURS_BY_NAME.get(o["name"], HOURS[o["lift"]["type"]])
    return opens, closes_late or closes


def queue(o, clock):
    """Minutes in the queue in the demo; outside the day's hours, as at 11:00 (for a page with ?clock=)."""
    h = clock.hour + clock.minute / 60
    if not RUSH[0][0] <= h <= RUSH[-1][0]:
        h = 11
    k = next(k for k in range(1, len(RUSH)) if h <= RUSH[k][0])
    (h0, a), (h1, b) = RUSH[k - 1], RUSH[k]
    top = QUEUE_BY_NAME.get(o["name"], QUEUE.get(o["lift"]["type"], 0)) * (0.7 + 0.6 * rnd("queue", o["id"]))
    return round(top * (a + (b - a) * (h - h0) / (h1 - h0)))


def groomed(day, o):
    m = 270 + int(rnd("groomed", o["id"]) * 135)          # 04:30 .. 06:45
    return iso(dt.datetime.combine(day, dt.time(m // 60, m % 60), ZH))


def weather_block(clock, hours):
    """A demo forecast in the format of weather.json: hourly values at the forecast points."""
    pts = DEMO_POINTS
    n = len(hours)
    fc = {"run": iso(clock), "start": iso(clock.replace(minute=0, second=0)), "step_h": 1, "n": n,
          "points": [{"id": p[0], "name": p[1], "x": p[2], "y": p[3], "h": p[4]} for p in pts]}
    for key in ("t", "wind", "gust", "dir", "precip", "low", "mid", "high", "sun"):
        fc[key] = []
        for p in pts:
            fc[key].append([round(hh[key](p[4]) if callable(hh[key]) else hh[key], 1) for hh in hours])
    fc["fzl"] = [round(hh["fzl"]) for hh in hours]
    fc["fog_top"] = [hh.get("fog_top") for hh in hours]
    fc["cloud_base"] = [hh.get("cloud_base") for hh in hours]
    fc["cloud_top"] = [hh.get("cloud_top") for hh in hours]
    return fc


# forecast points of MeteoSwiss in the map: id, name, x, y (local m), height
DEMO_POINTS = [
    ("688", "Aroser Rothorn", 1230, -1401, 2980), ("691", "Tiejer Flue", 10310, 3651, 2781),
    ("580", "Ramozhütte SAC", 3533, -2112, 2293), ("1", "Arosa", 6031, 4830, 1878),
    ("615", "Lenzerheide", -3050, 216, 1550), ("861", "Valbella", -3364, 385, 1568),
    ("638", "Tschiertschen", 539, 7679, 1273), ("10794", "Chur", -5354, 11105, 595),
]


def temp_at(t_ref, h_ref, lapse=0.0065, inversion=None):
    """Temperature at height h: a lapse rate, or an inversion below a height."""
    def f(h):
        t = t_ref - lapse * (h - h_ref)
        if inversion and h < inversion[0]:
            t = min(t, inversion[1] - 0.002 * (inversion[0] - h))
        return t
    return f


def hourly(start, n, fn):
    return [fn(start + dt.timedelta(hours=k), k) for k in range(n)]


SCENARIOS = {}


def scenario(fn):
    SCENARIOS[fn.__name__] = fn
    return fn


def base_feed(objs, clock_day, lift_rule, slope_rule, trail_rule):
    lifts, slopes, trails = [], [], []
    states = {}
    for o in sorted(objs.values(), key=lambda o: o["id"]):
        if not o["resort"] or o["kind"] != "lift":
            continue
        st, note, opens, closes = lift_rule(o)
        states[o["id"]] = st
        rec = {"id": o["id"], "state": st, "opens": opens, "closes": closes}
        if note:
            rec["note"] = note
        lifts.append(rec)
    for o in sorted(objs.values(), key=lambda o: o["id"]):
        if not o["resort"] or o["kind"] == "lift":
            continue
        if o["kind"] == "slope":
            st = slope_rule(o, states.get(o["near_lift"], "unknown"))
            rec = {"id": o["id"], "state": st}
            if st == "open" and "ski_route" not in o["layers"]:
                rec["groomed"] = groomed(clock_day, o)
            slopes.append(rec)
        else:
            trails.append({"id": o["id"], "state": trail_rule(o)})
    return {"lifts": lifts, "slopes": slopes, "trails": trails}


# the slopes between Arosa and Lenzerheide, and to the Hörnli-Express: the first that a resort opens
LINK = {"Urdenfürggli", "Motta", "Bischofsboden", "Hörnli Traverse", "Strada Oberer Teil", "Strada Unterer Teil",
        "Carmenna Tal - Hörnli-Express Tal"}


@scenario
def today(objs, now):
    """A typical day, on the real clock (the page applies the hours)."""
    day = now.date()

    def lift(o):
        opens, closes = lift_hours(o)
        if o["name"] in ("Pradaschier", "Tomeli", "Fastatsch"):
            return "closed", None, opens, closes
        if o["name"] == "Rothorn 2":
            return "hold", "wind at the summit", opens, closes
        if o["name"] == "Scalottas":
            return "later", None, "11:00", closes
        return "open", None, opens, closes

    def slope(o, ls):
        if ls in ("closed", "unknown"):
            return "closed"
        if o["name"] in LINK:
            return "open"
        black = "slope_difficult" in o["layers"] or "ski_route" in o["layers"]
        return "closed" if rnd("today", o["id"]) < (0.25 if black else 0.06) else "open"

    feed = base_feed(objs, day, lift, slope, lambda o: "closed" if rnd("today-t", o["id"]) < 0.08 else "open")
    feed["snow"] = {"valley_cm": 45, "mountain_cm": 90, "new_24h_cm": 16}
    feed["demo"] = {"scenario": "today", "title": "Typical day, real clock", "clock": None,
                    "text": "A typical day: most lifts open, one stopped for wind, one opening at 11:00. "
                            "The page applies the opening hours to the real Swiss time.",
                    "weather": "live"}
    return feed


@scenario
def early(objs, now):
    """Early season: only the upper lifts run, on made snow; sunny, fog in the valleys."""
    clock = dt.datetime(2026, 12, 5, 10, 40, tzinfo=ZH)
    access = {"Rothorn 1", "Weisshornbahn 1. Sektion", "Hörnli-Express", "Tschuggen Express"}

    def lift(o):
        opens, closes = lift_hours(o)
        if o["name"] in access or o["bottom"][2] >= 1900:
            return "open", None, opens, closes
        return "closed", "season starts 13 Dec", opens, closes

    def slope(o, ls):
        return "open" if ls == "open" and o["bottom"][2] >= 1850 and "ski_route" not in o["layers"] else "closed"

    feed = base_feed(objs, clock.date(), lift, slope, lambda o: "open" if o["bottom"][2] > 1700 else "closed")
    feed["snow"] = {"valley_cm": 5, "mountain_cm": 45, "new_24h_cm": 0}
    feed["demo"] = {"scenario": "early", "title": "Early season", "clock": iso(clock),
                    "text": "Early December: the upper lifts run on made snow, the valleys are green "
                            "and full of fog.", "snow_line": 1750,
                    "weather": weather_block(clock, hourly(clock, 48, lambda t, k: {
                        "t": temp_at(1.0 + 3 * math.sin((t.hour - 9) / 24 * 2 * math.pi), 2000, inversion=(1150, -1.0)),
                        "wind": lambda h: 8 + h / 300, "gust": lambda h: 15 + h / 150, "dir": 320,
                        "precip": 0, "low": lambda h: 95 if h < 1100 else 0, "mid": 0, "high": 10,
                        "sun": lambda h: 0 if h < 1100 else (60 if 9 <= t.hour < 16 else 0),
                        "fzl": 2900, "fog_top": 1150}))}
    return feed


@scenario
def powder(objs, now):
    """Powder day: 40 cm overnight, blue sky; the upper lifts open after avalanche control."""
    clock = dt.datetime(2027, 1, 12, 9, 25, tzinfo=ZH)
    later = {"Rothorn 2": "11:00", "Weisshornbahn 2. Sektion": "10:30", "Urdenbahn": "10:00",
             "Brüggerhorn": "10:15", "Weisshorn Speed": "09:45"}

    def lift(o):
        opens, closes = lift_hours(o)
        if o["name"] in later:
            return "later", "avalanche control", later[o["name"]], closes
        return "open", None, opens, closes

    def slope(o, ls):
        if ("slope_difficult" in o["layers"] or "ski_route" in o["layers"]) and o["top"][2] > 2300:
            return "closed"
        return "open" if ls != "unknown" else "closed"

    feed = base_feed(objs, clock.date(), lift, slope, lambda o: "open")
    feed["snow"] = {"valley_cm": 75, "mountain_cm": 140, "new_24h_cm": 40}
    feed["demo"] = {"scenario": "powder", "title": "Powder day", "clock": iso(clock),
                    "text": "40 cm of new snow overnight and a blue sky. The upper lifts open once the "
                            "avalanche control is done.", "snow_line": 550,
                    "weather": weather_block(clock, hourly(clock, 48, lambda t, k: {
                        "t": temp_at(-9.0 + 4 * math.sin((t.hour - 9) / 24 * 2 * math.pi), 2000),
                        "wind": lambda h: 5 + h / 250, "gust": lambda h: 10 + h / 120, "dir": 40,
                        "precip": 0, "low": 0, "mid": 0, "high": 5 if k < 30 else 40,
                        "sun": 60 if 9 <= t.hour < 16 else 0, "fzl": 600}))}
    return feed


@scenario
def storm(objs, now):
    """Storm: snowfall and strong wind; the exposed lifts stop, the lower ones run."""
    clock = dt.datetime(2027, 1, 23, 11, 20, tzinfo=ZH)
    closed = {"Rothorn 2", "Weisshornbahn 2. Sektion", "Urdenbahn"}
    hold = {"Weisshornbahn 1. Sektion", "Brüggerhorn", "Hörnli", "Urdenfürggli", "Weisshorn Speed", "Plattenhorn"}

    def lift(o):
        opens, closes = lift_hours(o)
        if o["name"] in closed:
            return "closed", "storm", opens, closes
        if o["name"] in hold or o["top"][2] > 2350:
            return "hold", "wind", opens, closes
        return "open", None, opens, closes

    def slope(o, ls):
        return "closed" if o["top"][2] > 2350 or ls in ("closed", "unknown") else "open"

    def hour(t, k):
        p = max(0.0, 3.5 - k * 0.15)             # the storm eases over the day, tomorrow is clear
        clear = k > 26
        # the summits in the storm (about 80 km/h, gusts 135), the valleys sheltered
        wind = lambda h: max(10.0, (h - 900) / 26) * (0.4 if clear else 1)   # noqa: E731
        return {"t": temp_at(-6.0 + (3 if clear else 0), 2000), "wind": wind,
                "gust": lambda h: wind(h) * 1.6 + 8, "dir": 280,
                "precip": lambda h: p * (0.6 + h / 5000), "low": 0 if clear else 90, "mid": 20 if clear else 100,
                "high": 30 if clear else 100, "sun": 50 if clear and 9 <= t.hour < 16 else 0, "fzl": 900,
                "cloud_base": None if clear else 1650, "cloud_top": None if clear else 3400}

    feed = base_feed(objs, clock.date(), lift, slope, lambda o: "closed" if o["kind"] == "trail" and "sled" in o["layers"] else "open")
    feed["snow"] = {"valley_cm": 60, "mountain_cm": 120, "new_24h_cm": 25}
    feed["demo"] = {"scenario": "storm", "title": "Storm", "clock": iso(clock),
                    "text": "Snowfall and gusts over 90 km/h at the summits: the cable cars and the exposed "
                            "chairlifts stop, the lower lifts keep running. Tomorrow is clear.", "snow_line": 750,
                    "weather": weather_block(clock, hourly(clock, 48, hour))}
    return feed


@scenario
def spring(objs, now):
    """Spring skiing: warm and sunny, green valleys, snow from about 1800 m."""
    clock = dt.datetime(2027, 3, 27, 13, 30, tzinfo=ZH)

    def lift(o):
        opens, closes = lift_hours(o, closes_late="16:45" if o["lift"]["type"] in ("cable_car", "gondola") else None)
        if o["bottom"][2] < 1530 and o["lift"]["type"] not in ("gondola", "cable_car"):
            return "closed", "no snow", opens, closes
        return "open", None, opens, closes

    def slope(o, ls):
        return "open" if ls == "open" and o["bottom"][2] >= 1560 else "closed"

    feed = base_feed(objs, clock.date(), lift, slope, lambda o: "open" if o["bottom"][2] > 1800 else "closed")
    feed["snow"] = {"valley_cm": 0, "mountain_cm": 110, "new_24h_cm": 0}
    feed["demo"] = {"scenario": "spring", "title": "Spring", "clock": iso(clock),
                    "text": "Late March: sun, 8 °C in the valley, snow from about 1800 m. The lowest "
                            "slopes are closed, the upper ones are open into the afternoon.", "snow_line": 1800,
                    "weather": weather_block(clock, hourly(clock, 48, lambda t, k: {
                        "t": temp_at(2.0 + 5 * math.sin((t.hour - 9) / 24 * 2 * math.pi), 2000),
                        "wind": lambda h: 6 + h / 300, "gust": lambda h: 12 + h / 150, "dir": 200,
                        "precip": 0, "low": 0, "mid": 10, "high": 20, "sun": 60 if 7 <= t.hour < 19 else 0,
                        "fzl": 2900}))}
    return feed


@scenario
def evening(objs, now):
    """Evening: the lifts have closed, the cabins are parked; the lit toboggan run is open."""
    clock = dt.datetime(2026, 12, 21, 17, 25, tzinfo=ZH)

    def lift(o):
        opens, closes = lift_hours(o)
        return "closed", "closed for today", opens, closes

    def slope(o, ls):
        return "closed"

    feed = base_feed(objs, clock.date(), lift, slope,
                     lambda o: "open" if "sled" in o["layers"] and o["side"] == "Arosa" else "closed")
    for rec in feed["trails"]:            # the lit toboggan run: open into the night
        if rec["state"] == "open":
            rec.update(opens="09:00", closes="22:00")
    feed["snow"] = {"valley_cm": 45, "mountain_cm": 90, "new_24h_cm": 0}
    feed["demo"] = {"scenario": "evening", "title": "Evening", "clock": iso(clock),
                    "text": "After closing time: the lifts stand still, the cabins are parked in the "
                            "stations, the slopes are being groomed. The toboggan run in Arosa is open.",
                    "snow_line": 1150,
                    "weather": weather_block(clock, hourly(clock, 48, lambda t, k: {
                        "t": temp_at(-5.0 + 3 * math.sin((t.hour - 9) / 24 * 2 * math.pi), 2000),
                        "wind": lambda h: 6 + h / 300, "gust": lambda h: 12 + h / 150, "dir": 300,
                        "precip": 0, "low": 0, "mid": 0, "high": 10, "sun": 60 if 9 <= t.hour < 16 else 0,
                        "fzl": 1300}))}
    return feed


def demo():
    objs = load_objects()
    write_ids(objs)
    now = dt.datetime.now(ZH).replace(microsecond=0)
    (LIVE / "demo").mkdir(parents=True, exist_ok=True)
    for name, fn in SCENARIOS.items():
        feed = fn(objs, now)
        clock = feed["demo"]["clock"]
        for r in feed["lifts"]:
            if r["state"] == "open":
                r["wait"] = queue(objs[r["id"]], now if clock is None else dt.datetime.fromisoformat(clock))
        feed = {"updated": iso(now if clock is None else dt.datetime.fromisoformat(clock) - dt.timedelta(minutes=2)),
                **feed}
        txt = json.dumps(feed, ensure_ascii=False, separators=(",", ":"))
        write_atomic(LIVE / "demo" / f"{name}.json", txt)
        if name == "today":
            write_atomic(LIVE / "status.json", txt)
        n = Counter(r["state"] for r in feed["lifts"])
        s = Counter(r["state"] for r in feed["slopes"])
        print(f"   demo/{name}.json: {len(txt) / 1000:.0f} KB; lifts {dict(n)}; slopes {dict(s)}")
    index = [{"name": n, "title": json.loads((LIVE / "demo" / f"{n}.json").read_text())["demo"]["title"]} for n in SCENARIOS]
    write_atomic(LIVE / "demo" / "index.json", json.dumps(index, ensure_ascii=False, indent=1))
    print("   status.json = demo/today.json; demo/index.json lists the scenarios")


# ----------------------------------------------------------------------------- the resort's feed
def read_ids():
    with open(LIVE / "ids.csv", newline="") as fh:
        return list(csv.DictReader(fh))


def from_resort(feed):
    """Translate a feed in the contract format, with the resort's ids, to the map's ids."""
    table = defaultdict(list)
    for r in read_ids():
        for rid in r["resort_id"].split():
            table[rid].append(r["map_id"])
    out = {"updated": feed["updated"], "lifts": [], "slopes": [], "trails": [], "snow": feed.get("snow")}
    misses = []
    for key in ("lifts", "slopes", "trails"):
        for rec in feed.get(key, []):
            ids = table.get(str(rec["id"]))
            if not ids:
                misses.append(f"{key[:-1]} {rec['id']}")
                continue
            for mid in ids:
                out[key].append({**rec, "id": mid})
    return out, misses


def check(path=None):
    """Every feed id has a map id, and every resort lift on the map is in the feed."""
    objs = load_objects()
    feed = json.loads(Path(path).read_text()) if path else json.loads((LIVE / "status.json").read_text())
    if "demo" not in feed:
        feed, misses = from_resort(feed)
        print(f"   feed ids without a map id: {misses or 'none'}")
    seen = {r["id"] for k in ("lifts", "slopes", "trails") for r in feed[k]}
    unknown = sorted(i for i in seen if i not in objs)
    missing = sorted(f"{o['name'] or o['id']} ({o['id']})" for o in objs.values()
                     if o["resort"] and o["kind"] == "lift" and o["id"] not in seen)
    print(f"   feed ids not on the map: {unknown or 'none'}")
    print(f"   resort lifts on the map without a feed record: {missing or 'none'}")
    return not unknown and not missing


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "demo"
    if what == "demo":
        demo()
    elif what == "weather":
        import weather  # noqa: E402  (tools/live/weather.py)
        weather.main(LIVE, CACHE)
    elif what == "snow":
        import snow  # noqa: E402  (tools/live/snow.py)
        snow.main(LIVE, CACHE)
    elif what == "check":
        sys.exit(0 if check(sys.argv[2] if len(sys.argv) > 2 else None) else 1)
    else:
        sys.exit(__doc__)
