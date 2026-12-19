/**
 * Reads glTF 2.0 files: the container, the JSON and the numbers behind it. Nothing in the file is
 * trusted; whatever is wrong with it ends in a `ModelError`.
 */
import { ModelError } from './model-error';
import { decodeMeshopt, type MeshoptFilter, type MeshoptMode } from './model-meshopt';

/** Part of every JavaScript engine that has glTF files to read; it is not in the language itself. */
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };

export type Json = Readonly<Record<string, unknown>>;
export type Numbers =
  Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array | Float32Array;

/** Component types, as glTF and OpenGL number them. */
export const BYTE = 5120;
export const UNSIGNED_BYTE = 5121;
export const SHORT = 5122;
export const UNSIGNED_SHORT = 5123;
export const UNSIGNED_INT = 5125;
export const FLOAT = 5126;

/** The content of an accessor without the gaps it may have in the file. */
export interface NumberList {
  readonly data: Numbers;
  readonly type: number;
  /** Numbers per item. */
  readonly size: number;
  readonly count: number;
  readonly normalized: boolean;
}

const ARRAYS: Readonly<Record<number, new (buffer: ArrayBuffer) => Numbers>> = {
  [BYTE]: Int8Array,
  [UNSIGNED_BYTE]: Uint8Array,
  [SHORT]: Int16Array,
  [UNSIGNED_SHORT]: Uint16Array,
  [UNSIGNED_INT]: Uint32Array,
  [FLOAT]: Float32Array,
};

const ITEM_SIZES: Readonly<Record<string, number>> = {
  SCALAR: 1,
  VEC2: 2,
  VEC3: 3,
  VEC4: 4,
  MAT4: 16,
};

const MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const DATA_CHUNK = 0x004e4942;

/** More than any model for an HMI has; keeps a damaged count from asking for all memory. */
const MAX_ITEMS = 1 << 24;
const MAX_NUMBERS = 1 << 26;

const MESHOPT = ['EXT_meshopt_compression', 'KHR_meshopt_compression'] as const;

export function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** An object field, or an empty object. */
export function object(v: unknown): Json {
  return isObject(v) ? v : {};
}

export function array(v: unknown): readonly unknown[] {
  return Array.isArray(v) ? (v as readonly unknown[]) : [];
}

export function finite(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** A list of numbers of a known length; `fallback` where one is missing. */
export function numbers(v: unknown, fallback: readonly number[]): number[] {
  const list = array(v);
  return fallback.map((d, i) => finite(list[i], d));
}

export function extension(of: Json, name: string): Json | null {
  const e = object(of['extensions'])[name];
  return isObject(e) ? e : null;
}

/** The bytes of a number type. */
export function typeBytes(type: number): number {
  return type === BYTE || type === UNSIGNED_BYTE
    ? 1
    : type === SHORT || type === UNSIGNED_SHORT
      ? 2
      : 4;
}

/** A list of `count` numbers of a type, all 0. */
export function makeNumbers(type: number, count: number): Numbers {
  const Type = ARRAYS[type];
  if (Type === undefined) throw new ModelError(`it has numbers of the unknown type ${type}`);
  return new Type(new ArrayBuffer(count * typeBytes(type)));
}

/** What a whole number of a normalized type is multiplied with to get 0–1 or -1–1. */
export function normalizedScale(type: number): number {
  switch (type) {
    case BYTE:
      return 1 / 127;
    case UNSIGNED_BYTE:
      return 1 / 255;
    case SHORT:
      return 1 / 32767;
    case UNSIGNED_SHORT:
      return 1 / 65535;
    default:
      return 1;
  }
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function fromBase64(text: string): Uint8Array {
  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let bits = 0;
  let known = 0;
  let at = 0;
  for (const c of text) {
    if (c === '=') break;
    const value = BASE64.indexOf(c);
    if (value < 0) throw new ModelError('it has damaged base64 data');
    bits = ((bits << 6) | value) & 0xffffff;
    known += 6;
    if (known >= 8) {
      known -= 8;
      out[at++] = bits >> known;
    }
  }
  return out.subarray(0, at);
}

/** The bytes and type of a `data:` address, or null for any other address. */
function dataAddress(uri: string): { bytes: Uint8Array; mimeType: string } | null {
  const match = /^data:([^;,]*)[^,]*;base64,/i.exec(uri);
  if (match === null) return null;
  return { bytes: fromBase64(uri.slice(match[0].length)), mimeType: match[1] as string };
}

/** The JSON and the binary part of a file. */
function readContainer(file: Uint8Array): { json: unknown; data: Uint8Array | null } {
  const text = (bytes: Uint8Array): unknown => {
    try {
      return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new ModelError('it is not a glTF 2.0 file (.glb or .gltf)');
    }
  };
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < 20 || view.getUint32(0, true) !== MAGIC)
    return { json: text(file), data: null };
  if (view.getUint32(4, true) !== 2) throw new ModelError('it is not a glTF 2.0 file');
  let json: unknown;
  let data: Uint8Array | null = null;
  for (let at = 12; at + 8 <= file.length;) {
    const length = view.getUint32(at, true);
    const kind = view.getUint32(at + 4, true);
    const chunk = file.subarray(at + 8, at + 8 + length);
    if (chunk.length < length) throw new ModelError('the file is cut off');
    if (kind === JSON_CHUNK && json === undefined) json = text(chunk);
    if (kind === DATA_CHUNK && data === null) data = chunk;
    at += 8 + length;
  }
  return { json, data };
}

/** A glTF file and what was read from it. */
export class Gltf {
  readonly json: Json;
  private readonly data: Uint8Array | null;
  private readonly buffers = new Map<number, Uint8Array>();
  private readonly views = new Map<number, Uint8Array>();
  private readonly lists = new Map<number, NumberList>();

  constructor(file: Uint8Array) {
    const { json, data } = readContainer(file);
    if (!isObject(json)) throw new ModelError('it is not a glTF 2.0 file (.glb or .gltf)');
    const version = object(json['asset'])['version'];
    if (typeof version !== 'string' || !(Number.parseInt(version, 10) >= 2)) {
      throw new ModelError('it is not a glTF 2.0 file');
    }
    this.json = json;
    this.data = data;
  }

  items(name: string): readonly unknown[] {
    return array(this.json[name]);
  }

  /** Item `index` of a list of the file, or an error that names who asked for it. */
  item(name: string, index: unknown, who: string): Json {
    const list = this.items(name);
    const item = typeof index === 'number' ? list[index] : undefined;
    if (!isObject(item)) {
      throw new ModelError(`${who} refers to ${name}[${String(index)}], which does not exist`);
    }
    return item;
  }

  /** True if the file says it cannot be shown without this extension. */
  requires(name: string): boolean {
    return this.items('extensionsRequired').includes(name);
  }

  private buffer(index: unknown): Uint8Array {
    const key = index as number;
    const known = this.buffers.get(key);
    if (known !== undefined) return known;
    const uri = this.item('buffers', index, 'A buffer view')['uri'];
    let bytes: Uint8Array;
    if (typeof uri === 'string') {
      const inside = dataAddress(uri);
      if (inside === null) throw new ModelError(`its data is in another file ("${uri}")`);
      bytes = inside.bytes;
    } else if (key === 0 && this.data !== null) {
      bytes = this.data;
    } else {
      throw new ModelError('its data is missing');
    }
    this.buffers.set(key, bytes);
    return bytes;
  }

  private range(of: Json): Uint8Array {
    const buffer = this.buffer(of['buffer']);
    const start = finite(of['byteOffset'], 0);
    const length = finite(of['byteLength'], 0);
    const bytes = buffer.subarray(start, start + length);
    if (!(start >= 0) || bytes.length !== length) {
      throw new ModelError('a buffer view goes past the end of its data');
    }
    return bytes;
  }

  /** The bytes of a buffer view, unpacked if they are compressed. */
  bufferView(index: unknown, who: string): Uint8Array {
    const key = index as number;
    const known = this.views.get(key);
    if (known !== undefined) return known;
    const view = this.item('bufferViews', index, who);
    const packed = MESHOPT.map((name) => extension(view, name)).find((e) => e !== null);
    let bytes: Uint8Array;
    if (packed === undefined || packed === null) {
      bytes = this.range(view);
    } else {
      const count = finite(packed['count'], -1);
      if (!Number.isInteger(count) || count < 0 || count > MAX_ITEMS) {
        throw new ModelError('its compressed data is damaged');
      }
      const filter = (packed['filter'] ?? 'NONE') as MeshoptFilter;
      const mode = packed['mode'] as MeshoptMode;
      bytes = decodeMeshopt(
        this.range(packed),
        count,
        finite(packed['byteStride'], 0),
        mode,
        filter,
      );
    }
    this.views.set(key, bytes);
    return bytes;
  }

  /** The type, size and number of the items of an accessor. */
  describe(index: unknown, who: string): Omit<NumberList, 'data'> {
    const accessor = this.item('accessors', index, who);
    const type = accessor['componentType'] as number;
    const size = ITEM_SIZES[String(accessor['type'])];
    const count = accessor['count'] as number;
    if (ARRAYS[type] === undefined || size === undefined) {
      throw new ModelError(`accessors[${String(index)}] has an unknown type`);
    }
    if (!Number.isInteger(count) || count < 0 || count > MAX_ITEMS || count * size > MAX_NUMBERS) {
      throw new ModelError(`accessors[${String(index)}] has a wrong number of items`);
    }
    // Some files say so of floats, where it means nothing.
    const normalized = accessor['normalized'] === true && type !== FLOAT;
    return { type, size, count, normalized };
  }

  /** True if the numbers of an accessor are in the file as they are, not only in a packed form. */
  hasData(index: unknown): boolean {
    const accessor = this.items('accessors')[index as number];
    return isObject(accessor) && accessor['bufferView'] !== undefined;
  }

  accessor(index: unknown, who: string): NumberList {
    const key = index as number;
    const known = this.lists.get(key);
    if (known !== undefined) return known;
    const { type, size, count, normalized } = this.describe(index, who);
    const accessor = this.item('accessors', index, who);
    const data = makeNumbers(type, count * size);
    const bytes = new Uint8Array(data.buffer);
    const itemBytes = size * typeBytes(type);
    if (accessor['bufferView'] !== undefined) {
      const view = this.item('bufferViews', accessor['bufferView'], `accessors[${key}]`);
      const source = this.bufferView(accessor['bufferView'], `accessors[${key}]`);
      const start = finite(accessor['byteOffset'], 0);
      const stride = finite(view['byteStride'], 0) || itemBytes;
      copyItems(source, start, stride, itemBytes, count, null, bytes);
    }
    const sparse = accessor['sparse'];
    if (isObject(sparse)) this.applySparse(sparse, itemBytes, count, bytes);
    const list = { data, type, size, count, normalized };
    this.lists.set(key, list);
    return list;
  }

  /** Items that are stored apart from the others and replace them. */
  private applySparse(sparse: Json, itemBytes: number, count: number, out: Uint8Array): void {
    const replaced = finite(sparse['count'], -1);
    const from = object(sparse['indices']);
    const values = object(sparse['values']);
    const type = from['componentType'] as number;
    if (!Number.isInteger(replaced) || replaced < 0 || replaced > count) {
      throw new ModelError('a sparse accessor has a wrong number of items');
    }
    if (type !== UNSIGNED_BYTE && type !== UNSIGNED_SHORT && type !== UNSIGNED_INT) {
      throw new ModelError('a sparse accessor has indices of a wrong type');
    }
    const places = makeNumbers(type, replaced);
    const placeBytes = typeBytes(type);
    const who = 'A sparse accessor';
    copyItems(
      this.bufferView(from['bufferView'], who),
      finite(from['byteOffset'], 0),
      placeBytes,
      placeBytes,
      replaced,
      null,
      new Uint8Array(places.buffer),
    );
    if (places.some((p: number) => p >= count)) {
      throw new ModelError('a sparse accessor replaces an item that does not exist');
    }
    copyItems(
      this.bufferView(values['bufferView'], who),
      finite(values['byteOffset'], 0),
      itemBytes,
      itemBytes,
      replaced,
      places,
      out,
    );
  }

  /** The file of an image, or null when it is not inside this one. */
  image(index: unknown): { bytes: Uint8Array; mimeType: string } | null {
    const image = this.item('images', index, 'A texture');
    const uri = image['uri'];
    if (typeof uri === 'string') return dataAddress(uri);
    const bytes = this.bufferView(image['bufferView'], `images[${String(index)}]`);
    const mimeType = image['mimeType'];
    return { bytes, mimeType: typeof mimeType === 'string' ? mimeType : '' };
  }
}

/** Copies items that may have gaps between them. `places`: where they go, if not one after the other. */
function copyItems(
  source: Uint8Array,
  start: number,
  stride: number,
  itemBytes: number,
  count: number,
  places: ArrayLike<number> | null,
  out: Uint8Array,
): void {
  if (count === 0) return;
  const end = start + (count - 1) * stride + itemBytes;
  if (!Number.isInteger(start) || start < 0 || !Number.isInteger(stride) || stride < itemBytes) {
    throw new ModelError('an accessor has a wrong place in its data');
  }
  if (end > source.length) throw new ModelError('an accessor reads past the end of its data');
  if (places === null && stride === itemBytes) {
    out.set(source.subarray(start, end));
    return;
  }
  for (let i = 0; i < count; i++) {
    const from = start + i * stride;
    const to = (places === null ? i : (places[i] as number)) * itemBytes;
    for (let k = 0; k < itemBytes; k++) out[to + k] = source[from + k] as number;
  }
}
