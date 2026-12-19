import { describe, expect, it } from 'vitest';

import { imageSize } from './image-size';

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  return b;
}

function jpeg(width: number, height: number): Uint8Array {
  // SOI, an APP0 segment of length 16, then SOF0 with height and width.
  const b = new Uint8Array(2 + 18 + 19);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const sof = 2 + 18;
  b.set([0xff, 0xc0, 0x00, 0x11, 0x08], sof);
  const dv = new DataView(b.buffer);
  dv.setUint16(sof + 5, height);
  dv.setUint16(sof + 7, width);
  return b;
}

function webpLossless(width: number, height: number): Uint8Array {
  const b = new Uint8Array(30);
  b.set(
    [...'RIFF'].map((c) => c.charCodeAt(0)),
    0,
  );
  b.set(
    [...'WEBP'].map((c) => c.charCodeAt(0)),
    8,
  );
  b.set(
    [...'VP8L'].map((c) => c.charCodeAt(0)),
    12,
  );
  b[20] = 0x2f;
  const bits = (width - 1) | ((height - 1) << 14);
  new DataView(b.buffer).setUint32(21, bits, true);
  return b;
}

describe('02.12 image size from headers', () => {
  it('reads PNG, JPEG and WebP sizes', () => {
    expect(imageSize(png(1920, 1080))).toEqual({ width: 1920, height: 1080 });
    expect(imageSize(jpeg(640, 480))).toEqual({ width: 640, height: 480 });
    expect(imageSize(webpLossless(300, 200))).toEqual({ width: 300, height: 200 });
  });

  it('reads the intrinsic size of SVG images (P1), rounded up', () => {
    const svg = (attrs: string) =>
      new TextEncoder().encode(
        `<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" ${attrs}/>`,
      );
    expect(imageSize(svg('width="24" height="24"'))).toEqual({ width: 24, height: 24 });
    expect(imageSize(svg('viewBox="0 0 10.2 5"'))).toEqual({ width: 11, height: 5 });
    expect(imageSize(svg(''))).toEqual({ width: 300, height: 150 });
    expect(imageSize(new TextEncoder().encode('<svg'))).toBeNull();
  });

  it('returns null for other or truncated data', () => {
    expect(imageSize(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(imageSize(new TextEncoder().encode('GIF89a......................'))).toBeNull();
  });
});
