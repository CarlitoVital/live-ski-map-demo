"""The terrain mesh of the browser map, and lines draped exactly on it.

The browser builds its mesh from the same 20 m grid (data/terrain_core.npz, heights in
0.1 m steps) and splits every grid cell the same way: triangles (v00, v10, v11) and
(v00, v11, v01), where v00 is the south-west corner. A line point inserted wherever the
line crosses a grid line or a cell diagonal therefore lies on the mesh, and the straight
piece between two such points stays inside one triangle: the line lies on the surface.

Local coordinates: x = E - ORIGIN_E, y = N - ORIGIN_N (metres; y points north).
"""
import json

import numpy as np

import map_config as M


class Grid:
    def __init__(self):
        man = json.loads((M.ROOT / "data" / "manifest.json").read_text())
        t = man["terrain"]["core"]
        self.meta = t
        self.q = np.load(M.ROOT / "data" / t["file"])["q"]           # (ny, nx), row 0 = south
        self.offset, self.step = float(t["offset"]), float(t["step"])
        self.z = self.offset + self.q.astype(np.float64) * self.step
        self.res = float(t["res"])
        self.nx, self.ny = int(t["nx"]), int(t["ny"])
        self.x0 = float(t["e0"]) - M.ORIGIN_E
        self.y0 = float(t["n0"]) - M.ORIGIN_N
        self.x1 = self.x0 + (self.nx - 1) * self.res
        self.y1 = self.y0 + (self.ny - 1) * self.res

    def inside(self, x, y):
        return (x >= self.x0) & (x <= self.x1) & (y >= self.y0) & (y <= self.y1)

    def height(self, x, y):
        """Height of the mesh (m a.s.l.) at local x, y: the triangle under the point."""
        x = np.asarray(x, np.float64)
        y = np.asarray(y, np.float64)
        fx = np.clip((x - self.x0) / self.res, 0, self.nx - 1)
        fy = np.clip((y - self.y0) / self.res, 0, self.ny - 1)
        i = np.clip(np.floor(fx).astype(int), 0, self.nx - 2)
        j = np.clip(np.floor(fy).astype(int), 0, self.ny - 2)
        u, v = fx - i, fy - j
        Z = self.z
        z00, z10, z01, z11 = Z[j, i], Z[j, i + 1], Z[j + 1, i], Z[j + 1, i + 1]
        return np.where(u >= v, z00 + u * (z10 - z00) + v * (z11 - z10),
                        z00 + v * (z01 - z00) + u * (z11 - z01))

    def drape(self, xy):
        """Insert a point wherever the polyline xy (n x 2, local m) crosses a grid line or a
        cell diagonal, and give every point the mesh height. Returns (m x 3)."""
        xy = np.asarray(xy, np.float64)
        f = np.column_stack([(xy[:, 0] - self.x0) / self.res, (xy[:, 1] - self.y0) / self.res])
        out = [f[0]]
        for a, b in zip(f[:-1], f[1:]):
            d = b - a
            ts = []
            for c0, dc in ((a[0], d[0]), (a[1], d[1]), (a[0] - a[1], d[0] - d[1])):
                if abs(dc) > 1e-12:
                    lo, hi = sorted((c0, c0 + dc))
                    k = np.arange(np.floor(lo) + 1, np.ceil(hi))
                    ts.append((k - c0) / dc)
            if ts:
                t = np.unique(np.concatenate(ts))
                t = t[(t > 1e-9) & (t < 1 - 1e-9)]
                out.extend(a + t[:, None] * d)
            out.append(b)
        f = np.array(out)
        x = self.x0 + f[:, 0] * self.res
        y = self.y0 + f[:, 1] * self.res
        return np.column_stack([x, y, self.height(x, y)])


def simplify3d(p, tol):
    """Douglas-Peucker in 3D: drop points that lie within tol (m) of the simplified line."""
    p = np.asarray(p)
    n = len(p)
    if n < 3:
        return p
    keep = np.zeros(n, bool)
    keep[0] = keep[-1] = True
    stack = [(0, n - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        a, b = p[i], p[j]
        ab = b - a
        L2 = float(ab @ ab)
        q = p[i + 1:j] - a
        if L2 < 1e-12:
            d = np.linalg.norm(q, axis=1)
        else:
            t = np.clip(q @ ab / L2, 0, 1)
            d = np.linalg.norm(q - t[:, None] * ab, axis=1)
        k = int(np.argmax(d))
        if d[k] > tol:
            m = i + 1 + k
            keep[m] = True
            stack += [(i, m), (m, j)]
    return p[keep]
