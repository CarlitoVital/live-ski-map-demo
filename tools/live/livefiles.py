"""Writing a live file so that a browser never reads half of it, even while the web server serves the folder
the job writes into: the new file is written next to the old one under a hidden name (which build_site.py
leaves out), then put in its place in one step."""
import os
from pathlib import Path


def write_atomic(path, data):
    """Write data (str as UTF-8, or bytes) to path, replacing the old file in one step."""
    path = Path(path)
    tmp = path.with_name(f".{path.name}.tmp")
    if isinstance(data, str):
        data = data.encode("utf-8")
    try:
        with open(tmp, "wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
