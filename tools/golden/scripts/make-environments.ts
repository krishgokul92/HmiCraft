/**
 * Generates the environment maps of the `3d-environment-exr` golden fixture (P1 `.exr`
 * environments, 02 § 2.12), into `conformance/golden/3d-environment-exr/assets/environments/`:
 *
 * - `sky.exr`: a 256 × 128 equirect sky, OpenEXR 2 single-part scanline image, half-float
 *   `B`, `G`, `R` channels, ZIP compression (16 scanlines per chunk), so three's EXRLoader inflates
 *   it with fflate — the code path the desktop CSP (09 § 9.7, no eval) must allow.
 * - `sky.hdr`: the same sky as Radiance RGBE (RLE scanlines), for a side-by-side comparison.
 *
 * The sky is asymmetric so a flipped or mirrored decode shows: a blue zenith over a warm horizon,
 * a dark green ground, a bright sun at longitude 0° and 35° up, a red marker at longitude +90°
 * and a blue one at −90° on the horizon. Deterministic output (no randomness, zlib level 9).
 *
 * Run: node --experimental-strip-types tools/golden/scripts/make-environments.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';

const OUT = resolve(
  import.meta.dirname,
  '../../../conformance/golden/3d-environment-exr/assets/environments',
);
const WIDTH = 256;
const HEIGHT = 128;

type V3 = [number, number, number];

const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Linear radiance of the sky at equirect (u, v) ∈ [0, 1]², v = 0 the top row. */
function sky(u: number, v: number): V3 {
  const lon = (u - 0.5) * 2 * Math.PI;
  const lat = (0.5 - v) * Math.PI;
  let c: V3;
  if (lat < 0) {
    const k = 0.05 + 0.08 * (1 - smoothstep(0, 0.6, -lat));
    c = [k * 0.5, k, k * 0.45];
  } else {
    const h = 1 - smoothstep(0, 1.2, lat);
    c = [0.25 + 0.9 * h, 0.4 + 0.55 * h, 0.95 + 0.1 * h];
  }
  // Sun: a small bright disk with a soft halo.
  const dir: V3 = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
  const sunLat = (35 * Math.PI) / 180;
  const sun: V3 = [Math.cos(sunLat), Math.sin(sunLat), 0];
  const cosA = dir[0] * sun[0] + dir[1] * sun[1] + dir[2] * sun[2];
  const disk = smoothstep(0.9985, 0.9995, cosA) * 40;
  const halo = Math.max(0, cosA) ** 64 * 1.5;
  c = [c[0] + disk + halo, c[1] + disk * 0.95 + halo * 0.9, c[2] + disk * 0.8 + halo * 0.7];
  // Horizon markers at ±90° longitude.
  const marker = (at: number, tint: V3): void => {
    const d = Math.abs(lon - at);
    const f = smoothstep(0.22, 0.16, d) * smoothstep(0.3, 0.2, Math.abs(lat - 0.1));
    c = [c[0] + tint[0] * f, c[1] + tint[1] * f, c[2] + tint[2] * f];
  };
  marker(Math.PI / 2, [3, 0.1, 0.05]);
  marker(-Math.PI / 2, [0.05, 0.2, 3]);
  return c;
}

// ---- Half floats --------------------------------------------------------------------------------

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** IEEE 754 binary16 of a non-negative finite float, round to nearest even. */
function toHalf(x: number): number {
  f32[0] = x;
  const bits = u32[0] as number;
  const sign = (bits >>> 16) & 0x8000;
  const exp = (bits >>> 23) & 0xff;
  let mant = bits & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant !== 0 ? 0x200 : 0);
  const e = exp - 127 + 15;
  if (e >= 0x1f) return sign | 0x7c00;
  if (e <= 0) {
    if (e < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - e;
    let half = mant >> shift;
    const rem = mant & ((1 << shift) - 1);
    const mid = 1 << (shift - 1);
    if (rem > mid || (rem === mid && (half & 1) === 1)) half++;
    return sign | half;
  }
  // A carry out of the mantissa rounds up into the exponent (to infinity at the top).
  let half = (e << 10) | (mant >> 13);
  const rem = mant & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && (half & 1) === 1)) half++;
  return sign | half;
}

// ---- OpenEXR writer -----------------------------------------------------------------------------

class Bytes {
  private readonly out: number[] = [];
  get length(): number {
    return this.out.length;
  }
  u8(...v: number[]): this {
    this.out.push(...v);
    return this;
  }
  i32(v: number): this {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v);
    return this.u8(...b);
  }
  u64(v: number): this {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(v));
    return this.u8(...b);
  }
  f32(v: number): this {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v);
    return this.u8(...b);
  }
  str(s: string): this {
    return this.u8(...Buffer.from(s, 'latin1'), 0);
  }
  bytes(b: Uint8Array): this {
    for (const x of b) this.out.push(x);
    return this;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.out);
  }
}

function attribute(b: Bytes, name: string, type: string, value: Bytes): void {
  const v = value.done();
  b.str(name).str(type).i32(v.length).bytes(v);
}

/** OpenEXR ZIP: split even/odd bytes, delta-predict, then zlib (OpenEXR's `ImfZip`). */
function zipChunk(raw: Uint8Array): Uint8Array {
  const n = raw.length;
  const t = new Uint8Array(n);
  let t1 = 0;
  let t2 = (n + 1) >> 1;
  for (let i = 0; i < n; i += 2) {
    t[t1++] = raw[i] as number;
    if (i + 1 < n) t[t2++] = raw[i + 1] as number;
  }
  let p = t[0] as number;
  for (let i = 1; i < n; i++) {
    const d = ((t[i] as number) - p + 128 + 256) & 0xff;
    p = t[i] as number;
    t[i] = d;
  }
  const z = new Uint8Array(deflateSync(t, { level: 9 }));
  return z.length < n ? z : raw;
}

function encodeExr(
  width: number,
  height: number,
  sample: (u: number, v: number) => V3,
): Uint8Array {
  const channels = ['B', 'G', 'R'];
  const LINES = 16;
  const h = new Bytes();
  h.u8(0x76, 0x2f, 0x31, 0x01).i32(2);
  const chlist = new Bytes();
  for (const c of channels) chlist.str(c).i32(1).u8(0, 0, 0, 0).i32(1).i32(1);
  chlist.u8(0);
  attribute(h, 'channels', 'chlist', chlist);
  attribute(h, 'compression', 'compression', new Bytes().u8(3));
  const box = new Bytes()
    .i32(0)
    .i32(0)
    .i32(width - 1)
    .i32(height - 1);
  attribute(h, 'dataWindow', 'box2i', box);
  attribute(
    h,
    'displayWindow',
    'box2i',
    new Bytes()
      .i32(0)
      .i32(0)
      .i32(width - 1)
      .i32(height - 1),
  );
  attribute(h, 'lineOrder', 'lineOrder', new Bytes().u8(0));
  attribute(h, 'pixelAspectRatio', 'float', new Bytes().f32(1));
  attribute(h, 'screenWindowCenter', 'v2f', new Bytes().f32(0).f32(0));
  attribute(h, 'screenWindowWidth', 'float', new Bytes().f32(1));
  h.u8(0);
  const chunks: Uint8Array[] = [];
  for (let y0 = 0; y0 < height; y0 += LINES) {
    const rows = Math.min(LINES, height - y0);
    const raw = new Uint8Array(rows * channels.length * width * 2);
    let o = 0;
    for (let y = y0; y < y0 + rows; y++) {
      const px: V3[] = [];
      for (let x = 0; x < width; x++) px.push(sample((x + 0.5) / width, (y + 0.5) / height));
      // Channels in alphabetical order (B, G, R), each a run of `width` halves.
      for (const ci of [2, 1, 0]) {
        for (let x = 0; x < width; x++) {
          const v = toHalf((px[x] as V3)[ci] as number);
          raw[o++] = v & 0xff;
          raw[o++] = v >> 8;
        }
      }
    }
    const data = zipChunk(raw);
    chunks.push(new Bytes().i32(y0).i32(data.length).bytes(data).done());
  }
  const head = h.done();
  const table = new Bytes();
  let offset = head.length + chunks.length * 8;
  for (const c of chunks) {
    table.u64(offset);
    offset += c.length;
  }
  const out = new Bytes().bytes(head).bytes(table.done());
  for (const c of chunks) out.bytes(c);
  return out.done();
}

// ---- Radiance HDR writer (RGBE, new-style RLE scanlines) ----------------------------------------

function rleChannel(out: number[], data: Uint8Array): void {
  // Greg Ward's RLE_write: runs of ≥ 4 equal bytes become (128 + n, value), the rest literal dumps.
  const n = data.length;
  let cur = 0;
  while (cur < n) {
    let begRun = cur;
    let runCount = 0;
    let oldRunCount = 0;
    while (runCount < 4 && begRun < n) {
      begRun += runCount;
      oldRunCount = runCount;
      runCount = 1;
      while (begRun + runCount < n && runCount < 127 && data[begRun] === data[begRun + runCount]) {
        runCount++;
      }
    }
    if (oldRunCount > 1 && oldRunCount === begRun - cur) {
      out.push(128 + oldRunCount, data[cur] as number);
      cur = begRun;
    }
    while (cur < begRun) {
      const count = Math.min(128, begRun - cur);
      out.push(count);
      for (let i = 0; i < count; i++) out.push(data[cur + i] as number);
      cur += count;
    }
    if (runCount >= 4) {
      out.push(128 + runCount, data[begRun] as number);
      cur += runCount;
    }
  }
}

function encodeHdr(
  width: number,
  height: number,
  sample: (u: number, v: number) => V3,
): Uint8Array {
  const head = Buffer.from(
    `#?RADIANCE\n# HmiCraft golden sky (CC0)\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`,
    'latin1',
  );
  const out: number[] = [...head];
  const channels = [0, 1, 2, 3].map(() => new Uint8Array(width));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = sample((x + 0.5) / width, (y + 0.5) / height);
      const m = Math.max(r, g, b);
      if (m < 1e-32) {
        for (const c of channels) c[x] = 0;
        continue;
      }
      const e = Math.ceil(Math.log2(m) + 1e-9);
      const s = 256 / 2 ** e;
      (channels[0] as Uint8Array)[x] = Math.min(255, Math.floor(r * s));
      (channels[1] as Uint8Array)[x] = Math.min(255, Math.floor(g * s));
      (channels[2] as Uint8Array)[x] = Math.min(255, Math.floor(b * s));
      (channels[3] as Uint8Array)[x] = e + 128;
    }
    out.push(2, 2, width >> 8, width & 255);
    for (const c of channels) rleChannel(out, c);
  }
  return Uint8Array.from(out);
}

mkdirSync(OUT, { recursive: true });
const exr = encodeExr(WIDTH, HEIGHT, sky);
const hdr = encodeHdr(WIDTH, HEIGHT, sky);
writeFileSync(join(OUT, 'sky.exr'), exr);
writeFileSync(join(OUT, 'sky.hdr'), hdr);
console.log(JSON.stringify({ 'sky.exr': exr.length, 'sky.hdr': hdr.length }));
