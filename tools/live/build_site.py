"""The live demo as a static site, for GitHub Pages or any web server.

    python -I tools/live/build_site.py _site

Copies map/ (the page, its data and the live files) into the folder. The copy's page asks search engines
not to list it: the demo is not the resort's map, and should not be offered as one. Fails if a live file is
missing or does not read as JSON. It writes the version of the code and of the data (a hash of the files) and
the list of the code into sw.js, so that a phone that keeps the app takes a new version whole. While <meta name="author"> in map/index.html is empty or a [placeholder],
the pages name nobody, and this says so; with a name there, the privacy page has it too. Standard library only, so it runs anywhere the job runs.
"""
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MAP = ROOT / "map"
NEED = ["index.html", "app.js", "live.js", "route.js", "planner.js", "locate.js", "shell.js", "today.js", "geo.js",
        "look.js", "signs.js", "privacy.html", "style.css", "app.css", "sw.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "data/manifest.json", "data/features.json",
        "live/status.json", "live/weather.json", "live/snow.json", "live/snow.webp", "lang/en.json", "lang/de.json"]
JSON = ["manifest.webmanifest", "data/manifest.json", "live/status.json", "live/weather.json", "live/snow.json", "lang/en.json", "lang/de.json"]
NOINDEX = '<meta name="robots" content="noindex">'


def stamp(dest):
    """sw.js: which files belong together, and their version."""
    files = sorted(p.relative_to(dest).as_posix() for p in dest.rglob("*") if p.is_file())
    code = [f for f in files if not f.startswith(("live/", "data/", ".")) and f != "sw.js" and not f.endswith("LICENSE")]
    data = [f for f in files if f.startswith("data/")]

    def version(names):
        h = hashlib.sha256()
        for f in names:
            h.update(f.encode() + b"\0" + hashlib.sha256((dest / f).read_bytes()).digest())
        return h.hexdigest()[:12]
    sw = dest / "sw.js"
    text = sw.read_text(encoding="utf-8")
    line = "const CODE = 'dev', DATA = 'dev', FILES = [];"
    if text.count(line) != 1:
        sys.exit("sw.js: no line for the versions")
    sw.write_text(text.replace(line, f"const CODE = '{version(code)}', DATA = '{version(data)}', FILES = {json.dumps(code)};"), encoding="utf-8")
    return len(code)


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
    name = re.search(r'<meta name="author" content="([^"]+)">', html)              # as it stands there, so already escaped
    privacy = dest / "privacy.html"
    text = privacy.read_text(encoding="utf-8")
    for label in ("Verantwortlich", "Responsible"):                                 # the page's order: German, English
        text = text.replace('<p class="who"></p>\n  ', f'<p class="who">{label}: {name.group(1)}</p>\n  ' if name else "", 1)
    privacy.write_text(text.replace('<meta charset="utf-8">\n', '<meta charset="utf-8">\n' + NOINDEX + "\n", 1), encoding="utf-8")
    (dest / ".nojekyll").write_text("")               # served as it is, also from a branch
    kept = stamp(dest)

    if unnamed or '<meta name="author"' not in html:
        print('note: the page names nobody ("Prototype by ..." needs a name in the <meta name="author"> line '
              'of map/index.html)', file=sys.stderr)
    status = json.loads((MAP / "live/status.json").read_text(encoding="utf-8"))
    files = [f for f in dest.rglob("*") if f.is_file()]
    print(f"{dest}: {len(files)} files, {sum(f.stat().st_size for f in files) / 1e6:.1f} MB; "
          f"status of {status.get('updated', '?')}{' (demo)' if status.get('demo') else ''}; {kept} files of code for the phone")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
