/**
 * What only a browser can do for the packer: drawing vector pictures and reading WebP files. The
 * editor adds how it reads files and unpacks fonts.
 */
import { normalizeSvg, sanitizeSvg } from '@hmicraft/vector';

import type { DeployHost } from '../src/pack';
import type { Pixels } from '../src/prepare';
import { decodePanorama } from '../shared/exr';

/** The pixels of something drawable, not premultiplied. */
function read(source: CanvasImageSource, width: number, height: number): Pixels | null {
  const canvas = new OffscreenCanvas(width, height);
  // Drawn by the processor: a graphics chip could round differently.
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) return null;
  context.drawImage(source, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  return { width, height, data: new Uint8Array(data.buffer) };
}

export const browserPictures: Required<
  Pick<DeployHost, 'rasterizeSvg' | 'decodePicture' | 'decodePanorama'>
> = {
  decodePanorama,
  async rasterizeSvg(svg, scale) {
    const normal = normalizeSvg(sanitizeSvg(new TextDecoder().decode(svg)));
    if (normal === null) return null;
    const url = URL.createObjectURL(new Blob([normal.text], { type: 'image/svg+xml' }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const k = scale(normal.width, normal.height);
      const pixels = read(
        image,
        Math.max(1, Math.round(normal.width * k)),
        Math.max(1, Math.round(normal.height * k)),
      );
      return pixels === null
        ? null
        : { pixels, naturalWidth: normal.width, naturalHeight: normal.height };
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  async decodePicture(bytes) {
    try {
      const bitmap = await createImageBitmap(new Blob([bytes.slice()]), {
        colorSpaceConversion: 'none',
      });
      const pixels = read(bitmap, bitmap.width, bitmap.height);
      bitmap.close();
      return pixels;
    } catch {
      return null;
    }
  },
};
