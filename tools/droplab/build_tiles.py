"""Turns the renderer's raw tiles into the map pictures the page shows at every zoom level.

  python build_tiles.py <raw tile dir> <droplab data dir> [preview.jpg]

Land and objects come from the renderer. The water is painted here: its colour is the game map's own water colour,
smoothed (the map's outlines and wave streaks turn into jagged shapes when enlarged), with a lighter band along the
shore taken from the rendered coastline. Away from land the tiles fade out so the game map's sea shows through.
Rivers and lakes (water the game map shows on ground above sea level) get the same smooth water.
The result is laid over the game map and written as a pyramid in <data>/hd: base.jpg (2048 px, the whole map) and
512 px tiles in COUNT/4, COUNT/2 and COUNT folders (32 tiles: 8/ 4096 px, 16/ 8192, 32/ 16384); env TILES and WORLD set the size (Vega: TILES=40 WORLD=245000), so the page is sharp however far out you are.
Needs numpy, Pillow and opencv.
"""
import glob
import json
import os
import shutil
import sys
import time

import cv2
import numpy as np
from PIL import Image

N = 512
COUNT = int(os.environ.get("TILES", 32))   # tiles across: 32 for Delilah (200000 units), 40 for Vega (245000 units); must be a multiple of 4
WORLD = float(os.environ.get("WORLD", 200000))
SMALL = 128                 # per-tile size of the island-wide helper pictures
G = SMALL * COUNT           # 4096: one helper pixel is about 49 world units
UNITS = WORLD / G
SHALLOW = np.array([105, 214, 218], np.float32)   # lighter water right at the shore
SMOOTH = float(os.environ.get("SMOOTH", 5))      # blur of bare ground, in pixels
GRAIN = float(os.environ.get("GRAIN", .10))      # strength of the fine ground variation
FADE_FROM, FADE_TO = 1400, 3600                   # world units from land where the water tiles fade out

raw, data = sys.argv[1], sys.argv[2]
out = os.path.join(data, "hd")
shutil.rmtree(out, ignore_errors=True)
LEVELS = [COUNT // 4, COUNT // 2, COUNT]
for level in LEVELS:
    os.makedirs(os.path.join(out, str(level)))


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


tiles = {}
land = np.zeros((G, G), np.uint8)
dry_small = np.zeros((G, G), np.uint8)
for path in sorted(glob.glob(os.path.join(raw, "*.raw"))):
    ix, iy = map(int, os.path.basename(path)[:-4].split("_"))
    tiles[ix, iy] = path
    a = np.fromfile(path, np.uint8).reshape(N, N, 5)
    both = cv2.resize(a[..., 3:5], (SMALL, SMALL), interpolation=cv2.INTER_AREA)
    where = (slice(iy * SMALL, (iy + 1) * SMALL), slice(ix * SMALL, (ix + 1) * SMALL))
    dry_small[where] = both[..., 0]
    land[where] = np.where((both[..., 0] > 127) | (both[..., 1] > 127), 255, 0)

# ---- the game map's water: where it is, and its colour without outlines and streaks ----
game = np.asarray(Image.open(os.path.join(data, "map.jpg")).convert("RGB").resize((2048, 2048), Image.LANCZOS)).astype(np.float32)
r, g, b = game[..., 0], game[..., 1], game[..., 2]
wet = cv2.medianBlur((((b - r > 55) & (g - r > 30)) * 255).astype(np.uint8), 5).astype(np.float32) / 255
inner = cv2.erode(wet, np.ones((7, 7), np.uint8))   # away from the dark shore outline


def spread(sigma):
    weight = cv2.GaussianBlur(inner, (0, 0), sigma)
    colour = cv2.GaussianBlur(game * inner[..., None], (0, 0), sigma)
    return colour / np.maximum(weight, 1e-5)[..., None], weight


near, near_w = spread(9)
far, _ = spread(48)
mix = smooth(near_w, .02, .2)[..., None]
water_map = near * mix + far * (1 - mix)

water = cv2.resize(water_map, (G, G), interpolation=cv2.INTER_LINEAR)
# rivers and lakes keep their own finer colours (deep channel against shallow marsh)
fine_w = cv2.GaussianBlur(wet, (0, 0), 2)
fine = cv2.GaussianBlur(game * wet[..., None], (0, 0), 2) / np.maximum(fine_w, 1e-5)[..., None]
use = smooth(fine_w, .05, .35)[..., None]
lake = cv2.resize(fine * use + water_map * (1 - use), (G, G), interpolation=cv2.INTER_CUBIC)
# the lighter shore band, from the rendered coastline
from_land = cv2.distanceTransform(255 - land, cv2.DIST_L2, 5) * UNITS
band = (.55 * np.exp(-from_land / 420))[..., None]
water = water * (1 - band) + SHALLOW * band
fade = 1 - smooth(from_land, FADE_FROM, FADE_TO)
# water the game map knows about (with slack for the two pictures not lining up exactly)
known = cv2.resize(cv2.GaussianBlur(cv2.dilate(wet, np.ones((11, 11), np.uint8)), (0, 0), 2), (G, G))
# the pale foam along some beaches does not look like water on the game map, so ground below the water line also counts
# when its whole stretch is mostly water on the game map (the open sea). Hollows on land stay as they are.
below = (dry_small < 250).astype(np.uint8)
count, label = cv2.connectedComponents(below, connectivity=8)
size_of = np.bincount(label.ravel(), minlength=count)
wet_in = np.bincount(label.ravel(), weights=(known > .5).ravel(), minlength=count)
is_sea = wet_in > .5 * size_of
is_sea[0] = False
ocean = cv2.dilate(is_sea[label].astype(np.uint8), np.ones((5, 5), np.uint8)).astype(np.float32)
known = np.maximum(known, ocean)
# rivers and lakes: only well away from the sea, so a coast is never cut by the game map's blurrier shore
sea_small = ((dry_small < 128) & (known > .5)).astype(np.uint8)
from_sea = cv2.distanceTransform(1 - sea_small, cv2.DIST_L2, 5) * UNITS
inland = cv2.resize(cv2.GaussianBlur(cv2.dilate(wet, np.ones((3, 3), np.uint8)), (0, 0), 1.1), (G, G), interpolation=cv2.INTER_CUBIC)
inland = smooth(inland, .38, .62) * smooth(from_sea, 250, 600)


def noise(X, Y, cell, seed):
    """Smooth random field over absolute pixel positions (so neighbouring tiles agree), values in -1..1."""
    x, y = X / cell, Y / cell
    i, j = np.floor(x).astype(np.int64), np.floor(y).astype(np.int64)
    u, v = x - i, y - j
    u, v = u * u * (3 - 2 * u), v * v * (3 - 2 * v)

    def h(a, b):
        n = (a * 374761393 + b * 668265263 + seed * 1442695041) & 0xFFFFFFFF
        n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
        return ((n ^ (n >> 16)) & 0xFFFF) / 32767.5 - 1
    return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v


def enhance(ground, thing, dry, ix, iy):
    """Bare ground (no object on it) comes from the game map's small picture, which turns into big soft blocks when it is
    enlarged. Smooth those away (only between bare pixels, so objects and their shadows keep their edges) and add fine
    grass-scale variation, so open ground reads like terrain instead of a smear."""
    bare = ((thing < .02) & (dry > .9)).astype(np.float32)
    w = cv2.GaussianBlur(bare, (0, 0), SMOOTH)
    soft = cv2.GaussianBlur(ground * bare[..., None], (0, 0), SMOOTH) / np.maximum(w, 1e-4)[..., None]
    mix = (bare * np.clip(w * 1.6, 0, 1))[..., None]
    ground = ground * (1 - mix) + soft * mix
    yy, xx = np.mgrid[0:N, 0:N]
    X, Y = xx + ix * N, yy + iy * N
    n = .25 * noise(X, Y, 9, 2) + .4 * noise(X, Y, 23, 3) + .45 * noise(X, Y, 70, 4)
    tone = (1 + GRAIN * n)[..., None]
    tint = noise(X, Y, 37, 5)[..., None] * np.float32([-5, 6, -4]) * mix
    return np.clip(ground * (1 + (tone - 1) * mix) + tint, 0, 255)


def crop(field, ix, iy):
    """The part of an island-wide picture under one tile, enlarged without seams between neighbours."""
    s = SMALL / N
    matrix = np.float32([[s, 0, ix * SMALL + s / 2 - .5], [0, s, iy * SMALL + s / 2 - .5]])
    return cv2.warpAffine(field, matrix, (N, N), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)


under = Image.open(os.path.join(data, "map.jpg")).convert("RGB")
step = under.width / COUNT
half = np.zeros((COUNT * N // 2, COUNT * N // 2, 3), np.uint8)   # the 16/ level, put together as the tiles are made
for iy in range(COUNT):
    for ix in range(COUNT):
        if (ix, iy) in tiles:
            a = np.fromfile(tiles[ix, iy], np.uint8).reshape(N, N, 5).astype(np.float32)
        else:
            a = np.zeros((N, N, 5), np.float32)
        ground, dry, thing = a[..., :3], a[..., 3] / 255, a[..., 4] / 255
        if (ix, iy) in tiles: ground = enhance(ground, thing, dry, ix, iy)
        # ground below the water line is drawn as water at once: the wet sand there made a dark line along every beach
        sea = smooth(1 - dry, 0, .35) * crop(known, ix, iy)
        river = crop(inland, ix, iy) * dry
        wetness = np.clip(sea + river, 0, 1) * (1 - thing)
        solid = np.maximum(thing, np.clip(dry - river, 0, 1) * (1 - sea))
        shown = wetness * crop(fade, ix, iy)
        alpha = np.clip(solid + shown * (1 - solid), 0, 1)
        # the colour under the alpha: solid ground and objects where they are, water in the rest
        part = (wetness / np.maximum(wetness + solid, 1e-5))[..., None]
        own = (river / np.maximum(sea + river, 1e-5))[..., None]
        paint = crop(water, ix, iy) * (1 - own) + crop(lake, ix, iy) * own
        rgb = ground * (1 - part) + paint * part
        # the game map underneath (open sea, clouds), our picture over it
        below_it = np.asarray(under.resize((N, N), Image.BICUBIC, box=(ix * step, iy * step, (ix + 1) * step, (iy + 1) * step))).astype(np.float32)
        picture = (rgb * alpha[..., None] + below_it * (1 - alpha[..., None])).round().clip(0, 255).astype(np.uint8)
        Image.fromarray(picture).save(os.path.join(out, str(COUNT), f"{ix}_{iy}.webp"), quality=82, method=4)
        half[iy * N // 2:(iy + 1) * N // 2, ix * N // 2:(ix + 1) * N // 2] = cv2.resize(picture, (N // 2, N // 2), interpolation=cv2.INTER_AREA)


def cut(whole, count):
    for y in range(count):
        for x in range(count):
            Image.fromarray(whole[y * N:(y + 1) * N, x * N:(x + 1) * N]).save(os.path.join(out, str(count), f"{x}_{y}.webp"), quality=84, method=4)


cut(half, COUNT // 2)
quarter = cv2.resize(half, (COUNT // 4 * N, COUNT // 4 * N), interpolation=cv2.INTER_AREA)
cut(quarter, COUNT // 4)
base = Image.fromarray(cv2.resize(quarter, (2048, 2048), interpolation=cv2.INTER_AREA))
base.save(os.path.join(out, "base.jpg"), quality=88)
sea_colour = "#%02x%02x%02x" % base.getpixel((4, 1024))
json.dump({"v": int(time.time()), "base": 2048, "tile": N, "levels": LEVELS, "sea": sea_colour},
          open(os.path.join(out, "hd.json"), "w"))
size = sum(os.path.getsize(p) for p in glob.glob(os.path.join(out, "**", "*.*"), recursive=True))
print(f"wrote the pyramid, {size / 1e6:.1f} MB")
if len(sys.argv) > 3:
    base.save(sys.argv[3], quality=92)
