/**
 * Generates the small glTF models the 3D golden fixtures share (deterministic, PNG textures only),
 * into `conformance/golden/_shared/models/`:
 *
 * - `spheres.glb`: a 5 × 3 grid of spheres, 1 m apart, one material each (02 § 2.14.2, 05 § 5.12):
 *   row y = 2: `D0`…`D4` white dielectric, roughness 0, 0.25, 0.5, 0.75, 1;
 *   row y = 1: `M0`…`M4` gold metal, roughness 0 … 1;
 *   row y = 0: `Red` (dielectric), `Glass` (alpha blend), `Emissive` (orange glow), `Checker`
 *   (base-color texture), `Cutout` (alpha mask texture). Nodes `S<row><col>` (e.g. `S20`), all
 *   under `Spheres`.
 * - `shapes.glb`: a lighting test set on a 6 × 6 m `Ground` (`Floor`): `Cube` (`Red`),
 *   `Sphere` (`White`), `Torus` (`Metal`), `Pillar` (`Blue`), under `Shapes`.
 *
 * Run: node --experimental-strip-types tools/golden/scripts/make-models.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import pngjs from 'pngjs';

const { PNG } = pngjs;
const OUT = resolve(import.meta.dirname, '../../../conformance/golden/_shared/models');

type V3 = [number, number, number];
interface Geometry {
  pos: number[];
  nrm: number[];
  uv: number[];
  idx: number[];
}

const r6 = (x: number): number => Math.round(x * 1e6) / 1e6 + 0;

function sphere(radius: number, segs: number, rings: number): Geometry {
  const g: Geometry = { pos: [], nrm: [], uv: [], idx: [] };
  for (let i = 0; i <= rings; i++) {
    const phi = (Math.PI * i) / rings;
    for (let j = 0; j <= segs; j++) {
      const th = (2 * Math.PI * j) / segs;
      const n: V3 = [Math.sin(phi) * Math.cos(th), Math.cos(phi), -Math.sin(phi) * Math.sin(th)];
      g.pos.push(n[0] * radius, n[1] * radius, n[2] * radius);
      g.nrm.push(...n);
      g.uv.push(j / segs, i / rings);
    }
  }
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const a = i * (segs + 1) + j;
      const b = a + segs + 1;
      g.idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return g;
}

/** Axis-aligned box centered on the origin, flat faces, UV 0–1 per face. */
function box(sx: number, sy: number, sz: number): Geometry {
  const g: Geometry = { pos: [], nrm: [], uv: [], idx: [] };
  const faces: [V3, V3, V3][] = [
    [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ],
    [
      [-1, 0, 0],
      [0, 0, 1],
      [0, 1, 0],
    ],
    [
      [0, 1, 0],
      [1, 0, 0],
      [0, 0, -1],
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
      [-1, 0, 0],
      [0, 1, 0],
    ],
  ];
  const h: V3 = [sx / 2, sy / 2, sz / 2];
  for (const [n, u, v] of faces) {
    const base = g.pos.length / 3;
    for (const [a, b] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const) {
      g.pos.push(
        (n[0] + u[0] * a + v[0] * b) * h[0],
        (n[1] + u[1] * a + v[1] * b) * h[1],
        (n[2] + u[2] * a + v[2] * b) * h[2],
      );
      g.nrm.push(...n);
      g.uv.push((a + 1) / 2, (1 - b) / 2);
    }
    g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return g;
}

/** Torus around +Y. */
function torus(ring: number, tube: number, segs: number, sides: number): Geometry {
  const g: Geometry = { pos: [], nrm: [], uv: [], idx: [] };
  for (let i = 0; i <= segs; i++) {
    const a = (2 * Math.PI * i) / segs;
    for (let j = 0; j <= sides; j++) {
      const b = (2 * Math.PI * j) / sides;
      const n: V3 = [Math.cos(b) * Math.cos(a), Math.sin(b), -Math.cos(b) * Math.sin(a)];
      g.pos.push(
        (ring + tube * Math.cos(b)) * Math.cos(a),
        tube * Math.sin(b),
        -(ring + tube * Math.cos(b)) * Math.sin(a),
      );
      g.nrm.push(...n);
      g.uv.push(i / segs, j / sides);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < sides; j++) {
      const a = i * (sides + 1) + j;
      const b = a + sides + 1;
      g.idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return g;
}

/** Cylinder along +Y with caps, centered on the origin. */
function cylinder(radius: number, height: number, segs: number): Geometry {
  const g: Geometry = { pos: [], nrm: [], uv: [], idx: [] };
  for (let i = 0; i <= segs; i++) {
    const a = (2 * Math.PI * i) / segs;
    const c = Math.cos(a);
    const s = -Math.sin(a);
    for (const y of [-height / 2, height / 2]) {
      g.pos.push(radius * c, y, radius * s);
      g.nrm.push(c, 0, s);
      g.uv.push(i / segs, y > 0 ? 0 : 1);
    }
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    g.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  for (const y of [height / 2, -height / 2]) {
    const center = g.pos.length / 3;
    const ny = y > 0 ? 1 : -1;
    g.pos.push(0, y, 0);
    g.nrm.push(0, ny, 0);
    g.uv.push(0.5, 0.5);
    for (let i = 0; i <= segs; i++) {
      const a = (2 * Math.PI * i) / segs;
      g.pos.push(radius * Math.cos(a), y, -radius * Math.sin(a));
      g.nrm.push(0, ny, 0);
      g.uv.push(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
    }
    for (let i = 0; i < segs; i++) {
      if (ny > 0) g.idx.push(center, center + 1 + i, center + 2 + i);
      else g.idx.push(center, center + 2 + i, center + 1 + i);
    }
  }
  return g;
}

function encodePng(width: number, height: number, rgba: (x: number, y: number) => number[]) {
  const png = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) png.data.set(rgba(x, y), (y * width + x) * 4);
  }
  return new Uint8Array(PNG.sync.write(png));
}

type Json = Record<string, unknown>;

class Glb {
  json = {
    asset: { version: '2.0', generator: 'HmiCraft golden make-models', copyright: 'CC0 1.0' },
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
  };
  private chunks: Uint8Array[] = [];
  private length = 0;
  triangles = 0;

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

  private accessor(
    array: Float32Array | Uint16Array,
    type: 'SCALAR' | 'VEC2' | 'VEC3',
    target: number,
    minMax = false,
  ): number {
    const comps = { SCALAR: 1, VEC2: 2, VEC3: 3 }[type];
    const acc: Json = {
      bufferView: this.view(new Uint8Array(array.buffer), target),
      componentType: array instanceof Float32Array ? 5126 : 5123,
      count: array.length / comps,
      type,
    };
    if (minMax) {
      const min = new Array<number>(comps).fill(Infinity);
      const max = new Array<number>(comps).fill(-Infinity);
      array.forEach((v, i) => {
        min[i % comps] = Math.min(min[i % comps]!, v);
        max[i % comps] = Math.max(max[i % comps]!, v);
      });
      Object.assign(acc, { min, max });
    }
    this.json.accessors.push(acc);
    return this.json.accessors.length - 1;
  }

  /** Geometry accessors, shareable by several meshes. */
  geometry(g: Geometry): Json {
    return {
      attributes: {
        POSITION: this.accessor(Float32Array.from(g.pos, r6), 'VEC3', 34962, true),
        NORMAL: this.accessor(Float32Array.from(g.nrm, r6), 'VEC3', 34962),
        TEXCOORD_0: this.accessor(Float32Array.from(g.uv, r6), 'VEC2', 34962),
      },
      indices: this.accessor(Uint16Array.from(g.idx), 'SCALAR', 34963),
      count: g.idx.length / 3,
    };
  }

  texture(png: Uint8Array): number {
    this.json.images.push({ bufferView: this.view(png), mimeType: 'image/png' });
    this.json.textures.push({ sampler: 0, source: this.json.images.length - 1 });
    return this.json.textures.length - 1;
  }

  material(m: Json): number {
    this.json.materials.push(m);
    for (const ext of Object.keys((m['extensions'] as Json | undefined) ?? {})) {
      if (!this.json.extensionsUsed.includes(ext)) this.json.extensionsUsed.push(ext);
    }
    return this.json.materials.length - 1;
  }

  mesh(name: string, geo: Json, material: number): number {
    this.triangles += geo['count'] as number;
    this.json.meshes.push({
      name,
      primitives: [{ attributes: geo['attributes'], indices: geo['indices'], material }],
    });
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
    if (this.json.extensionsUsed.length === 0) {
      delete (this.json as Partial<Glb['json']>).extensionsUsed;
    }
    if (this.json.textures.length === 0) {
      const j = this.json as Partial<Glb['json']>;
      delete j.textures;
      delete j.images;
      delete j.samplers;
    }
    let text = new TextEncoder().encode(JSON.stringify(this.json));
    const jpad = (4 - (text.length % 4)) % 4;
    if (jpad) {
      const padded = new Uint8Array(text.length + jpad).fill(0x20);
      padded.set(text);
      text = padded;
    }
    const total = 12 + 8 + text.length + 8 + bin.byteLength;
    const glb = new Uint8Array(total);
    const dv = new DataView(glb.buffer);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    dv.setUint32(12, text.length, true);
    dv.setUint32(16, 0x4e4f534a, true);
    glb.set(text, 20);
    dv.setUint32(20 + text.length, bin.byteLength, true);
    dv.setUint32(24 + text.length, 0x004e4942, true);
    glb.set(bin, 28 + text.length);
    return glb;
  }
}

const pbr = (
  name: string,
  base: number[],
  metallic: number,
  roughness: number,
  extra: Json = {},
) => ({
  name,
  pbrMetallicRoughness: {
    baseColorFactor: base,
    metallicFactor: metallic,
    roughnessFactor: roughness,
  },
  ...extra,
});

function spheres(): { bytes: Uint8Array; triangles: number } {
  const glb = new Glb();
  const geo = glb.geometry(sphere(0.42, 48, 24));
  const checker = glb.texture(
    encodePng(64, 64, (x, y) =>
      ((x >> 3) + (y >> 3)) % 2 ? [235, 235, 235, 255] : [40, 90, 200, 255],
    ),
  );
  const cutout = glb.texture(
    encodePng(64, 64, (x, y) => [240, 200, 60, (x >> 4) % 2 === 0 || (y >> 4) % 2 === 0 ? 255 : 0]),
  );
  const rows: { name: string; material: Json }[][] = [
    [0, 0.25, 0.5, 0.75, 1].map((r, i) => ({
      name: `D${i}`,
      material: pbr(`D${i}`, [0.8, 0.8, 0.8, 1], 0, r),
    })),
    [0, 0.25, 0.5, 0.75, 1].map((r, i) => ({
      name: `M${i}`,
      material: pbr(`M${i}`, [1, 0.766, 0.336, 1], 1, r),
    })),
    [
      { name: 'Red', material: pbr('Red', [0.7, 0.04, 0.04, 1], 0, 0.4) },
      {
        name: 'Glass',
        material: pbr('Glass', [0.6, 0.8, 1, 0.3], 0, 0.05, { alphaMode: 'BLEND' }),
      },
      {
        name: 'Emissive',
        material: pbr('Emissive', [0.05, 0.05, 0.05, 1], 0, 0.6, {
          emissiveFactor: [1, 0.45, 0.1],
          extensions: { KHR_materials_emissive_strength: { emissiveStrength: 2 } },
        }),
      },
      {
        name: 'Checker',
        material: {
          name: 'Checker',
          pbrMetallicRoughness: {
            baseColorFactor: [1, 1, 1, 1],
            baseColorTexture: { index: checker },
            metallicFactor: 0,
            roughnessFactor: 0.5,
          },
        },
      },
      {
        name: 'Cutout',
        material: {
          name: 'Cutout',
          pbrMetallicRoughness: {
            baseColorFactor: [1, 1, 1, 1],
            baseColorTexture: { index: cutout },
            metallicFactor: 0,
            roughnessFactor: 0.5,
          },
          alphaMode: 'MASK',
          alphaCutoff: 0.5,
          doubleSided: true,
        },
      },
    ],
  ];
  const children: number[] = [];
  // Top row first in the list, but y = 2 … 0 bottom-up; x = −2 … 2.
  rows.forEach((row, r) => {
    const y = 2 - r;
    row.forEach((s, c) => {
      const m = glb.material(s.material);
      const mesh = glb.mesh(s.name, geo, m);
      children.push(glb.node({ name: `S${y}${c}`, mesh, translation: [c - 2, y, 0] }));
    });
  });
  const root = glb.node({ name: 'Spheres', children });
  glb.json.scenes.push({ name: 'Scene', nodes: [root] });
  return { bytes: glb.build(), triangles: glb.triangles };
}

function shapes(): { bytes: Uint8Array; triangles: number } {
  const glb = new Glb();
  const mat = (m: Json): number => glb.material(m);
  const floor = mat(pbr('Floor', [0.8, 0.8, 0.8, 1], 0, 0.8));
  const red = mat(pbr('Red', [0.8, 0.06, 0.05, 1], 0, 0.45));
  const white = mat(pbr('White', [0.9, 0.9, 0.9, 1], 0, 0.3));
  const metal = mat(pbr('Metal', [0.95, 0.93, 0.88, 1], 1, 0.25));
  const blue = mat(pbr('Blue', [0.05, 0.2, 0.8, 1], 0, 0.6));
  const children = [
    glb.node({
      name: 'Ground',
      mesh: glb.mesh('Ground', glb.geometry(box(6, 0.1, 6)), floor),
      translation: [0, -0.05, 0],
    }),
    glb.node({
      name: 'Cube',
      mesh: glb.mesh('Cube', glb.geometry(box(1, 1, 1)), red),
      translation: [-1.3, 0.5, 0.4],
      rotation: [0, 0.2588190451, 0, 0.9659258263],
    }),
    glb.node({
      name: 'Sphere',
      mesh: glb.mesh('Sphere', glb.geometry(sphere(0.55, 48, 24)), white),
      translation: [0.2, 0.55, 0.9],
    }),
    glb.node({
      name: 'Torus',
      mesh: glb.mesh('Torus', glb.geometry(torus(0.45, 0.15, 48, 16)), metal),
      translation: [1.4, 0.15, -0.2],
    }),
    glb.node({
      name: 'Pillar',
      mesh: glb.mesh('Pillar', glb.geometry(cylinder(0.3, 1.6, 40)), blue),
      translation: [-0.1, 0.8, -1.4],
    }),
  ];
  const root = glb.node({ name: 'Shapes', children });
  glb.json.scenes.push({ name: 'Scene', nodes: [root] });
  return { bytes: glb.build(), triangles: glb.triangles };
}

mkdirSync(OUT, { recursive: true });
for (const [name, model] of [
  ['spheres.glb', spheres()],
  ['shapes.glb', shapes()],
] as const) {
  writeFileSync(join(OUT, name), model.bytes);
  console.log(`${name}: ${model.bytes.byteLength} bytes, ${model.triangles} triangles`);
}
