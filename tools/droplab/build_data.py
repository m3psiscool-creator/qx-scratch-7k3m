"""Builds the data Droplab ships (droplab/data) for one Battle Royale map.

  python build_data.py <work dir> <out dir> <game build, e.g. 43.11>

The work dir holds:
  heights.bin   terrain exported from the installed game: tools/mapfit/terrain ... heights <map>.umap heights.bin
  mini.raw      the in-game map picture (2048x2048 RGBA): tools/mapfit/terrain ... tex <Apollo_Terrain_Minimap> mini.raw
  all/*.json    replays read with GLIDE=1 GROUND=1 (worker/landings), used for buildings
  camera: the picture's world square comes from <map>_FrontEndCameraData (OrthoWidth, WorldOffset) -> CAMERA below
"""
import collections
import datetime
import glob
import json
import os
import struct
import sys

import numpy as np
from PIL import Image, ImageFilter

MAP = "Vega"   # season 44; season 43 was "Delilah" with VIEW x0 -84500, y0 -72500, size 200000
CAMERA = {"width": 299926.0, "x": 8500.0, "y": 508.0}   # Vega_Terrain_FrontEndCameraData (same numbers as Delilah)
VIEW = {"x0": -135000.0, "y0": -130000.0, "size": 245000.0}   # world square shown on the page: the whole island (heights x -130k..130k, landings x -102k..89k, y -111k..91k, and some of the west coast beyond)
ISLAND_MAX_Y = 125000.0   # beyond this is the waiting island, not the map
STEP = 256.0   # surface grid spacing, world units (cm)
SEA = 0.0
FEET = 77.0   # a replay position is this far above the surface the player stands on (measured on open ground)

work, out, build = sys.argv[1:4]


def terrain():
    raw = open(os.path.join(work, "heights.bin"), "rb").read()
    at, comps = 0, []
    while at < len(raw):
        x, y, z, sx, sy, sz, q = struct.unpack_from("<6di", raw, at)
        at += 52
        n = q + 1
        h = np.frombuffer(raw, "<u2", n * n, at).reshape(n, n)
        at += 2 * n * n
        comps.append((x, y, sx, (h.astype(np.float32) - 32768) / 128 * sz + z))
    s = comps[0][2]
    x0 = min(c[0] for c in comps)
    y0 = min(c[1] for c in comps)
    w = int(round((max(c[0] for c in comps) - x0) / s)) + comps[0][3].shape[1]
    hgt = int(round((max(c[1] for c in comps) - y0) / s)) + comps[0][3].shape[0]
    g = np.full((hgt, w), np.nan, np.float32)
    for x, y, cs, h in comps:
        assert cs == s
        i, j = int(round((x - x0) / s)), int(round((y - y0) / s))
        g[j:j + h.shape[0], i:i + h.shape[1]] = h
    return g, x0, y0, s


G, tx0, ty0, ts = terrain()


def sample(x, y):
    fx, fy = (x - tx0) / ts, (y - ty0) / ts
    m = (fx >= 0) & (fy >= 0) & (fx < G.shape[1] - 1) & (fy < G.shape[0] - 1)
    i, j = np.where(m, fx, 0).astype(int), np.where(m, fy, 0).astype(int)
    a, b = fx - i, fy - j
    v = G[j, i] * (1 - a) * (1 - b) + G[j, i + 1] * a * (1 - b) + G[j + 1, i] * (1 - a) * b + G[j + 1, i + 1] * a * b
    return np.where(m, v, np.nan)


nx = int(VIEW["size"] / STEP) + 1
xs = VIEW["x0"] + np.arange(nx) * STEP
ys = VIEW["y0"] + np.arange(nx) * STEP
X, Y = np.meshgrid(xs, ys)
surf = np.fmax(sample(X, Y), SEA)
surf[Y > ISLAND_MAX_Y] = SEA

# Buildings: the terrain does not hold them. A 4 m square counts as built when players stood clearly above the terrain
# there in at least two different matches (so one player's own builds do not count); the second highest match is used.
CELL = 400.0
seen = collections.defaultdict(list)
matches = 0
for f in glob.glob(os.path.join(work, "all", "*.json")):
    line = open(f, encoding="utf-8").readline()
    if not line.strip():
        continue
    d = json.loads(line)
    if "error" in d or "Showdown" not in (d.get("playlist") or "") or not d.get("ground"):
        continue
    matches += 1
    top = {}
    for x, y, z in d["ground"]:
        k = (int(x // CELL), int(y // CELL))
        top[k] = max(top.get(k, -1e9), z - FEET)
    for k, z in top.items():
        seen[k].append(z)
built = 0
for (cx, cy), v in seen.items():
    if len(v) < 2:
        continue
    z = sorted(v)[-2]
    i0, i1 = int(np.ceil((cx * CELL - VIEW["x0"]) / STEP)), int(np.ceil(((cx + 1) * CELL - VIEW["x0"]) / STEP))
    j0, j1 = int(np.ceil((cy * CELL - VIEW["y0"]) / STEP)), int(np.ceil(((cy + 1) * CELL - VIEW["y0"]) / STEP))
    if i0 < 0 or j0 < 0 or i1 > nx or j1 > nx or (cy * CELL) > ISLAND_MAX_Y:
        continue
    block = surf[j0:j1, i0:i1]
    raise_ = z > block + 150
    built += int(raise_.sum())
    block[raise_] = z

os.makedirs(out, exist_ok=True)
np.round(surf / 10).astype("<i2").tofile(os.path.join(out, "surface.bin"))   # decimetres

full = Image.frombytes("RGBA", (2048, 2048), open(os.path.join(work, "mini.raw"), "rb").read()).convert("RGB")
px = lambda w, c: ((w - c) / CAMERA["width"] + 0.5) * 2048
box = (px(VIEW["x0"], CAMERA["x"]), px(VIEW["y0"], CAMERA["y"]),
       px(VIEW["x0"] + VIEW["size"], CAMERA["x"]), px(VIEW["y0"] + VIEW["size"], CAMERA["y"]))
# the game draws this map at 2048 px and nothing larger exists: doubled and lightly sharpened here, which looks
# cleaner when zoomed in but adds no detail
big = full.transform((2732, 2732), Image.EXTENT, box, Image.BICUBIC).filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=2))
big.save(os.path.join(out, "map.jpg"), quality=90, subsampling=0)

meta = {"map": MAP, "builds": ["43.10", "43.11"] if build == "43.11" else [build], "terrain_build": build,
        "measured": datetime.date.today().isoformat(), "view": VIEW, "grid": {"n": nx, "step": STEP, "unit": 10},
        "matches": matches}
json.dump(meta, open(os.path.join(out, "meta.json"), "w"), indent=1)
print("grid", nx, "x", nx, "matches", matches, "built points", built, "surface max m", round(float(surf.max()) / 100, 1))
