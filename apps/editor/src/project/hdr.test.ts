import { createAssetMeta, loadProject, textureBytes } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import {
  EnvironmentError,
  exrTruncation,
  hdrTruncation,
  isExr,
  isKtx2,
  ktx2Truncation,
  readEnvironment,
  readExrHeader,
  readHdrHeader,
  readKtx2Header,
} from './hdr';

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

/** A Radiance file: header lines, a blank line, the resolution line, then `data`. */
function hdr(lines: string[], resolution: string, data: number[]): Uint8Array {
  return Uint8Array.from([...ascii(`${lines.join('\n')}\n\n${resolution}\n`), ...data]);
}

/** New-style RLE scanlines: each channel is one run of `width` equal bytes. */
function rleData(width: number, height: number): number[] {
  const out: number[] = [];
  for (let row = 0; row < height; row++) {
    out.push(2, 2, width >> 8, width & 0xff);
    for (let channel = 0; channel < 4; channel++) out.push(128 + width, 100 + channel);
  }
  return out;
}

const RGBE = ['#?RADIANCE', '# made by a test', 'FORMAT=32-bit_rle_rgbe', 'EXPOSURE=2'];

/** A KTX2 file: header, index, level index, then `levels` levels of `levelBytes` bytes each. */
function ktx2(opts: {
  width: number;
  height: number;
  faces?: number;
  levels?: number;
  depth?: number;
  layers?: number;
  vkFormat?: number;
  levelBytes?: number;
  cut?: number;
}): Uint8Array {
  const levels = opts.levels ?? 1;
  const stored = Math.max(1, levels);
  const levelBytes = opts.levelBytes ?? 16;
  const dataStart = 80 + stored * 24;
  const bytes = new Uint8Array(dataStart + stored * levelBytes);
  bytes.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(bytes.buffer);
  const fields = [
    opts.vkFormat ?? 0,
    1,
    opts.width,
    opts.height,
    opts.depth ?? 0,
    opts.layers ?? 0,
    opts.faces ?? 1,
    levels,
    opts.vkFormat === undefined ? 1 : 0,
  ];
  fields.forEach((v, i) => dv.setUint32(12 + i * 4, v, true));
  for (let level = 0; level < stored; level++) {
    dv.setUint32(80 + level * 24, dataStart + level * levelBytes, true);
    dv.setUint32(80 + level * 24 + 8, levelBytes, true);
  }
  return opts.cut === undefined ? bytes : bytes.subarray(0, bytes.length - opts.cut);
}

/** Little-endian writer for OpenEXR test files. */
class Le {
  readonly out: number[] = [];
  u8(...v: number[]): this {
    this.out.push(...v);
    return this;
  }
  i32(v: number): this {
    const dv = new DataView(new ArrayBuffer(4));
    dv.setInt32(0, v, true);
    return this.u8(...new Uint8Array(dv.buffer));
  }
  u64(v: number): this {
    return this.i32(v % 0x1_0000_0000).i32(Math.floor(v / 0x1_0000_0000));
  }
  str(s: string): this {
    return this.u8(...ascii(s), 0);
  }
  attr(name: string, type: string, value: Le): this {
    return this.str(name)
      .str(type)
      .i32(value.out.length)
      .u8(...value.out);
  }
}

/**
 * An OpenEXR file: magic, version flags, attributes, the chunk table, and `chunks` chunks of 8
 * data bytes (tiled chunks have the four tile coordinates). `cut` drops bytes at the end.
 */
function exr(opts: {
  width: number;
  height: number;
  channels?: { name: string; type?: number; sampling?: number }[];
  compression?: number;
  flags?: number;
  tiles?: { size: number; mode: number };
  envmap?: number;
  chunks: number;
  cut?: number;
}): Uint8Array {
  const h = new Le().u8(0x76, 0x2f, 0x31, 0x01).i32(2 | (opts.flags ?? 0));
  const ch = new Le();
  for (const c of opts.channels ?? [{ name: 'B' }, { name: 'G' }, { name: 'R' }]) {
    ch.str(c.name)
      .i32(c.type ?? 1)
      .u8(0, 0, 0, 0)
      .i32(c.sampling ?? 1)
      .i32(c.sampling ?? 1);
  }
  ch.u8(0);
  h.attr('channels', 'chlist', ch);
  h.attr('compression', 'compression', new Le().u8(opts.compression ?? 3));
  const box = new Le()
    .i32(0)
    .i32(0)
    .i32(opts.width - 1)
    .i32(opts.height - 1);
  h.attr('dataWindow', 'box2i', box);
  h.attr('displayWindow', 'box2i', box);
  h.attr('lineOrder', 'lineOrder', new Le().u8(0));
  if (opts.tiles !== undefined) {
    const t = opts.tiles;
    h.attr('tiles', 'tiledesc', new Le().i32(t.size).i32(t.size).u8(t.mode));
  }
  if (opts.envmap !== undefined) h.attr('envmap', 'envmap', new Le().u8(opts.envmap));
  h.u8(0);
  const head = opts.tiles === undefined ? 1 : 4;
  const chunkBytes = head * 4 + 4 + 8;
  const start = h.out.length + opts.chunks * 8;
  for (let i = 0; i < opts.chunks; i++) h.u64(start + i * chunkBytes);
  for (let i = 0; i < opts.chunks; i++) {
    for (let k = 0; k < head; k++) h.i32(0);
    h.i32(8).u8(1, 2, 3, 4, 5, 6, 7, 8);
  }
  const bytes = Uint8Array.from(h.out);
  return opts.cut === undefined ? bytes : bytes.subarray(0, bytes.length - opts.cut);
}

function rejection(bytes: Uint8Array): { code: string; message: string } {
  try {
    readEnvironment(bytes);
  } catch (e) {
    if (e instanceof EnvironmentError) return { code: e.code, message: e.message };
    throw e;
  }
  throw new Error('expected an EnvironmentError');
}

describe('02.12 environment import: Radiance .hdr', () => {
  it('02.12 reads an RLE RGBE equirect header: size, mapping, estimated RGBA8 bytes', () => {
    const file = hdr(RGBE, '-Y 8 +X 16', rleData(16, 8));
    const header = readHdrHeader(file);
    expect(header).toMatchObject({ width: 16, height: 8, format: '32-bit_rle_rgbe', exposure: 2 });
    expect(hdrTruncation(header, file)).toBeNull();
    expect(readEnvironment(file)).toEqual({
      format: 'hdr',
      meta: { mapping: 'equirect', stats: { width: 16, height: 8 } },
      stats: { width: 16, height: 8, faces: 1, levels: 1, estimatedBytes: 16 * 8 * 4 },
      warnings: [],
    });
  });

  it('02.12 the resolution line orientation decides which number is the width', () => {
    expect(readHdrHeader(hdr(RGBE, '+X 1024 -Y 512', [])).width).toBe(1024);
    expect(readHdrHeader(hdr(RGBE, '+Y 512 -X 1024', [])).height).toBe(512);
    expect(readHdrHeader(hdr(['#?RGBE', 'FORMAT=32-bit_rle_rgbe'], '-Y 2 +X 4', [])).width).toBe(4);
  });

  it('02.12 flat (uncompressed) pixels for narrow images; truncated data is rejected', () => {
    const flat = new Array<number>(4 * 2 * 4).fill(7);
    expect(readEnvironment(hdr(RGBE, '-Y 2 +X 4', flat)).stats.width).toBe(4);
    expect(rejection(hdr(RGBE, '-Y 2 +X 4', flat.slice(0, 20)))).toEqual({
      code: 'truncated',
      message: 'The .hdr pixel data is truncated: 20 of 32 bytes',
    });
    const rle = rleData(16, 8);
    expect(rejection(hdr(RGBE, '-Y 8 +X 16', rle.slice(0, rle.length - 3))).code).toBe('truncated');
  });

  it('02.12 an equirect map that is not 2:1 is accepted with a warning', () => {
    const env = readEnvironment(hdr(RGBE, '-Y 8 +X 8', rleData(8, 8)));
    expect(env.meta).toEqual({ mapping: 'equirect', stats: { width: 8, height: 8 } });
    expect(env.warnings).toEqual([
      'The image is 8×8, not 2:1. Equirect environments are twice as wide as high; this one will look stretched.',
    ]);
  });

  it('02.12 rejects XYZE, unknown or missing FORMAT, bad resolution lines and cut headers', () => {
    expect(rejection(hdr(['#?RADIANCE', 'FORMAT=32-bit_rle_xyze'], '-Y 1 +X 2', []))).toMatchObject(
      { code: 'unsupported' },
    );
    expect(rejection(hdr(['#?RADIANCE', 'FORMAT=weird'], '-Y 1 +X 2', []))).toEqual({
      code: 'unsupported',
      message: 'Unknown .hdr FORMAT "weird"',
    });
    expect(rejection(hdr(['#?RADIANCE'], '-Y 1 +X 2', [0, 0, 0, 0, 0, 0, 0, 0]))).toEqual({
      code: 'invalid',
      message: 'The .hdr header has no FORMAT line',
    });
    expect(rejection(hdr(RGBE, '-Y 1 -Y 2', []))).toEqual({
      code: 'invalid',
      message: 'The .hdr resolution line "-Y 1 -Y 2" is not valid',
    });
    expect(rejection(Uint8Array.from(ascii('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n')))).toEqual({
      code: 'truncated',
      message: 'The .hdr file ends inside its header',
    });
  });
});

describe('02.12 environment import: KTX2', () => {
  it('02.12 six faces are a cubemap; stored mip levels count ×4/3', () => {
    const file = ktx2({ width: 512, height: 512, faces: 6, levels: 10 });
    expect(isKtx2(file)).toBe(true);
    expect(readKtx2Header(file)).toMatchObject({ width: 512, faces: 6, levels: 10, basis: true });
    expect(readEnvironment(file)).toEqual({
      format: 'ktx2',
      meta: { mapping: 'cube', stats: { width: 512, height: 512, faces: 6, levels: 10 } },
      stats: {
        width: 512,
        height: 512,
        faces: 6,
        levels: 10,
        estimatedBytes: Math.round(512 * 512 * 4 * 6 * (4 / 3)),
      },
      ktx2: { vkFormat: 0, supercompression: 1, basis: true },
      warnings: [],
    });
  });

  it('02.12 the meta fields go into createAssetMeta as they are, and size the texture budget', () => {
    for (const file of [
      hdr(RGBE, '-Y 8 +X 16', rleData(16, 8)),
      ktx2({ width: 512, height: 512, faces: 6, levels: 10 }),
    ]) {
      const env = readEnvironment(file);
      const { store } = loadProject([]);
      const cmd = createAssetMeta('assets/environments/sky.env', {
        kind: 'environment',
        ...env.meta,
      });
      store.apply(cmd);
      const meta = store.getDoc(cmd.result.assetId)?.data ?? {};
      expect(meta).toMatchObject(env.meta);
      expect(store.validate([cmd.result.assetId]).filter((p) => p.severity !== 'info')).toEqual([]);
      expect(Math.round(textureBytes(meta))).toBe(env.stats.estimatedBytes);
    }
  });

  it('02.12 one 2:1 face is an equirect map; a raw float format is reported', () => {
    const env = readEnvironment(ktx2({ width: 2048, height: 1024, vkFormat: 97 }));
    expect(env.meta).toEqual({ mapping: 'equirect', stats: { width: 2048, height: 1024 } });
    expect(env.stats).toEqual({
      width: 2048,
      height: 1024,
      faces: 1,
      levels: 1,
      estimatedBytes: 2048 * 1024 * 4,
    });
    expect(env.ktx2).toEqual({ vkFormat: 97, supercompression: 0, basis: false });
  });

  it('02.12 rejects truncated files, 3D and array textures, odd face counts and non-square cubes', () => {
    const cut = ktx2({ width: 4, height: 2, levels: 2, cut: 5 });
    const h = readKtx2Header(cut);
    expect(h === null ? null : ktx2Truncation(h, cut)).toBe(
      `KTX2 mip level 1 ends at byte ${cut.length + 5}, but the file has ${cut.length}`,
    );
    expect(rejection(cut).code).toBe('truncated');
    expect(rejection(ktx2({ width: 4, height: 2 }).subarray(0, 60))).toEqual({
      code: 'truncated',
      message: 'The KTX2 header is incomplete',
    });
    expect(rejection(ktx2({ width: 4, height: 4, depth: 4 })).code).toBe('unsupported');
    expect(rejection(ktx2({ width: 4, height: 2, layers: 3 })).code).toBe('unsupported');
    expect(rejection(ktx2({ width: 4, height: 0 })).code).toBe('unsupported');
    expect(rejection(ktx2({ width: 4, height: 4, faces: 3 })).code).toBe('invalid');
    expect(rejection(ktx2({ width: 8, height: 4, faces: 6 })).code).toBe('invalid');
    expect(readKtx2Header(Uint8Array.from([1, 2, 3]))).toBeNull();
  });
});

describe('02.12 environment import: OpenEXR (P1)', () => {
  it('02.12 reads a scanline ZIP image: size, equirect mapping, RGBA8 estimate, channels', () => {
    // ZIP stores 16 scanlines per chunk: 64 rows → 4 chunks.
    const file = exr({ width: 128, height: 64, chunks: 4 });
    expect(isExr(file)).toBe(true);
    const env = readEnvironment(file);
    expect(env.format).toBe('exr');
    expect(env.meta).toEqual({ mapping: 'equirect', stats: { width: 128, height: 64 } });
    expect(env.stats).toEqual({
      width: 128,
      height: 64,
      faces: 1,
      levels: 1,
      estimatedBytes: 128 * 64 * 4,
    });
    expect(env.exr).toEqual({ compression: 'ZIP', channels: ['B', 'G', 'R'], tiled: false });
    expect(env.warnings).toEqual([]);
    // A luminance image, uncompressed (1 scanline per chunk), not 2:1.
    const y = readEnvironment(
      exr({
        width: 10,
        height: 10,
        channels: [{ name: 'Y', type: 2 }],
        compression: 0,
        chunks: 10,
      }),
    );
    expect(y.exr?.channels).toEqual(['Y']);
    expect(y.warnings[0]).toContain('not 2:1');
  });

  it('02.12 tiled images: mip levels are stored levels (×4/3 in the estimate)', () => {
    // 64 × 32 in 32 px tiles, round down: levels 64×32 (2 tiles), 32×16, 16×8, 8×4, 4×2, 2×1, 1×1.
    const file = exr({ width: 64, height: 32, tiles: { size: 32, mode: 1 }, chunks: 8 });
    const env = readEnvironment(file);
    expect(env.meta.stats).toEqual({ width: 64, height: 32, levels: 7 });
    expect(env.stats.estimatedBytes).toBe(Math.round(64 * 32 * 4 * (4 / 3)));
    expect(env.exr?.tiled).toBe(true);
    const one = readEnvironment(
      exr({ width: 64, height: 32, tiles: { size: 32, mode: 0 }, chunks: 2 }),
    );
    expect(one.meta.stats).toEqual({ width: 64, height: 32 });
  });

  it('02.12 the meta goes into createAssetMeta as it is and sizes the texture budget', () => {
    const env = readEnvironment(exr({ width: 128, height: 64, chunks: 4 }));
    const { store } = loadProject([]);
    const cmd = createAssetMeta('assets/environments/sky.exr', {
      kind: 'environment',
      ...env.meta,
    });
    store.apply(cmd);
    const meta = store.getDoc(cmd.result.assetId)?.data ?? {};
    expect(store.validate([cmd.result.assetId]).filter((p) => p.severity !== 'info')).toEqual([]);
    expect(Math.round(textureBytes(meta))).toBe(env.stats.estimatedBytes);
  });

  it('02.12 rejects multi-part, deep, cube-map, ripmap, subsampled, UINT and colorless files', () => {
    const base = { width: 8, height: 4, chunks: 1 };
    expect(rejection(exr({ ...base, flags: 0x1000 })).code).toBe('unsupported');
    expect(rejection(exr({ ...base, flags: 0x800 })).code).toBe('unsupported');
    expect(rejection(exr({ ...base, envmap: 1 })).message).toContain('latitude-longitude');
    expect(rejection(exr({ ...base, tiles: { size: 8, mode: 2 } })).message).toContain('ripmap');
    expect(
      rejection(
        exr({ ...base, channels: [{ name: 'R' }, { name: 'G' }, { name: 'B', sampling: 2 }] }),
      ).message,
    ).toContain('Subsampled');
    expect(
      rejection(exr({ ...base, channels: [{ name: 'R', type: 0 }, { name: 'G' }, { name: 'B' }] }))
        .message,
    ).toBe('The .exr channel R stores UINT values; use half or float channels');
    expect(rejection(exr({ ...base, channels: [{ name: 'Z', type: 2 }] })).message).toBe(
      'The .exr image has no color channels (R, G, B or Y); it has Z',
    );
    expect(rejection(exr({ ...base, compression: 12 })).message).toBe(
      'OpenEXR compression 12 is not supported',
    );
  });

  it('02.12 rejects truncated headers, chunk tables and chunk data', () => {
    const file = exr({ width: 8, height: 32, chunks: 2 });
    expect(rejection(file.subarray(0, 40))).toEqual({
      code: 'truncated',
      message: 'The .exr file ends inside its header',
    });
    const header = readExrHeader(file);
    expect(header.dataWindow).toEqual([0, 0, 7, 31]);
    expect(exrTruncation(header, file)).toBeNull();
    expect(rejection(exr({ width: 8, height: 32, chunks: 2, cut: 3 }))).toEqual({
      code: 'truncated',
      message: 'The .exr pixel data is truncated (chunk 1 of 2)',
    });
    // The table promises 2 chunks; the file holds only the header and half the table.
    const short = file.subarray(0, header.tableOffset + 8);
    expect(rejection(short).message).toBe(
      `The .exr chunk table needs ${header.tableOffset + 16} bytes, but the file has ${short.length}`,
    );
  });
});

describe('02.12 environment import: other formats', () => {
  it('02.12 rejects KTX 1, images and unknown files with a clear message', () => {
    expect(
      rejection(
        Uint8Array.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x31, 0x31, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]),
      ).message,
    ).toBe('KTX 1 files are not supported; use KTX2');
    expect(rejection(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])).message).toBe(
      'This is a PNG file; environment maps must be Radiance .hdr or OpenEXR .exr (equirect), or .ktx2',
    );
    expect(rejection(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0])).message).toContain('JPEG');
    expect(rejection(Uint8Array.from(ascii('hello world')))).toEqual({
      code: 'unsupportedFormat',
      message: 'Not an environment map: expected a Radiance .hdr, a .ktx2 or an OpenEXR .exr file',
    });
  });
});
