/**
 * Unpacks buffer views of `EXT_meshopt_compression` and `KHR_meshopt_compression`, written from the
 * descriptions of the bitstreams and filters in these two glTF extensions.
 */
import { ModelError } from './model-error';

export type MeshoptMode = 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES';
export type MeshoptFilter = 'NONE' | 'OCTAHEDRAL' | 'QUATERNION' | 'EXPONENTIAL' | 'COLOR';

const damaged = (): ModelError => new ModelError('its compressed data is damaged');

/** Whole numbers where small ones of either sign are short: 0, -1, 1, -2, 2, … */
const unzigzag = (v: number): number => (v & 1 ? ~(v >>> 1) : v >>> 1);

/** Reads bytes in order. Past the end it gives zeros; `finish` finds that out. */
class Source {
  at: number;
  constructor(
    readonly bytes: Uint8Array,
    start: number,
  ) {
    this.at = start;
  }

  byte(): number {
    return this.bytes[this.at++] ?? 0;
  }

  /** A whole number in groups of 7 bits, the lowest first. */
  number(): number {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      const b = this.byte();
      value |= (b & 0x7f) << shift;
      if (b < 0x80) return value;
    }
    throw damaged();
  }

  /** The data must end exactly `left` bytes before the end of the buffer. */
  finish(left: number): void {
    if (this.at !== this.bytes.length - left) throw damaged();
  }
}

// ------------------------------------------------------------------ attributes

/** Bits per difference for the four codes of a group: version 0, and the two kinds of version 1. */
const GROUP_BITS = [
  [0, 2, 4, 8],
  [0, 1, 2, 4],
  [1, 2, 4, 8],
] as const;

/** Reads 16 differences. With fewer than 8 bits, the largest value says that a whole byte follows. */
function readGroup(source: Source, bits: number, out: Uint8Array, at: number): void {
  if (bits === 0) return;
  if (bits === 8) {
    for (let i = 0; i < 16; i++) out[at + i] = source.byte();
    return;
  }
  const start = source.at;
  source.at += bits * 2;
  const escape = (1 << bits) - 1;
  for (let i = 0; i < 16; i++) {
    const place = i * bits;
    const byte = source.bytes[start + (place >> 3)] ?? 0;
    // One bit: the lowest first. Two and four: the highest first.
    const shift = bits === 1 ? place & 7 : 8 - bits - (place & 7);
    const value = (byte >> shift) & escape;
    out[at + i] = value === escape ? source.byte() : value;
  }
}

function decodeVertices(bytes: Uint8Array, count: number, stride: number): Uint8Array {
  const version = (bytes[0] ?? 0) - 0xa0;
  if ((version !== 0 && version !== 1) || stride % 4 !== 0 || stride < 4 || stride > 256) {
    throw damaged();
  }
  const channels = version === 0 ? 0 : stride / 4;
  const tail = stride + channels;
  const blockSize = Math.min((8192 / stride) & ~15, 256);
  // Every block takes at least this much, so the size of the result can be trusted.
  const least = version === 0 ? stride * Math.ceil(blockSize / 64) : channels;
  if (bytes.length < 1 + tail + Math.floor(count / blockSize) * least) throw damaged();

  const out = new Uint8Array(count * stride);
  // The end holds the vertex before the first one, and how the numbers of version 1 are coded.
  const previous = bytes.slice(bytes.length - tail, bytes.length - channels);
  const coding = bytes.subarray(bytes.length - channels);
  const source = new Source(bytes, 1);
  // The differences of a block: first the first byte of all its vertices, then the second.
  const column = 256 + 16;
  const deltas = new Uint8Array(stride * column);

  for (let first = 0; first < count; first += blockSize) {
    const size = Math.min(blockSize, count - first);
    const groups = Math.ceil(size / 16);
    const control = source.at;
    source.at += channels;
    deltas.fill(0);
    for (let b = 0; b < stride; b++) {
      const kind = version === 0 ? 0 : ((bytes[control + (b >> 2)] ?? 0) >> ((b & 3) * 2)) & 3;
      if (kind === 2) continue; // all zero
      if (kind === 3) {
        for (let i = 0; i < size; i++) deltas[b * column + i] = source.byte();
        continue;
      }
      const bits = GROUP_BITS[version === 0 ? 0 : kind + 1] as readonly number[];
      const codes = source.at;
      source.at += Math.ceil(groups / 4);
      for (let g = 0; g < groups; g++) {
        const code = ((bytes[codes + (g >> 2)] ?? 0) >> ((g & 3) * 2)) & 3;
        readGroup(source, bits[code] as number, deltas, b * column + g * 16);
      }
    }

    const delta = (b: number, i: number): number => deltas[b * column + i] as number;
    for (let i = 0; i < size; i++) {
      for (let b = 0; b < stride; b += 4) {
        const how = version === 0 ? 0 : (coding[b >> 2] as number);
        const kind = how & 3;
        if (kind === 0) {
          for (let k = b; k < b + 4; k++) {
            previous[k] = (previous[k] as number) + unzigzag(delta(k, i));
          }
        } else if (kind === 1) {
          for (let k = b; k < b + 4; k += 2) {
            const before = (previous[k] as number) | ((previous[k + 1] as number) << 8);
            const value = before + unzigzag(delta(k, i) | (delta(k + 1, i) << 8));
            previous[k] = value;
            previous[k + 1] = value >> 8;
          }
        } else if (kind === 2) {
          const changed =
            delta(b, i) |
            (delta(b + 1, i) << 8) |
            (delta(b + 2, i) << 16) |
            (delta(b + 3, i) << 24);
          const turn = how >> 4;
          const turned = (changed >>> turn) | (changed << (32 - turn));
          for (let k = 0; k < 4; k++) {
            previous[b + k] = (previous[b + k] as number) ^ (turned >>> (k * 8));
          }
        } else {
          throw damaged();
        }
      }
      out.set(previous, (first + i) * stride);
    }
  }
  source.finish(Math.max(tail, version === 0 ? 32 : 24));
  return out;
}

// ------------------------------------------------------------------ indices

/** The last 16 numbers. */
class Recent {
  private readonly items = new Uint32Array(16);
  private next = 0;

  push(value: number): void {
    this.items[this.next] = value;
    this.next = (this.next + 1) & 15;
  }

  /** The newest is 0. */
  get(age: number): number {
    return this.items[(this.next - 1 - age) & 15] as number;
  }
}

function decodeTriangles(bytes: Uint8Array, count: number): Uint32Array {
  const triangles = count / 3;
  const shared = bytes.length - 16;
  if (bytes[0] !== 0xe1 || !Number.isInteger(triangles) || shared < 1 + triangles) throw damaged();
  const out = new Uint32Array(count);
  const source = new Source(bytes, 1 + triangles);
  const starts = new Recent();
  const ends = new Recent();
  const vertices = new Recent();
  /** The next vertex that no triangle has used. */
  let next = 0;
  /** The last vertex that was written as a difference. */
  let last = 0;
  const explicit = (): number => (last = (last + unzigzag(source.number())) >>> 0);
  const edge = (a: number, b: number): void => {
    starts.push(a);
    ends.push(b);
  };

  for (let t = 0; t < triangles; t++) {
    const code = bytes[1 + t] as number;
    const high = code >> 4;
    const low = code & 15;
    let a: number;
    let b: number;
    let c: number;
    if (high < 15) {
      // On an edge of an earlier triangle.
      a = starts.get(high);
      b = ends.get(high);
      if (low === 0) c = next++;
      else if (low < 13) c = vertices.get(low);
      else if (low === 15) c = explicit();
      else c = last = (last + (low === 13 ? -1 : 1)) >>> 0;
      if (low === 0 || low >= 13) vertices.push(c);
      edge(c, b);
      edge(a, c);
    } else {
      const far = low >= 14;
      const codes = far ? source.byte() : (bytes[shared + low] as number);
      if (far && codes === 0) next = 0;
      const second = codes >> 4;
      const third = codes & 15;
      const corner = (n: number): number =>
        n === 0 ? next++ : far && n === 15 ? explicit() : vertices.get(n - 1);
      a = low === 15 ? explicit() : next++;
      b = corner(second);
      c = corner(third);
      vertices.push(a);
      if (second === 0 || (far && second === 15)) vertices.push(b);
      if (third === 0 || (far && third === 15)) vertices.push(c);
      edge(b, a);
      edge(c, b);
      edge(a, c);
    }
    out[t * 3] = a;
    out[t * 3 + 1] = b;
    out[t * 3 + 2] = c;
  }
  source.finish(16);
  return out;
}

function decodeSequence(bytes: Uint8Array, count: number): Uint32Array {
  if (bytes[0] !== 0xd1 || bytes.length < 1 + count + 4) throw damaged();
  const out = new Uint32Array(count);
  const source = new Source(bytes, 1);
  // Two lists that grow on their own; the lowest bit says which one a number continues.
  const last = [0, 0];
  for (let i = 0; i < count; i++) {
    const v = source.number();
    const list = v & 1;
    out[i] = last[list] = ((last[list] as number) + unzigzag(v >>> 1)) >>> 0;
  }
  source.finish(4);
  return out;
}

// ------------------------------------------------------------------ filters

const { fround } = Math;

/** To the nearest whole number, halves away from zero. */
const nearest = (v: number): number => Math.trunc(v + (v >= 0 ? 0.5 : -0.5));

/** Directions, as a point on an octahedron that is folded open. */
function unfoldDirections(data: Int8Array | Int16Array): void {
  const largest = data instanceof Int8Array ? 127 : 32767;
  for (let i = 0; i + 3 < data.length; i += 4) {
    let x = data[i] as number;
    let y = data[i + 1] as number;
    // The third number is what 1 means.
    const z = (data[i + 2] as number) - Math.abs(x) - Math.abs(y);
    const fold = Math.min(z, 0);
    x += x >= 0 ? fold : -fold;
    y += y >= 0 ? fold : -fold;
    const length = Math.sqrt(x * x + y * y + z * z);
    const scale = length === 0 ? 0 : largest / length;
    data[i] = nearest(x * scale);
    data[i + 1] = nearest(y * scale);
    data[i + 2] = nearest(z * scale);
  }
}

/** Rotations: the largest of the four numbers is left out and follows from the others. */
function completeRotations(data: Int16Array): void {
  for (let i = 0; i + 3 < data.length; i += 4) {
    const last = data[i + 3] as number;
    const scale = (32767 * Math.SQRT1_2) / (last | 3);
    const x = (data[i] as number) * scale;
    const y = (data[i + 1] as number) * scale;
    const z = (data[i + 2] as number) * scale;
    const w = Math.sqrt(Math.max(0, 32767 * 32767 - x * x - y * y - z * z));
    const missing = last & 3;
    data[i + ((missing + 1) & 3)] = nearest(x);
    data[i + ((missing + 2) & 3)] = nearest(y);
    data[i + ((missing + 3) & 3)] = nearest(z);
    data[i + missing] = nearest(w);
  }
}

/** Floats with 24 bits for the number and 8 for the power of two. */
function joinExponents(buffer: ArrayBuffer): void {
  const bits = new Int32Array(buffer);
  const out = new Float32Array(buffer);
  for (let i = 0; i < bits.length; i++) {
    const v = bits[i] as number;
    const exponent = v >> 24;
    let power = 1;
    for (let k = Math.abs(exponent); k > 0; k--) power *= 2;
    out[i] = exponent < 0 ? ((v << 8) >> 8) / power : ((v << 8) >> 8) * power;
  }
}

/** Colors as brightness and two differences, with a scale in the highest bit of alpha. */
function mixColors(
  data: Uint8Array | Uint16Array,
  signed: Int8Array | Int16Array,
  largest: number,
): void {
  for (let i = 0; i + 3 < data.length; i += 4) {
    const y = data[i] as number;
    const co = signed[i + 1] as number;
    const cg = signed[i + 2] as number;
    const alpha = data[i + 3] as number;
    // All bits below the highest one of alpha: the value that stands for 1.
    const one = 2 ** (32 - Math.clz32(alpha)) - 1;
    const scale = one === 0 ? 0 : fround(largest / one);
    const a = ((alpha << 1) & one) | (alpha & 1);
    [y + co - cg, y + cg, y - co - cg, a].forEach((v, k) => {
      data[i + k] = Math.trunc(fround(fround(v * scale) + 0.5));
    });
  }
}

function applyFilter(out: Uint8Array, stride: number, filter: MeshoptFilter): void {
  const buffer = out.buffer as ArrayBuffer;
  if (filter === 'EXPONENTIAL') {
    joinExponents(buffer);
  } else if (filter === 'QUATERNION') {
    if (stride !== 8) throw damaged();
    completeRotations(new Int16Array(buffer));
  } else if (filter === 'OCTAHEDRAL' || filter === 'COLOR') {
    if (stride !== 4 && stride !== 8) throw damaged();
    const signed = stride === 4 ? new Int8Array(buffer) : new Int16Array(buffer);
    if (filter === 'OCTAHEDRAL') unfoldDirections(signed);
    else if (stride === 4) mixColors(out, signed, 255);
    else mixColors(new Uint16Array(buffer), signed, 65535);
  }
}

/** The bytes of a buffer view: `count` items of `stride` bytes. */
export function decodeMeshopt(
  bytes: Uint8Array,
  count: number,
  stride: number,
  mode: MeshoptMode,
  filter: MeshoptFilter,
): Uint8Array {
  if (mode === 'ATTRIBUTES') {
    const out = decodeVertices(bytes, count, stride);
    applyFilter(out, stride, filter);
    return out;
  }
  if ((stride !== 2 && stride !== 4) || filter !== 'NONE') throw damaged();
  const numbers =
    mode === 'TRIANGLES' ? decodeTriangles(bytes, count) : decodeSequence(bytes, count);
  return new Uint8Array(stride === 4 ? numbers.buffer : Uint16Array.from(numbers).buffer);
}
