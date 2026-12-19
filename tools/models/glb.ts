/** A small writer for glTF 2.0 binary files: parts with materials, vertex colors, PNG textures. */
import { deflateSync } from 'node:zlib';

import type { Part, Vec3 } from './mesh.ts';

export interface Material {
  /** Linear color, 0–1. */
  color: readonly [number, number, number, number?];
  metallic?: number;
  roughness?: number;
  emissive?: Vec3;
  /** Above 1 with KHR_materials_emissive_strength. */
  strength?: number;
  clearcoat?: number;
  unlit?: boolean;
  blend?: boolean;
  doubleSided?: boolean;
  /** PNG bytes. */
  texture?: Uint8Array;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** An RGBA picture from a function of u, v (0–1, v down) to channels 0–1. */
export function png(
  width: number,
  height: number,
  color: (u: number, v: number) => readonly [number, number, number, number],
): Uint8Array {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const c = color((x + 0.5) / width, (y + 0.5) / height);
      for (let k = 0; k < 4; k++)
        raw[y * (1 + width * 4) + 1 + x * 4 + k] = Math.round(
          Math.min(1, Math.max(0, c[k]!)) * 255,
        );
    }
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

type Json = Record<string, unknown>;

export class Glb {
  private readonly chunks: Buffer[] = [];
  private size = 0;
  private readonly json = {
    accessors: [] as Json[],
    bufferViews: [] as Json[],
    images: [] as Json[],
    materials: [] as Json[],
    meshes: [] as Json[],
    nodes: [] as Json[],
    textures: [] as Json[],
  };
  private readonly extensions = new Set<string>();
  private readonly index = new Map<string, number>();
  private readonly sizes: { middle: Vec3; reach: number; triangles: number }[] = [];
  triangles = 0;

  private readonly materials: Readonly<Record<string, Material>>;
  private readonly generator: string;

  constructor(materials: Readonly<Record<string, Material>>, generator = 'HmiCraft models (CC0)') {
    this.materials = materials;
    this.generator = generator;
  }

  private view(data: Uint8Array, target?: number, stride?: number): number {
    while (this.size % 4 !== 0) {
      this.chunks.push(Buffer.alloc(1));
      this.size++;
    }
    const i = this.json.bufferViews.push({
      buffer: 0,
      byteOffset: this.size,
      byteLength: data.byteLength,
      ...(stride !== undefined ? { byteStride: stride } : {}),
      ...(target !== undefined ? { target } : {}),
    });
    this.chunks.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength));
    this.size += data.byteLength;
    return i - 1;
  }

  private accessor(
    data: Float32Array | Int16Array | Int8Array | Uint16Array | Uint32Array | Uint8Array,
    type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4',
    options: Json = {},
    stride?: number,
  ): number {
    const items = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[type];
    const component =
      data instanceof Float32Array
        ? 5126
        : data instanceof Uint16Array
          ? 5123
          : data instanceof Uint32Array
            ? 5125
            : data instanceof Int16Array
              ? 5122
              : data instanceof Int8Array
                ? 5120
                : 5121;
    return (
      this.json.accessors.push({
        bufferView: this.view(
          new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
          type === 'SCALAR' ? 34963 : 34962,
          stride,
        ),
        componentType: component,
        count: stride !== undefined ? data.byteLength / stride : data.length / items,
        type,
        ...options,
      }) - 1
    );
  }

  private material(name: string): number {
    const known = this.index.get(name);
    if (known !== undefined) return known;
    const m = this.materials[name];
    if (m === undefined) throw new Error(`No material "${name}"`);
    const extensions: Json = {};
    const use = (key: string, value: Json): void => {
      extensions[key] = value;
      this.extensions.add(key);
    };
    if (m.unlit === true) use('KHR_materials_unlit', {});
    if (m.clearcoat !== undefined)
      use('KHR_materials_clearcoat', {
        clearcoatFactor: m.clearcoat,
        clearcoatRoughnessFactor: 0.04,
      });
    if (m.strength !== undefined && m.strength !== 1)
      use('KHR_materials_emissive_strength', { emissiveStrength: m.strength });
    let texture: Json | undefined;
    if (m.texture !== undefined) {
      const source =
        this.json.images.push({ mimeType: 'image/png', bufferView: this.view(m.texture) }) - 1;
      texture = { index: this.json.textures.push({ source, sampler: 0 }) - 1 };
    }
    const i =
      this.json.materials.push({
        name,
        pbrMetallicRoughness: {
          baseColorFactor: [m.color[0], m.color[1], m.color[2], m.color[3] ?? 1],
          metallicFactor: m.metallic ?? 0,
          roughnessFactor: m.roughness ?? 0.5,
          ...(texture !== undefined ? { baseColorTexture: texture } : {}),
        },
        ...(m.emissive !== undefined ? { emissiveFactor: m.emissive } : {}),
        ...(m.blend === true ? { alphaMode: 'BLEND' } : {}),
        ...(m.doubleSided === true ? { doubleSided: true } : {}),
        ...(Object.keys(extensions).length > 0 ? { extensions } : {}),
      }) - 1;
    this.index.set(name, i);
    return i;
  }

  /** Adds a named part; `at` moves its origin there (the points are given relative to it). */
  node(name: string, parts: readonly Part[], at?: Vec3): void {
    this.place(name, this.mesh(name, parts), at);
  }

  /**
   * Adds a see-through layer that lies on the ground. `order`: where it is drawn among the
   * see-through parts of a scene, lower ones first (`extras.drawOrder`, 02 § 2.14.2); the distance
   * from the camera says nothing about layers that lie in one plane.
   */
  layer(name: string, parts: readonly Part[], order: number): void {
    this.place(name, this.mesh(name, parts), undefined, order);
  }

  /** Shows a mesh under a name of its own; several nodes may show the same one. */
  place(name: string, mesh: number, at?: Vec3, drawOrder?: number): void {
    const { middle, reach, triangles } = this.sizes[mesh]!;
    this.triangles += triangles;
    this.json.nodes.push({
      name,
      mesh,
      // Quantized positions run from -1 to 1 around the middle of the mesh.
      translation: middle.map((c, k) => c + (at?.[k] ?? 0)),
      scale: [reach, reach, reach],
      ...(drawOrder === undefined ? {} : { extras: { drawOrder } }),
    });
  }

  mesh(name: string, parts: readonly Part[]): number {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const p of parts)
      p.positions.forEach((v, i) => {
        box[i % 3] = Math.min(box[i % 3]!, v);
        box[(i % 3) + 3] = Math.max(box[(i % 3) + 3]!, v);
      });
    const middle = [0, 1, 2].map((k) => (box[k]! + box[k + 3]!) / 2);
    // One scale for all directions, so that normals need no correction.
    const reach = Math.max(1e-6, ...[0, 1, 2].map((k) => (box[k + 3]! - box[k]!) / 2));
    let triangles = 0;
    const primitives = parts
      .filter((p) => p.indices.length > 0)
      .map((p) => {
        const count = p.positions.length / 3;
        triangles += p.indices.length / 3;
        // 16-bit positions and 8-bit normals (KHR_mesh_quantization), each padded to 4 bytes.
        const positions = new Int16Array(count * 4);
        const normals = new Int8Array(count * 4);
        const min = [32767, 32767, 32767];
        const max = [-32767, -32767, -32767];
        for (let i = 0; i < count; i++)
          for (let k = 0; k < 3; k++) {
            const v = Math.round(((p.positions[i * 3 + k]! - middle[k]!) / reach) * 32767);
            positions[i * 4 + k] = v;
            min[k] = Math.min(min[k]!, v);
            max[k] = Math.max(max[k]!, v);
            normals[i * 4 + k] = Math.round(p.normals[i * 3 + k]! * 127);
          }
        this.extensions.add('KHR_mesh_quantization');
        const attributes: Json = {
          POSITION: this.accessor(positions, 'VEC3', { normalized: true, min, max }, 8),
          NORMAL: this.accessor(normals, 'VEC3', { normalized: true }, 4),
        };
        if (p.uvs !== undefined)
          attributes['TEXCOORD_0'] = this.accessor(new Float32Array(p.uvs), 'VEC2');
        if (p.colors !== undefined)
          attributes['COLOR_0'] = this.accessor(
            Uint8Array.from({ length: count * 4 }, (_, i) =>
              i % 4 === 3 ? 255 : Math.round(p.colors![Math.floor(i / 4) * 3 + (i % 4)]! * 255),
            ),
            'VEC4',
            { normalized: true },
          );
        return {
          attributes,
          indices: this.accessor(
            count < 65536 ? new Uint16Array(p.indices) : new Uint32Array(p.indices),
            'SCALAR',
          ),
          material: this.material(p.material),
        };
      });
    this.sizes.push({ middle: middle as unknown as Vec3, reach, triangles });
    return this.json.meshes.push({ name, primitives }) - 1;
  }

  bytes(): Uint8Array {
    while (this.size % 4 !== 0) {
      this.chunks.push(Buffer.alloc(1));
      this.size++;
    }
    const { images, textures, ...rest } = this.json;
    const json = {
      asset: { version: '2.0', generator: this.generator },
      scene: 0,
      scenes: [{ nodes: this.json.nodes.map((_, i) => i) }],
      ...rest,
      ...(images.length > 0
        ? {
            images,
            textures,
            samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
          }
        : {}),
      extensionsUsed: [...this.extensions],
      extensionsRequired: ['KHR_mesh_quantization'],
      buffers: [{ byteLength: this.size }],
    };
    let text = Buffer.from(JSON.stringify(json));
    text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
    const head = Buffer.alloc(20);
    head.write('glTF', 0);
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(12 + 8 + text.length + 8 + this.size, 8);
    head.writeUInt32LE(text.length, 12);
    head.write('JSON', 16);
    const bin = Buffer.alloc(8);
    bin.writeUInt32LE(this.size, 0);
    bin.write('BIN\0', 4);
    return Buffer.concat([head, text, bin, ...this.chunks]);
  }
}
