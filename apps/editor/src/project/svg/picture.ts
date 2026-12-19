/**
 * An SVG file as a picture, for what only takes pixels (Claude, the reference tools).
 * `createImageBitmap` does not read SVG; an `<img>` does, runs no scripts and loads nothing
 * (09 § 9.7).
 */
import { SVG_MAX_BYTES, looksLikeSvg, normalizeSvg, sanitizeSvg } from '@hmicraft/vector';

/** Is this an SVG file? By its content, not its name. */
export const isSvg = (bytes: Uint8Array): boolean =>
  looksLikeSvg(new TextDecoder().decode(bytes.subarray(0, 1024)));

/** A decoded picture: what to draw, its own size, and how to let go of it. */
export interface Picture {
  source: CanvasImageSource;
  width: number;
  height: number;
  /** It can be drawn at any size without blur. */
  vector: boolean;
  close(): void;
}

async function svgPicture(bytes: Uint8Array): Promise<Picture> {
  if (bytes.length > SVG_MAX_BYTES) throw new Error('The SVG file is too large');
  const norm = normalizeSvg(sanitizeSvg(new TextDecoder().decode(bytes)));
  if (norm === null) throw new Error('No SVG document');
  const url = URL.createObjectURL(new Blob([norm.text], { type: 'image/svg+xml' }));
  const img = new Image();
  const close = (): void => URL.revokeObjectURL(url);
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('The SVG file cannot be drawn'));
      img.src = url;
    });
  } catch (e) {
    close();
    throw e;
  }
  return { source: img, width: norm.width, height: norm.height, vector: true, close };
}

/** Decodes a picture file: PNG, JPEG, WebP or SVG. Throws when it is none. */
export async function decodePicture(bytes: Uint8Array): Promise<Picture> {
  if (isSvg(bytes)) return svgPicture(bytes);
  const bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  return {
    source: bitmap,
    width: bitmap.width,
    height: bitmap.height,
    vector: false,
    close: () => bitmap.close(),
  };
}
