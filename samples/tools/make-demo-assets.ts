/**
 * Generates the golden demo's 3D assets (10 § 10.2) procedurally, so the sample needs no
 * downloaded content (everything is original, CC0-compatible):
 *
 * - `samples/drive-demo/assets/models/car.glb`: a stylized car, glTF 2.0 binary.
 *   - Nodes: `Car` (root) › `Body`, `Interior`, `DoorL`, `DoorR`, `WheelFL`, `WheelFR`, `WheelRL`,
 *     `WheelRR`, `Shadow`. +Y is up, the car faces +Z (glTF convention), so its left side is +X:
 *     `DoorL` is on +X, `DoorR` on −X. Units are meters; the wheels stand on y = 0.
 *   - Materials: `Paint` (clear-coated metallic, the only one the paint swatches change), `Glass`
 *     (alpha blend), `Tire`, `Chrome`, `Trim`, `Interior`, `HeadLight`, `TailLight`, `Shadow`
 *     (unlit baked contact shadow, alpha blend).
 *   - Clip `DoorsOpen` (1 s): both doors swing open 62° around their front hinges.
 *   - PNG textures only (tire color + normal, shadow); no KTX2, Draco or Meshopt, so the runtime
 *     needs no decoders. Extensions used (none required): KHR_materials_clearcoat,
 *     KHR_materials_emissive_strength, KHR_materials_unlit.
 * - `samples/drive-demo/assets/environments/studio.hdr`: a 1024×512 equirect studio (soft boxes,
 *   strip lights, dark floor), RLE-compressed Radiance RGBE.
 *
 * The output is deterministic (no randomness; fixed iteration order; zlib level 9). The script
 * prints a JSON summary (sizes, triangle counts, names) for the assets' `.meta.json` stats.
 *
 * Run from the repo root:
 *   corepack pnpm --filter @hmicraft/schema exec tsx ../../samples/tools/make-demo-assets.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const ASSETS = resolve(dirname(fileURLToPath(import.meta.url)), '../drive-demo/assets');

// =================================================================================================
// Small math helpers
// =================================================================================================

type V2 = [number, number];
type V3 = [number, number, number];

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const normalize = (a: V3, fallback: V3 = [0, 1, 0]): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : fallback;
};
/** Rotation of `p` around the X axis by `deg` degrees (right-handed). */
const rotX = (p: V3, deg: number): V3 => {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [p[0], p[1] * c - p[2] * s, p[1] * s + p[2] * c];
};
/** Quaternion `[x, y, z, w]` for a rotation of `deg` degrees around +Y. */
const quatY = (deg: number): [number, number, number, number] => {
  const a = (deg * Math.PI) / 360;
  return [0, Math.sin(a), 0, Math.cos(a)];
};
/** sRGB component (0–1) → linear. */
const srgbToLinear = (c: number): number =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const hexLinear = (hex: string): V3 => {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => round6(srgbToLinear(v / 255))) as V3;
};
const round6 = (x: number): number => Math.round(x * 1e6) / 1e6;

/** Monotone cubic (Fritsch–Carlson) interpolation through `(xs[i], ys[i])`, xs increasing. */
function pchip(points: readonly V2[]): (x: number) => number {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const n = xs.length;
  const h: number[] = [];
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    h.push(xs[i + 1]! - xs[i]!);
    d.push((ys[i + 1]! - ys[i]!) / h[i]!);
  }
  const m: number[] = new Array<number>(n).fill(0);
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i++) {
    const a = d[i - 1]!;
    const b = d[i]!;
    if (a * b <= 0) m[i] = 0;
    else {
      const w1 = 2 * h[i]! + h[i - 1]!;
      const w2 = h[i]! + 2 * h[i - 1]!;
      m[i] = (w1 + w2) / (w1 / a + w2 / b);
    }
  }
  return (x) => {
    if (x <= xs[0]!) return ys[0]!;
    if (x >= xs[n - 1]!) return ys[n - 1]!;
    let i = 0;
    while (x > xs[i + 1]!) i++;
    const t = (x - xs[i]!) / h[i]!;
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * ys[i]! +
      (t3 - 2 * t2 + t) * h[i]! * m[i]! +
      (-2 * t3 + 3 * t2) * ys[i + 1]! +
      (t3 - t2) * h[i]! * m[i + 1]!
    );
  };
}

// =================================================================================================
// PNG encoder (8-bit gray, gray+alpha, RGB or RGBA; adaptive row filters; zlib level 9)
// =================================================================================================

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

function encodePng(width: number, height: number, channels: 1 | 2 | 3 | 4, px: Uint8Array) {
  const colorType = { 1: 0, 2: 4, 3: 2, 4: 6 }[channels];
  const stride = width * channels;
  const raw = new Uint8Array((stride + 1) * height);
  const line = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const row = px.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? px.subarray((y - 1) * stride, y * stride) : null;
    let best = 0;
    let bestScore = Infinity;
    let bestLine = new Uint8Array(stride);
    for (let f = 0; f < 5; f++) {
      let score = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= channels ? row[i - channels]! : 0;
        const b = prev ? prev[i]! : 0;
        const c = prev && i >= channels ? prev[i - channels]! : 0;
        let pred = 0;
        if (f === 1) pred = a;
        else if (f === 2) pred = b;
        else if (f === 3) pred = (a + b) >> 1;
        else if (f === 4) {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        }
        const v = (row[i]! - pred) & 0xff;
        line[i] = v;
        score += v < 128 ? v : 256 - v;
      }
      if (score < bestScore) {
        bestScore = score;
        best = f;
        bestLine = line.slice();
      }
    }
    raw[y * (stride + 1)] = best;
    raw.set(bestLine, y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', new Uint8Array(deflateSync(raw, { level: 9 }))),
    pngChunk('IEND', new Uint8Array(0)),
  ];
  return concat(parts);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// =================================================================================================
// Radiance HDR writer (RGBE, new-style RLE scanlines)
// =================================================================================================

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
      out.push(128 + oldRunCount, data[cur]!);
      cur = begRun;
    }
    while (cur < begRun) {
      const count = Math.min(128, begRun - cur);
      out.push(count);
      for (let i = 0; i < count; i++) out.push(data[cur + i]!);
      cur += count;
    }
    if (runCount >= 4) {
      out.push(128 + runCount, data[begRun]!);
      cur += runCount;
    }
  }
}

function encodeHdr(
  width: number,
  height: number,
  sample: (u: number, v: number) => V3,
): Uint8Array {
  const head = new TextEncoder().encode(
    `#?RADIANCE\n# HmiCraft procedural studio (CC0)\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`,
  );
  const out: number[] = [];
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
      channels[0]![x] = Math.min(255, Math.floor(r * s));
      channels[1]![x] = Math.min(255, Math.floor(g * s));
      channels[2]![x] = Math.min(255, Math.floor(b * s));
      channels[3]![x] = e + 128;
    }
    out.push(2, 2, width >> 8, width & 255);
    for (const c of channels) rleChannel(out, c);
  }
  return concat([head, Uint8Array.from(out)]);
}

/**
 * The studio, in linear radiance. Directions follow three.js equirect mapping: longitude 0 = +X
 * (the car's left), +90° = +Z (the car's front); latitude +90° = up (first scanline).
 */
function studio(u: number, v: number): V3 {
  const lon = (u - 0.5) * 2 * Math.PI;
  const lat = (0.5 - v) * Math.PI;
  const dir: V3 = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
  let c: V3;
  if (lat < 0) {
    // Floor: dark gray, lighter towards the horizon.
    const k = 0.07 + 0.11 * (1 - smoothstep(0, 0.5, -lat));
    c = [k, k * 0.985, k * 0.96];
  } else {
    // Walls and ceiling: a soft gradient from the horizon up.
    const k = 0.045 + 0.2 * (1 - smoothstep(0, 1.1, lat));
    c = [k * 0.96, k * 0.98, k * 1.04];
  }
  // A thin bright band on the horizon (studio cyclorama edge).
  c = add(c, scale([1, 1, 1], 0.35 * Math.exp(-((lat / 0.035) ** 2))));
  // A soft rectangular light source on the plane facing `normal`, in its local (e1, e2) frame.
  const panel = (
    normal: V3,
    up: V3,
    halfU: number,
    halfV: number,
    soft: number,
    intensity: number,
    tint: V3,
  ): void => {
    const n = normalize(normal);
    const d = dot(dir, n);
    if (d <= 0.05) return;
    const e1 = normalize(cross(up, n));
    const e2 = cross(n, e1);
    const p = scale(dir, 1 / d);
    const a = Math.abs(dot(p, e1));
    const b = Math.abs(dot(p, e2));
    const f = smoothstep(halfU + soft, halfU - soft, a) * smoothstep(halfV + soft, halfV - soft, b);
    if (f > 0) c = add(c, scale(tint, intensity * f));
  };
  // Overhead soft box, long along the car (Z).
  panel([0, 1, 0], [1, 0, 0], 1.0, 0.38, 0.12, 4, [1, 1, 1]);
  // Strip lights on both sides, long along the car, a little above the horizon.
  for (const side of [1, -1]) {
    const n: V3 = [side, 0.35, 0];
    panel(n, [0, 1, 0], 1.3, 0.1, 0.05, 5, [1, 1, 1]);
  }
  // Warm key light, front-left and above; cool rim light, rear-right.
  panel([0.62, 0.42, 0.66], [0, 1, 0], 0.32, 0.22, 0.08, 12, [1, 0.95, 0.88]);
  panel([-0.6, 0.38, -0.7], [0, 1, 0], 0.22, 0.3, 0.08, 7, [0.84, 0.92, 1]);
  // A dim fill on the front wall.
  panel([0, 0.15, 1], [0, 1, 0], 0.9, 0.25, 0.2, 0.9, [1, 1, 1]);
  return c;
}

// =================================================================================================
// Mesh building
// =================================================================================================

/** One glTF primitive under construction: flat arrays and a triangle list. */
class Prim {
  readonly pos: number[] = [];
  readonly nrm: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  constructor(readonly material: Mat) {}

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  vertex(p: V3, n: V3, uv: V2 = [0, 0]): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.uv.push(uv[0], uv[1]);
    return this.vertexCount - 1;
  }

  private p(i: number): V3 {
    return [this.pos[i * 3]!, this.pos[i * 3 + 1]!, this.pos[i * 3 + 2]!];
  }

  private n(i: number): V3 {
    return [this.nrm[i * 3]!, this.nrm[i * 3 + 1]!, this.nrm[i * 3 + 2]!];
  }

  /** Adds a triangle, wound so its face normal agrees with its vertex normals. Skips slivers. */
  tri(a: number, b: number, c: number): void {
    const pa = this.p(a);
    const fn = cross(sub(this.p(b), pa), sub(this.p(c), pa));
    if (Math.hypot(fn[0], fn[1], fn[2]) < 1e-12) return;
    const vn = add(add(this.n(a), this.n(b)), this.n(c));
    if (dot(fn, vn) >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }

  quad(a: number, b: number, c: number, d: number): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  get triangles(): number {
    return this.idx.length / 3;
  }
}

type Mat =
  | 'Paint'
  | 'Glass'
  | 'Tire'
  | 'Chrome'
  | 'Trim'
  | 'Interior'
  | 'HeadLight'
  | 'TailLight'
  | 'Shadow';

/** A mesh: one primitive per material. */
class MeshParts {
  private readonly prims = new Map<Mat, Prim>();

  prim(m: Mat): Prim {
    let p = this.prims.get(m);
    if (!p) {
      p = new Prim(m);
      this.prims.set(m, p);
    }
    return p;
  }

  list(): Prim[] {
    return [...this.prims.values()].filter((p) => p.idx.length > 0);
  }
}

/** Axis-aligned box (optionally tilted around X about its center) with flat faces. */
function box(prim: Prim, center: V3, size: V3, tiltX = 0): void {
  const h = scale(size, 0.5);
  const faces: [V3, V3, V3][] = [
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    [
      [-1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    [
      [0, 1, 0],
      [1, 0, 0],
      [0, 0, 1],
    ],
    [
      [0, -1, 0],
      [1, 0, 0],
      [0, 0, 1],
    ],
    [
      [0, 0, 1],
      [1, 0, 0],
      [0, 1, 0],
    ],
    [
      [0, 0, -1],
      [1, 0, 0],
      [0, 1, 0],
    ],
  ];
  for (const [n, a, b] of faces) {
    const corner = (sa: number, sb: number): number => {
      const local: V3 = [
        n[0] * h[0] + (a[0] * sa + b[0] * sb) * h[0],
        n[1] * h[1] + (a[1] * sa + b[1] * sb) * h[1],
        n[2] * h[2] + (a[2] * sa + b[2] * sb) * h[2],
      ];
      return prim.vertex(add(center, rotX(local, tiltX)), rotX(n, tiltX), [
        (sa + 1) / 2,
        (sb + 1) / 2,
      ]);
    };
    prim.quad(corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1));
  }
}

/**
 * Surface of revolution around the X axis. `profile` is a list of (x, radius) points; normals
 * point to the left of the direction of travel along the profile (`side = 1`) or to the right
 * (`side = -1`). UV: u around (repeated `uRepeat` times), v along the profile's arc length.
 */
function lathe(
  prim: Prim,
  profile: readonly V2[],
  segments: number,
  side: 1 | -1,
  uRepeat = 1,
  offset: V3 = [0, 0, 0],
): void {
  const n = profile.length;
  const arc = [0];
  for (let i = 1; i < n; i++) {
    arc.push(
      arc[i - 1]! +
        Math.hypot(profile[i]![0] - profile[i - 1]![0], profile[i]![1] - profile[i - 1]![1]),
    );
  }
  const total = arc[n - 1]!;
  const normals2: V2[] = profile.map((_, i) => {
    const a = profile[Math.max(0, i - 1)]!;
    const b = profile[Math.min(n - 1, i + 1)]!;
    const tx = b[0] - a[0];
    const tr = b[1] - a[1];
    const l = Math.hypot(tx, tr) || 1;
    return [(-tr / l) * side, (tx / l) * side];
  });
  const base = prim.vertexCount;
  for (let s = 0; s <= segments; s++) {
    const th = (2 * Math.PI * s) / segments;
    const c = Math.cos(th);
    const sn = Math.sin(th);
    for (let i = 0; i < n; i++) {
      const [x, r] = profile[i]!;
      const [nx, nr] = normals2[i]!;
      prim.vertex(add(offset, [x, r * c, r * sn]), normalize([nx, nr * c, nr * sn], [1, 0, 0]), [
        (s / segments) * uRepeat,
        arc[i]! / total,
      ]);
    }
  }
  for (let s = 0; s < segments; s++) {
    for (let i = 0; i < n - 1; i++) {
      const a = base + s * n + i;
      const b = base + (s + 1) * n + i;
      prim.quad(a, b, b + 1, a + 1);
    }
  }
}

/** Torus around `center` whose ring lies in the plane with normal `axis` (unit). */
function torus(
  prim: Prim,
  center: V3,
  axis: V3,
  ringR: number,
  tubeR: number,
  segs: number,
  sides: number,
): void {
  const n = normalize(axis);
  const e1 = normalize(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n));
  const e2 = cross(n, e1);
  const base = prim.vertexCount;
  for (let i = 0; i <= segs; i++) {
    const a = (2 * Math.PI * i) / segs;
    const radial = add(scale(e1, Math.cos(a)), scale(e2, Math.sin(a)));
    for (let j = 0; j <= sides; j++) {
      const b = (2 * Math.PI * j) / sides;
      const nn = add(scale(radial, Math.cos(b)), scale(n, Math.sin(b)));
      prim.vertex(add(add(center, scale(radial, ringR)), scale(nn, tubeR)), nn, [
        i / segs,
        j / sides,
      ]);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < sides; j++) {
      const a = base + i * (sides + 1) + j;
      const b = base + (i + 1) * (sides + 1) + j;
      prim.quad(a, b, b + 1, a + 1);
    }
  }
}

/** Ellipsoid (lat-long sphere scaled by `radii`). */
function ellipsoid(prim: Prim, center: V3, radii: V3, segs: number, rings: number): void {
  const base = prim.vertexCount;
  for (let i = 0; i <= rings; i++) {
    const phi = (Math.PI * i) / rings;
    for (let j = 0; j <= segs; j++) {
      const th = (2 * Math.PI * j) / segs;
      const unit: V3 = [Math.sin(phi) * Math.cos(th), Math.cos(phi), Math.sin(phi) * Math.sin(th)];
      const p: V3 = [unit[0] * radii[0], unit[1] * radii[1], unit[2] * radii[2]];
      const nn = normalize([unit[0] / radii[0], unit[1] / radii[1], unit[2] / radii[2]]);
      prim.vertex(add(center, p), nn, [j / segs, i / rings]);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const a = base + i * (segs + 1) + j;
      const b = a + segs + 1;
      prim.quad(a, b, b + 1, a + 1);
    }
  }
}

// =================================================================================================
// The car body: a loft of cross-sections along Z
// =================================================================================================

const HALF_L = 2.2; // body from z = −2.2 (rear) to +2.2 (front)
const WHEEL_R = 0.335;
const WHEEL_Z = 1.35; // wheelbase 2.7 m
const WHEEL_X = 0.79;
const ARCH_R = 0.375;
const FRONT_ZONE = 1.9; // the nose rounds off from here to +HALF_L
const REAR_ZONE = -1.95;
// Greenhouse (glass house) stations: windshield base/top, roof end, rear window base.
const Z_A0 = 0.95;
const Z_A1 = 0.05;
const Z_C0 = -0.8;
const Z_C1 = -1.7;
const ROOF_H = 0.44;
// Doors (front hinge at Z_DOOR_F), the B-pillar behind them, the side window ends.
const Z_DOOR_F = 0.88;
const Z_DOOR_R = -0.4;
const Z_B_PILLAR = -0.5;
const Z_SIDE_F = 0.66;
const Z_SIDE_R = -1.22;
// Cabin (inner shell) from the rear window base to the firewall.
const Z_CABIN_R = Z_C1;
const Z_CABIN_F = Z_A0;

const bottomBase = pchip([
  [-2.2, 0.36],
  [-1.8, 0.2],
  [1.75, 0.19],
  [2.2, 0.3],
]);
const beltY = pchip([
  [-2.2, 0.97],
  [-1.75, 1.0],
  [-1.2, 0.99],
  [-0.4, 0.97],
  [0.4, 0.95],
  [0.95, 0.93],
  [1.4, 0.87],
  [1.9, 0.8],
  [2.2, 0.75],
]);
const halfWidth = pchip([
  [-2.2, 0.9],
  [-1.6, 0.915],
  [-1.35, 0.925],
  [-1.0, 0.912],
  [0, 0.905],
  [1.0, 0.91],
  [1.35, 0.92],
  [1.6, 0.905],
  [2.2, 0.885],
]);

function bottomY(z: number): number {
  let y = bottomBase(z);
  for (const wz of [WHEEL_Z, -WHEEL_Z]) {
    const dz = z - wz;
    if (Math.abs(dz) < ARCH_R) y = Math.max(y, WHEEL_R + Math.sqrt(ARCH_R * ARCH_R - dz * dz));
  }
  return y;
}

function greenhouseH(z: number): number {
  if (z >= Z_A0 || z <= Z_C1) return 0;
  if (z > Z_A1) {
    const u = (Z_A0 - z) / (Z_A0 - Z_A1);
    return ROOF_H * (1 - (1 - u) ** 1.7);
  }
  if (z > Z_C0) return ROOF_H + 0.015 * Math.sin((Math.PI * (Z_A1 - z)) / (Z_A1 - Z_C0));
  const u = (Z_C0 - z) / (Z_C0 - Z_C1);
  return ROOF_H * (1 - u ** 1.6);
}

type Seg = 'bottom' | 'corner' | 'side' | 'shoulder' | 'ledge' | 'green' | 'roofCorner' | 'roof';
const SEG_COUNTS: [Seg, number][] = [
  ['bottom', 4],
  ['corner', 3],
  ['side', 8],
  ['shoulder', 4],
  ['ledge', 2],
  ['green', 5],
  ['roofCorner', 3],
  ['roof', 7],
];
/** Segment of each right-half section point (index 0 = bottom center). */
const SEG_OF: Seg[] = ['bottom'];
for (const [seg, count] of SEG_COUNTS) for (let i = 0; i < count; i++) SEG_OF.push(seg);
const NR = SEG_OF.length - 1; // index of the top center point
const RING = 2 * NR; // points around a full section
/** Door edges on the right half: edges (j − 1, j) for DOOR_J0 < j ≤ DOOR_J1. */
const DOOR_J0 = 1 + 4 + 3 + 1; // second point of the side wall: the sill stays on the body
const DOOR_J1 = SEG_OF.lastIndexOf('green'); // top of the side glass

/** Right half of the section at `z`: points (x ≥ 0, y) from bottom center to top center. */
function section(z: number): V2[] {
  const yb = bottomY(z);
  const yt = beltY(z);
  const w = halfWidth(z);
  const hg = greenhouseH(z);
  let rb = 0.05;
  let rs = 0.07;
  const avail = yt - rs - (yb + rb);
  if (avail < 0.03) {
    const k = Math.max(0.15, (yt - yb - 0.03) / (rb + rs));
    rb *= k;
    rs *= k;
  }
  const pts: V2[] = [[0, yb]];
  for (let n = 1; n <= 4; n++) pts.push([((w - rb) * n) / 4, yb]);
  for (let n = 1; n <= 3; n++) {
    const a = -Math.PI / 2 + (Math.PI / 2) * (n / 3);
    pts.push([w - rb + rb * Math.cos(a), yb + rb + rb * Math.sin(a)]);
  }
  for (let n = 1; n <= 8; n++) {
    const u = n / 8;
    pts.push([w + 0.022 * Math.sin(Math.PI * u), yb + rb + (yt - rs - yb - rb) * u]);
  }
  for (let n = 1; n <= 4; n++) {
    const a = (Math.PI / 2) * (n / 4);
    pts.push([w - rs + rs * Math.cos(a), yt - rs + rs * Math.sin(a)]);
  }
  const wg = w - 0.1;
  for (let n = 1; n <= 2; n++) pts.push([w - rs + (wg - (w - rs)) * (n / 2), yt]);
  const rr = Math.min(0.06, hg * 0.4);
  const wr = wg - 0.33 * hg;
  for (let n = 1; n <= 5; n++) {
    const u = n / 5;
    pts.push([
      wg + (wr - wg) * u + 0.012 * Math.sin(Math.PI * u) * (hg / ROOF_H),
      yt + (hg - rr) * u,
    ]);
  }
  for (let n = 1; n <= 3; n++) {
    const a = (Math.PI / 2) * (n / 3);
    pts.push([wr - rr + rr * Math.cos(a), yt + hg - rr + rr * Math.sin(a)]);
  }
  const roofW = wr - rr;
  for (let n = 1; n <= 7; n++) {
    const x = roofW * (1 - n / 7);
    const crown = 0.035 * (1 - (x / Math.max(roofW, 1e-6)) ** 2);
    pts.push([x, yt + hg + crown]);
  }
  // The nose and the tail round off: the section shrinks towards a point.
  let s = 0;
  let yMid = 0.5;
  if (z > FRONT_ZONE) s = (z - FRONT_ZONE) / (HALF_L - FRONT_ZONE);
  else if (z < REAR_ZONE) {
    s = (REAR_ZONE - z) / (REAR_ZONE + HALF_L);
    yMid = 0.62;
  }
  if (s > 0) {
    const fw = (1 - Math.min(1, s) ** 3.2) ** (1 / 3.2);
    const fv = (1 - Math.min(1, s) ** 2.6) ** (1 / 2.6);
    for (const p of pts) {
      p[0] *= fw;
      p[1] = yMid + (p[1] - yMid) * fv;
    }
  }
  return pts;
}

/**
 * Stations along Z: uniform in the middle, denser where the nose and tail round off. `s` is the
 * rounding parameter: 0 in the middle, rising to +1 at the nose tip and −1 at the tail tip.
 */
function stations(): { z: number[]; s: number[] } {
  const step = 0.035;
  const mid: number[] = [];
  const n = Math.round((FRONT_ZONE - REAR_ZONE) / step);
  for (let i = 0; i <= n; i++) mid.push(REAR_ZONE + ((FRONT_ZONE - REAR_ZONE) * i) / n);
  const keys = [
    Z_A0,
    Z_A1 + 0.04,
    Z_A0 - 0.02,
    Z_C0 - 0.04,
    Z_C1 + 0.04,
    Z_C1,
    Z_DOOR_F,
    Z_DOOR_R,
    Z_B_PILLAR,
    Z_SIDE_F,
    Z_SIDE_R,
    WHEEL_Z - ARCH_R,
    WHEEL_Z + ARCH_R,
    -WHEEL_Z - ARCH_R,
    -WHEEL_Z + ARCH_R,
  ];
  const fixed = new Set<number>([REAR_ZONE, FRONT_ZONE]);
  for (const k of keys) {
    let best = -1;
    for (let i = 0; i < mid.length; i++) {
      if (fixed.has(mid[i]!)) continue;
      if (best < 0 || Math.abs(mid[i]! - k) < Math.abs(mid[best]! - k)) best = i;
    }
    if (best >= 0 && Math.abs(mid[best]! - k) < step / 2) mid[best] = k;
    else mid.push(k);
    fixed.add(k);
  }
  mid.sort((a, b) => a - b);
  const z: number[] = [];
  const s: number[] = [];
  const END = 16;
  for (let i = 0; i < END; i++) {
    const r = 1 - (i / END) ** 3; // tail tip first
    z.push(REAR_ZONE - (HALF_L + REAR_ZONE) * r);
    s.push(-r);
  }
  for (const m of mid) {
    z.push(m);
    s.push(0);
  }
  for (let i = 1; i <= END; i++) {
    const r = 1 - (1 - i / END) ** 3;
    z.push(FRONT_ZONE + (HALF_L - FRONT_ZONE) * r);
    s.push(r);
  }
  return { z, s };
}

interface CarBuild {
  body: MeshParts;
  interior: MeshParts;
  doors: { name: 'DoorL' | 'DoorR'; hinge: V3; mesh: MeshParts }[];
}

function buildCarBody(): CarBuild {
  const { z: zs, s: rounding } = stations();
  const NS = zs.length;
  // Grid of outer points: P[i][k], k around the full ring (right half first, then mirrored).
  const sections = zs.map((z) => section(z));
  const P: V3[][] = zs.map((z, i) => {
    const sec = sections[i]!;
    const ring: V3[] = [];
    for (let k = 0; k < RING; k++) {
      const j = k <= NR ? k : RING - k;
      const [x, y] = sec[j]!;
      ring.push([k <= NR ? x : -x, y, z]);
    }
    return ring;
  });
  /** Right-half edge index (1…NR) of the ring edge (k, k + 1). */
  const edgeJ = (k: number): number => (k < NR ? k + 1 : RING - k);
  const side = (k: number): 'L' | 'R' => (k < NR ? 'L' : 'R');
  const quadCorners = (i: number, k: number): [V3, V3, V3, V3] => {
    const k1 = (k + 1) % RING;
    return [P[i]![k]!, P[i]![k1]!, P[i + 1]![k1]!, P[i + 1]![k]!];
  };
  const quadNormal = (i: number, k: number): V3 => {
    const [a, b, c, d] = quadCorners(i, k);
    // (P(i,k+1) − P(i+1,k)) × (P(i+1,k+1) − P(i,k)): outward for this ring orientation.
    return cross(sub(b, d), sub(c, a));
  };
  const zc = (i: number): number => (zs[i]! + zs[i + 1]!) / 2;

  // ---- materials and owners of each quad
  const mats: Mat[][] = [];
  const owners: ('Body' | 'DoorL' | 'DoorR')[][] = [];
  for (let i = 0; i < NS - 1; i++) {
    const rowM: Mat[] = [];
    const rowO: ('Body' | 'DoorL' | 'DoorR')[] = [];
    const z = zc(i);
    for (let k = 0; k < RING; k++) {
      const j = edgeJ(k);
      const seg = SEG_OF[j]!;
      // Lights follow grid lines (clean edges): a band along the shoulder that wraps around the
      // rounded nose (headlights) and tail (tail lights), plus a full-width bar across the tail.
      const r = (rounding[i]! + rounding[i + 1]!) / 2;
      let m: Mat = 'Paint';
      if (r > 0.7 && r < 0.965 && j >= 16 && j <= 21) {
        m = 'HeadLight';
      } else if (
        (r < -0.6 && r > -0.975 && j >= 15 && j <= 20) ||
        (r < -0.94 && r > -0.975 && j > 20)
      ) {
        m = 'TailLight';
      } else if (seg === 'bottom') {
        m = 'Trim';
      } else if (seg === 'roof') {
        if ((z > Z_A1 + 0.04 && z < Z_A0 - 0.02) || (z > Z_C1 + 0.04 && z < Z_C0 - 0.04)) {
          m = 'Glass';
        }
      } else if (seg === 'green') {
        if (z > Z_B_PILLAR && z < Z_DOOR_R) m = 'Trim';
        else if (z > Z_SIDE_R && z < Z_SIDE_F) m = 'Glass';
      }
      rowM.push(m);
      const inDoor = z > Z_DOOR_R && z < Z_DOOR_F && j > DOOR_J0 && j <= DOOR_J1;
      rowO.push(inDoor ? (side(k) === 'L' ? 'DoorL' : 'DoorR') : 'Body');
    }
    mats.push(rowM);
    owners.push(rowO);
  }

  // ---- smooth normals per material group: crisp edges where materials meet
  const group = (m: Mat): string => (m === 'Paint' ? 'Paint' : m);
  const vertexNormal = new Map<string, V3>();
  const normalAt = (i: number, k: number, g: string): V3 => {
    const key = `${i},${k},${g}`;
    const cached = vertexNormal.get(key);
    if (cached) return cached;
    let sum: V3 = [0, 0, 0];
    for (const [qi, qk] of [
      [i - 1, k - 1],
      [i - 1, k],
      [i, k - 1],
      [i, k],
    ] as const) {
      if (qi < 0 || qi >= NS - 1) continue;
      const kk = (qk + RING) % RING;
      if (group(mats[qi]![kk]!) !== g) continue;
      sum = add(sum, quadNormal(qi, kk));
    }
    let n = normalize(sum, [0, 0, 0]);
    if (n[0] === 0 && n[1] === 0 && n[2] === 0) n = [0, 0, i === 0 ? -1 : 1];
    // The nose and tail tips collapse to a point: point the normals straight out.
    if (i === 0) n = [0, 0, -1];
    if (i === NS - 1) n = [0, 0, 1];
    vertexNormal.set(key, n);
    return n;
  };

  const body = new MeshParts();
  const doorMeshes = { DoorL: new MeshParts(), DoorR: new MeshParts() };
  const meshOf = (o: 'Body' | 'DoorL' | 'DoorR'): MeshParts =>
    o === 'Body' ? body : doorMeshes[o];
  // Door hinges: the front edge of the door, at its outermost point.
  let hingeX = 0;
  const iHinge = zs.indexOf(Z_DOOR_F);
  for (let j = DOOR_J0; j <= DOOR_J1; j++) hingeX = Math.max(hingeX, P[iHinge]![j]![0]);
  const hinges = { DoorL: [hingeX, 0, Z_DOOR_F] as V3, DoorR: [-hingeX, 0, Z_DOOR_F] as V3 };
  const originOf = (o: 'Body' | 'DoorL' | 'DoorR'): V3 => (o === 'Body' ? [0, 0, 0] : hinges[o]);
  const bodyUv = (p: V3): V2 => [round6((p[2] + HALF_L) / (2 * HALF_L)), round6(1 - p[1] / 1.5)];

  // Shared vertices per (owner, material, grid point).
  const vertexIds = new Map<string, number>();
  const gridVertex = (o: 'Body' | 'DoorL' | 'DoorR', m: Mat, i: number, k: number): number => {
    const key = `${o},${m},${i},${k}`;
    let id = vertexIds.get(key);
    if (id === undefined) {
      const p = P[i]![k]!;
      id = meshOf(o)
        .prim(m)
        .vertex(sub(p, originOf(o)), normalAt(i, k, group(m)), bodyUv(p));
      vertexIds.set(key, id);
    }
    return id;
  };
  for (let i = 0; i < NS - 1; i++) {
    for (let k = 0; k < RING; k++) {
      const m = mats[i]![k]!;
      const o = owners[i]![k]!;
      const k1 = (k + 1) % RING;
      meshOf(o)
        .prim(m)
        .quad(
          gridVertex(o, m, i, k),
          gridVertex(o, m, i, k1),
          gridVertex(o, m, i + 1, k1),
          gridVertex(o, m, i + 1, k),
        );
    }
  }

  // ---- the cabin: an inner shell 3 cm inside the body, open behind the glass
  const iCab0 = zs.indexOf(Z_CABIN_R);
  const iCab1 = zs.indexOf(Z_CABIN_F);
  const INSET = 0.03;
  const inner: V3[][] = [];
  for (let i = iCab0; i <= iCab1; i++) {
    const ring = P[i]!;
    const row: V3[] = [];
    for (let k = 0; k < RING; k++) {
      // Outward 2D normal from the ring tangent (the ring runs counter-clockwise seen from +Z).
      let t: V3 = [0, 0, 0];
      for (let r = 1; r < RING / 2 && Math.hypot(t[0], t[1]) < 1e-6; r++) {
        t = sub(ring[(k + r) % RING]!, ring[(k - r + RING) % RING]!);
      }
      const n = normalize([t[1], -t[0], 0], [0, 1, 0]);
      row.push(sub(ring[k]!, scale(n, INSET)));
    }
    inner.push(row);
  }
  const innerAt = (i: number, k: number): V3 => inner[i - iCab0]![(k + RING) % RING]!;
  const innerQuadNormal = (i: number, k: number): V3 => {
    const a = innerAt(i, k);
    const b = innerAt(i, k + 1);
    const c = innerAt(i + 1, k + 1);
    const d = innerAt(i + 1, k);
    return scale(cross(sub(b, d), sub(c, a)), -1); // facing into the cabin
  };
  const innerNormals = new Map<string, V3>();
  const innerNormal = (i: number, k: number): V3 => {
    const key = `${i},${k}`;
    const cached = innerNormals.get(key);
    if (cached) return cached;
    let sum: V3 = [0, 0, 0];
    for (const [qi, qk] of [
      [i - 1, k - 1],
      [i - 1, k],
      [i, k - 1],
      [i, k],
    ] as const) {
      if (qi < iCab0 || qi >= iCab1) continue;
      sum = add(sum, innerQuadNormal(qi, (qk + RING) % RING));
    }
    const n = normalize(sum);
    innerNormals.set(key, n);
    return n;
  };
  const innerIds = new Map<string, number>();
  const innerVertex = (o: 'Body' | 'DoorL' | 'DoorR', i: number, k: number): number => {
    const key = `${o},${i},${k}`;
    let id = innerIds.get(key);
    if (id === undefined) {
      const p = innerAt(i, k);
      id = meshOf(o)
        .prim('Interior')
        .vertex(sub(p, originOf(o)), innerNormal(i, k), bodyUv(p));
      innerIds.set(key, id);
    }
    return id;
  };
  for (let i = iCab0; i < iCab1; i++) {
    for (let k = 0; k < RING; k++) {
      if (mats[i]![k] === 'Glass') continue;
      const o = owners[i]![k]!;
      const k1 = (k + 1) % RING;
      meshOf(o)
        .prim('Interior')
        .quad(
          innerVertex(o, i, k),
          innerVertex(o, i, k1),
          innerVertex(o, i + 1, k1),
          innerVertex(o, i + 1, k),
        );
    }
  }
  // Firewall and rear bulkhead: fans closing the inner shell.
  for (const [i, nz] of [
    [iCab1, -1],
    [iCab0, 1],
  ] as const) {
    const prim = body.prim('Interior');
    const ring = inner[i - iCab0]!;
    const c = scale(
      ring.reduce((s, p) => add(s, p), [0, 0, 0] as V3),
      1 / RING,
    );
    const n: V3 = [0, 0, nz];
    const center = prim.vertex(c, n, bodyUv(c));
    const ids = ring.map((p) => prim.vertex(p, n, bodyUv(p)));
    for (let k = 0; k < RING; k++) prim.tri(center, ids[k]!, ids[(k + 1) % RING]!);
  }

  // ---- door edges and jambs: close the gap between outer skin and inner shell
  const inDoor = (i: number, k: number, d: 'DoorL' | 'DoorR'): boolean =>
    i >= 0 && i < NS - 1 && owners[i]![(k + RING) % RING] === d;
  for (const d of ['DoorL', 'DoorR'] as const) {
    for (let i = iCab0; i < iCab1; i++) {
      for (let k = 0; k < RING; k++) {
        if (!inDoor(i, k, d)) continue;
        // Edges of quad (i, k): [corner a, corner b, neighbor quad]
        const edges: [[number, number], [number, number], [number, number]][] = [
          [
            [i, k],
            [i, k + 1],
            [i - 1, k],
          ],
          [
            [i + 1, k],
            [i + 1, k + 1],
            [i + 1, k],
          ],
          [
            [i, k],
            [i + 1, k],
            [i, k - 1],
          ],
          [
            [i, k + 1],
            [i + 1, k + 1],
            [i, k + 1],
          ],
        ];
        const center = scale(
          add(
            add(...(quadCorners(i, k).slice(0, 2) as [V3, V3])),
            add(...(quadCorners(i, k).slice(2) as [V3, V3])),
          ),
          0.25,
        );
        for (const [[ai, ak], [bi, bk], [ni, nk]] of edges) {
          if (inDoor(ni, nk, d)) continue;
          const A = P[ai]![(ak + RING) % RING]!;
          const B = P[bi]![(bk + RING) % RING]!;
          const A2 = innerAt(ai, ak);
          const B2 = innerAt(bi, bk);
          const fn = normalize(cross(sub(B, A), sub(A2, A)));
          const mid = scale(add(add(A, B), add(A2, B2)), 0.25);
          const towardDoor = dot(fn, sub(center, mid)) > 0;
          // Door edge faces away from the door; the body jamb faces into the opening.
          for (const [owner, n] of [
            [d, towardDoor ? scale(fn, -1) : fn],
            ['Body', towardDoor ? fn : scale(fn, -1)],
          ] as const) {
            const prim = meshOf(owner).prim(owner === 'Body' ? 'Interior' : 'Paint');
            const o = originOf(owner);
            const ids = [A, B, B2, A2].map((p) => prim.vertex(sub(p, o), n, bodyUv(p)));
            prim.quad(ids[0]!, ids[1]!, ids[2]!, ids[3]!);
          }
        }
      }
    }
  }

  // ---- side mirrors, on the doors
  for (const d of ['DoorL', 'DoorR'] as const) {
    const sx = d === 'DoorL' ? 1 : -1;
    const z = 0.74;
    const w = halfWidth(z);
    const yt = beltY(z);
    const o = originOf(d);
    const housing: V3 = [sx * (w + 0.1), yt + 0.09, z];
    ellipsoid(doorMeshes[d].prim('Paint'), sub(housing, o), [0.1, 0.06, 0.07], 16, 8);
    box(
      doorMeshes[d].prim('Trim'),
      sub([sx * (w + 0.02), yt + 0.05, z + 0.01], o),
      [0.08, 0.035, 0.05],
    );
    // Mirror glass: a flattened ellipsoid on the housing's rear face.
    ellipsoid(
      doorMeshes[d].prim('Chrome'),
      sub(add(housing, [0, 0, -0.055]), o),
      [0.085, 0.048, 0.02],
      16,
      6,
    );
  }

  // ---- cabin furniture (static)
  const interior = new MeshParts();
  const fab = interior.prim('Interior');
  const trim = interior.prim('Trim');
  box(fab, [0, 0.74, 0.74], [1.58, 0.24, 0.36]); // dashboard
  box(trim, [0, 0.4, 0.2], [0.2, 0.3, 0.75]); // center console
  for (const sx of [1, -1]) {
    box(fab, [sx * 0.38, 0.36, -0.05], [0.5, 0.12, 0.52]); // seat cushion
    box(fab, [sx * 0.38, 0.68, -0.36], [0.48, 0.62, 0.12], -14); // seat back
    box(fab, [sx * 0.38, 1.07, -0.43], [0.26, 0.16, 0.1], -14); // headrest
  }
  box(fab, [0, 0.38, -1.0], [1.34, 0.12, 0.5]); // rear bench
  box(fab, [0, 0.66, -1.28], [1.34, 0.5, 0.12], -18); // rear back
  // Steering wheel (left-hand drive: the driver sits on +X).
  torus(trim, [0.38, 0.82, 0.52], normalize([0, 0.42, -1]), 0.17, 0.022, 32, 8);
  box(trim, [0.38, 0.78, 0.6], [0.06, 0.06, 0.18], 24);

  return {
    body,
    interior,
    doors: [
      { name: 'DoorL', hinge: hinges.DoorL, mesh: doorMeshes.DoorL },
      { name: 'DoorR', hinge: hinges.DoorR, mesh: doorMeshes.DoorR },
    ],
  };
}

/** One wheel, axle along X, its outer face towards +X. */
function buildWheel(): MeshParts {
  const wheel = new MeshParts();
  // Tire: a rounded section from the inner bead over the tread to the outer bead.
  const tire: V2[] = [[-0.1, 0.236]];
  const SEC = 22;
  for (let i = 0; i <= SEC; i++) {
    const phi = Math.PI - (Math.PI * i) / SEC;
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    const p = 3.2;
    tire.push([
      0.113 * Math.sign(c) * Math.abs(c) ** (2 / p),
      0.29 + 0.045 * Math.abs(s) ** (2 / p),
    ]);
  }
  tire.push([0.1, 0.236]);
  lathe(wheel.prim('Tire'), tire, 72, 1, 14);
  // Rim: barrel (seen from inside) and lip.
  lathe(
    wheel.prim('Chrome'),
    [
      [-0.1, 0.238],
      [-0.095, 0.226],
      [0.08, 0.226],
      [0.096, 0.229],
      [0.104, 0.236],
      [0.106, 0.243],
      [0.1, 0.248],
    ],
    72,
    -1,
  );
  // Hub with a domed center cap.
  lathe(
    wheel.prim('Chrome'),
    [
      [0.05, 0.075],
      [0.092, 0.075],
      [0.1, 0.066],
      [0.106, 0.045],
      [0.109, 0.02],
      [0.11, 0],
    ],
    36,
    -1,
  );
  // Five spokes, slightly dished.
  const spoke = wheel.prim('Chrome');
  for (let s = 0; s < 5; s++) {
    const a = (2 * Math.PI * s) / 5 + 0.3;
    const dir: V3 = [0, Math.cos(a), Math.sin(a)];
    const tan: V3 = [0, -Math.sin(a), Math.cos(a)];
    const pt = (r: number, half: number, x: number): V3 =>
      add(add(scale(dir, r), scale(tan, half)), [x, 0, 0]);
    const r0 = 0.07;
    const r1 = 0.228;
    const corners: V3[] = [
      pt(r0, -0.028, 0.098),
      pt(r0, 0.028, 0.098),
      pt(r1, 0.019, 0.084),
      pt(r1, -0.019, 0.084),
      pt(r0, -0.028, 0.066),
      pt(r0, 0.028, 0.066),
      pt(r1, 0.019, 0.06),
      pt(r1, -0.019, 0.06),
    ];
    const faces: [number, number, number, number][] = [
      [0, 1, 2, 3], // front
      [0, 3, 7, 4], // side
      [1, 5, 6, 2], // side
    ];
    for (const f of faces) {
      const [a0, a1, a2, a3] = f.map((i) => corners[i]!) as [V3, V3, V3, V3];
      let n = normalize(cross(sub(a1, a0), sub(a3, a0)));
      // Faces point away from the spoke's center line.
      const ctr = scale(add(add(a0, a1), add(a2, a3)), 0.25);
      const axis = scale(add(add(corners[0]!, corners[1]!), add(corners[6]!, corners[7]!)), 0.25);
      if (dot(n, sub(ctr, axis)) < 0) n = scale(n, -1);
      const ids = [a0, a1, a2, a3].map((p) => spoke.vertex(p, n));
      spoke.quad(ids[0]!, ids[1]!, ids[2]!, ids[3]!);
    }
  }
  // Brake disc behind the spokes.
  lathe(
    wheel.prim('Trim'),
    [
      [0.03, 0.06],
      [0.03, 0.19],
      [-0.01, 0.19],
      [-0.01, 0.06],
    ],
    48,
    -1,
  );
  return wheel;
}

/** A ground quad carrying a baked soft contact shadow. */
function buildShadow(): MeshParts {
  const mesh = new MeshParts();
  const prim = mesh.prim('Shadow');
  const hx = 1.45;
  const hz = 2.95;
  const y = 0.004;
  const ids = [
    prim.vertex([-hx, y, -hz], [0, 1, 0], [0, 1]),
    prim.vertex([hx, y, -hz], [0, 1, 0], [1, 1]),
    prim.vertex([hx, y, hz], [0, 1, 0], [1, 0]),
    prim.vertex([-hx, y, hz], [0, 1, 0], [0, 0]),
  ];
  prim.quad(ids[0]!, ids[1]!, ids[2]!, ids[3]!);
  return mesh;
}

// =================================================================================================
// Textures
// =================================================================================================

/** Tire: u around the tire (one tread pitch per texture), v across the section. */
function tireTextures(): { color: Uint8Array; normal: Uint8Array } {
  const W = 128;
  const H = 256;
  const height = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      let h: number;
      const tread = v > 0.3 && v < 0.7;
      if (tread) {
        h = 1;
        // Circumferential grooves.
        for (const g of [0.4, 0.5, 0.6]) if (Math.abs(v - g) < 0.012) h = 0;
        // Chevron sipes.
        const chev = (u * 2 + Math.abs(v - 0.5) * 3) % 1;
        if (chev < 0.06 && Math.abs(v - 0.5) > 0.02) h = 0;
      } else {
        // Sidewall: a raised ring and fine radial ribs near the rim.
        const sv = v < 0.5 ? v : 1 - v;
        h = 0.5;
        if (sv > 0.12 && sv < 0.15) h = 0.75;
        if (sv < 0.08 && x % 16 < 2) h = 0.6;
      }
      height[y * W + x] = h;
    }
  }
  const color = new Uint8Array(W * H * 3);
  const normal = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const h = height[y * W + x]!;
      const v = (y + 0.5) / H;
      const sv = v < 0.5 ? v : 1 - v;
      let g = 30 + h * 14;
      if (sv > 0.12 && sv < 0.15) g = 58; // lettering band
      const i = (y * W + x) * 3;
      color[i] = g;
      color[i + 1] = g;
      color[i + 2] = g + 2;
      const hl = height[y * W + ((x + W - 1) % W)]!;
      const hr = height[y * W + ((x + 1) % W)]!;
      const hu = height[Math.max(0, y - 1) * W + x]!;
      const hd = height[Math.min(H - 1, y + 1) * W + x]!;
      const n = normalize([(hl - hr) * 1.5, (hu - hd) * 1.5, 1]);
      normal[i] = Math.round((n[0] * 0.5 + 0.5) * 255);
      normal[i + 1] = Math.round((n[1] * 0.5 + 0.5) * 255);
      normal[i + 2] = Math.round((n[2] * 0.5 + 0.5) * 255);
    }
  }
  return {
    color: encodePng(W, H, 3, color),
    normal: encodePng(W, H, 3, normal),
  };
}

/** Contact shadow: black with a soft alpha falloff around the car's footprint (gray + alpha). */
function shadowTexture(): Uint8Array {
  const W = 128;
  const H = 256;
  const px = new Uint8Array(W * H * 2);
  const hx = 1.45;
  const hz = 2.95;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const px0 = ((x + 0.5) / W) * 2 * hx - hx;
      const pz = hz - ((y + 0.5) / H) * 2 * hz;
      // Signed distance to a rounded rectangle under the body.
      const qx = Math.abs(px0) - (0.86 - 0.35);
      const qz = Math.abs(pz) - (2.12 - 0.35);
      const dist =
        Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - 0.35;
      let a = 0.62 * (1 - smoothstep(-0.25, 0.42, dist));
      // Darker contact patches under the tires.
      for (const wx of [WHEEL_X, -WHEEL_X]) {
        for (const wz of [WHEEL_Z, -WHEEL_Z]) {
          const d = Math.hypot((px0 - wx) / 0.16, (pz - wz) / 0.3);
          a += 0.35 * Math.exp(-d * d);
        }
      }
      px[(y * W + x) * 2] = 0;
      px[(y * W + x) * 2 + 1] = Math.round(clamp(a, 0, 0.92) * 255);
    }
  }
  return encodePng(W, H, 2, px);
}

// =================================================================================================
// GLB writer
// =================================================================================================

type Json = Record<string, unknown>;

class Glb {
  readonly json = {
    asset: { version: '2.0', generator: 'HmiCraft make-demo-assets', copyright: 'CC0 1.0' },
    extensionsUsed: [] as string[],
    scene: 0,
    scenes: [] as Json[],
    nodes: [] as Json[],
    meshes: [] as Json[],
    materials: [] as Json[],
    textures: [] as Json[],
    images: [] as Json[],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }] as Json[],
    accessors: [] as Json[],
    bufferViews: [] as Json[],
    buffers: [] as Json[],
    animations: [] as Json[],
  };
  private readonly chunks: Uint8Array[] = [];
  private length = 0;
  readonly materialIndex = new Map<Mat, number>();
  readonly meshTriangles: number[] = [];
  textureBytes = 0;

  private view(bytes: Uint8Array, target?: number): number {
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) {
      this.chunks.push(new Uint8Array(pad));
      this.length += pad;
    }
    this.json.bufferViews.push({
      buffer: 0,
      byteOffset: this.length,
      byteLength: bytes.byteLength,
      ...(target !== undefined ? { target } : {}),
    });
    this.chunks.push(bytes);
    this.length += bytes.byteLength;
    return this.json.bufferViews.length - 1;
  }

  accessor(
    array: Float32Array | Uint32Array | Uint16Array,
    type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4',
    target?: number,
    minMax = false,
  ): number {
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
    const componentType =
      array instanceof Float32Array ? 5126 : array instanceof Uint32Array ? 5125 : 5123;
    const acc: Json = {
      bufferView: this.view(
        new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
        target,
      ),
      componentType,
      count: array.length / comps,
      type,
    };
    if (minMax) {
      const min = new Array<number>(comps).fill(Infinity);
      const max = new Array<number>(comps).fill(-Infinity);
      for (let i = 0; i < array.length; i++) {
        const c = i % comps;
        min[c] = Math.min(min[c]!, array[i]!);
        max[c] = Math.max(max[c]!, array[i]!);
      }
      Object.assign(acc, { min, max });
    }
    this.json.accessors.push(acc);
    return this.json.accessors.length - 1;
  }

  pngTexture(png: Uint8Array, name: string): number {
    this.textureBytes += png.byteLength;
    this.json.images.push({ name, bufferView: this.view(png), mimeType: 'image/png' });
    this.json.textures.push({ sampler: 0, source: this.json.images.length - 1 });
    return this.json.textures.length - 1;
  }

  material(name: Mat, m: Json): void {
    this.json.materials.push({ name, ...m });
    this.materialIndex.set(name, this.json.materials.length - 1);
    for (const ext of Object.keys((m['extensions'] as Json | undefined) ?? {})) {
      if (!this.json.extensionsUsed.includes(ext)) this.json.extensionsUsed.push(ext);
    }
  }

  mesh(name: string, parts: MeshParts): number {
    let triangles = 0;
    const primitives = parts.list().map((p) => {
      const material = this.materialIndex.get(p.material);
      if (material === undefined) throw new Error(`Unknown material ${p.material}`);
      triangles += p.triangles;
      const pos = Float32Array.from(p.pos, round6);
      const indices = p.vertexCount < 65536 ? Uint16Array.from(p.idx) : Uint32Array.from(p.idx);
      return {
        attributes: {
          POSITION: this.accessor(pos, 'VEC3', 34962, true),
          NORMAL: this.accessor(Float32Array.from(p.nrm, round6), 'VEC3', 34962),
          TEXCOORD_0: this.accessor(Float32Array.from(p.uv, round6), 'VEC2', 34962),
        },
        indices: this.accessor(indices, 'SCALAR', 34963),
        material,
      };
    });
    this.json.meshes.push({ name, primitives });
    this.meshTriangles.push(triangles);
    return this.json.meshes.length - 1;
  }

  node(n: Json): number {
    this.json.nodes.push(n);
    return this.json.nodes.length - 1;
  }

  build(): Uint8Array {
    const bin = new Uint8Array(this.length + ((4 - (this.length % 4)) % 4));
    let o = 0;
    for (const c of this.chunks) {
      bin.set(c, o);
      o += c.byteLength;
    }
    this.json.buffers = [{ byteLength: bin.byteLength }];
    let jsonBytes = new TextEncoder().encode(JSON.stringify(this.json));
    const jpad = (4 - (jsonBytes.length % 4)) % 4;
    if (jpad) {
      const padded = new Uint8Array(jsonBytes.length + jpad).fill(0x20);
      padded.set(jsonBytes);
      jsonBytes = padded;
    }
    const total = 12 + 8 + jsonBytes.length + 8 + bin.byteLength;
    const glb = new Uint8Array(total);
    const dv = new DataView(glb.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    dv.setUint32(12, jsonBytes.length, true);
    dv.setUint32(16, 0x4e4f534a, true);
    glb.set(jsonBytes, 20);
    const b0 = 20 + jsonBytes.length;
    dv.setUint32(b0, bin.byteLength, true);
    dv.setUint32(b0 + 4, 0x004e4942, true);
    glb.set(bin, b0 + 8);
    return glb;
  }
}

// =================================================================================================
// Main
// =================================================================================================

function buildCar(): { bytes: Uint8Array; summary: Json } {
  const glb = new Glb();
  const tire = tireTextures();
  const tTireColor = glb.pngTexture(tire.color, 'tire_color');
  const tTireNormal = glb.pngTexture(tire.normal, 'tire_normal');
  const tShadow = glb.pngTexture(shadowTexture(), 'shadow');

  const paint = hexLinear('#B01E23');
  glb.material('Paint', {
    pbrMetallicRoughness: {
      baseColorFactor: [...paint, 1],
      metallicFactor: 0.55,
      roughnessFactor: 0.32,
    },
    extensions: { KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatRoughnessFactor: 0.06 } },
  });
  glb.material('Glass', {
    pbrMetallicRoughness: {
      baseColorFactor: [0.015, 0.02, 0.025, 0.42],
      metallicFactor: 0,
      roughnessFactor: 0.04,
    },
    alphaMode: 'BLEND',
  });
  glb.material('Tire', {
    pbrMetallicRoughness: {
      baseColorFactor: [1, 1, 1, 1],
      baseColorTexture: { index: tTireColor },
      metallicFactor: 0,
      roughnessFactor: 0.88,
    },
    normalTexture: { index: tTireNormal, scale: 1 },
  });
  glb.material('Chrome', {
    pbrMetallicRoughness: {
      baseColorFactor: [0.93, 0.93, 0.95, 1],
      metallicFactor: 1,
      roughnessFactor: 0.1,
    },
  });
  glb.material('Trim', {
    pbrMetallicRoughness: {
      baseColorFactor: [0.018, 0.018, 0.02, 1],
      metallicFactor: 0,
      roughnessFactor: 0.42,
    },
  });
  glb.material('Interior', {
    pbrMetallicRoughness: {
      baseColorFactor: [0.045, 0.04, 0.036, 1],
      metallicFactor: 0,
      roughnessFactor: 0.85,
    },
  });
  glb.material('HeadLight', {
    pbrMetallicRoughness: {
      baseColorFactor: [0.9, 0.9, 0.9, 1],
      metallicFactor: 0,
      roughnessFactor: 0.1,
    },
    emissiveFactor: [1, 0.97, 0.92],
    extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2 } },
  });
  glb.material('TailLight', {
    pbrMetallicRoughness: {
      baseColorFactor: [0.25, 0.01, 0.01, 1],
      metallicFactor: 0,
      roughnessFactor: 0.15,
    },
    emissiveFactor: [1, 0.04, 0.03],
    extensions: { KHR_materials_emissive_strength: { emissiveStrength: 1.5 } },
  });
  glb.material('Shadow', {
    pbrMetallicRoughness: {
      baseColorFactor: [0, 0, 0, 1],
      baseColorTexture: { index: tShadow },
      metallicFactor: 0,
      roughnessFactor: 1,
    },
    alphaMode: 'BLEND',
    extensions: { KHR_materials_unlit: {} },
  });

  const car = buildCarBody();
  const mBody = glb.mesh('Body', car.body);
  const mInterior = glb.mesh('Interior', car.interior);
  const children: number[] = [];
  const meshOfNode: Record<string, number> = {};
  const nodeNamed = (name: string, n: Json): number => {
    if (typeof n['mesh'] === 'number') meshOfNode[name] = n['mesh'];
    return glb.node({ name, ...n });
  };
  children.push(nodeNamed('Body', { mesh: mBody }));
  children.push(nodeNamed('Interior', { mesh: mInterior }));
  const doorNodes: Record<string, number> = {};
  for (const d of car.doors) {
    const mesh = glb.mesh(d.name, d.mesh);
    doorNodes[d.name] = nodeNamed(d.name, { mesh, translation: d.hinge.map(round6) });
    children.push(doorNodes[d.name]!);
  }
  const mWheel = glb.mesh('Wheel', buildWheel());
  for (const [name, x, z] of [
    ['WheelFL', WHEEL_X, WHEEL_Z],
    ['WheelFR', -WHEEL_X, WHEEL_Z],
    ['WheelRL', WHEEL_X, -WHEEL_Z],
    ['WheelRR', -WHEEL_X, -WHEEL_Z],
  ] as const) {
    children.push(
      nodeNamed(name, {
        mesh: mWheel,
        translation: [x, WHEEL_R, z],
        ...(x < 0 ? { rotation: quatY(180).map(round6) } : {}),
      }),
    );
  }
  children.push(nodeNamed('Shadow', { mesh: glb.mesh('Shadow', buildShadow()) }));
  const root = glb.node({ name: 'Car', children });
  glb.json.scenes.push({ name: 'Scene', nodes: [root] });

  // DoorsOpen: both doors swing out 62° over 1 s, eased in and out (sampled every 0.1 s).
  const times: number[] = [];
  const angles: number[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    times.push(t);
    angles.push(62 * t * t * (3 - 2 * t));
  }
  const input = glb.accessor(Float32Array.from(times), 'SCALAR', undefined, true);
  const outL = glb.accessor(
    Float32Array.from(angles.flatMap((a) => quatY(-a).map(round6))),
    'VEC4',
  );
  const outR = glb.accessor(Float32Array.from(angles.flatMap((a) => quatY(a).map(round6))), 'VEC4');
  glb.json.animations.push({
    name: 'DoorsOpen',
    samplers: [
      { input, output: outL, interpolation: 'LINEAR' },
      { input, output: outR, interpolation: 'LINEAR' },
    ],
    channels: [
      { sampler: 0, target: { node: doorNodes['DoorL'], path: 'rotation' } },
      { sampler: 1, target: { node: doorNodes['DoorR'], path: 'rotation' } },
    ],
  });

  const bytes = glb.build();
  let unique = 0;
  for (const t of glb.meshTriangles) unique += t;
  let rendered = 0;
  for (const name of Object.keys(meshOfNode)) rendered += glb.meshTriangles[meshOfNode[name]!]!;
  return {
    bytes,
    summary: {
      bytes: bytes.byteLength,
      uniqueTriangles: unique,
      renderedTriangles: rendered,
      materials: glb.json.materials.map((m) => m['name']),
      nodes: glb.json.nodes.map((n) => n['name']),
      clips: ['DoorsOpen'],
      textureBytes: glb.textureBytes,
      extensionsUsed: glb.json.extensionsUsed,
      doorHinges: Object.fromEntries(car.doors.map((d) => [d.name, d.hinge.map(round6)])),
    },
  };
}

function main(): void {
  mkdirSync(resolve(ASSETS, 'models'), { recursive: true });
  mkdirSync(resolve(ASSETS, 'environments'), { recursive: true });
  const car = buildCar();
  writeFileSync(resolve(ASSETS, 'models/car.glb'), car.bytes);
  const hdr = encodeHdr(1024, 512, studio);
  writeFileSync(resolve(ASSETS, 'environments/studio.hdr'), hdr);
  console.log(
    JSON.stringify(
      {
        'models/car.glb': car.summary,
        'environments/studio.hdr': { bytes: hdr.byteLength, width: 1024, height: 512 },
      },
      null,
      2,
    ),
  );
}

main();
