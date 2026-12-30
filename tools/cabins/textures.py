"""Draws the small pictures that repeat over a material: textures.py <out folder>

  wood.png     lines of open-pore wood: black, its alpha says how much light they take (600 x 150 mm)
  weave.png    threads of carbon, the same way (40 x 40 mm)
  perf.png     a normal map of perforated leather (38 x 38 mm, like the grain of the leather)
"""
import sys
import cv2
import numpy as np

out = sys.argv[1]
rng = np.random.default_rng(3)


def noise(h, w, fy, fx, seed):
    """Smooth noise without a seam; fy, fx: about how many waves over the height and the width."""
    n = np.fft.rfft2(np.random.default_rng(seed).standard_normal((h, w)))
    y, x = np.fft.fftfreq(h)[:, None] * h, np.fft.rfftfreq(w)[None] * w
    a = np.fft.irfft2(n * np.exp(-((y / fy) ** 2) - (x / fx) ** 2), (h, w))
    return a / a.std()


def rgba(name, dark):
    im = np.zeros((*dark.shape, 4), np.uint8)
    im[..., 3] = np.clip(dark * 255 + rng.random(dark.shape) - 0.5, 0, 255)
    cv2.imwrite(f'{out}/{name}.png', im, [cv2.IMWRITE_PNG_COMPRESSION, 9])


# wood: rings that wander along the board, fine fibers, and pores as short dark strokes
h, w = 384, 1536
y = np.arange(h)[:, None] / h
bend = 0.050 * noise(h, w, 1.6, 1.3, 1) + 0.013 * noise(h, w, 5, 4, 2)
ring = (y + bend) * 9
saw = ring - np.floor(ring)
early = np.clip(saw, 0, 1) ** 2.2 * np.clip((1 - saw) / 0.10, 0, 1)  # each ring gets darker, then starts anew
fiber = noise(h, w, 150, 5, 3)
broad = noise(h, w, 3, 2, 4)
pores = np.clip(noise(h, w, 170, 26, 5) - 1.55, 0, 1) * (0.45 + 0.55 * saw)
rgba('wood', np.clip(0.20 + 0.40 * early + 0.055 * fiber + 0.055 * broad + 0.55 * pores, 0, 0.86))

# carbon: twill, each thread runs over two and under two, one step further in every row
n, threads = 640, 20
g = (np.arange(n) + 0.5) / n * threads
i, f = np.floor(g).astype(int), g - np.floor(g)
over = ((i[:, None] + i[None]) % 4) < 2
round_ = lambda t: 1 - (2 * t - 1) ** 2
across = np.where(over, round_(f)[:, None] * np.ones(n)[None], round_(f)[None] * np.ones(n)[:, None])
lines = 0.5 + 0.5 * np.where(over, np.sin(f * 40)[:, None] * np.ones(n)[None], np.sin(f * 40)[None] * np.ones(n)[:, None])
rgba('weave', np.clip(np.where(over, 0.10, 0.66) + 0.30 * (1 - across) + 0.06 * lines, 0, 0.95))

# perforated leather: round holes in rows that are half a step apart, over the fine grain
n, rows = 512, 12
c = (np.arange(n) + 0.5) / n * rows
Y, X = np.meshgrid(c, c * 0.5 * 2, indexing='ij')
d = np.minimum(np.hypot((X % 1) - 0.5, (Y % 1) - 0.5), np.hypot(((X + 0.5) % 1) - 0.5, ((Y + 0.5) % 1) - 0.5))
high = np.clip((d - 0.10) / 0.10, 0, 1) * 5.0 + 0.22 * noise(n, n, 60, 60, 6)
dy, dx = np.roll(high, -1, 0) - np.roll(high, 1, 0), np.roll(high, -1, 1) - np.roll(high, 1, 1)
v = np.stack([-dx, dy, np.full_like(dx, 1.0)], -1)
v /= np.linalg.norm(v, axis=-1, keepdims=True)
cv2.imwrite(f'{out}/perf.png', ((v[..., ::-1] * 0.5 + 0.5) * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_PNG_COMPRESSION, 9])
