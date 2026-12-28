"""Extents and sources of the browser map. Coordinates: Swiss LV95 (EPSG:2056), metres."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import config as C  # noqa: E402  (the scene's origin and terrain levels)

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache" / "map"        # raw downloads, not committed
OUT = ROOT / "map" / "data"            # what the browser loads

ORIGIN_E, ORIGIN_N = C.ORIGIN_E, C.ORIGIN_N

# The map: the 26 km "core" terrain square of the Blender scene (20 m grid from swissALTIRegio).
# It holds the whole ski area, Tschiertschen, Churwalden, Lantsch/Lenz and Chur, the
# public transport gateway (railway to Arosa, PostAuto to Lenzerheide).
MAP_BOUNDS = (2_752_000.0, 1_167_000.0, 2_778_000.0, 1_193_000.0)

# Detail texture: 16,384 m square (4,096 px at 4 m) around the ski area, from swissALTI3D 2 m.
# All Arosa Lenzerheide lifts and runs lie in E 2'757'394..2'772'336, N 1'172'776..1'187'069.
DETAIL_BOUNDS = (2_756_800.0, 1_171_700.0, 2_773_184.0, 1_188_084.0)
DETAIL_PX = 4096
OVERVIEW_PX = 4096

OVERTURE_RELEASE = "2026-12-16.0"
OVERTURE_TYPES = {
    # (theme, type): columns to read
    ("places", "place"): ["id", "geometry", "bbox", "names", "basic_category", "taxonomy",
                          "confidence", "websites", "addresses", "operating_status", "sources"],
    ("base", "infrastructure"): ["id", "geometry", "bbox", "names", "subtype", "class",
                                 "source_tags", "height", "wikidata"],
    ("base", "water"): ["id", "geometry", "bbox", "names", "subtype", "class", "is_intermittent"],
    ("transportation", "segment"): ["id", "geometry", "bbox", "names", "subtype", "class",
                                    "subclass", "routes", "road_flags", "rail_flags",
                                    "level_rules"],
}
# Swiss national timetable (GTFS) of 2026 from opentransportdata.swiss, as mirrored by the Mobility
# Database (feed 2898; the opentransportdata.swiss site itself needs a key)
GTFS_URL = ("https://storage.googleapis.com/storage/v1/b/mdb-latest/o/"
            "ch-unknown-swiss-federal-railways-sbb-gtfs-2898.zip?alt=media")
BAV_STOPS = ("https://data.geo.admin.ch/ch.bav.haltestellen-oev/haltestellen-oev/"
             "haltestellen-oev_2056_de.csv.zip")


def wgs84_bbox(b, pad_deg=0.002):
    from pyproj import Transformer
    t = Transformer.from_crs("EPSG:2056", "EPSG:4326", always_xy=True)
    xs, ys = t.transform([b[0], b[2], b[0], b[2]], [b[1], b[1], b[3], b[3]])
    return (min(xs) - pad_deg, min(ys) - pad_deg, max(xs) + pad_deg, max(ys) + pad_deg)
