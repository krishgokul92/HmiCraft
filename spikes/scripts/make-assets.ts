/**
 * Generates the spike-3 test assets procedurally, so the spikes need no downloaded content:
 *
 * - `public/generated/env.hdr`: 2048×1024 Radiance HDR studio environment (equirect).
 * - `public/generated/*.ktx2`: Basis Universal textures (ETC1S and UASTC) via ktx2-encoder.
 * - `public/generated/car.glb`: a car-like glTF 2.0 model, ~200k triangles, 4 named materials
 *   (Paint, Glass, Tire, Chrome), KTX2 textures (KHR_texture_basisu), a multi-primitive mesh
 *   shared by four wheels, and a "DoorsOpen" animation clip.
 * - `public/basis/`, `public/draco/`: decoder files copied from the three.js package.
 *
 * Output is deterministic. Run: `pnpm --filter @hmicraft/spikes assets`.
 */
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import { encodeToKTX2 } from 'ktx2-encoder';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const root = resolve(import.meta.dirname, '..');
const out = resolve(root, 'public/generated');
mkdirSync(out, { recursive: true });

// ---- decoder libraries ---------------------------------------------------------------------------
const threeRoot = resolve(root, 'node_modules/three');
for (const lib of ['basis', 'draco']) {
  cpSync(resolve(threeRoot, 'examples/jsm/libs', lib), resolve(root, 'public', lib), {
    recursive: true,
  });
}

// ---- deterministic noise -------------------------------------------------------------------------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- HDR environment -----------------------------------------------------------------------------
function writeHdr(
  path: string,
  width: number,
  height: number,
  sample: (u: number, v: number) => [number, number, number],
) {
  const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = sample((x + 0.5) / width, (y + 0.5) / height);
      const m = Math.max(r, g, b);
      const i = (y * width + x) * 4;
      if (m < 1e-32) continue;
      const e = Math.ceil(Math.log2(m) + 1e-9);
      const scale = 256 / 2 ** e;
      data[i] = Math.min(255, Math.floor(r * scale));
      data[i + 1] = Math.min(255, Math.floor(g * scale));
      data[i + 2] = Math.min(255, Math.floor(b * scale));
      data[i + 3] = e + 128;
      // Flat (non-RLE) scanlines must not start with the RLE marker 2,2.
      if (x === 0 && data[i] === 2 && data[i + 1] === 2) data[i + 1] = 3;
    }
  }
  const head = new TextEncoder().encode(header);
  const file = new Uint8Array(head.length + data.length);
  file.set(head, 0);
  file.set(data, head.length);
  writeFileSync(path, file);
  return file.byteLength;
}

/** Studio: dark floor, soft gradient walls, three large softboxes and a small bright key light. */
function studio(u: number, v: number): [number, number, number] {
  const lon = (u - 0.5) * 2 * Math.PI;
  const lat = (0.5 - v) * Math.PI;
  if (lat < 0) {
    const k = 0.05 + 0.03 * Math.cos(lon * 3);
    return [k, k, k * 1.05];
  }
  const base = 0.12 + 0.35 * Math.sin(lat) ** 0.6;
  let r = base * 0.9;
  let g = base * 0.95;
  let b = base * 1.05;
  const box = (cLon: number, cLat: number, w: number, h: number, i: number) => {
    const d = Math.abs(Math.atan2(Math.sin(lon - cLon), Math.cos(lon - cLon)));
    if (d < w && Math.abs(lat - cLat) < h) {
      r += i;
      g += i;
      b += i;
    }
  };
  box(0, 0.5, 0.5, 0.25, 6);
  box(2.2, 0.35, 0.3, 0.2, 4);
  box(-2.2, 0.35, 0.3, 0.2, 4);
  box(0.9, 1.1, 0.08, 0.06, 60);
  return [r, g, b];
}

// ---- KTX2 textures -------------------------------------------------------------------------------
function rgbaImage(size: number, fn: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const p = fn(x, y);
      data.set(p, (y * size + x) * 4);
    }
  }
  return data;
}

async function ktx2(
  name: string,
  size: number,
  rgba: Uint8Array,
  opts: { uastc: boolean; srgb: boolean; normal?: boolean },
) {
  const t = performance.now();
  const bytes = await encodeToKTX2(new Uint8Array(1), {
    isUASTC: opts.uastc,
    generateMipmap: true,
    isPerceptual: opts.srgb,
    isSetKTX2SRGBTransferFunc: opts.srgb,
    isNormalMap: opts.normal ?? false,
    qualityLevel: 128,
    uastcLDRQualityLevel: 1,
    needSupercompression: opts.uastc,
    imageDecoder: async () => ({ width: size, height: size, data: rgba }),
  });
  writeFileSync(resolve(out, name), bytes);
  console.log(
    `  ${name}: ${(bytes.byteLength / 1024).toFixed(0)} KB in ${((performance.now() - t) / 1000).toFixed(1)} s`,
  );
  return bytes;
}

// ---- GLB writer ----------------------------------------------------------------------------------
interface Gltf {
  asset: { version: string; generator: string };
  extensionsUsed: string[];
  extensionsRequired: string[];
  scene: number;
  scenes: { name: string; nodes: number[] }[];
  nodes: Record<string, unknown>[];
  meshes: { name: string; primitives: Record<string, unknown>[] }[];
  materials: Record<string, unknown>[];
  textures: Record<string, unknown>[];
  images: Record<string, unknown>[];
  samplers: Record<string, unknown>[];
  accessors: Record<string, unknown>[];
  bufferViews: Record<string, unknown>[];
  buffers: { byteLength: number }[];
  animations: Record<string, unknown>[];
}

class GlbBuilder {
  readonly json: Gltf = {
    asset: { version: '2.0', generator: 'HmiCraft spike make-assets' },
    extensionsUsed: ['KHR_texture_basisu'],
    extensionsRequired: ['KHR_texture_basisu'],
    scene: 0,
    scenes: [],
    nodes: [],
    meshes: [],
    materials: [],
    textures: [],
    images: [],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    accessors: [],
    bufferViews: [],
    buffers: [],
    animations: [],
  };
  private chunks: Uint8Array[] = [];
  private length = 0;
  private trianglesAtLastMesh = 0;
  triangles = 0;
  /** Triangles per mesh index. */
  readonly meshTriangles: number[] = [];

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
      ...(target ? { target } : {}),
    });
    this.chunks.push(bytes);
    this.length += bytes.byteLength;
    return this.json.bufferViews.length - 1;
  }

  accessor(
    array: Float32Array | Uint32Array | Uint16Array,
    type: string,
    target?: number,
    minMax = false,
  ): number {
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type]!;
    const componentType =
      array instanceof Float32Array ? 5126 : array instanceof Uint32Array ? 5125 : 5123;
    const acc: Record<string, unknown> = {
      bufferView: this.view(
        new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
        target,
      ),
      componentType,
      count: array.length / comps,
      type,
    };
    if (minMax) {
      const min = Array<number>(comps).fill(Infinity);
      const max = Array<number>(comps).fill(-Infinity);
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

  ktx2Texture(bytes: Uint8Array): number {
    this.json.images.push({ bufferView: this.view(bytes), mimeType: 'image/ktx2' });
    this.json.textures.push({
      sampler: 0,
      extensions: { KHR_texture_basisu: { source: this.json.images.length - 1 } },
    });
    return this.json.textures.length - 1;
  }

  material(m: Record<string, unknown>): number {
    this.json.materials.push(m);
    return this.json.materials.length - 1;
  }

  primitive(geo: THREE.BufferGeometry, material: number): Record<string, unknown> {
    const g = geo.index ? geo : geo.setIndex([...Array(geo.attributes.position!.count).keys()]);
    const pos = g.getAttribute('position').array as Float32Array;
    const nrm = g.getAttribute('normal').array as Float32Array;
    const uv = g.getAttribute('uv').array as Float32Array;
    const idxSrc = g.index!.array;
    const vertexCount = pos.length / 3;
    const indices = vertexCount < 65536 ? Uint16Array.from(idxSrc) : Uint32Array.from(idxSrc);
    this.triangles += indices.length / 3;
    return {
      attributes: {
        POSITION: this.accessor(Float32Array.from(pos), 'VEC3', 34962, true),
        NORMAL: this.accessor(Float32Array.from(nrm), 'VEC3', 34962),
        TEXCOORD_0: this.accessor(Float32Array.from(uv), 'VEC2', 34962),
      },
      indices: this.accessor(indices, 'SCALAR', 34963),
      material,
    };
  }

  mesh(name: string, primitives: Record<string, unknown>[]): number {
    this.json.meshes.push({ name, primitives });
    this.meshTriangles.push(this.triangles - this.trianglesAtLastMesh);
    this.trianglesAtLastMesh = this.triangles;
    return this.json.meshes.length - 1;
  }

  node(n: Record<string, unknown>): number {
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

// ---- main ----------------------------------------------------------------------------------------
async function main() {
  console.log('Generating spike assets…');
  const hdrBytes = writeHdr(resolve(out, 'env.hdr'), 2048, 1024, studio);
  console.log(`  env.hdr: ${(hdrBytes / 1024 / 1024).toFixed(1)} MB`);

  const S = 1024;
  const rnd = mulberry32(42);
  const flakes = rgbaImage(S, (x, y) => {
    const n = rnd() * 40;
    const stripe = ((x >> 5) + (y >> 5)) % 2 ? 12 : 0;
    return [176 + n * 0.5 - stripe, 30 + n * 0.2, 35 + n * 0.2, 255];
  });
  const tread = rgbaImage(S, (x, y) => {
    const groove = y % 64 < 10 || (x + y) % 128 < 8 ? 18 : 42;
    return [groove, groove, groove + 2, 255];
  });
  const normal = rgbaImage(S, (x, y) => {
    const dx = Math.sin((x / S) * Math.PI * 64) * 0.25;
    const dy = Math.cos((y / S) * Math.PI * 64) * 0.25;
    const z = Math.sqrt(Math.max(0, 1 - dx * dx - dy * dy));
    return [
      Math.round((dx * 0.5 + 0.5) * 255),
      Math.round((dy * 0.5 + 0.5) * 255),
      Math.round((z * 0.5 + 0.5) * 255),
      255,
    ];
  });
  const paintTex = await ktx2('paint-etc1s.ktx2', S, flakes, { uastc: false, srgb: true });
  const tireTex = await ktx2('tire-uastc.ktx2', S, tread, { uastc: true, srgb: true });
  const normalTex = await ktx2('paint-normal-uastc.ktx2', S, normal, {
    uastc: true,
    srgb: false,
    normal: true,
  });

  const glb = new GlbBuilder();
  const tPaint = glb.ktx2Texture(paintTex);
  const tTire = glb.ktx2Texture(tireTex);
  const tNormal = glb.ktx2Texture(normalTex);
  const mPaint = glb.material({
    name: 'Paint',
    pbrMetallicRoughness: {
      baseColorFactor: [1, 1, 1, 1],
      baseColorTexture: { index: tPaint },
      metallicFactor: 0.6,
      roughnessFactor: 0.35,
    },
    normalTexture: { index: tNormal, scale: 0.3 },
  });
  const mGlass = glb.material({
    name: 'Glass',
    pbrMetallicRoughness: {
      baseColorFactor: [0.05, 0.07, 0.09, 0.35],
      metallicFactor: 0,
      roughnessFactor: 0.05,
    },
    alphaMode: 'BLEND',
  });
  const mTire = glb.material({
    name: 'Tire',
    pbrMetallicRoughness: {
      baseColorFactor: [1, 1, 1, 1],
      baseColorTexture: { index: tTire },
      metallicFactor: 0,
      roughnessFactor: 0.9,
    },
  });
  const mChrome = glb.material({
    name: 'Chrome',
    pbrMetallicRoughness: {
      baseColorFactor: [0.95, 0.95, 0.97, 1],
      metallicFactor: 1,
      roughnessFactor: 0.08,
    },
  });

  const body = glb.mesh('Body', [
    glb.primitive(new RoundedBoxGeometry(4.2, 0.9, 1.8, 48, 0.3), mPaint),
  ]);
  const cabin = glb.mesh('Cabin', [
    glb.primitive(new RoundedBoxGeometry(2.3, 0.75, 1.6, 24, 0.3), mGlass),
  ]);
  const door = glb.mesh('Door', [
    glb.primitive(new RoundedBoxGeometry(1.1, 0.7, 0.06, 12, 0.03), mPaint),
  ]);
  const wheel = glb.mesh('Wheel', [
    glb.primitive(new THREE.TorusGeometry(0.36, 0.14, 64, 128).rotateY(Math.PI / 2), mTire),
    glb.primitive(new THREE.CylinderGeometry(0.3, 0.3, 0.16, 96, 4).rotateZ(Math.PI / 2), mChrome),
  ]);
  const children: number[] = [];
  children.push(glb.node({ name: 'Body', mesh: body, translation: [0, 0.75, 0] }));
  children.push(glb.node({ name: 'Cabin', mesh: cabin, translation: [-0.2, 1.45, 0] }));
  const doorFL = glb.node({ name: 'DoorFL', mesh: door, translation: [0.35, 0.85, 0.93] });
  const doorFR = glb.node({ name: 'DoorFR', mesh: door, translation: [0.35, 0.85, -0.93] });
  children.push(doorFL, doorFR);
  for (const [name, x, z] of [
    ['WheelFL', 1.35, 0.9],
    ['WheelFR', 1.35, -0.9],
    ['WheelRL', -1.35, 0.9],
    ['WheelRR', -1.35, -0.9],
  ] as const) {
    children.push(glb.node({ name, mesh: wheel, translation: [x, 0.5, z] }));
  }
  const rootNode = glb.node({ name: 'Car', children });
  glb.json.scenes.push({ name: 'Scene', nodes: [rootNode] });

  // "DoorsOpen": both front doors swing 60° over 1.2 s.
  const times = new Float32Array([0, 1.2]);
  const q = (deg: number) =>
    new THREE.Quaternion()
      .setFromAxisAngle(new THREE.Vector3(0, 1, 0), (deg * Math.PI) / 180)
      .toArray();
  const input = glb.accessor(times, 'SCALAR', undefined, true);
  const outFL = glb.accessor(new Float32Array([...q(0), ...q(-60)]), 'VEC4');
  const outFR = glb.accessor(new Float32Array([...q(0), ...q(60)]), 'VEC4');
  glb.json.animations.push({
    name: 'DoorsOpen',
    samplers: [
      { input, output: outFL, interpolation: 'LINEAR' },
      { input, output: outFR, interpolation: 'LINEAR' },
    ],
    channels: [
      { sampler: 0, target: { node: doorFL, path: 'rotation' } },
      { sampler: 1, target: { node: doorFR, path: 'rotation' } },
    ],
  });

  const bytes = glb.build();
  writeFileSync(resolve(out, 'car.glb'), bytes);
  const rendered = glb.json.nodes.reduce(
    (sum, n) => sum + (typeof n.mesh === 'number' ? glb.meshTriangles[n.mesh]! : 0),
    0,
  );
  console.log(
    `  car.glb: ${(bytes.byteLength / 1024 / 1024).toFixed(1)} MB, ${glb.triangles} unique triangles, ${rendered} rendered`,
  );
  writeFileSync(
    resolve(out, 'manifest.json'),
    `${JSON.stringify({ uniqueTriangles: glb.triangles, renderedTriangles: rendered, glbBytes: bytes.byteLength, hdrBytes }, null, 2)}\n`,
  );
}

if (existsSync(resolve(out, 'car.glb')) && process.argv.includes('--if-missing')) {
  console.log('Spike assets already present.');
} else {
  await main();
}
