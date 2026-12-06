"""Season 44 Battle Royale island (Vega) as a Dropspots picture: droplab/data/map.jpg (drawn from the game files, world X to the right,
world Y down over meta.view) resampled into the landings' frame turned the way the site shows BR maps (rot 1: x = (X+131072)/262144, y = (Y+131072)/262144), so the fit is the plain
frame: k 0, L 1, cx cy .5. Also writes the land/water outline. Usage: make_br3.py"""
import json
import cv2
import numpy as np

S, H = 2048, 131072.0
meta = json.load(open("droplab/data/meta.json"))["view"]
src = cv2.imread("droplab/data/map.jpg")
n = src.shape[0]
c = np.array([src[:6, :6].reshape(-1, 3).mean(0)])[0]
u, v = np.meshgrid((np.arange(S) + .5) / S, (np.arange(S) + .5) / S)
X, Y = u * 2 * H - H, v * 2 * H - H
mx = ((X - meta["x0"]) / meta["size"] * n).astype(np.float32)
my = ((Y - meta["y0"]) / meta["size"] * n).astype(np.float32)
out = cv2.remap(src, mx, my, cv2.INTER_AREA if False else cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=[float(x) for x in c])
cv2.imwrite("web/maps/br-island3.jpg", out, [cv2.IMWRITE_JPEG_QUALITY, 88])
hsv = cv2.cvtColor(out, cv2.COLOR_BGR2HSV)
blue = ((hsv[..., 0] >= 90) & (hsv[..., 0] <= 130) & (hsv[..., 1] > 60)).astype(np.uint8)
k, lab = cv2.connectedComponents(blue)
border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
sea = np.isin(lab, list(border)).astype(np.uint8)
sea = cv2.morphologyEx(sea, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
land = cv2.morphologyEx(1 - sea, cv2.MORPH_OPEN, np.ones((7, 7), np.uint8))
small = cv2.resize(land.astype(np.float32), (256, 256), interpolation=cv2.INTER_AREA) > 0.5
json.dump({"size": 256, "rows": ["".join("1" if q else "0" for q in r) for r in small]}, open("web/maps/br-island3.mask.json", "w"))
cv2.imwrite("web/maps/br-island3.mask-preview.png", (small * 255).astype(np.uint8))
print("corner colour", c, "land share %.2f" % small.mean())
