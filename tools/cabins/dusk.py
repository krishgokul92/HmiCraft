"""Makes the street at dusk from the street at night: dusk.py <street-night.png> <out.jpg>

The lamps and windows are lit already; it gets an evening sky, and the light of that sky on walls and road.
The picture must not be compressed: a JPEG blurs the leaves against the dark sky.
"""
import sys
import cv2
import numpy as np

src, out = sys.argv[1:3]
a = cv2.imread(src)[:, :, ::-1].astype(np.float32) / 255
lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
h, w = a.shape[:2]
HZ, CX = 0.534 * h, 0.502 * w  # the horizon, and where the street leads
y, x = np.mgrid[0:h, 0:w].astype(np.float32)
up = np.clip((HZ - y) / HZ, 0, 1)

# the sky: what is bluer than warm and lies above the street
soft = cv2.GaussianBlur(a, (0, 0), 0.7)
b, r = soft[..., 2], soft[..., 0]
cone = np.clip((np.maximum(up * HZ, 1) * 1.55 + 30 - np.abs(x - CX)) / 40, 0, 1) * (y < HZ + 2)
sky = np.clip((b - r - 0.020) / 0.050, 0, 1)
sky = sky * sky * (3 - 2 * sky) * cone
far = np.clip(1 - np.abs(x - CX) / (0.032 * w), 0, 1) * np.clip(1 - np.abs(y - HZ + 0.03 * h) / (0.05 * h), 0, 1)

# its color by height, with a glow where the sun went down and a few thin clouds
stops = [(0.0, (1.55, 0.62, 0.24)), (0.10, (1.30, 0.56, 0.30)), (0.26, (0.86, 0.46, 0.40)), (0.48, (0.42, 0.36, 0.52)), (0.75, (0.17, 0.23, 0.46)), (1.0, (0.085, 0.14, 0.34))]
col = np.stack([np.interp(up, [s[0] for s in stops], [s[1][k] for s in stops]) for k in range(3)], -1)
glow = np.exp(-(((x - CX) / (0.16 * w)) ** 2) - (up / 0.30) ** 2)[..., None]
col = col * 0.85 + glow * np.array([1.30, 0.62, 0.24])
rng = np.random.default_rng(5)
n = np.fft.rfft2(rng.standard_normal((h, w)))
fy, fx = np.fft.fftfreq(h)[:, None] * h, np.fft.rfftfreq(w)[None] * w
cl = np.fft.irfft2(n * np.exp(-((fy / 11) ** 2) - (fx / 5) ** 2) + 0.35 * n * np.exp(-((fy / 34) ** 2) - (fx / 14) ** 2), (h, w))
cl = np.clip(cl / cl.std() * 0.5 - 0.15, 0, 1) * np.clip(up * 4, 0, 1) * np.clip(1.25 - up, 0, 1)
col = col * (1 - 0.30 * cl[..., None]) + cl[..., None] * np.array([0.55, 0.24, 0.20]) * (1 - 0.6 * up[..., None])

# walls, trees and road in the light of that sky: what the lamps show, evened out, times blue-violet light
gray = lin @ np.array([0.2126, 0.7152, 0.0722], np.float32)
soft = cv2.GaussianBlur(gray, (0, 0), 38) + 0.004
detail = np.clip(gray / soft, 0.12, 2.6) ** 0.8
tone = lin / np.maximum(gray, 1e-3)[..., None]
tone = np.clip(1 + (tone / np.maximum(tone.max(2, keepdims=True), 1e-3) * 1.4 - 1) * 0.35, 0.3, 1.4)
fill = detail[..., None] * tone * np.array([0.052, 0.058, 0.092])
road = np.clip((y - HZ) / (0.02 * h), 0, 1) * np.clip(((y - HZ) * 2.05 + 14 - np.abs(x - CX)) / 40, 0, 1)
shine = road * np.exp(-((y - HZ) / (0.30 * h))) * np.clip(1.15 - np.abs(x - CX) / (0.40 * w), 0, 1)
light = lin * 0.92 + fill + shine[..., None] * detail[..., None] * np.array([0.34, 0.17, 0.13]) * 0.62
res = light * (1 - sky[..., None]) + (col * 0.80 + lin * 0.6) * sky[..., None]
# the haze far down the street catches the glow
res += far[..., None] * np.array([0.20, 0.09, 0.05]) * (1 - sky[..., None])
res = res / (1 + 0.18 * res)  # bright parts bend softly
s = np.where(res <= 0.0031308, res * 12.92, 1.055 * np.power(np.clip(res, 1e-9, 1), 1 / 2.4) - 0.055)
s = np.clip(s * 255 + rng.random(s.shape) - 0.5, 0, 255).astype(np.uint8)
cv2.imwrite(out, s[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, 95])
