# Live 3D ski map: a demo

![The map: the lifts and slopes of the ski area in 3D, with the day's status](screenshot.jpg)

The Arosa Lenzerheide ski area (Graubünden, Switzerland) in 3D, in the browser: which lifts and slopes are open, lifts that move while they run, snow where there is snow, and the weather on a switch.

**[Open the demo](https://carlitovital.github.io/live-ski-map-demo/)** · [auf Deutsch](https://carlitovital.github.io/live-ski-map-demo/?lang=de)

**This is an unofficial prototype.** It is not made by the ski area or its operators, and **its lift and slope status is made up**: don't plan a day on the mountain with it. On the typical day the weather and the snow are real, from MeteoSwiss and the Copernicus Sentinel-2 satellites; the other scenarios bring their own.

## The scenarios

The menu at the top of the map has them too. The typical day runs on the real clock, so in the evening the lifts are closed: `?clock=11:00` shows the same day at 11:00.

| Scenario | Link |
|---|---|
| Typical day, real clock | <https://carlitovital.github.io/live-ski-map-demo/> |
| Typical day, always at 11:00 | <https://carlitovital.github.io/live-ski-map-demo/?clock=11:00> |
| Early season | <https://carlitovital.github.io/live-ski-map-demo/?demo=early> |
| Powder day | <https://carlitovital.github.io/live-ski-map-demo/?demo=powder> |
| Storm | <https://carlitovital.github.io/live-ski-map-demo/?demo=storm> |
| Spring | <https://carlitovital.github.io/live-ski-map-demo/?demo=spring> |
| Evening | <https://carlitovital.github.io/live-ski-map-demo/?demo=evening> |

## How to read the map

- **Slopes** are blue, red, black and yellow like the signs beside them, with their number. Close up, white arrows point downhill.
- **Lifts** are violet, a colour no slope has. The lamp on a lift's sign says how it is: a green tick for open, a red cross for closed, an orange pause for on hold, an orange time for opens later. What is closed is grey and dashed.
- **Layers** has four views (skiing, sledging and hiking, travel and villages, all of it), and the slopes coloured by steepness instead: [for example here](https://carlitovital.github.io/live-ski-map-demo/?clock=11:00#look=steep).

## The app on the phone

Open [the demo](https://carlitovital.github.io/live-ski-map-demo/) on a phone: there it is an app, with four big tabs and buttons made for gloves. In the browser's menu, "Add to Home screen" gives it its own icon, and once loaded it also starts without a network. It shows the open lifts and the queues (made up here), when to set off for home at the latest, and an emergency page. **The emergency numbers are real:** 144, 1414 and 112 call for help.

The phone keeps your settings, your home, marked lifts, a meeting point and the day's sums, but no position. Settings > "Delete all of it" removes everything. The [privacy page](https://carlitovital.github.io/live-ski-map-demo/privacy.html) says it in full.

## The route planner

The **Route** button plans the way on skis: the fastest, without black, or blue only, on what is open. For example, [from slope 9a to lunch at the Tschuggenhütte](https://carlitovital.github.io/live-ski-map-demo/?clock=11:40#from=3857,3734,20cb072992&to=4894,3651): quickly over some red, or a little later on blue only. Your own location, if you allow it, stays in your browser. Whoever is not on the mountain can show an example location: tap the round location button.

The routes are suggestions on marked slopes, not safety advice, and their minutes are estimates.

## How it works

- `map/` is the whole page, as static files, with three.js included. No cookies, no tracking, no requests to other sites. `build_site.py` stamps a version into `sw.js`, so that a phone takes a new version whole.
- `.github/workflows/live-map.yml` runs the job and publishes the page on GitHub Pages. The plan says every 10 minutes; GitHub starts it only a few times a day, when it has room. `update_live.py demo` writes the demo status, `weather` the MeteoSwiss forecast, stations and radar, and `snow`, once a day, the snow cover seen by the satellite and the snow line from the stations.
- A source that fails leaves its last file in place, and the page shows how old it is.
- GitHub stops the schedule of a public repository after 60 days without a commit. Actions > Live map > Enable workflow starts it again.
- `map/live/ids.csv` lists every lift, slope and trail of the map, with a column for the ski area's own ids. That is where a real status feed would connect.

To show your name in the footer ("Prototype by …"), put it in the `<meta name="author">` line of `map/index.html`.

## Run it on your computer

The page alone, with the live files as they are:

```bash
python3 -m http.server 8000 -d map
```

Then open <http://localhost:8000/>. To refresh the live files (Python 3.12 or newer):

```bash
python3 -m venv .venv && .venv/bin/pip install -r tools/live/requirements.txt
```

```bash
for step in demo weather snow check; do .venv/bin/python -I tools/live/update_live.py $step; done
```

## Data and licences

The code has no open-source licence yet, so the usual copyright applies. three.js is © three.js authors, under the [MIT licence](map/vendor/three/LICENSE). The data keep their own licences:

- Lifts, slopes and trails: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), via [OpenSkiMap](https://openskimap.org). What this repository derives from them (in `map/data/features.json`, `map/live/ids.csv` and the demo status) is offered under the ODbL too.
- Terrain, buildings and names: © swisstopo (swissALTIRegio, swissALTI3D, swissBUILDINGS3D 3.0, swissNAMES3D).
- Forest: © BAFU / WSL, Swiss National Forest Inventory.
- Restaurants, shops and services: [Overture Maps Foundation](https://overturemaps.org), [CDLA-Permissive-2.0](https://cdla.dev/permissive-2-0/). Toilets, parking, viewpoints, roads, railways and water: © OpenStreetMap contributors (ODbL), via Overture Maps.
- Public transport: stops from the Federal Office of Transport (BAV); lines from the timetable of [opentransportdata.swiss](https://opentransportdata.swiss), via the [Mobility Database](https://mobilitydatabase.org).
- Weather and snow stations: source MeteoSwiss, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Snow from space: contains modified Copernicus Sentinel-2 data.
