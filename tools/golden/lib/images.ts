/** PNG decoding/encoding (pngjs) and image comparison (pixelmatch). */
import pixelmatch from 'pixelmatch';
import pngjs from 'pngjs';

// pngjs is CommonJS: take PNG from the default export.
export const { PNG } = pngjs;

export interface Rgba {
  width: number;
  height: number;
  data: Buffer;
}

export function decodePng(bytes: Buffer): Rgba {
  const png = PNG.sync.read(bytes);
  return { width: png.width, height: png.height, data: png.data };
}

/** Canonical PNG (RGBA, default zlib settings): the same pixels always give the same bytes. */
export function encodePng(img: Rgba): Buffer {
  const png = new PNG({ width: img.width, height: img.height });
  img.data.copy(png.data);
  return PNG.sync.write(png);
}

/** Pixels whose RGBA bytes differ at all. */
export function exactDifferences(a: Rgba, b: Rgba): number {
  if (a.width !== b.width || a.height !== b.height) return a.width * a.height;
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (
      a.data[i] !== b.data[i] ||
      a.data[i + 1] !== b.data[i + 1] ||
      a.data[i + 2] !== b.data[i + 2] ||
      a.data[i + 3] !== b.data[i + 3]
    ) {
      n++;
    }
  }
  return n;
}

export interface Comparison {
  /** Pixels pixelmatch counts as different at `threshold`. */
  diffPixels: number;
  ratio: number;
  /** Diff visualization (pixelmatch output), same size as the inputs. */
  diff: Rgba | null;
  sizeMismatch: boolean;
}

/** pixelmatch with the spec's settings (09 § 9.5): YIQ threshold, anti-aliasing detection on. */
export function compareImages(actual: Rgba, expected: Rgba, threshold: number): Comparison {
  if (actual.width !== expected.width || actual.height !== expected.height) {
    return { diffPixels: actual.width * actual.height, ratio: 1, diff: null, sizeMismatch: true };
  }
  const diff = Buffer.alloc(actual.data.length);
  const diffPixels = pixelmatch(actual.data, expected.data, diff, actual.width, actual.height, {
    threshold,
  });
  return {
    diffPixels,
    ratio: diffPixels / (actual.width * actual.height),
    diff: { width: actual.width, height: actual.height, data: diff },
    sizeMismatch: false,
  };
}
