/**
 * Save picture (in-vehicle view, 07 § 7.15): the displays bent into place, the cabin with its
 * openings over them.
 */
import type { PicturePayload } from '@hmicraft/protocol';

import { corners } from './geometry';

/** Px of a picture to save. */
export const PICTURE_SIZE = { width: 3840, height: 2160 };

function inverse(m: readonly number[]): number[] {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const k = 1 / (a * A + b * B + c * C);
  return [
    A * k,
    (c * h - b * i) * k,
    (b * f - c * e) * k,
    B * k,
    (a * i - c * g) * k,
    (c * d - a * f) * k,
    C * k,
    (b * g - a * h) * k,
    (a * e - b * d) * k,
  ];
}

/** Paints a display's picture where `matrix` (0 to 1 → px) puts it, opaque. */
export function bendInto(
  target: Uint8ClampedArray,
  width: number,
  height: number,
  picture: PicturePayload,
  matrix: readonly number[],
): void {
  const source = new Uint8ClampedArray(picture.pixels);
  const { width: w, height: h } = picture;
  if (w < 2 || h < 2) return;
  const at = corners(matrix);
  const xs = at.map((p) => p[0]);
  const ys = at.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)));
  const x1 = Math.min(width, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys)));
  const y1 = Math.min(height, Math.ceil(Math.max(...ys)));
  const m = inverse(matrix) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const k = 1 / (m[6] * px + m[7] * py + m[8]);
      const u = (m[0] * px + m[1] * py + m[2]) * k;
      const v = (m[3] * px + m[4] * py + m[5]) * k;
      // The edge lies below the bezel: half a pixel more on each side leaves no gap.
      if (u < -0.002 || u > 1.002 || v < -0.004 || v > 1.004) continue;
      const sx = Math.min(w - 1.001, Math.max(0, u * w - 0.5));
      const sy = Math.min(h - 1.001, Math.max(0, v * h - 0.5));
      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      const fx = sx - ix;
      const fy = sy - iy;
      const i = (iy * w + ix) * 4;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const a = source[i + c] ?? 0;
        const b = source[i + 4 + c] ?? 0;
        const d = source[i + w * 4 + c] ?? 0;
        const e = source[i + w * 4 + 4 + c] ?? 0;
        target[o + c] = (a + (b - a) * fx) * (1 - fy) + (d + (e - d) * fx) * fy;
      }
      target[o + 3] = 255;
    }
  }
}

/** The finished picture as a PNG file. `mirrored`: the cabin is drawn the other way round. */
export async function composePicture(
  cabin: HTMLCanvasElement,
  displays: readonly { picture: PicturePayload; matrix: readonly number[] }[],
  mirrored = false,
): Promise<Uint8Array> {
  const { width, height } = cabin;
  const canvas = new OffscreenCanvas(width, height);
  const paint = canvas.getContext('2d');
  if (paint === null) throw new Error('The picture is too large for this computer');
  // The cabin's canvas is only filled in this moment: it is laid over the displays afterwards.
  const front = await createImageBitmap(cabin);
  const image = paint.createImageData(width, height);
  for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
  for (const d of displays) bendInto(image.data, width, height, d.picture, d.matrix);
  paint.putImageData(image, 0, 0);
  if (mirrored) paint.setTransform(-1, 0, 0, 1, width, 0);
  paint.drawImage(front, 0, 0);
  front.close();
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}
