"""The live demo as a static site, for GitHub Pages or any web server.

    python -I tools/live/build_site.py _site

Copies map/ (the page, its data and the live files) into the folder. The copy's page asks search engines
not to list it: the demo is not the resort's map, and should not be offered as one. Fails if a live file is
missing or does not read as JSON. While <meta name="author"> in map/index.html is empty or a [placeholder],
the page names nobody, and this says so. Standard library only, so it runs anywhere the job runs.
"""
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MAP = ROOT / "map"
NEED = ["index.html", "app.js", "live.js", "route.js", "planner.js", "locate.js", "style.css", "data/manifest.json", "data/features.json",
        "live/status.json", "live/weather.json", "live/snow.json", "live/snow.webp", "lang/en.json", "lang/de.json"]
JSON = ["data/manifest.json", "live/status.json", "live/weather.json", "live/snow.json", "lang/en.json", "lang/de.json"]
NOINDEX = '<meta name="robots" content="noindex">'


def main(dest):
    dest = Path(dest).resolve()
    if dest == MAP or MAP in dest.parents or dest == ROOT or dest in MAP.parents:
        sys.exit(f"{dest}: the site goes into a folder of its own, outside map/")
    missing = [p for p in NEED if not (MAP / p).is_file()]
    if missing:
        sys.exit(f"missing in map/: {', '.join(missing)}")
    for p in JSON:
        try:
            json.loads((MAP / p).read_text(encoding="utf-8"))
        except ValueError as e:
            sys.exit(f"map/{p} is not valid JSON: {e}")
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(MAP, dest, ignore=shutil.ignore_patterns(".*", "*.md", "__pycache__"))

    page = dest / "index.html"
    html = page.read_text(encoding="utf-8")
    if NOINDEX not in html:
        html, n = re.subn(r'(<meta charset="utf-8">\n)', r"\1" + NOINDEX + "\n", html, count=1)
        if n != 1:
            sys.exit("index.html: no <meta charset> line to put the noindex line after")
    html = re.sub(r'<meta name="claude:search"[^>]*>\n', "", html)                # only for the copy on claude.ai
    html, unnamed = re.subn(r'<meta name="author" content="\s*(?:\[[^"]*\])?\s*">\n', "", html)
    page.write_text(html, encoding="utf-8")
    (dest / ".nojekyll").write_text("")               # served as it is, also from a branch

    if unnamed or '<meta name="author"' not in html:
        print('note: the page names nobody ("Prototype by ..." needs a name in the <meta name="author"> line '
              'of map/index.html)', file=sys.stderr)
    status = json.loads((MAP / "live/status.json").read_text(encoding="utf-8"))
    files = [f for f in dest.rglob("*") if f.is_file()]
    print(f"{dest}: {len(files)} files, {sum(f.stat().st_size for f in files) / 1e6:.1f} MB; "
          f"status of {status.get('updated', '?')}{' (demo)' if status.get('demo') else ''}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
