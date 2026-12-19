/**
 * Environment map import (02 § 2.12): reads the header of a Radiance `.hdr` (equirect), a `.ktx2`
 * (cubemap or equirect) or (P1) an OpenEXR `.exr` (equirect) without decoding pixels, and returns
 * the asset meta `mapping` plus a size report. Other formats are rejected with a clear message.
 *
 * Also exports the KTX2 header reader that the glTF importer uses for `KHR_texture_basisu`
 * images. Pure TS: no three.js, no DOM.
 */

export type EnvironmentErrorCode =
  /** Not a `.hdr`, `.ktx2` or `.exr` file (an image, KTX 1…). */
  | 'unsupportedFormat'
  /** The file ends before its header or pixel data does. */
  | 'truncated'
  /** A malformed header. */
  | 'invalid'
  /**
   * A valid file of a kind environments cannot use (XYZE colors, 3D or array textures, deep or
   * multi-part OpenEXR…).
   */
  | 'unsupported';

export class EnvironmentError extends Error {
  readonly code: EnvironmentErrorCode;

  constructor(code: EnvironmentErrorCode, message: string) {
    super(message);
    this.name = 'EnvironmentError';
    this.code = code;
  }
}

/** The fields of a KTX2 header (KTX 2.0 specification § 3) that import needs. */
export interface Ktx2Header {
  vkFormat: number;
  typeSize: number;
  /** `pixelWidth`. */
  width: number;
  /** `pixelHeight`; 0 for a 1D texture. */
  height: number;
  /** `pixelDepth`; 0 unless it is a 3D texture. */
  depth: number;
  /** `layerCount`; 0 unless it is an array texture. */
  layers: number;
  /** `faceCount`: 1, or 6 for a cubemap. */
  faces: number;
  /** `levelCount` as stored: 0 means "generate mipmaps at load time". */
  levels: number;
  supercompression: number;
  /** True for Basis Universal payloads (vkFormat 0: ETC1S/BasisLZ or UASTC), transcoded at load. */
  basis: boolean;
}

/**
 * The environment meta `stats` (02 § 2.12, schema `EnvironmentStats`), ready to store: size in
 * px (per face for cubemaps); `faces` (6) and `levels` (stored mip levels) only when not 1.
 */
export interface EnvironmentMetaStats {
  width: number;
  height: number;
  faces?: 6;
  levels?: number;
}

/** What `readEnvironment` found. */
export interface EnvironmentImport {
  format: 'hdr' | 'ktx2' | 'exr';
  /** Meta fields of the environment asset (02 § 2.12), ready to store. */
  meta: { mapping: 'equirect' | 'cube'; stats: EnvironmentMetaStats };
  /**
   * Size report for the import UI. `width`/`height` are per face for cubemaps. `estimatedBytes`
   * uses the texture-memory convention of the lint rules (07 § 7.9): RGBA8, ×4/3 when the file
   * stores mipmaps; the model package computes the same from `meta.stats`.
   */
  stats: { width: number; height: number; faces: 1 | 6; levels: number; estimatedBytes: number };
  /** KTX2 only: the pixel format. */
  ktx2?: { vkFormat: number; supercompression: number; basis: boolean };
  /** OpenEXR only: compression, channel names and whether the file is tiled. */
  exr?: { compression: string; channels: string[]; tiled: boolean };
  /** Non-fatal findings, e.g. an equirect map that is not 2:1. */
  warnings: string[];
}

const KTX2_ID = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
const KTX1_ID = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x31, 0x31, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];
/** Header (48 bytes) + index (32 bytes); the level index follows. */
const KTX2_INDEX_END = 80;
const KTX2_LEVEL_ENTRY = 24;

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  return prefix.every((b, i) => bytes[i] === b);
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** True if the bytes start with the KTX 2.0 file identifier. */
export function isKtx2(bytes: Uint8Array): boolean {
  return startsWith(bytes, KTX2_ID);
}

/**
 * The KTX2 header, or null if the bytes are not KTX2 or the 80-byte header and index are
 * incomplete. Use `ktx2Truncation` to check that the level data is all there.
 */
export function readKtx2Header(bytes: Uint8Array): Ktx2Header | null {
  if (!isKtx2(bytes) || bytes.length < KTX2_INDEX_END) return null;
  const dv = view(bytes);
  const u32 = (i: number): number => dv.getUint32(i, true);
  const vkFormat = u32(12);
  return {
    vkFormat,
    typeSize: u32(16),
    width: u32(20),
    height: u32(24),
    depth: u32(28),
    layers: u32(32),
    faces: u32(36),
    levels: u32(40),
    supercompression: u32(44),
    basis: vkFormat === 0,
  };
}

/** A message if the level index or a level's data runs past the end of the file, else null. */
export function ktx2Truncation(header: Ktx2Header, bytes: Uint8Array): string | null {
  const levels = Math.max(1, header.levels);
  const indexEnd = KTX2_INDEX_END + levels * KTX2_LEVEL_ENTRY;
  if (bytes.length < indexEnd)
    return `The KTX2 level index needs ${indexEnd} bytes, but the file has ${bytes.length}`;
  const dv = view(bytes);
  const u64 = (i: number): number =>
    dv.getUint32(i, true) + dv.getUint32(i + 4, true) * 0x1_0000_0000;
  for (let level = 0; level < levels; level++) {
    const at = KTX2_INDEX_END + level * KTX2_LEVEL_ENTRY;
    const end = u64(at) + u64(at + 8);
    if (end > bytes.length)
      return `KTX2 mip level ${level} ends at byte ${end}, but the file has ${bytes.length}`;
  }
  return null;
}

/** A Radiance RGBE header (Greg Ward's format, as read by three.js RGBELoader). */
export interface HdrHeader {
  width: number;
  height: number;
  /** `FORMAT=` value; only `32-bit_rle_rgbe` is usable. */
  format: string;
  /** `EXPOSURE=` value (product of all lines), or 1. */
  exposure: number;
  /** Byte offset of the pixel data (after the resolution line). */
  dataOffset: number;
}

const HDR_MAX_HEADER = 64 * 1024;

/** True if the bytes start with the Radiance magic `#?` (e.g. `#?RADIANCE`, `#?RGBE`). */
export function isHdr(bytes: Uint8Array): boolean {
  return bytes[0] === 0x23 && bytes[1] === 0x3f;
}

/**
 * Reads a Radiance header: the `#?` magic, variable lines up to the blank line, then the
 * resolution line (`-Y <height> +X <width>` and the seven other orientations). Throws
 * EnvironmentError for malformed or incomplete headers.
 */
export function readHdrHeader(bytes: Uint8Array): HdrHeader {
  if (!isHdr(bytes)) throw new EnvironmentError('invalid', 'Not a Radiance .hdr file (no "#?")');
  let pos = 0;
  const readLine = (): string | null => {
    const limit = Math.min(bytes.length, HDR_MAX_HEADER);
    let end = pos;
    while (end < limit && bytes[end] !== 0x0a) end++;
    if (end >= limit) return null;
    let line = '';
    for (let i = pos; i < end; i++) line += String.fromCharCode(bytes[i] ?? 0);
    pos = end + 1;
    return line.endsWith('\r') ? line.slice(0, -1) : line;
  };
  const incomplete = (): EnvironmentError =>
    bytes.length < HDR_MAX_HEADER
      ? new EnvironmentError('truncated', 'The .hdr file ends inside its header')
      : new EnvironmentError('invalid', 'The .hdr header has no end (no blank line)');
  if (readLine() === null) throw incomplete();
  let format = '';
  let exposure = 1;
  for (;;) {
    const line = readLine();
    if (line === null) throw incomplete();
    if (line.trim() === '') break;
    const m = /^\s*([A-Z]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m === null) continue;
    if (m[1] === 'FORMAT') format = m[2] ?? '';
    else if (m[1] === 'EXPOSURE') {
      const e = Number(m[2]);
      if (Number.isFinite(e) && e > 0) exposure *= e;
    }
  }
  const res = readLine();
  if (res === null) throw incomplete();
  const m = /^\s*([+-])([XY])\s+(\d+)\s+([+-])([XY])\s+(\d+)\s*$/.exec(res);
  if (m === null || m[2] === m[5])
    throw new EnvironmentError('invalid', `The .hdr resolution line "${res}" is not valid`);
  const first = Number(m[3]);
  const second = Number(m[6]);
  const yFirst = m[2] === 'Y';
  const width = yFirst ? second : first;
  const height = yFirst ? first : second;
  if (width < 1 || height < 1)
    throw new EnvironmentError('invalid', `The .hdr image is ${width}×${height} pixels`);
  return { width, height, format, exposure, dataOffset: pos };
}

/**
 * Checks that the pixel data is complete, the way three.js RGBELoader reads it: new-style RLE
 * scanlines (`2 2 <width>` headers, four run-length coded channels) when the width allows,
 * otherwise flat RGBE (4 bytes a pixel). Returns a message, or null when complete.
 */
export function hdrTruncation(header: HdrHeader, bytes: Uint8Array): string | null {
  const { width, height } = header;
  let pos = header.dataOffset;
  const flatNeeded = width * height * 4;
  const flat = (): string | null =>
    bytes.length - header.dataOffset >= flatNeeded
      ? null
      : `The .hdr pixel data is truncated: ${bytes.length - header.dataOffset} of ${flatNeeded} bytes`;
  const rleHeader = (at: number): boolean =>
    bytes[at] === 2 &&
    bytes[at + 1] === 2 &&
    (((bytes[at + 2] ?? 0) << 8) | (bytes[at + 3] ?? 0)) === width;
  if (width < 8 || width > 0x7fff || !rleHeader(pos)) return flat();
  for (let row = 0; row < height; row++) {
    if (pos + 4 > bytes.length) return `The .hdr pixel data is truncated at scanline ${row}`;
    if (!rleHeader(pos)) return `The .hdr scanline ${row} has a bad header`;
    pos += 4;
    for (let channel = 0; channel < 4; channel++) {
      let filled = 0;
      while (filled < width) {
        const count = bytes[pos];
        if (count === undefined) return `The .hdr pixel data is truncated at scanline ${row}`;
        if (count > 128) {
          filled += count - 128;
          pos += 2;
        } else {
          if (count === 0) return `The .hdr scanline ${row} has an empty run`;
          filled += count;
          pos += 1 + count;
        }
        if (pos > bytes.length) return `The .hdr pixel data is truncated at scanline ${row}`;
      }
      if (filled !== width) return `The .hdr scanline ${row} overruns the image width`;
    }
  }
  return null;
}

/** Name of a non-environment format, for the rejection message. */
function otherFormat(bytes: Uint8Array): string | null {
  const ascii = (from: number, to: number): string =>
    String.fromCharCode(...bytes.subarray(from, to));
  if (startsWith(bytes, KTX1_ID)) return 'KTX 1';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'PNG';
  if (startsWith(bytes, [0xff, 0xd8])) return 'JPEG';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'WebP';
  if (ascii(0, 4) === 'glTF') return 'glTF';
  return null;
}

function ratioWarning(width: number, height: number): string[] {
  return width === 2 * height
    ? []
    : [
        `The image is ${width}×${height}, not 2:1. Equirect environments are twice as wide as high; this one will look stretched.`,
      ];
}

function readHdr(bytes: Uint8Array): EnvironmentImport {
  const header = readHdrHeader(bytes);
  const format = header.format.trim();
  if (format === '') throw new EnvironmentError('invalid', 'The .hdr header has no FORMAT line');
  if (format === '32-bit_rle_xyze')
    throw new EnvironmentError(
      'unsupported',
      'This .hdr stores XYZE colors; only RGBE (32-bit_rle_rgbe) is supported. Re-save it as RGBE.',
    );
  if (format !== '32-bit_rle_rgbe')
    throw new EnvironmentError('unsupported', `Unknown .hdr FORMAT "${format}"`);
  const truncated = hdrTruncation(header, bytes);
  if (truncated !== null) throw new EnvironmentError('truncated', truncated);
  const { width, height } = header;
  return {
    format: 'hdr',
    meta: { mapping: 'equirect', stats: { width, height } },
    stats: { width, height, faces: 1, levels: 1, estimatedBytes: width * height * 4 },
    warnings: ratioWarning(width, height),
  };
}

function readKtx2(bytes: Uint8Array): EnvironmentImport {
  const h = readKtx2Header(bytes);
  if (h === null) throw new EnvironmentError('truncated', 'The KTX2 header is incomplete');
  const truncated = ktx2Truncation(h, bytes);
  if (truncated !== null) throw new EnvironmentError('truncated', truncated);
  if (h.width < 1 || h.height < 1)
    throw new EnvironmentError('unsupported', 'A 1D KTX2 texture cannot be an environment');
  if (h.depth > 0)
    throw new EnvironmentError('unsupported', 'A 3D KTX2 texture cannot be an environment');
  if (h.layers > 0)
    throw new EnvironmentError('unsupported', 'KTX2 texture arrays cannot be environments');
  if (h.faces !== 1 && h.faces !== 6)
    throw new EnvironmentError('invalid', `A KTX2 file with ${h.faces} faces is not valid`);
  const cube = h.faces === 6;
  if (cube && h.width !== h.height)
    throw new EnvironmentError(
      'invalid',
      `KTX2 cubemap faces are ${h.width}×${h.height}, not square`,
    );
  const mips = h.levels > 1 ? 4 / 3 : 1;
  const metaStats: EnvironmentMetaStats = { width: h.width, height: h.height };
  if (cube) metaStats.faces = 6;
  if (h.levels > 1) metaStats.levels = h.levels;
  return {
    format: 'ktx2',
    meta: { mapping: cube ? 'cube' : 'equirect', stats: metaStats },
    stats: {
      width: h.width,
      height: h.height,
      faces: cube ? 6 : 1,
      levels: Math.max(1, h.levels),
      estimatedBytes: Math.round(h.width * h.height * 4 * h.faces * mips),
    },
    ktx2: { vkFormat: h.vkFormat, supercompression: h.supercompression, basis: h.basis },
    warnings: cube ? [] : ratioWarning(h.width, h.height),
  };
}

// ---- OpenEXR (P1) --------------------------------------------------------------------------

const EXR_MAGIC = [0x76, 0x2f, 0x31, 0x01];
/** Version field flags (OpenEXR file layout, "Version Field"). */
const EXR_TILED = 0x200;
const EXR_DEEP = 0x800;
const EXR_MULTIPART = 0x1000;
/** Compression methods by their stored number, with the scanlines per chunk of each. */
const EXR_COMPRESSION: readonly { name: string; lines: number }[] = [
  { name: 'none', lines: 1 },
  { name: 'RLE', lines: 1 },
  { name: 'ZIPS', lines: 1 },
  { name: 'ZIP', lines: 16 },
  { name: 'PIZ', lines: 32 },
  { name: 'PXR24', lines: 16 },
  { name: 'B44', lines: 32 },
  { name: 'B44A', lines: 32 },
  { name: 'DWAA', lines: 32 },
  { name: 'DWAB', lines: 256 },
];
const EXR_PIXEL_TYPES = ['UINT', 'HALF', 'FLOAT'];
const EXR_MAX_HEADER = 1024 * 1024;

/** True if the bytes start with the OpenEXR magic number. */
export function isExr(bytes: Uint8Array): boolean {
  return startsWith(bytes, EXR_MAGIC);
}

/** One channel of an OpenEXR `chlist`. */
export interface ExrChannel {
  name: string;
  /** `UINT`, `HALF` or `FLOAT`. */
  pixelType: string;
  xSampling: number;
  ySampling: number;
}

/** The OpenEXR header fields import needs (single-part scanline or tiled images). */
export interface ExrHeader {
  version: number;
  tiled: boolean;
  deep: boolean;
  multipart: boolean;
  channels: ExrChannel[];
  /** Compression number (0 = none … 9 = DWAB). */
  compression: number;
  /** `dataWindow`: xMin, yMin, xMax, yMax (inclusive). */
  dataWindow: [number, number, number, number];
  /** `tiles` of a tiled file: tile size, level mode (0 one, 1 mipmap, 2 ripmap), rounding. */
  tiles: { xSize: number; ySize: number; levelMode: number; roundingUp: boolean } | null;
  /** `envmap`: 0 latitude-longitude, 1 cube; null when absent. */
  envmap: number | null;
  /** Byte offset of the chunk offset table (right after the header). */
  tableOffset: number;
}

/**
 * Reads an OpenEXR header (attributes up to the empty name). Throws EnvironmentError for a
 * malformed or incomplete header. Multi-part and deep files are recognized, not read further.
 */
export function readExrHeader(bytes: Uint8Array): ExrHeader {
  if (!isExr(bytes)) throw new EnvironmentError('invalid', 'Not an OpenEXR file (no magic number)');
  if (bytes.length < 8) throw new EnvironmentError('truncated', 'The .exr header is incomplete');
  const dv = view(bytes);
  const flags = dv.getUint32(4, true);
  const header: ExrHeader = {
    version: flags & 0xff,
    tiled: (flags & EXR_TILED) !== 0,
    deep: (flags & EXR_DEEP) !== 0,
    multipart: (flags & EXR_MULTIPART) !== 0,
    channels: [],
    compression: -1,
    dataWindow: [0, 0, -1, -1],
    tiles: null,
    envmap: null,
    tableOffset: 0,
  };
  if (header.multipart || header.deep) return header;
  const limit = Math.min(bytes.length, EXR_MAX_HEADER);
  let pos = 8;
  const incomplete = (): EnvironmentError =>
    bytes.length < EXR_MAX_HEADER
      ? new EnvironmentError('truncated', 'The .exr file ends inside its header')
      : new EnvironmentError('invalid', 'The .exr header has no end');
  const readString = (): string => {
    let end = pos;
    while (end < limit && bytes[end] !== 0) end++;
    if (end >= limit) throw incomplete();
    let text = '';
    for (let i = pos; i < end; i++) text += String.fromCharCode(bytes[i] ?? 0);
    pos = end + 1;
    return text;
  };
  for (;;) {
    const name = readString();
    if (name === '') break;
    const type = readString();
    if (pos + 4 > limit) throw incomplete();
    const size = dv.getInt32(pos, true);
    pos += 4;
    if (size < 0 || pos + size > limit) throw incomplete();
    const at = pos;
    if (name === 'channels' && type === 'chlist') {
      let c = at;
      while (c < at + size && bytes[c] !== 0) {
        let end = c;
        while (end < at + size && bytes[end] !== 0) end++;
        if (end + 17 > at + size)
          throw new EnvironmentError('invalid', 'The .exr channel list is malformed');
        let chName = '';
        for (let i = c; i < end; i++) chName += String.fromCharCode(bytes[i] ?? 0);
        const pt = dv.getInt32(end + 1, true);
        header.channels.push({
          name: chName,
          pixelType: EXR_PIXEL_TYPES[pt] ?? `type ${pt}`,
          xSampling: dv.getInt32(end + 9, true),
          ySampling: dv.getInt32(end + 13, true),
        });
        c = end + 17;
      }
    } else if (name === 'compression' && size >= 1) {
      header.compression = bytes[at] ?? -1;
    } else if (name === 'dataWindow' && type === 'box2i' && size >= 16) {
      header.dataWindow = [
        dv.getInt32(at, true),
        dv.getInt32(at + 4, true),
        dv.getInt32(at + 8, true),
        dv.getInt32(at + 12, true),
      ];
    } else if (name === 'tiles' && type === 'tiledesc' && size >= 9) {
      const mode = bytes[at + 8] ?? 0;
      header.tiles = {
        xSize: dv.getUint32(at, true),
        ySize: dv.getUint32(at + 4, true),
        levelMode: mode & 0x0f,
        roundingUp: mode >> 4 === 1,
      };
    } else if (name === 'envmap' && size >= 1) {
      header.envmap = bytes[at] ?? null;
    }
    pos = at + size;
  }
  header.tableOffset = pos;
  return header;
}

/** Number of mip levels of a tiled OpenEXR image (ONE_LEVEL 1, MIPMAP_LEVELS log2 + 1). */
function exrLevels(header: ExrHeader, w: number, h: number): number {
  const t = header.tiles;
  if (t === null || t.levelMode !== 1) return 1;
  const m = Math.max(w, h);
  const log = t.roundingUp ? Math.ceil(Math.log2(m)) : Math.floor(Math.log2(m));
  return log + 1;
}

/** Chunks in the offset table: scanline blocks, or the tiles of every level. */
function exrChunkCount(header: ExrHeader, w: number, h: number): number {
  const t = header.tiles;
  if (t === null) {
    const lines = EXR_COMPRESSION[header.compression]?.lines ?? 1;
    return Math.ceil(h / lines);
  }
  if (!(t.xSize > 0) || !(t.ySize > 0)) return 0;
  const levels = exrLevels(header, w, h);
  const size = (full: number, level: number): number => {
    const s = full / 2 ** level;
    return Math.max(1, t.roundingUp ? Math.ceil(s) : Math.floor(s));
  };
  let n = 0;
  for (let l = 0; l < levels; l++) {
    n += Math.ceil(size(w, l) / t.xSize) * Math.ceil(size(h, l) / t.ySize);
  }
  return n;
}

/**
 * Checks that the chunk offset table and every chunk it points to lie inside the file. Returns a
 * message, or null when complete.
 */
export function exrTruncation(header: ExrHeader, bytes: Uint8Array): string | null {
  const [x0, y0, x1, y1] = header.dataWindow;
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const chunks = exrChunkCount(header, w, h);
  const tableEnd = header.tableOffset + chunks * 8;
  if (bytes.length < tableEnd)
    return `The .exr chunk table needs ${tableEnd} bytes, but the file has ${bytes.length}`;
  const dv = view(bytes);
  // A chunk: its coordinates (y; or tile x, y, level x, level y), its data size, its data.
  const head = header.tiles === null ? 4 : 16;
  for (let i = 0; i < chunks; i++) {
    const at = header.tableOffset + i * 8;
    const offset = dv.getUint32(at, true) + dv.getUint32(at + 4, true) * 0x1_0000_0000;
    if (offset < tableEnd || offset + head + 4 > bytes.length)
      return `The .exr pixel data is truncated (chunk ${i} of ${chunks})`;
    const size = dv.getInt32(offset + head, true);
    if (size < 0 || offset + head + 4 + size > bytes.length)
      return `The .exr pixel data is truncated (chunk ${i} of ${chunks})`;
  }
  return null;
}

function readExr(bytes: Uint8Array): EnvironmentImport {
  const header = readExrHeader(bytes);
  if (header.multipart)
    throw new EnvironmentError(
      'unsupported',
      'Multi-part OpenEXR files are not supported; save the environment as a single-part image',
    );
  if (header.deep)
    throw new EnvironmentError('unsupported', 'A deep OpenEXR image cannot be an environment');
  if (header.version !== 2)
    throw new EnvironmentError('invalid', `OpenEXR version ${header.version} is not supported`);
  const compression = EXR_COMPRESSION[header.compression];
  if (compression === undefined)
    throw new EnvironmentError(
      header.compression < 0 ? 'invalid' : 'unsupported',
      header.compression < 0
        ? 'The .exr header has no compression attribute'
        : `OpenEXR compression ${header.compression} is not supported`,
    );
  const [x0, y0, x1, y1] = header.dataWindow;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  if (width < 1 || height < 1)
    throw new EnvironmentError('invalid', `The .exr image is ${width}×${height} pixels`);
  const names = header.channels.map((c) => c.name);
  const color = ['R', 'G', 'B'].every((n) => names.includes(n)) || names.includes('Y');
  if (!color)
    throw new EnvironmentError(
      'unsupported',
      `The .exr image has no color channels (R, G, B or Y); it has ${names.join(', ') || 'none'}`,
    );
  const used = header.channels.filter((c) =>
    ['R', 'G', 'B', 'A', 'Y', 'RY', 'BY'].includes(c.name),
  );
  const odd = used.find((c) => c.pixelType !== 'HALF' && c.pixelType !== 'FLOAT');
  if (odd !== undefined)
    throw new EnvironmentError(
      'unsupported',
      `The .exr channel ${odd.name} stores ${odd.pixelType} values; use half or float channels`,
    );
  if (used.some((c) => c.xSampling !== 1 || c.ySampling !== 1))
    throw new EnvironmentError('unsupported', 'Subsampled OpenEXR channels are not supported');
  if (header.envmap === 1)
    throw new EnvironmentError(
      'unsupported',
      'Cube-map OpenEXR environments are not supported; use a latitude-longitude (equirect) image',
    );
  if (header.tiles !== null && header.tiles.levelMode === 2)
    throw new EnvironmentError('unsupported', 'OpenEXR ripmap levels are not supported');
  const truncated = exrTruncation(header, bytes);
  if (truncated !== null) throw new EnvironmentError('truncated', truncated);
  const levels = exrLevels(header, width, height);
  const metaStats: EnvironmentMetaStats = { width, height };
  if (levels > 1) metaStats.levels = levels;
  return {
    format: 'exr',
    meta: { mapping: 'equirect', stats: metaStats },
    stats: {
      width,
      height,
      faces: 1,
      levels,
      estimatedBytes: Math.round(width * height * 4 * (levels > 1 ? 4 / 3 : 1)),
    },
    exr: { compression: compression.name, channels: names, tiled: header.tiles !== null },
    warnings: ratioWarning(width, height),
  };
}

/**
 * Reads an environment file for import (02 § 2.12): Radiance `.hdr` (RGBE, equirect), `.ktx2`
 * (6 faces = cubemap, 1 face = equirect) or OpenEXR `.exr` (P1: single-part, scanline or tiled,
 * half or float RGB(A) or luminance channels, equirect). The format is detected from the bytes,
 * not the file name. Throws EnvironmentError for other formats and for malformed or truncated
 * files.
 */
export function readEnvironment(bytes: Uint8Array): EnvironmentImport {
  if (isHdr(bytes)) return readHdr(bytes);
  if (isKtx2(bytes)) return readKtx2(bytes);
  if (isExr(bytes)) return readExr(bytes);
  const other = otherFormat(bytes);
  if (other === 'KTX 1')
    throw new EnvironmentError('unsupportedFormat', 'KTX 1 files are not supported; use KTX2');
  throw new EnvironmentError(
    'unsupportedFormat',
    other === null
      ? 'Not an environment map: expected a Radiance .hdr, a .ktx2 or an OpenEXR .exr file'
      : `This is a ${other} file; environment maps must be Radiance .hdr or OpenEXR .exr (equirect), or .ktx2`,
  );
}
