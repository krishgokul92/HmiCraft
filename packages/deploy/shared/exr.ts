/** Environment files that `prepare` does not read itself, for the hosts in Node and the browser. */
import { FloatType } from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';

import type { Panorama } from '../src/prepare';

/** An OpenEXR panorama, read by three.js' loader (it needs no browser). */
export function decodeExr(bytes: Uint8Array): Panorama {
  const {
    width = 0,
    height = 0,
    data,
  } = new EXRLoader().setDataType(FloatType).parse(bytes.slice().buffer);
  const from = data as Float32Array;
  const channels = from.length === width * height * 4 ? 4 : 3;
  // The loader gives the bottom row first.
  const row = width * channels;
  const flipped = new Float32Array(from.length);
  for (let y = 0; y < height; y++) {
    flipped.set(from.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
  }
  return { width, height, data: flipped, channels };
}

/** `DeployHost.decodePanorama`: OpenEXR files; others are not known. */
export function decodePanorama(bytes: Uint8Array, path: string): Promise<Panorama | null> {
  return Promise.resolve(path.toLowerCase().endsWith('.exr') ? decodeExr(bytes) : null);
}
