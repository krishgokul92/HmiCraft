"""The road below a rider, from the pictures of the street: ground.py <work folder> <out folder>

A car hides what lies further down than 28°, so the street pictures end there. A rider looks onto the road.
The pictures are true to perspective: laid flat on the ground, the road is straight. What is missing around
the eyes is continued along the road, and the dashed line on which one would ride is taken out.

The result has the directions of the street picture from left to right, and from top to bottom the angle
below the horizon in equal steps (FROM to TO). `outside.py` puts it on the ground.
"""
import math, os, sys

import cv2
import numpy as np

SPAN, FROM, TO = 172, 1.4, 88.0
H = 1.54  # the eyes above the road, m
# horizon: its height in the picture; axis: where the road leads, radians from the middle; line: how far left of
# the eyes the dashed line lies, m; streaks: lamps mirror in the road
MOODS = {
    'day': dict(file='street-a.png', horizon=0.476, axis=0.025, line=-0.56, streaks=False),
    'dusk': dict(file='street-dusk.jpg', horizon=0.534, axis=0.0063, line=-0.84, streaks=True),
    'night': dict(file='street-night.png', horizon=0.534, axis=0.0063, line=-0.84, streaks=True),
}
ROAD = (-5.4, 2.3)  # the road, across, m


def ground(work, mood, width=2164):
    m = MOODS[mood]
    a = cv2.imread(f"{work}/{m['file']}").astype(np.float32)
    h, w = a.shape[:2]
    f, hz = w / math.radians(SPAN), m['horizon'] * h
    rows = round((TO - FROM) * w / SPAN)
    az = ((np.arange(w) + 0.5) / w - 0.5) * math.radians(SPAN) - m['axis']
    down = np.radians(FROM + (np.arange(rows) + 0.5) / rows * (TO - FROM))
    az, down = np.meshgrid(az, down)
    r = H / np.tan(down)
    x, y = r * np.sin(az), r * np.cos(az)
    r0 = f * H / (h - 2 - hz) * 1.004  # the picture ends here

    def picture(x, y, src=a):
        r = np.maximum(np.hypot(x, y), 1e-3)
        u = ((np.arctan2(x, y) + m['axis']) / math.radians(SPAN) + 0.5) * w - 0.5
        return cv2.remap(src, u.astype(np.float32), (hz + f * H / r).astype(np.float32), cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)

    def continued(x, y):
        """The place in the picture that stands for a place near the eyes: mirrored along the road."""
        edge = np.sqrt(np.maximum(r0**2 - np.minimum(np.abs(x), r0) ** 2, 0))
        near = np.hypot(x, y) < r0
        return x, np.where(near, 2 * edge - y + 0.02, y)

    # without the dashed line: the stones of the road beside it, in a light that goes from its left to its right
    low = cv2.GaussianBlur(a, (0, 0), 7)
    wide = 0.15 + 0.012 * r
    left, right = (picture(*continued(np.full_like(x, m['line']) + s * wide * 1.5, y), low) for s in (-1, 1))
    t = np.clip((x - m['line']) / (3 * wide) + 0.5, 0, 1)[..., None]
    side = continued(x - 0.42 - 0.02 * r, y)
    fill = picture(*side) / np.maximum(picture(*side, low), 2) * (left * (1 - t) + right * t)
    keep = np.clip((np.abs(x - m['line']) - wide) / (0.25 * wide) + 1, 0, 1)[..., None]
    keep = np.where(r[..., None] < 60, keep, 1)
    out = picture(*continued(x, y)) * keep + fill * (1 - keep)
    near = np.clip((r0 * 1.25 - r) / (r0 * 0.5), 0, 1)[..., None]
    road = (np.clip((x - ROAD[0]) / 0.3, 0, 1) * np.clip((ROAD[1] - x) / 0.3, 0, 1))[..., None]
    if m['streaks']:
        # light on the road: toward the eyes it gets weaker and does not mirror back
        blur = cv2.GaussianBlur(a, (0, 0), 9)
        flat = cv2.GaussianBlur(out, (0, 0), 9)
        k = np.maximum(r, r0 * 1.02) / np.maximum(r, 1e-3)
        ray = picture(x * k, y * k, blur)
        on = (road[..., 0] > 0.9) & (np.abs(r - r0 * 1.3) < 0.3)
        base = np.percentile(ray[on], 45, axis=0)
        fade = np.clip(r / r0, 0, 1)[..., None] ** 2
        want = base + (ray - base) * fade
        out = out * (1 - near * road) + (np.clip(out / np.maximum(flat, 2), 0.3, 3) ** 0.7 * want) * near * road
    # stones of the asphalt, which the picture is too coarse for
    rng = np.random.default_rng(3)
    n = 1400
    grain = rng.standard_normal((n, n)).astype(np.float32)
    grain = cv2.GaussianBlur(grain, (0, 0), 0.8) * 1.6 + cv2.GaussianBlur(grain, (0, 0), 2.2) * 2.4
    grain /= grain.std()
    g = cv2.remap(grain, ((x * 380) % n).astype(np.float32), ((y * 380) % n).astype(np.float32), cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    out = out * (1 + 0.070 * g[..., None] * near * road)
    # below the rider the stones are nearer than the picture ever saw them: calmer and a little darker
    calm = cv2.GaussianBlur(out, (0, 0), 1.6)
    out = out + (calm - out) * 0.55 * near * road
    out = out * (1 - 0.13 * near * road)
    if width != w:
        out = cv2.resize(out, (width, round(rows * width / w)), interpolation=cv2.INTER_AREA)
    return np.clip(out, 0, 255).astype(np.uint8)


if __name__ == '__main__':
    work, folder = (os.path.abspath(p) for p in sys.argv[1:3])
    os.makedirs(folder, exist_ok=True)
    for mood in MOODS:
        im = ground(work, mood)
        cv2.imwrite(f'{folder}/ground-{mood}.jpg', im, [cv2.IMWRITE_JPEG_QUALITY, 88])
        print(mood, im.shape, round(os.path.getsize(f'{folder}/ground-{mood}.jpg') / 1e3), 'KB')
