"""Shared numbers for the data tools. build.py does not import this: it reads
data/manifest.json, which fetch_terrain.py writes from these values.

Coordinates: Swiss LV95 (EPSG:2056), metres. Heights: metres above sea level (LN02).
Scene (Blender) coordinates: X = E - ORIGIN_E, Y = N - ORIGIN_N, Z = height a.s.l.
minus Earth-curvature drop (see build.py), 1 Blender unit = 1 metre.
"""

# Scene origin: a round LV95 point at the centre of the Arosa Lenzerheide ski area.
# Source: extent of all Arosa Lenzerheide lifts and runs in OpenSkiMap
# (E 2'757'394..2'772'336, N 1'172'776..1'187'069) -> centre E 2'764'865, N 1'179'923.
ORIGIN_E = 2_765_000.0
ORIGIN_N = 1_180_000.0

# End spot of the camera move: on the snow beside the Lenzerheide (west) station of the
# Urdenbahn at Urdenfuerggli. Station point from OpenSkiMap/OSM: E 2'764'972, N 1'181'730,
# 2'556.6 m (published station height: 2'562 m, de.wikipedia "Urdenbahn").
# The detail patches below are centred here. Change it, re-run fetch_terrain.py.
END_SPOT_E = 2_765_000.0
END_SPOT_N = 1_181_700.0

# Terrain levels of detail. Each finer level sits in a hole cut in the coarser one.
# Bounds are (E_min, N_min, E_max, N_max) and are multiples of the coarser resolution,
# and every resolution divides the coarser one, so the meshes stitch without gaps.
LEVELS = {
    # name:     (resolution m, half-size m, centre E, centre N, source)
    # 400 km square: from 10 km up the horizon is 360 km away; past 200 km the haze hides the rest.
    "horizon": (500.0, 200_000.0, ORIGIN_E, ORIGIN_N, "copernicus_glo90"),
    "far":  (100.0, 60_000.0, ORIGIN_E, ORIGIN_N, "swissaltiregio"),   # the mountains around, 120 km square
    "core": (20.0, 13_000.0, ORIGIN_E, ORIGIN_N, "swissaltiregio"),    # the ski area, 26 km square
    # 6 km square east of the end spot: the Urden valley, Hoernli and the Weisshorn summit,
    # i.e. what the camera sees in the last seconds of the move.
    "mid":  (5.0, 3_000.0, 2_766_000.0, 1_182_000.0, "swissalti3d_2m"),
    # 1 m: 1 km around the end spot, and on west along the last 1.6 km of the camera's approach,
    # which it sees from 600 m and lower (at 5 m the slopes there looked soft). Half-size is (x, y).
    "near": (1.0, (1_100.0, 500.0), END_SPOT_E - 500.0, END_SPOT_N, "swissalti3d_0.5m"),
}

SOURCES = {
    # Copernicus DEM GLO-90 (ESA, free and open), 1 x 1 degree COG tiles on AWS Open Data;
    # {lat}/{lon} e.g. N46 / E009. Heights EGM2008 (within ~2 m of LN02 here: negligible at 500 m).
    "copernicus_glo90": "https://copernicus-dem-90m.s3.amazonaws.com/Copernicus_DSM_COG_30_{lat}_00_{lon}_00_DEM/Copernicus_DSM_COG_30_{lat}_00_{lon}_00_DEM.tif",
    "swissaltiregio": "https://data.geo.admin.ch/ch.swisstopo.swissaltiregio/swissaltiregio/swissaltiregio_2056_5728.tif",
    "swissalti3d_stac": "https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swissalti3d/items",
    "forest_mix": "https://data.geo.admin.ch/ch.bafu.landesforstinventar-waldmischungsgrad/landesforstinventar-waldmischungsgrad/landesforstinventar-waldmischungsgrad_2056.tif",
    "vhm_stac": "https://data.geo.admin.ch/api/stac/v0.9/collections/ch.bafu.landesforstinventar-vegetationshoehenmodell/items",
}

EARTH_RADIUS_M = 6_371_000.0
REFRACTION_K = 0.13  # standard terrestrial refraction coefficient
