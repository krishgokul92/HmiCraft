"""The shadow of a two-wheeler on the road, from what light.py measured: black, as dense as light is missing."""
import cv2
import numpy as np


def shade(folder):
    a = np.load(f'{folder}/shade.npy').astype(np.float32)
    h, w = a.shape
    y, x = np.mgrid[0:h, 0:w]
    rim = np.clip(np.minimum(np.minimum(x, w - 1 - x), np.minimum(y, h - 1 - y)) / 60, 0, 1)
    a = 1 - (1 - np.clip(a - 0.01, 0, 1)) ** 2.2  # a soft sky throws a faint shadow; without a clear one a vehicle floats
    a = np.clip(a * rim * 255, 0, 255).astype(np.uint8)
    cv2.imwrite(f'{folder}/shade.png', np.dstack([np.zeros((h, w, 3), np.uint8), a]))
