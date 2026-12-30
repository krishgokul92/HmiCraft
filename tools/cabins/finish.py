"""Mixes the layers of light into pictures of 8 bits.

  finish.py <folder of light.py> <name> '{"day": [1, 1, 1]}'   (layer: its color and strength)

A layer can have a value of its own for a group: '{"night": {"*": [1, 1, 1], "Wheel_": [0.5, 0.5, 0.5]}}'
"""
import json, os, sys
import cv2
import numpy as np

folder, name = sys.argv[1:3]
layers = json.loads(sys.argv[3]) if len(sys.argv) > 3 else {name: [1, 1, 1]}
rng = np.random.default_rng(7)
scale = {}
# a mix of layers reaches from the bright light lines to nearly black: only full quality keeps its noise,
# and without the noise the dark parts show blocks
QUALITY = 97 if len(layers) == 1 else 100


def encode(x):
    x = np.clip(x, 0, 1)
    s = np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(np.maximum(x, 1e-9), 1 / 2.4) - 0.055) * 255
    # a little noise keeps slow gradients from showing steps
    return np.clip(s + rng.random(x.shape) + rng.random(x.shape) - 0.5, 0, 255).astype(np.uint8)


def calm(a):
    """Takes out dots that the calculation left where everything around them is smooth."""
    v = a.max(2)
    m = cv2.medianBlur(cv2.medianBlur(v, 5), 5)
    k = np.ones((15, 15), np.uint8)
    dot = (v > 1.1 * m) & (cv2.erode(m, k) > 0.6 * m) & (cv2.dilate(m, k) < 1.6 * m)
    return a * np.where(dot, m / np.maximum(v, 1e-9), 1)[..., None]


for g in ('Body', 'Cluster', 'Wheel_', 'With', 'Without', 'Center'):
    a = 0
    for m, c in layers.items():
        p = f'{folder}/{g}-light-{m}.npy'
        if os.path.exists(p):
            c = c.get(g, c['*']) if isinstance(c, dict) else c
            a = a + calm(np.maximum(np.load(p), 0).astype(np.float32)) * np.array(c, np.float32)
    if isinstance(a, int):  # this car has no such group
        continue
    v = a.max(2)
    k = float(np.percentile(v[v > 1e-4], 99.6))
    scale[g] = round(k, 4)
    cv2.imwrite(f'{folder}/{g}-light-{name}.jpg', encode(a / k)[:, :, ::-1], [cv2.IMWRITE_JPEG_QUALITY, QUALITY, cv2.IMWRITE_JPEG_SAMPLING_FACTOR, cv2.IMWRITE_JPEG_SAMPLING_FACTOR_444])
    b = np.load(f'{folder}/{g}-open-day.npy').mean(2)
    cv2.imwrite(f'{folder}/{g}-open.jpg', (np.clip(b, 0, 1) * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 88])
if os.path.exists(f'{folder}/shade.npy'):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from shade import shade

    shade(folder)
json.dump(scale, open(f'{folder}/scale-{name}.json', 'w'))
# what shiny parts mirror: with the color of the light from outside, and calmer than the street itself
for m in ('day', 'night'):
    if m in layers and name != m:
        c = layers[m]['*'] if isinstance(layers[m], dict) else layers[m]
        im = cv2.imread(f'{folder}/around-{m}.hdr', cv2.IMREAD_UNCHANGED)
        gray = im @ np.array([0.0722, 0.7152, 0.2126], np.float32)
        im = gray[..., None] + (im - gray[..., None]) * 0.4
        cv2.imwrite(f'{folder}/around-{name}.hdr', (im * np.array(c[::-1], np.float32)).astype(np.float32))
print(scale)
