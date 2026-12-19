import { describe, expect, it } from 'vitest';

import { PREPARE_SOURCES } from './generated/prepare-wasm';
import { loadPrepare, type Panorama, type PictureOptions, type Pixels } from './prepare';

const prepare = await loadPrepare();

/** The same numbers as in `native/tests/picture_test.cpp`. */
function random(seed: number): (below: number) => number {
  let state = seed >>> 0;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state >>> 16) % below;
  };
}

/** The picture of `testPicture` in `native/tests/picture_test.cpp`. */
function testPicture(width: number, height: number, alpha: boolean): Pixels {
  const next = random(width * 65536 + height);
  const data = new Uint8Array(width * height * 4);
  const { floor, abs } = Math;
  let at = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const noise = x * 3 > width * 2 ? next(24) : 0;
      const bar = y * 4 > height * 3 && x % 7 < 2;
      const dx = abs(2 * x - width);
      const dy = abs(2 * y - height);
      const distance =
        floor((dx * dx * 256) / (width * width)) + floor((dy * dy * 256) / (height * height));
      data[at++] = bar ? 250 : floor((x * 200) / width) + noise;
      data[at++] = bar ? 240 : floor((y * 160) / height) + noise;
      data[at++] = bar ? 20 : floor(((x + y) * 90) / (width + height)) + noise;
      data[at++] = !alpha || distance < 200 ? 255 : distance < 264 ? (264 - distance) * 4 - 4 : 0;
    }
  }
  return { width, height, data };
}

/** The panorama of `testPanorama` in `native/tests/environment_test.cpp`. */
function testPanorama(width: number): Panorama {
  const height = width / 2;
  const data = new Float32Array(width * height * 3);
  const { floor } = Math;
  let at = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const lamp = y * 4 < height && floor((x * 5) / width) === 2;
      data[at++] = (floor((x * 8) / width) + (lamp ? 64 : 0)) / 8;
      data[at++] = (floor((y * 16) / height) + (lamp ? 64 : 0)) / 16;
      data[at++] = (((x + y) % 5) + (lamp ? 32 : 1)) / 32;
    }
  }
  return { width, height, data, channels: 3 };
}

const hex = (bytes: Uint8Array): string => prepare.hash64(bytes).toString(16).padStart(16, '0');
const ascii = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));
const EXACT: PictureOptions = {
  color: true,
  mipmaps: false,
  maxSize: null,
  compression: 'exact',
  premultiply: false,
};

describe('the module', () => {
  it('is made from the current sources (native/tools/prepare-wasm.mjs)', () => {
    // Vite reads the files: these tests have no Node types.
    const files = import.meta.glob(
      [
        '../../../native/prepare/**/*.{h,cpp}',
        '../../../native/core/include/artz/{environment,hash,math,picture}.h',
        '../../../native/core/src/{etc2.cpp,etc2.h,etc2_tables.h,hash.cpp,math.cpp,picture_codec.h}',
        '../../../native/cmake/prepare.cmake',
        '../../../native/third_party/deps.json',
      ],
      { query: '?raw', import: 'default', eager: true },
    );
    const texts = Object.entries(files).map(([path, text]) => ({
      name: path.slice(path.indexOf('/native/') + 8),
      text: text.replaceAll('\r\n', '\n'),
    }));
    const deps = JSON.parse(
      texts.find((t) => t.name === 'third_party/deps.json')?.text ?? '{}',
    ) as Record<string, { sha256: string }>;
    const sources = texts
      .filter((t) => t.name !== 'third_party/deps.json')
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .map((t) => `${t.name}\n${t.text}\n`)
      .join('');
    const all = `${sources}${deps['stb']?.sha256}\n${deps['emscripten']?.sha256}\n`;
    expect(texts.length).toBeGreaterThan(20);
    expect(hex(new TextEncoder().encode(all)), 'run node native/tools/prepare-wasm.mjs').toBe(
      PREPARE_SOURCES,
    );
  });

  it('calculates XXH64', () => {
    expect(prepare.hash64(new Uint8Array())).toBe(0xef46db3751d8e999n);
    expect(prepare.hash64(ascii('Nobody inspects the spammish repetition'))).toBe(
      0xfbcea83c8a378bf1n,
    );
  });
});

describe('pictures', () => {
  it('gives the same bytes as the native build', () => {
    // The numbers are those of native/tests/picture_test.cpp.
    const opaque = testPicture(150, 99, false);
    const soft = testPicture(150, 99, true);
    let options: PictureOptions = { ...EXACT, mipmaps: true };
    const hashOf = (p: Pixels): string => hex(prepare.picture(p, options).section);
    expect(hashOf(opaque)).toBe('ca3519f2cbbf08e8');
    options = { ...options, premultiply: true };
    expect(hashOf(soft)).toBe('11af7354de1dbc92');
    options = { ...options, compression: 'etc2' };
    expect(hashOf(opaque)).toBe('d6a60a82c72bdaf2');
    expect(hashOf(soft)).toBe('ff24a5331964d745');
    options = { ...options, maxSize: 64 };
    expect(hashOf(soft)).toBe('26bcfc33be433d96');
    options = { ...options, color: false, normals: true, premultiply: false };
    expect(hashOf(opaque)).toBe('21b55e24e6be38b4');
  });

  it('says what it made', () => {
    const opaque = prepare.picture(testPicture(100, 60, false), { ...EXACT, mipmaps: true });
    expect(opaque).toMatchObject({
      width: 100,
      height: 60,
      levels: 7,
      format: 'exact',
      opaque: true,
    });
    const soft = prepare.picture(testPicture(100, 60, true), {
      ...EXACT,
      compression: 'etc2',
      maxSize: 50,
    });
    expect(soft).toMatchObject({
      width: 50,
      height: 30,
      levels: 1,
      format: 'etc2-alpha',
      opaque: false,
    });
    // 13 × 8 blocks of 16 bytes behind the header.
    expect(soft.section.length).toBe(48 + 13 * 8 * 16);
    expect(String.fromCharCode(...soft.section.subarray(0, 4))).toBe('HCPI');
  });

  it('leaves the input alone and can be called again and again', () => {
    const picture = testPicture(40, 40, true);
    const before = hex(picture.data);
    const first = prepare.picture(picture, { ...EXACT, premultiply: true }).section;
    const copy = first.slice();
    prepare.picture(testPicture(80, 80, false), EXACT);
    expect(first).toEqual(copy);
    expect(hex(picture.data)).toBe(before);
    expect(prepare.picture(picture, { ...EXACT, premultiply: true }).section).toEqual(copy);
  });

  it('refuses sizes that do not fit', () => {
    const data = new Uint8Array(16);
    expect(() => prepare.picture({ width: 2, height: 3, data }, EXACT)).toThrow(RangeError);
    expect(() => prepare.picture({ width: 0, height: 0, data: new Uint8Array() }, EXACT)).toThrow(
      RangeError,
    );
    expect(() => prepare.picture({ width: 1.5, height: 2, data }, EXACT)).toThrow(RangeError);
    // It still works afterwards.
    expect(prepare.picture({ width: 2, height: 2, data }, EXACT).levels).toBe(1);
  });

  it('reads PNG files and says why others fail', () => {
    // 1 × 1 px, RGBA 200, 100, 50, 128, stored without compression.
    const png = Uint8Array.of(
      ...[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      ...[0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0, 0, 0, 0],
      ...[0, 0, 0, 16, 0x49, 0x44, 0x41, 0x54, 0x78, 1, 1, 5, 0, 0xfa, 0xff, 0, 200, 100, 50, 128],
      ...[0, 0, 0, 0, 0, 0, 0, 0],
      ...[0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0],
    );
    const good = prepare.decodePicture(png);
    expect(good).toEqual({
      ok: true,
      pixels: { width: 1, height: 1, data: Uint8Array.of(200, 100, 50, 128) },
      warnings: [],
    });
    expect(prepare.decodePicture(ascii('RIFF0000WEBP'))).toEqual({
      ok: false,
      error: 'not a PNG or JPEG file',
    });
    const cut = prepare.decodePicture(png.subarray(0, 45));
    expect(cut.ok).toBe(false);
    const large = png.slice();
    large[18] = 0x7f;
    expect(prepare.decodePicture(large)).toEqual({
      ok: false,
      error: 'the picture is 32513 × 1 px; the largest side that can be used is 16384',
    });
  });

  it('turns photos upright', () => {
    // A JPEG of 16 × 8 px, dark on the left and bright on the right, whose EXIF data says that it
    // has to be turned a quarter clockwise.
    const jpeg =
      '/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAA0J' +
      'CgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//' +
      'wAALCAAIABABAREA/8QAFQABAQAAAAAAAAAAAAAAAAAABgf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEB' +
      'AAA/AAa6v//Z';
    const photo = prepare.decodePicture(Uint8Array.from(atob(jpeg), (c) => c.charCodeAt(0)));
    if (!photo.ok) throw new Error(photo.error);
    const { width, height, data } = photo.pixels;
    expect([width, height, photo.warnings]).toEqual([8, 16, []]);
    const red = (x: number, y: number): number => data[(y * width + x) * 4]!;
    for (const x of [0, 7]) {
      expect(red(x, 2)).toBeLessThan(40);
      expect(red(x, 13)).toBeGreaterThan(210);
    }
  });
});

// Filtering light is a lot of work, above all while other tests run.
describe('environment light', { timeout: 60_000 }, () => {
  it('gives the same bytes as the native build', () => {
    const section = prepare.environment(testPanorama(128), { background: true });
    expect(hex(section)).toBe('3bfeeca93626bac3');
    // Levels of 256 to 8 px and a background of 64 px.
    const texels = [256, 128, 64, 32, 16, 8, 64].reduce((n, side) => n + 6 * side * side, 0);
    expect(section.length).toBe(32 + texels * 4);
  });

  it('takes RGBA and cubes', () => {
    const rgb = testPanorama(32);
    const data = new Float32Array(32 * 16 * 4);
    for (let i = 0; i < 32 * 16; i++)
      data.set([...rgb.data.subarray(i * 3, i * 3 + 3), 0.5], i * 4);
    const options = { background: false };
    expect(hex(prepare.environment({ ...rgb, data, channels: 4 }, options))).toBe(
      hex(prepare.environment(rgb, options)),
    );
    const cube = { side: 8, channels: 3 as const, data: new Float32Array(6 * 64 * 3).fill(1) };
    const section = prepare.cubeEnvironment(cube, { background: true });
    expect(new DataView(section.buffer).getUint32(12, true)).toBe(8);
    expect(new DataView(section.buffer).getUint32(32, true)).toBe(0x84020100);
    expect(() => prepare.cubeEnvironment({ ...cube, side: 9 }, options)).toThrow(RangeError);
    expect(() => prepare.environment({ ...rgb, width: 33 }, options)).toThrow(RangeError);
  });

  it('reads .hdr files', () => {
    const header = '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 2\n';
    const pixels = [255, 51, 0, 129, 0, 0, 255, 128];
    const file = Uint8Array.of(...ascii(header), ...pixels);
    const read = prepare.decodeHdr(file);
    expect(read).toEqual({
      ok: true,
      panorama: {
        width: 2,
        height: 1,
        channels: 3,
        data: Float32Array.of(2, 0.4, 0, 0, 0, 1),
      },
    });
    expect(prepare.decodeHdr(file.subarray(0, file.length - 1))).toEqual({
      ok: false,
      error: 'the pixels end or are damaged at line 1 of 1',
    });
    expect(prepare.decodeHdr(ascii('hello'))).toEqual({
      ok: false,
      error: 'not a Radiance .hdr file',
    });
  });
});

declare global {
  interface ImportMeta {
    /** Vite's way to read files; vitest runs these tests through Vite. */
    glob(
      patterns: string[],
      options: { query: '?raw'; import: 'default'; eager: true },
    ): Record<string, string>;
  }
  class TextEncoder {
    encode(text: string): Uint8Array;
  }
  function atob(base64: string): string;
}
