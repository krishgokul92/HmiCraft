/**
 * glTF 2.0 model import (02 § 2.12, 07 § 7.11).
 *
 * - Parses a `.glb` (header, JSON and BIN chunks) or a `.gltf` (JSON), detected from the bytes.
 * - Packs a `.gltf` with external `.bin` files, images and `data:` URIs into one `.glb`, so
 *   every model asset is a single file. A self-contained `.glb` is stored as-is; a `.glb` that
 *   points at external files is repacked. Extensions (`KHR_draco_mesh_compression`,
 *   `EXT_meshopt_compression`, `KHR_texture_basisu`…) are kept as they are: packing only moves
 *   bytes into the BIN chunk and rewrites buffer/bufferView/image references.
 * - Computes the model meta `stats` (`triangles`, `materials`, `nodes`, `clips`, `textureMB`,
 *   `maxTextureSize`, `bounds`) plus a report for the import UI (clip durations, textures,
 *   warnings).
 *
 * Pure TS: no three.js, no DOM beyond TextEncoder/TextDecoder.
 *
 * **Names.** Override keys and `playClip` address glTF names (02 § 2.14.2, 03 § 3.3). Unnamed
 * items get stable fallback names that the runtime must use too: material `i` →
 * `material_<i>`, node `i` → `node_<i>`, animation `i` → `animation_<i>` (the same fallback
 * three.js GLTFLoader gives clips). `i` is the index in the glTF arrays. Names are not
 * sanitized: a part override uses the node's original glTF name (three.js keeps it in
 * `userData.name`; `Object3D.name` is sanitized). A name used twice is listed once; an override
 * of it applies to every item with that name.
 *
 * **Texture memory** (`textureMB`, 07 § 7.9): every image used by a material texture is
 * counted once, decoded to RGBA8 (4 bytes a pixel, whatever the file format, so Basis/KTX2
 * textures that stay compressed on the GPU are overestimated). Models have no per-image meta,
 * so mipmaps (×4/3) follow the glTF data: PNG/JPEG/WebP images get them when a texture using
 * them has no sampler `minFilter` or a mipmap one (three.js's default), KTX2 images when the
 * file stores more than one level (`levelCount` 0 is treated like PNG). Textures with a
 * `KHR_texture_basisu`, `EXT_texture_webp` or `EXT_texture_avif` source count that image instead
 * of `source`. Images whose size cannot be read count 0 and are reported.
 */
import { imageSize } from './image-size';
import { isKtx2, readKtx2Header } from './hdr';

// ---- errors ------------------------------------------------------------------------------------

export type GltfErrorCode =
  /** Neither a GLB nor glTF JSON. */
  | 'notGltf'
  /** glTF 1.0, or a version this importer does not know. */
  | 'unsupportedVersion'
  /** The GLB or a buffer is shorter than declared. */
  | 'truncated'
  /** The JSON does not parse. */
  | 'invalidJson'
  /** Structurally invalid: a bad index, a missing required field… */
  | 'invalid'
  /** External files could not be found (`missing` lists their URIs). */
  | 'missingFiles';

export class GltfError extends Error {
  readonly code: GltfErrorCode;
  /** URIs of the files that could not be found (`missingFiles`). */
  readonly missing: readonly string[];

  constructor(code: GltfErrorCode, message: string, missing: readonly string[] = []) {
    super(message);
    this.name = 'GltfError';
    this.code = code;
    this.missing = missing;
  }
}

const invalid = (message: string): GltfError => new GltfError('invalid', message);
const truncated = (message: string): GltfError => new GltfError('truncated', message);

// ---- types -------------------------------------------------------------------------------------

/** A JSON object of the glTF document. */
export interface GltfObject {
  [key: string]: unknown;
}

export interface ParsedGltf {
  json: GltfObject;
  /** The GLB BIN chunk (the data of `buffers[0]` when it has no `uri`), or null. */
  bin: Uint8Array | null;
  container: 'glb' | 'gltf';
}

/** The model meta `stats` (02 § 2.12, schema `ModelStats`), ready to store. */
export interface ModelStats {
  triangles: number;
  materials: string[];
  nodes: string[];
  clips: string[];
  textureMB: number;
  /** Largest texture width or height in px; 0 without textures. */
  maxTextureSize: number;
  /**
   * Bounds of the default scene in glTF units (before the meta `scale`), to 4 decimals. Absent
   * when nothing has bounds.
   */
  bounds?: { min: Vec3; max: Vec3 };
}

export interface ClipInfo {
  name: string;
  /** Largest sampler input time, in seconds (0 if unknown). */
  durationSec: number;
}

export interface TextureInfo {
  /** Index in `images`. */
  image: number;
  /** The image's name or original URI, for messages. */
  label: string;
  mimeType: string | null;
  width: number;
  height: number;
  mipmaps: boolean;
  /** Estimated decoded bytes (RGBA8, ×4/3 with mipmaps). */
  bytes: number;
}

export type Vec3 = [number, number, number];

export interface GltfStatsReport {
  stats: ModelStats;
  /** In `stats.clips` order. */
  clips: ClipInfo[];
  /** The images counted in `textureMB`, in image order. */
  textures: TextureInfo[];
  /** Largest texture width or height in px (0 without textures); also `stats.maxTextureSize`. */
  maxTextureSize: number;
  /**
   * Axis-aligned bounds of the default scene in glTF units (before the meta `scale`), from the
   * POSITION accessors' min/max and the node transforms, unrounded. Null when nothing has
   * bounds. `stats.bounds` holds them rounded to 4 decimals.
   */
  bounds: { min: Vec3; max: Vec3 } | null;
  warnings: string[];
}

export interface GltfImport extends GltfStatsReport {
  /** The bytes to store as the asset file (a `.glb`). */
  glb: Uint8Array;
  /** True when the input was repacked (a `.gltf`, or a `.glb` with external files). */
  packed: boolean;
  /** URIs of external files that could not be found (images replaced by placeholders). */
  missing: string[];
}

/**
 * Reads an external file of a `.gltf` by its percent-decoded relative URI (e.g. `scene.bin`,
 * `textures/paint base.png`), relative to the `.gltf` file. Resolves to null if it is missing.
 */
export type GltfResolver = (relativePath: string) => Promise<Uint8Array | null>;

export interface GltfImportOptions {
  /** Reads external files. Without it, every external URI counts as missing. */
  resolve?: GltfResolver;
  /**
   * A missing image: embed a 1×1 magenta PNG placeholder and report it (default), or fail with
   * `missingFiles`. Missing buffers always fail: geometry cannot be replaced.
   */
  missingImages?: 'placeholder' | 'fail';
}

// ---- small helpers -----------------------------------------------------------------------------

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

function isObject(v: unknown): v is GltfObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function u32(bytes: Uint8Array, at: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true);
}

/** The objects of a top-level array (`nodes`, `meshes`…); [] when absent. */
function list(json: GltfObject, key: string): GltfObject[] {
  const v = json[key];
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw invalid(`"${key}" must be an array`);
  return v.map((item, i) => {
    if (!isObject(item)) throw invalid(`${key}[${i}] must be an object`);
    return item;
  });
}

/** An optional index into an array of `length` items. */
function ref(v: unknown, length: number, where: string, what: string): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0)
    throw invalid(`${where} must be an index`);
  if (v >= length)
    throw invalid(
      `${where} refers to ${what} ${v}, but there ${length === 1 ? 'is' : 'are'} ${length}`,
    );
  return v;
}

function nonNegInt(v: unknown, where: string, fallback?: number): number {
  if (v === undefined && fallback !== undefined) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0)
    throw invalid(`${where} must be a non-negative integer`);
  return v;
}

function nonEmptyString(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

// ---- parsing -----------------------------------------------------------------------------------

/** True if the bytes start with the GLB magic. */
export function isGlb(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && u32(bytes, 0) === GLB_MAGIC;
}

function decodeText(bytes: Uint8Array, what: string): string {
  try {
    // Some exporters pad the GLB JSON chunk with NULs instead of spaces: tolerate them.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\0+$/, '');
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } catch {
    throw what === 'file'
      ? new GltfError('notGltf', 'Not a glTF file: expected a .glb or .gltf')
      : new GltfError('invalidJson', `The ${what} is not UTF-8 text`);
  }
}

/** Checks `asset.version` (glTF 2.0 § 5.2): major version 2, and no `minVersion` above 2.0. */
function checkVersion(json: GltfObject): void {
  const asset = json['asset'];
  const version = isObject(asset) ? asset['version'] : undefined;
  if (typeof version !== 'string') {
    throw new GltfError(
      isObject(json['meshes']) || isObject(json['nodes']) ? 'unsupportedVersion' : 'notGltf',
      isObject(json['meshes']) || isObject(json['nodes'])
        ? 'This looks like a glTF 1.0 file; only glTF 2.0 is supported (convert it, e.g. with Blender)'
        : 'Not a glTF 2.0 file: "asset.version" is missing',
    );
  }
  const major = Number.parseInt(version.split('.')[0] ?? '', 10);
  if (major !== 2)
    throw new GltfError(
      'unsupportedVersion',
      `glTF ${version} is not supported; only glTF 2.0 is (convert it, e.g. with Blender)`,
    );
  const minVersion = isObject(asset) ? asset['minVersion'] : undefined;
  if (typeof minVersion === 'string') {
    const [maj, min] = minVersion.split('.').map((s) => Number.parseInt(s, 10));
    if ((maj ?? 0) > 2 || (maj === 2 && (min ?? 0) > 0))
      throw new GltfError(
        'unsupportedVersion',
        `This file needs glTF ${minVersion}; only 2.0 is supported`,
      );
  }
}

function parseJson(bytes: Uint8Array, what: string): GltfObject {
  const text = decodeText(bytes, what);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    if (what === 'file' && !text.trimStart().startsWith('{'))
      throw new GltfError('notGltf', 'Not a glTF file: expected a .glb or .gltf');
    throw new GltfError(
      'invalidJson',
      `The ${what === 'file' ? '.gltf' : what} JSON does not parse: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  if (!isObject(value))
    throw new GltfError('notGltf', 'Not a glTF file: the JSON is not an object');
  checkVersion(value);
  return value;
}

function parseGlb(bytes: Uint8Array): ParsedGltf {
  if (bytes.length < 12) throw truncated('The file is truncated: the GLB header is incomplete');
  const version = u32(bytes, 4);
  if (version !== 2)
    throw new GltfError(
      'unsupportedVersion',
      version === 1
        ? 'This is a glTF 1.0 binary; only glTF 2.0 is supported (convert it, e.g. with Blender)'
        : `GLB version ${version} is not supported; only glTF 2.0 is`,
    );
  const length = u32(bytes, 8);
  if (length > bytes.length)
    throw truncated(
      `The file is truncated: the GLB header declares ${length} bytes, but there are ${bytes.length}`,
    );
  let offset = 12;
  let json: GltfObject | undefined;
  let bin: Uint8Array | null = null;
  for (let index = 0; offset < length; index++) {
    if (offset + 8 > length) throw truncated('The file is truncated inside a GLB chunk header');
    const chunkLength = u32(bytes, offset);
    const type = u32(bytes, offset + 4);
    const start = offset + 8;
    const end = start + chunkLength;
    if (end > length)
      throw truncated(
        `The file is truncated: GLB chunk ${index} needs ${chunkLength} bytes, ${length - start} remain`,
      );
    if (index === 0) {
      if (type !== CHUNK_JSON) throw invalid('The first GLB chunk must be the JSON chunk');
      json = parseJson(bytes.subarray(start, end), 'GLB JSON chunk');
    } else if (index === 1 && type === CHUNK_BIN) {
      bin = bytes.subarray(start, end);
    }
    // Other chunks are ignored (glTF 2.0 § 4.4.3.1).
    offset = end;
  }
  if (json === undefined) throw invalid('The GLB has no JSON chunk');
  return { json, bin, container: 'glb' };
}

/**
 * Parses a `.glb` or `.gltf` (detected from the bytes). Throws GltfError for anything that is
 * not glTF 2.0, a truncated GLB, or unparseable JSON.
 */
export function parseGltf(bytes: Uint8Array): ParsedGltf {
  if (isGlb(bytes)) return parseGlb(bytes);
  return { json: parseJson(bytes, 'file'), bin: null, container: 'gltf' };
}

// ---- URIs --------------------------------------------------------------------------------------

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_VALUE = new Map([...BASE64].map((c, i) => [c, i]));

function decodeBase64(text: string): Uint8Array | null {
  const clean = text.replace(/[\s=]+/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let n = 0;
  for (const c of clean) {
    const v = BASE64_VALUE.get(c);
    if (v === undefined) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, n);
}

function percentBytes(text: string): Uint8Array | null {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (text[i] === '%') {
      const hex = text.slice(i + 1, i + 3);
      if (!/^[0-9A-Fa-f]{2}$/.test(hex)) return null;
      out.push(Number.parseInt(hex, 16));
      i += 2;
    } else if (c < 0x80) out.push(c);
    else for (const b of new TextEncoder().encode(text.charAt(i))) out.push(b);
  }
  return Uint8Array.from(out);
}

/** A `data:` URI's media type and bytes, or null if it is malformed. */
export function decodeDataUri(uri: string): { mimeType: string | null; bytes: Uint8Array } | null {
  const comma = uri.indexOf(',');
  if (!uri.startsWith('data:') || comma < 0) return null;
  const params = uri.slice(5, comma).split(';');
  const base64 = params[params.length - 1]?.toLowerCase() === 'base64';
  const mimeType = params[0] !== undefined && params[0] !== '' ? params[0].toLowerCase() : null;
  const payload = uri.slice(comma + 1);
  const bytes = base64 ? decodeBase64(payload) : percentBytes(payload);
  return bytes === null ? null : { mimeType, bytes };
}

const SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;

function decodeRelative(uri: string): string {
  try {
    return decodeURIComponent(uri);
  } catch {
    return uri;
  }
}

/** True for a URI that points outside the file: not `data:`. */
function isExternal(uri: unknown): uri is string {
  return typeof uri === 'string' && !uri.startsWith('data:');
}

// ---- images ------------------------------------------------------------------------------------

/** Media type of an image from its leading bytes. */
export function sniffImageMime(bytes: Uint8Array): string | null {
  const ascii = (from: number, to: number): string =>
    bytes.length >= to ? String.fromCharCode(...bytes.subarray(from, to)) : '';
  if (bytes[0] === 0x89 && ascii(1, 4) === 'PNG') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (isKtx2(bytes)) return 'image/ktx2';
  if (ascii(4, 8) === 'ftyp' && /^avi[fs]$/.test(ascii(8, 12))) return 'image/avif';
  return null;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  ktx2: 'image/ktx2',
  avif: 'image/avif',
};

function mimeFromPath(path: string): string | null {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return MIME_BY_EXT[ext] ?? null;
}

/** Image size and stored mip levels from the header (PNG, JPEG, WebP, KTX2), or null. */
function imageHeader(bytes: Uint8Array): { width: number; height: number; levels: number } | null {
  if (isKtx2(bytes)) {
    const h = readKtx2Header(bytes);
    return h === null || h.width < 1
      ? null
      : { width: h.width, height: Math.max(1, h.height), levels: h.levels };
  }
  const size = imageSize(bytes);
  return size === null || size.width < 1 || size.height < 1 ? null : { ...size, levels: 0 };
}

let crcTable: Uint32Array | undefined;

function crc32(bytes: Uint8Array): number {
  if (crcTable === undefined) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of bytes) c = (crcTable[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A valid 1×1 RGBA PNG of one color (stored, uncompressed deflate), used for missing images. */
export function placeholderPng(
  rgba: readonly [number, number, number, number] = [255, 0, 255, 255],
): Uint8Array {
  const chunk = (type: string, data: number[]): number[] => {
    const body = Uint8Array.from([...[...type].map((c) => c.charCodeAt(0)), ...data]);
    const crc = crc32(body);
    const len = data.length;
    return [
      len >>> 24,
      (len >>> 16) & 255,
      (len >>> 8) & 255,
      len & 255,
      ...body,
      crc >>> 24,
      (crc >>> 16) & 255,
      (crc >>> 8) & 255,
      crc & 255,
    ];
  };
  const raw = [0, ...rgba]; // filter byte "None", then one pixel
  let a = 1;
  let b = 0;
  for (const x of raw) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  const zlib = [
    0x78,
    0x01,
    0x01,
    raw.length,
    0,
    raw.length ^ 0xff,
    0xff,
    ...raw,
    b >>> 8,
    b & 255,
    a >>> 8,
    a & 255,
  ];
  return Uint8Array.from([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]),
    ...chunk('IDAT', zlib),
    ...chunk('IEND', []),
  ]);
}

// ---- writing -----------------------------------------------------------------------------------

/**
 * Writes a GLB (glTF 2.0 § 4.4): 12-byte header, the JSON chunk padded with spaces, and the BIN
 * chunk padded with zeros when `bin` has bytes.
 */
export function writeGlb(json: GltfObject, bin: Uint8Array | null): Uint8Array {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPadded = (jsonBytes.length + 3) & ~3;
  const hasBin = bin !== null && bin.length > 0;
  const binPadded = hasBin ? (bin.length + 3) & ~3 : 0;
  const total = 12 + 8 + jsonPadded + (hasBin ? 8 + binPadded : 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, GLB_MAGIC, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonPadded, true);
  dv.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  out.fill(0x20, 20 + jsonBytes.length, 20 + jsonPadded);
  if (hasBin) {
    const at = 20 + jsonPadded;
    dv.setUint32(at, binPadded, true);
    dv.setUint32(at + 4, CHUNK_BIN, true);
    out.set(bin, at + 8);
  }
  return out;
}

// ---- packing -----------------------------------------------------------------------------------

const MESHOPT_EXTENSIONS = ['EXT_meshopt_compression', 'KHR_meshopt_compression'];

/** A buffer without data of its own: the fallback buffer of meshopt compression. */
function isMeshoptFallback(buffer: GltfObject): boolean {
  const ext = buffer['extensions'];
  return (
    isObject(ext) &&
    MESHOPT_EXTENSIONS.some((name) => {
      const e = ext[name];
      return isObject(e) && e['fallback'] === true;
    })
  );
}

/** True when a parsed file references files outside itself (so it must be packed). */
export function hasExternalFiles(parsed: ParsedGltf): boolean {
  return [...list(parsed.json, 'buffers'), ...list(parsed.json, 'images')].some((x) =>
    isExternal(x['uri']),
  );
}

interface Loaded {
  bytes: Uint8Array;
  mimeType: string | null;
}

/**
 * Packs a parsed glTF into a single GLB: every buffer with data (GLB BIN, `data:` URI or external
 * file) goes into the BIN chunk (4-byte aligned, in buffer order), then every image with a `uri`
 * becomes a new bufferView with its `mimeType`. Meshopt fallback buffers (no data) stay as
 * separate buffers after the BIN buffer. bufferView indices are unchanged.
 */
export async function packGltf(
  parsed: ParsedGltf,
  opts: GltfImportOptions = {},
): Promise<{
  glb: Uint8Array;
  json: GltfObject;
  bin: Uint8Array | null;
  missing: string[];
  warnings: string[];
}> {
  const json = JSON.parse(JSON.stringify(parsed.json)) as GltfObject;
  const buffers = list(json, 'buffers');
  const bufferViews = list(json, 'bufferViews');
  const images = list(json, 'images');
  const missingBuffers: string[] = [];
  const missingImages: string[] = [];
  const warnings: string[] = [];
  const cache = new Map<string, Promise<Uint8Array | null>>();

  const load = async (uri: string, where: string): Promise<Loaded | null> => {
    if (uri.startsWith('data:')) {
      const decoded = decodeDataUri(uri);
      if (decoded === null) throw invalid(`${where} has a malformed data: URI`);
      return decoded;
    }
    if (SCHEME_RE.test(uri)) {
      warnings.push(`${where} points at ${uri}; URLs are not downloaded`);
      return null;
    }
    const path = decodeRelative(uri);
    if (opts.resolve === undefined) return null;
    let pending = cache.get(path);
    if (pending === undefined) {
      pending = opts.resolve(path);
      cache.set(path, pending);
    }
    const bytes = await pending;
    return bytes === null ? null : { bytes, mimeType: null };
  };

  // 1. Buffer data. null = no data (meshopt fallback).
  const data: (Uint8Array | null)[] = [];
  for (let i = 0; i < buffers.length; i++) {
    const buffer = buffers[i] as GltfObject;
    const byteLength = nonNegInt(buffer['byteLength'], `buffers[${i}].byteLength`);
    const uri = buffer['uri'];
    if (uri === undefined) {
      if (i === 0 && parsed.bin !== null) {
        if (parsed.bin.length < byteLength)
          throw truncated(
            `The file is truncated: the BIN chunk has ${parsed.bin.length} bytes, buffers[0] needs ${byteLength}`,
          );
        data.push(parsed.bin.subarray(0, byteLength));
      } else if (isMeshoptFallback(buffer)) data.push(null);
      else throw invalid(`buffers[${i}] has no uri and no data`);
      continue;
    }
    if (typeof uri !== 'string') throw invalid(`buffers[${i}].uri must be a string`);
    const loaded = await load(uri, `buffers[${i}]`);
    if (loaded === null) {
      missingBuffers.push(uri);
      data.push(new Uint8Array(0)); // never used: missing buffers fail below
      continue;
    }
    if (loaded.bytes.length < byteLength)
      throw truncated(
        `${uri.startsWith('data:') ? `buffers[${i}]` : decodeRelative(uri)} has ${loaded.bytes.length} bytes, but buffers[${i}] declares ${byteLength}`,
      );
    data.push(loaded.bytes.subarray(0, byteLength));
  }

  // 2. Image files.
  const imageFiles = new Map<number, Loaded>();
  for (let i = 0; i < images.length; i++) {
    const image = images[i] as GltfObject;
    const uri = image['uri'];
    if (uri === undefined) continue;
    if (typeof uri !== 'string') throw invalid(`images[${i}].uri must be a string`);
    if (image['bufferView'] !== undefined)
      throw invalid(`images[${i}] has both a uri and a bufferView`);
    const loaded = await load(uri, `images[${i}]`);
    if (loaded === null) {
      missingImages.push(uri);
      imageFiles.set(i, { bytes: placeholderPng(), mimeType: 'image/png' });
      continue;
    }
    // The bytes decide; then the declared type, the data: URI's type, the file extension.
    const mimeType =
      sniffImageMime(loaded.bytes) ??
      (typeof image['mimeType'] === 'string' ? image['mimeType'] : null) ??
      loaded.mimeType ??
      mimeFromPath(uri);
    if (mimeType === null)
      warnings.push(`images[${i}] (${decodeRelative(uri)}) is not a known image format`);
    imageFiles.set(i, { bytes: loaded.bytes, mimeType });
  }
  const missing = [...missingBuffers, ...missingImages].map(decodeRelative);
  if (missingBuffers.length > 0 || (missingImages.length > 0 && opts.missingImages === 'fail')) {
    throw new GltfError(
      'missingFiles',
      `Missing ${plural(missing.length, 'file')}: ${missing.join(', ')}`,
      missing,
    );
  }
  for (const uri of missingImages)
    warnings.push(`${decodeRelative(uri)} is missing; a placeholder texture was embedded`);

  // 3. The BIN chunk.
  const parts: Uint8Array[] = [];
  let length = 0;
  const place = (bytes: Uint8Array): number => {
    const pad = (4 - (length % 4)) % 4;
    if (pad > 0) {
      parts.push(new Uint8Array(pad));
      length += pad;
    }
    const offset = length;
    parts.push(bytes);
    length += bytes.length;
    return offset;
  };
  const hasMerged = data.some((d) => d !== null) || imageFiles.size > 0;
  type Remap = { merged: true; base: number } | { merged: false; index: number };
  const remap: Remap[] = [];
  const kept: GltfObject[] = [];
  data.forEach((d, i) => {
    if (d !== null) remap.push({ merged: true, base: place(d) });
    else {
      remap.push({ merged: false, index: (hasMerged ? 1 : 0) + kept.length });
      kept.push(buffers[i] as GltfObject);
    }
  });
  const moveRange = (holder: GltfObject, where: string): void => {
    const b = ref(holder['buffer'], buffers.length, `${where}.buffer`, 'buffer') ?? -1;
    const r = remap[b];
    if (r === undefined) throw invalid(`${where}.buffer is required`);
    const offset = nonNegInt(holder['byteOffset'], `${where}.byteOffset`, 0);
    const byteLength = nonNegInt(holder['byteLength'], `${where}.byteLength`);
    const bufferLength = nonNegInt(
      (buffers[b] as GltfObject)['byteLength'],
      `buffers[${b}].byteLength`,
    );
    if (offset + byteLength > bufferLength)
      throw invalid(
        `${where} ends at byte ${offset + byteLength}, past the end of buffers[${b}] (${bufferLength})`,
      );
    if (r.merged) {
      holder['buffer'] = 0;
      const moved = r.base + offset;
      if (moved === 0) delete holder['byteOffset'];
      else holder['byteOffset'] = moved;
    } else holder['buffer'] = r.index;
  };
  bufferViews.forEach((view, j) => {
    moveRange(view, `bufferViews[${j}]`);
    const ext = view['extensions'];
    if (!isObject(ext)) return;
    for (const name of MESHOPT_EXTENSIONS) {
      const e = ext[name];
      if (isObject(e)) moveRange(e, `bufferViews[${j}].extensions.${name}`);
    }
  });
  for (const [i, file] of [...imageFiles].sort((a, b) => a[0] - b[0])) {
    const image = images[i] as GltfObject;
    const offset = place(file.bytes);
    const view: GltfObject = { buffer: 0, byteLength: file.bytes.length };
    if (offset > 0) view['byteOffset'] = offset;
    bufferViews.push(view);
    delete image['uri'];
    image['bufferView'] = bufferViews.length - 1;
    image['mimeType'] = file.mimeType ?? 'application/octet-stream';
  }
  const newBuffers: GltfObject[] = hasMerged ? [{ byteLength: length }, ...kept] : kept;
  if (newBuffers.length > 0) json['buffers'] = newBuffers;
  else delete json['buffers'];
  if (bufferViews.length > 0) json['bufferViews'] = bufferViews;
  if (images.length > 0) json['images'] = images;
  const bin = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    bin.set(p, at);
    at += p.length;
  }
  return {
    glb: writeGlb(json, hasMerged ? bin : null),
    json,
    bin: hasMerged ? bin : null,
    missing,
    warnings,
  };
}

// ---- stats -------------------------------------------------------------------------------------

type Mat4 = number[];

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** Column-major 4×4 product a·b. */
function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += (a[k * 4 + r] ?? 0) * (b[c * 4 + k] ?? 0);
      out[c * 4 + r] = s;
    }
  return out;
}

function numbers(v: unknown, n: number): number[] | undefined {
  return Array.isArray(v) &&
    v.length === n &&
    v.every((x) => typeof x === 'number' && Number.isFinite(x))
    ? (v as number[])
    : undefined;
}

/** A node's local matrix: `matrix`, or translation · rotation · scale (glTF 2.0 § 3.5.3). */
function localMatrix(node: GltfObject): Mat4 {
  const m = numbers(node['matrix'], 16);
  if (m !== undefined) return m;
  const [tx = 0, ty = 0, tz = 0] = numbers(node['translation'], 3) ?? [];
  const [x = 0, y = 0, z = 0, w = 1] = numbers(node['rotation'], 4) ?? [];
  const [sx = 1, sy = 1, sz = 1] = numbers(node['scale'], 3) ?? [];
  // Columns of the rotation matrix of the unit quaternion (x, y, z, w), each scaled.
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}

/** Divisor of a normalized integer component type (KHR_mesh_quantization), else 1. */
function normalizeDivisor(accessor: GltfObject): number {
  if (accessor['normalized'] !== true) return 1;
  switch (accessor['componentType']) {
    case 5120:
      return 127;
    case 5121:
      return 255;
    case 5122:
      return 32767;
    case 5123:
      return 65535;
    default:
      return 1;
  }
}

/** Triangles drawn by one primitive (glTF 2.0 § 3.7.2.1 topology types). */
function primitiveTriangles(mode: number, count: number): number {
  switch (mode) {
    case 4:
      return Math.floor(count / 3);
    case 5:
    case 6:
      return Math.max(0, count - 2);
    default:
      return 0; // points and lines
  }
}

/** Fallback names; see the module comment. */
export const FALLBACK_NAME = {
  material: (i: number): string => `material_${i}`,
  node: (i: number): string => `node_${i}`,
  clip: (i: number): string => `animation_${i}`,
} as const;

/** Unique names in first-seen order, and the names used more than once. */
function uniqueNames(names: readonly string[]): { unique: string[]; repeated: string[] } {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const n of names) {
    if (seen.has(n)) repeated.add(n);
    seen.add(n);
  }
  return { unique: [...seen], repeated: [...repeated] };
}

function nameWarnings(
  kind: string,
  fallback: (i: number) => string,
  { unnamed, repeated }: { unnamed: readonly number[]; repeated: readonly string[] },
): string[] {
  const out: string[] = [];
  if (unnamed.length > 0) {
    const shown = unnamed.slice(0, 5).map(fallback).join(', ');
    const count = unnamed.length === 1 ? `1 ${kind} has` : `${unnamed.length} ${kind}s have`;
    out.push(`${count} no name; listed as ${shown}${unnamed.length > 5 ? ', …' : ''}`);
  }
  for (const name of repeated)
    out.push(
      `Several ${kind}s are named "${name}"; an override of "${name}" applies to all of them`,
    );
  return out;
}

/** Bytes of a buffer after packing: the BIN chunk or a data: URI; null otherwise. */
function bufferData(json: GltfObject, bin: Uint8Array | null, index: number): Uint8Array | null {
  const buffer = list(json, 'buffers')[index];
  if (buffer === undefined) return null;
  const uri = buffer['uri'];
  if (uri === undefined) return index === 0 ? bin : null;
  return typeof uri === 'string' ? (decodeDataUri(uri)?.bytes ?? null) : null;
}

/** Bytes of a bufferView, or null when they are not available here. */
function viewData(json: GltfObject, bin: Uint8Array | null, viewIndex: number): Uint8Array | null {
  const view = list(json, 'bufferViews')[viewIndex];
  if (view === undefined || isObject(view['extensions'])) return null;
  const buffer = typeof view['buffer'] === 'number' ? bufferData(json, bin, view['buffer']) : null;
  if (buffer === null) return null;
  const offset = typeof view['byteOffset'] === 'number' ? view['byteOffset'] : 0;
  const length = typeof view['byteLength'] === 'number' ? view['byteLength'] : 0;
  return offset + length <= buffer.length ? buffer.subarray(offset, offset + length) : null;
}

/** Largest value of a scalar accessor: its `max`, else read from float data. */
function accessorMax(
  json: GltfObject,
  bin: Uint8Array | null,
  accessor: GltfObject,
): number | undefined {
  const max = accessor['max'];
  if (Array.isArray(max) && typeof max[0] === 'number') return max[0] / normalizeDivisor(accessor);
  if (accessor['componentType'] !== 5126 || accessor['sparse'] !== undefined) return undefined;
  if (typeof accessor['bufferView'] !== 'number') return undefined;
  const bytes = viewData(json, bin, accessor['bufferView']);
  if (bytes === null) return undefined;
  const view = list(json, 'bufferViews')[accessor['bufferView']];
  const stride = typeof view?.['byteStride'] === 'number' ? view['byteStride'] : 4;
  const start = typeof accessor['byteOffset'] === 'number' ? accessor['byteOffset'] : 0;
  const count = typeof accessor['count'] === 'number' ? accessor['count'] : 0;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let best: number | undefined;
  for (let i = 0; i < count; i++) {
    const at = start + i * stride;
    if (at + 4 > bytes.length) return undefined;
    const v = dv.getFloat32(at, true);
    if (best === undefined || v > best) best = v;
  }
  return best;
}

/** Texture indices used by a material: every `*Texture` object with an `index`, at any depth. */
function materialTextures(material: unknown, out: Set<number>): void {
  if (Array.isArray(material)) {
    for (const v of material) materialTextures(v, out);
    return;
  }
  if (!isObject(material)) return;
  for (const [key, v] of Object.entries(material)) {
    if (key.endsWith('Texture') && isObject(v) && typeof v['index'] === 'number')
      out.add(v['index']);
    else materialTextures(v, out);
  }
}

const SOURCE_EXTENSIONS = ['KHR_texture_basisu', 'EXT_texture_webp', 'EXT_texture_avif'];

/** The image a texture shows: an extension source first, then `source`. */
function textureSource(texture: GltfObject): unknown {
  const ext = texture['extensions'];
  if (isObject(ext)) {
    for (const name of SOURCE_EXTENSIONS) {
      const e = ext[name];
      if (isObject(e) && e['source'] !== undefined) return e['source'];
    }
  }
  return texture['source'];
}

/** Mipmapping minFilters (glTF 2.0 § 5.26): NEAREST_MIPMAP_NEAREST … LINEAR_MIPMAP_LINEAR. */
const MIPMAP_FILTERS = new Set([9984, 9985, 9986, 9987]);

/**
 * Model stats and the import report of a parsed (and usually packed) glTF. See the module
 * comment for the naming and texture-memory rules. Triangles count each mesh once per node that
 * uses it in the default scene (`scene`, else the first scene, else every root node), times the
 * `EXT_mesh_gpu_instancing` instance count; TRIANGLES draw `count / 3`, strips and fans
 * `count − 2`, points and lines none (`count` = indices, else POSITION accessor count, which
 * Draco and meshopt files declare too).
 */
export function gltfStats(parsed: ParsedGltf): GltfStatsReport {
  const { json, bin } = parsed;
  const doc = new GltfDoc(json);
  const warnings: string[] = [];
  const scene = sceneSummary(doc);
  const materialNames = namedList(indexed(doc.materials), FALLBACK_NAME.material);
  warnings.push(...nameWarnings('material', FALLBACK_NAME.material, materialNames));
  const nodeNames = namedList(
    scene.nodeOrder.map((i) => [i, doc.nodes[i] as GltfObject] as const),
    FALLBACK_NAME.node,
  );
  warnings.push(...nameWarnings('node', FALLBACK_NAME.node, nodeNames));
  const clips = clipSummary(doc, bin, warnings);
  const textures = textureSummary(doc, bin, warnings);
  const required = json['extensionsRequired'];
  if (Array.isArray(required)) {
    for (const name of required) {
      if (typeof name === 'string' && !KNOWN_EXTENSIONS.has(name))
        warnings.push(
          `The file requires the ${name} extension, which HmiCraft may not support; it may not load`,
        );
    }
  }
  const totalBytes = textures.reduce((s, t) => s + t.bytes, 0);
  const maxTextureSize = textures.reduce((m, t) => Math.max(m, t.width, t.height), 0);
  const stats: ModelStats = {
    triangles: scene.triangles,
    materials: materialNames.unique,
    nodes: nodeNames.unique,
    clips: clips.map((c) => c.name),
    textureMB: Math.round((totalBytes / (1024 * 1024)) * 100) / 100,
    maxTextureSize,
  };
  if (scene.bounds !== null) stats.bounds = roundedBox(scene.bounds);
  return {
    stats,
    clips,
    textures,
    maxTextureSize,
    bounds: scene.bounds,
    warnings,
  };
}

/** A box to 4 decimals (0.1 mm for metres), without negative zeros, as the meta stores it. */
function roundedBox(box: { min: Vec3; max: Vec3 }): { min: Vec3; max: Vec3 } {
  const round = (v: Vec3): Vec3 => v.map((x) => Math.round(x * 1e4) / 1e4 + 0) as Vec3;
  return { min: round(box.min), max: round(box.max) };
}

/** The top-level arrays of a glTF document, checked to be arrays of objects. */
class GltfDoc {
  readonly nodes: GltfObject[];
  readonly meshes: GltfObject[];
  readonly accessors: GltfObject[];
  readonly bufferViews: GltfObject[];
  readonly materials: GltfObject[];
  readonly textures: GltfObject[];
  readonly images: GltfObject[];
  readonly samplers: GltfObject[];
  readonly scenes: GltfObject[];
  readonly animations: GltfObject[];

  constructor(readonly json: GltfObject) {
    this.nodes = list(json, 'nodes');
    this.meshes = list(json, 'meshes');
    this.accessors = list(json, 'accessors');
    this.bufferViews = list(json, 'bufferViews');
    this.materials = list(json, 'materials');
    this.textures = list(json, 'textures');
    this.images = list(json, 'images');
    this.samplers = list(json, 'samplers');
    this.scenes = list(json, 'scenes');
    this.animations = list(json, 'animations');
  }

  accessor(v: unknown, where: string): GltfObject | undefined {
    const i = ref(v, this.accessors.length, where, 'accessor');
    return i === undefined ? undefined : this.accessors[i];
  }

  node(v: unknown, where: string): number | undefined {
    return ref(v, this.nodes.length, where, 'node');
  }
}

interface Box {
  min: Vec3;
  max: Vec3;
}

/** Triangles and local POSITION boxes of each mesh. */
function meshSummaries(doc: GltfDoc): { triangles: number; boxes: Box[] }[] {
  return doc.meshes.map((mesh, m) => {
    const primitives = mesh['primitives'];
    if (!Array.isArray(primitives)) throw invalid(`meshes[${m}].primitives must be an array`);
    let triangles = 0;
    const boxes: Box[] = [];
    primitives.forEach((p, k) => {
      const where = `meshes[${m}].primitives[${k}]`;
      if (!isObject(p)) throw invalid(`${where} must be an object`);
      const attributes = p['attributes'];
      if (!isObject(attributes)) throw invalid(`${where}.attributes must be an object`);
      ref(p['material'], doc.materials.length, `${where}.material`, 'material');
      const position = doc.accessor(attributes['POSITION'], `${where}.attributes.POSITION`);
      const counted = doc.accessor(p['indices'], `${where}.indices`) ?? position;
      const count =
        counted === undefined ? 0 : nonNegInt(counted['count'], `the accessor of ${where}`);
      const mode = p['mode'] === undefined ? 4 : nonNegInt(p['mode'], `${where}.mode`);
      triangles += primitiveTriangles(mode, count);
      const min = numbers(position?.['min'], 3);
      const max = numbers(position?.['max'], 3);
      if (position === undefined || min === undefined || max === undefined) return;
      const d = normalizeDivisor(position);
      const norm = (v: number): number => (d === 1 ? v : Math.max(-1, v / d));
      boxes.push({
        min: [norm(min[0] ?? 0), norm(min[1] ?? 0), norm(min[2] ?? 0)],
        max: [norm(max[0] ?? 0), norm(max[1] ?? 0), norm(max[2] ?? 0)],
      });
    });
    return { triangles, boxes };
  });
}

/** Root nodes of the default scene: `scene`, else scene 0, else every node without a parent. */
function sceneRoots(doc: GltfDoc): number[] {
  const index =
    ref(doc.json['scene'], doc.scenes.length, '"scene"', 'scene') ??
    (doc.scenes.length > 0 ? 0 : undefined);
  if (index !== undefined) {
    const sceneNodes = (doc.scenes[index] as GltfObject)['nodes'] ?? [];
    if (!Array.isArray(sceneNodes)) throw invalid(`scenes[${index}].nodes must be an array`);
    return sceneNodes.map((n, i) => doc.node(n, `scenes[${index}].nodes[${i}]`) ?? 0);
  }
  const children = new Set<number>();
  doc.nodes.forEach((node, i) => {
    const c = node['children'];
    if (Array.isArray(c))
      c.forEach((x, k) => children.add(doc.node(x, `nodes[${i}].children[${k}]`) ?? -1));
  });
  return doc.nodes.map((_, i) => i).filter((i) => !children.has(i));
}

/** Instance count of a node's mesh (`EXT_mesh_gpu_instancing`), else 1. */
function instanceCount(doc: GltfDoc, node: GltfObject, index: number): number {
  const ext = node['extensions'];
  const gpu = isObject(ext) ? ext['EXT_mesh_gpu_instancing'] : undefined;
  const attrs = isObject(gpu) ? gpu['attributes'] : undefined;
  if (!isObject(attrs)) return 1;
  const where = `nodes[${index}].extensions.EXT_mesh_gpu_instancing`;
  const acc = doc.accessor(Object.values(attrs)[0], where);
  return acc === undefined ? 1 : nonNegInt(acc['count'], `the accessor of ${where}`);
}

/** Walks the default scene: triangles, tree order of node indices (each once), world bounds. */
function sceneSummary(doc: GltfDoc): {
  triangles: number;
  nodeOrder: number[];
  bounds: Box | null;
} {
  const meshes = meshSummaries(doc);
  let triangles = 0;
  const order = new Set<number>();
  const acc = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const expand = (box: Box, world: Mat4): void => {
    for (let corner = 0; corner < 8; corner++) {
      const p = [
        corner & 1 ? box.max[0] : box.min[0],
        corner & 2 ? box.max[1] : box.min[1],
        corner & 4 ? box.max[2] : box.min[2],
      ];
      for (let r = 0; r < 3; r++) {
        const w =
          (world[r] ?? 0) * (p[0] ?? 0) +
          (world[4 + r] ?? 0) * (p[1] ?? 0) +
          (world[8 + r] ?? 0) * (p[2] ?? 0) +
          (world[12 + r] ?? 0);
        acc.min[r] = Math.min(acc.min[r] ?? w, w);
        acc.max[r] = Math.max(acc.max[r] ?? w, w);
      }
    }
  };
  const visit = (index: number, parent: Mat4, ancestors: ReadonlySet<number>): void => {
    if (ancestors.has(index)) throw invalid(`The node hierarchy has a cycle at nodes[${index}]`);
    const node = doc.nodes[index] as GltfObject;
    order.add(index);
    const world = multiply(parent, localMatrix(node));
    const mesh = ref(node['mesh'], doc.meshes.length, `nodes[${index}].mesh`, 'mesh');
    const info = mesh === undefined ? undefined : meshes[mesh];
    if (info !== undefined) {
      triangles += info.triangles * instanceCount(doc, node, index);
      for (const box of info.boxes) expand(box, world);
    }
    const children = node['children'];
    if (children === undefined) return;
    if (!Array.isArray(children)) throw invalid(`nodes[${index}].children must be an array`);
    const inner = new Set(ancestors).add(index);
    children.forEach((c, k) => {
      const child = doc.node(c, `nodes[${index}].children[${k}]`);
      if (child !== undefined) visit(child, world, inner);
    });
  };
  for (const r of sceneRoots(doc)) visit(r, IDENTITY, new Set());
  const bounds =
    acc.min[0] === Infinity
      ? null
      : {
          min: acc.min.map((v) => v + 0) as Vec3,
          max: acc.max.map((v) => v + 0) as Vec3,
        };
  return { triangles, nodeOrder: [...order], bounds };
}

function indexed(items: readonly GltfObject[]): (readonly [number, GltfObject])[] {
  return items.map((item, i) => [i, item] as const);
}

/**
 * Names of `[glTF index, item]` entries (the fallback for unnamed ones), unique in first-seen
 * order; `unnamed` holds glTF indices.
 */
function namedList(
  entries: readonly (readonly [number, GltfObject])[],
  fallback: (i: number) => string,
): { unique: string[]; repeated: string[]; unnamed: number[] } {
  const unnamed: number[] = [];
  const names = entries.map(([i, item]) => {
    const name = nonEmptyString(item['name']);
    if (name !== undefined) return name;
    unnamed.push(i);
    return fallback(i);
  });
  return { ...uniqueNames(names), unnamed };
}

/** Clips with their durations (largest sampler input), unique by name. */
function clipSummary(doc: GltfDoc, bin: Uint8Array | null, warnings: string[]): ClipInfo[] {
  const all: ClipInfo[] = doc.animations.map((a, i) => {
    const name = nonEmptyString(a['name']) ?? FALLBACK_NAME.clip(i);
    const samplerList = a['samplers'];
    if (!Array.isArray(samplerList)) throw invalid(`animations[${i}].samplers must be an array`);
    let duration = 0;
    let unknown = false;
    samplerList.forEach((s, k) => {
      const where = `animations[${i}].samplers[${k}]`;
      if (!isObject(s)) throw invalid(`${where} must be an object`);
      const input = doc.accessor(s['input'], `${where}.input`);
      if (input === undefined) throw invalid(`${where}.input is required`);
      const m = accessorMax(doc.json, bin, input);
      if (m === undefined) unknown = true;
      else duration = Math.max(duration, m);
    });
    if (unknown)
      warnings.push(
        `The length of clip "${name}" could not be read (an input accessor has no max)`,
      );
    return { name, durationSec: duration };
  });
  const names = namedList(indexed(doc.animations), FALLBACK_NAME.clip);
  warnings.push(...nameWarnings('clip', FALLBACK_NAME.clip, names));
  return names.unique.map((name) => all.find((c) => c.name === name) as ClipInfo);
}

/** The images used by material textures, with their decoded size estimate. */
function textureSummary(doc: GltfDoc, bin: Uint8Array | null, warnings: string[]): TextureInfo[] {
  const used = new Set<number>();
  for (const m of doc.materials) materialTextures(m, used);
  const samplerMips = new Map<number, boolean>();
  for (const t of [...used].sort((a, b) => a - b)) {
    const ti = ref(t, doc.textures.length, 'A material texture index', 'texture') ?? 0;
    const texture = doc.textures[ti] as GltfObject;
    const source = ref(textureSource(texture), doc.images.length, `textures[${t}].source`, 'image');
    if (source === undefined) continue;
    const s = ref(texture['sampler'], doc.samplers.length, `textures[${t}].sampler`, 'sampler');
    const minFilter = s === undefined ? undefined : (doc.samplers[s] as GltfObject)['minFilter'];
    const mips =
      minFilter === undefined || (typeof minFilter === 'number' && MIPMAP_FILTERS.has(minFilter));
    samplerMips.set(source, (samplerMips.get(source) ?? false) || mips);
  }
  const out: TextureInfo[] = [];
  for (const [i, wantsMips] of [...samplerMips].sort((a, b) => a[0] - b[0])) {
    const image = doc.images[i] as GltfObject;
    const uri = image['uri'];
    const label =
      nonEmptyString(image['name']) ?? (isExternal(uri) ? decodeRelative(uri) : `images[${i}]`);
    const view = ref(
      image['bufferView'],
      doc.bufferViews.length,
      `images[${i}].bufferView`,
      'bufferView',
    );
    const bytes =
      view !== undefined
        ? viewData(doc.json, bin, view)
        : typeof uri === 'string'
          ? (decodeDataUri(uri)?.bytes ?? null)
          : null;
    const header = bytes === null ? null : imageHeader(bytes);
    if (bytes === null || header === null) {
      warnings.push(`The size of image ${label} could not be read; it is not counted in textureMB`);
      continue;
    }
    const mipmaps = isKtx2(bytes) && header.levels !== 0 ? header.levels > 1 : wantsMips;
    out.push({
      image: i,
      label,
      mimeType: typeof image['mimeType'] === 'string' ? image['mimeType'] : sniffImageMime(bytes),
      width: header.width,
      height: header.height,
      mipmaps,
      bytes: Math.round(header.width * header.height * 4 * (mipmaps ? 4 / 3 : 1)),
    });
  }
  return out;
}

/** Extensions three.js GLTFLoader (with Draco, KTX2 and meshopt decoders) loads. */
const KNOWN_EXTENSIONS = new Set([
  'KHR_draco_mesh_compression',
  'EXT_meshopt_compression',
  'KHR_meshopt_compression',
  'KHR_texture_basisu',
  'KHR_mesh_quantization',
  'KHR_texture_transform',
  'KHR_materials_unlit',
  'KHR_materials_emissive_strength',
  'KHR_materials_clearcoat',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_volume',
  'KHR_materials_sheen',
  'KHR_materials_iridescence',
  'KHR_materials_anisotropy',
  'KHR_materials_dispersion',
  'KHR_lights_punctual',
  'EXT_texture_webp',
  'EXT_texture_avif',
  'EXT_mesh_gpu_instancing',
]);

// ---- import ------------------------------------------------------------------------------------

/**
 * The checks packing makes, for a GLB stored as-is: every buffer has its bytes (BIN chunk or
 * `data:` URI, meshopt fallbacks excepted) and every bufferView range lies inside its buffer.
 */
function checkSelfContained(parsed: ParsedGltf): void {
  const buffers = list(parsed.json, 'buffers');
  const lengths = buffers.map((buffer, i) => {
    const byteLength = nonNegInt(buffer['byteLength'], `buffers[${i}].byteLength`);
    const uri = buffer['uri'];
    let have: number | undefined;
    if (uri === undefined) {
      if (i === 0 && parsed.bin !== null) have = parsed.bin.length;
      else if (!isMeshoptFallback(buffer)) throw invalid(`buffers[${i}] has no uri and no data`);
    } else if (typeof uri === 'string') {
      const decoded = decodeDataUri(uri);
      if (decoded === null) throw invalid(`buffers[${i}] has a malformed data: URI`);
      have = decoded.bytes.length;
    }
    if (have !== undefined && have < byteLength)
      throw truncated(
        `The file is truncated: buffers[${i}] has ${have} bytes but declares ${byteLength}`,
      );
    return byteLength;
  });
  const checkRange = (holder: GltfObject, where: string): void => {
    const b = ref(holder['buffer'], buffers.length, `${where}.buffer`, 'buffer');
    if (b === undefined) throw invalid(`${where}.buffer is required`);
    const end =
      nonNegInt(holder['byteOffset'], `${where}.byteOffset`, 0) +
      nonNegInt(holder['byteLength'], `${where}.byteLength`);
    if (end > (lengths[b] ?? 0))
      throw invalid(`${where} ends at byte ${end}, past the end of buffers[${b}]`);
  };
  list(parsed.json, 'bufferViews').forEach((view, j) => {
    checkRange(view, `bufferViews[${j}]`);
    const ext = view['extensions'];
    if (!isObject(ext)) return;
    for (const name of MESHOPT_EXTENSIONS) {
      const e = ext[name];
      if (isObject(e)) checkRange(e, `bufferViews[${j}].extensions.${name}`);
    }
  });
}

/**
 * Imports a model file (07 § 7.11): parses it, packs a `.gltf` (or a `.glb` with external files)
 * into a single `.glb`, and computes the stats. A self-contained `.glb` is returned unchanged
 * (`packed: false`). Throws GltfError for invalid input and for missing buffers.
 */
export async function importGltf(
  bytes: Uint8Array,
  opts: GltfImportOptions = {},
): Promise<GltfImport> {
  const parsed = parseGltf(bytes);
  if (parsed.container === 'glb' && !hasExternalFiles(parsed)) {
    checkSelfContained(parsed);
    return { ...gltfStats(parsed), glb: bytes, packed: false, missing: [] };
  }
  const packed = await packGltf(parsed, opts);
  const report = gltfStats({ json: packed.json, bin: packed.bin, container: 'glb' });
  return {
    ...report,
    warnings: [...packed.warnings, ...report.warnings],
    glb: packed.glb,
    packed: true,
    missing: packed.missing,
  };
}
