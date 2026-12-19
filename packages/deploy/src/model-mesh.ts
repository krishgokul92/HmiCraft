/**
 * Vertices and triangles of a glTF file, ready for the graphics chip (12.10): one block of bytes
 * per set of vertices, only with what the material of the part uses, and always with indices.
 */
import { MAX_SECTION_BYTES, ModelError } from './model-error';
import {
  array,
  BYTE,
  extension,
  finite,
  FLOAT,
  makeNumbers,
  normalizedScale,
  object,
  SHORT,
  typeBytes,
  UNSIGNED_BYTE,
  UNSIGNED_SHORT,
  type Gltf,
  type Json,
  type NumberList,
} from './model-gltf';
import type { Material } from './model-material';

/** A mesh that a host has unpacked (`KHR_draco_mesh_compression`). */
export interface DecodedMesh {
  /** Three per triangle. */
  indices: ArrayLike<number>;
  /**
   * The numbers of each attribute that was asked for, by the same name, vertex after vertex.
   * Whole numbers stay whole, also those of a normalized type.
   */
  attributes: Readonly<Record<string, ArrayLike<number>>>;
}

/** Unpacks a Draco mesh. `attributes`: the Draco number of each attribute by its glTF name. */
export type DracoDecoder = (
  bytes: Uint8Array,
  attributes: Readonly<Record<string, number>>,
) => Promise<DecodedMesh>;

/** What a vertex can have, in the order of the package. */
export const ATTRIBUTES = [
  'POSITION',
  'NORMAL',
  'TANGENT',
  'TEXCOORD_0',
  'TEXCOORD_1',
  'COLOR_0',
  'JOINTS_0',
  'WEIGHTS_0',
] as const;
export type AttributeName = (typeof ATTRIBUTES)[number];

/** Numbers per vertex and number types that glTF and `KHR_mesh_quantization` allow. */
const ALLOWED: Readonly<Record<AttributeName, { sizes: number[]; types: number[] }>> = {
  POSITION: { sizes: [3], types: [FLOAT, BYTE, UNSIGNED_BYTE, SHORT, UNSIGNED_SHORT] },
  NORMAL: { sizes: [3], types: [FLOAT, BYTE, SHORT] },
  TANGENT: { sizes: [4], types: [FLOAT, BYTE, SHORT] },
  TEXCOORD_0: { sizes: [2], types: [FLOAT, BYTE, UNSIGNED_BYTE, SHORT, UNSIGNED_SHORT] },
  TEXCOORD_1: { sizes: [2], types: [FLOAT, BYTE, UNSIGNED_BYTE, SHORT, UNSIGNED_SHORT] },
  COLOR_0: { sizes: [3, 4], types: [FLOAT, UNSIGNED_BYTE, UNSIGNED_SHORT] },
  JOINTS_0: { sizes: [4], types: [UNSIGNED_BYTE, UNSIGNED_SHORT] },
  WEIGHTS_0: { sizes: [4], types: [FLOAT, UNSIGNED_BYTE, UNSIGNED_SHORT] },
};

const TRIANGLES = 4;
const TRIANGLE_STRIP = 5;
const TRIANGLE_FAN = 6;

/** Where an attribute lies in the bytes of a vertex. */
export interface AttributePlace {
  type: number;
  normalized: boolean;
  size: number;
  offset: number;
}

export interface Box {
  min: number[];
  max: number[];
}

export interface VertexSet {
  places: Map<AttributeName, AttributePlace>;
  stride: number;
  count: number;
  bytes: Uint8Array;
  /** The largest joint number and one more, 0 without joints. */
  joints: number;
  box: Box;
}

/** A part of a mesh: triangles with one material. The sets are numbers in the lists below. */
export interface Part {
  vertices: number;
  indices: number;
  /** A glTF material, or null for the default one. */
  material: number | null;
  triangles: number;
}

type Streams = Map<AttributeName, NumberList>;

/** Number `k` of vertex `i`, as a shader sees it. */
function value(list: NumberList, i: number, k: number): number {
  const v = list.data[i * list.size + k] as number;
  return list.normalized ? Math.max(-1, v * normalizedScale(list.type)) : v;
}

function floats(list: NumberList): NumberList {
  const data = makeNumbers(FLOAT, list.count * list.size);
  for (let i = 0; i < list.count; i++) {
    for (let k = 0; k < list.size; k++) data[i * list.size + k] = value(list, i, k);
  }
  return { ...list, data, type: FLOAT, normalized: false };
}

/** Lays the attributes of a vertex side by side, each at a multiple of 4 bytes. */
function interleave(streams: Streams, count: number): Omit<VertexSet, 'joints' | 'box'> {
  const places: VertexSet['places'] = new Map();
  let stride = 0;
  for (const name of ATTRIBUTES) {
    const s = streams.get(name);
    if (s === undefined) continue;
    places.set(name, { type: s.type, normalized: s.normalized, size: s.size, offset: stride });
    stride += Math.ceil((s.size * typeBytes(s.type)) / 4) * 4;
  }
  const bytes = new Uint8Array(count * stride);
  for (const [name, { offset }] of places) {
    const { data, size, type } = streams.get(name) as NumberList;
    const source = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const length = size * typeBytes(type);
    for (let i = 0; i < count; i++) {
      const to = i * stride + offset;
      for (let k = 0; k < length; k++) bytes[to + k] = source[i * length + k] as number;
    }
  }
  return { places, stride, count, bytes };
}

/** Keeps one of each group of equal vertices. `indices`: the remaining vertex for each one. */
function weld(set: Omit<VertexSet, 'joints' | 'box'>): {
  set: Omit<VertexSet, 'joints' | 'box'>;
  indices: Uint32Array;
} {
  const { bytes, count } = set;
  const words = set.stride / 4;
  const data = new Uint32Array(bytes.buffer, 0, count * words);
  const indices = new Uint32Array(count);
  let slots = 16;
  while (slots < count * 2) slots *= 2;
  // Kept vertices by the hash of their bytes; 0 is an empty place.
  const table = new Uint32Array(slots);
  let kept = 0;
  for (let i = 0; i < count; i++) {
    let hash = 0x811c9dc5;
    for (let k = 0; k < words; k++) {
      hash = Math.imul(hash ^ (data[i * words + k] as number), 0x01000193);
      hash ^= hash >>> 15;
    }
    let slot = hash & (slots - 1);
    let found = -1;
    for (let entry = table[slot] as number; entry !== 0; entry = table[slot] as number) {
      let same = true;
      for (let k = 0; k < words && same; k++) {
        same = data[(entry - 1) * words + k] === data[i * words + k];
      }
      if (same) {
        found = entry - 1;
        break;
      }
      slot = (slot + 1) & (slots - 1);
    }
    if (found < 0) {
      found = kept++;
      table[slot] = kept;
      data.copyWithin(found * words, i * words, (i + 1) * words);
    }
    indices[i] = found;
  }
  return { set: { ...set, count: kept, bytes: bytes.slice(0, kept * set.stride) }, indices };
}

/** Three vertices per triangle instead of a strip or fan. An incomplete triangle is left out. */
function asTriangles(list: Uint32Array, mode: number): Uint32Array {
  if (mode === TRIANGLES) return list.subarray(0, list.length - (list.length % 3));
  const out = new Uint32Array(Math.max(0, list.length - 2) * 3);
  for (let t = 0; t * 3 < out.length; t++) {
    // Every second triangle of a strip turns the other way round.
    const corners =
      mode === TRIANGLE_FAN
        ? [0, t + 1, t + 2]
        : t % 2 === 0
          ? [t, t + 1, t + 2]
          : [t + 2, t + 1, t];
    corners.forEach((c, k) => (out[t * 3 + k] = list[c] as number));
  }
  return out;
}

/**
 * Gives every triangle vertices of its own with the direction it faces. That is how three.js
 * shows a mesh without normals, and what glTF asks for.
 */
function withFlatNormals(streams: Streams, triangles: Uint32Array): Streams {
  const position = streams.get('POSITION') as NumberList;
  const normals = makeNumbers(FLOAT, triangles.length * 3);
  const corner = (i: number): number[] => {
    const v = triangles[i] as number;
    return [value(position, v, 0), value(position, v, 1), value(position, v, 2)];
  };
  for (let t = 0; t < triangles.length; t += 3) {
    const [ax, ay, az] = corner(t) as [number, number, number];
    const [bx, by, bz] = corner(t + 1) as [number, number, number];
    const [cx, cy, cz] = corner(t + 2) as [number, number, number];
    const [ux, uy, uz] = [bx - ax, by - ay, bz - az];
    const [vx, vy, vz] = [cx - ax, cy - ay, cz - az];
    let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const [x, y, z] = n as [number, number, number];
    const length = Math.sqrt(x * x + y * y + z * z);
    // A triangle without area is not visible; any direction will do.
    n = length > 0 && length < Infinity ? n.map((c) => c / length) : [0, 0, 1];
    for (let k = 0; k < 9; k++) normals[t * 3 + k] = n[k % 3] as number;
  }
  const out: Streams = new Map();
  for (const [name, s] of streams) {
    const data = makeNumbers(s.type, triangles.length * s.size);
    for (let i = 0; i < triangles.length; i++) {
      const from = (triangles[i] as number) * s.size;
      for (let k = 0; k < s.size; k++) data[i * s.size + k] = s.data[from + k] as number;
    }
    out.set(name, { ...s, data, count: triangles.length });
  }
  const count = triangles.length;
  return out.set('NORMAL', { data: normals, type: FLOAT, size: 3, count, normalized: false });
}

/** Weights that add up to 1, as three.js makes them, and joint 0 where a weight is 0. */
function cleanSkin(joints: NumberList, weights: NumberList): [NumberList, NumberList] {
  const j = joints.data.slice();
  const w = makeNumbers(weights.type, weights.count * 4);
  const most = weights.type === FLOAT ? 1 : weights.type === UNSIGNED_BYTE ? 255 : 65535;
  for (let i = 0; i < weights.count; i++) {
    const own = [0, 1, 2, 3].map((k) => (weights.data[i * 4 + k] as number) / most);
    const sum = own.reduce((s, v) => s + Math.abs(v), 0);
    const scale = 1 / sum;
    for (let k = 0; k < 4; k++) {
      const v = scale === Infinity ? (k === 0 ? 1 : 0) : (own[k] as number) * scale;
      w[i * 4 + k] = most === 1 ? v : Math.round(v * most);
      if (w[i * 4 + k] === 0) j[i * 4 + k] = 0;
    }
  }
  return [
    { ...joints, data: j },
    { ...weights, data: w },
  ];
}

function boxOf(position: NumberList): Box {
  const box: Box = { min: [], max: [] };
  for (let k = 0; k < 3; k++) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < position.count; i++) {
      const v = value(position, i, k);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    box.min.push(min);
    box.max.push(max);
  }
  return box;
}

/** Collects the vertices and indices of the parts of a model. Equal ones are stored once. */
export class MeshReader {
  readonly vertexSets: VertexSet[] = [];
  readonly indexSets: { values: Uint32Array; largest: number }[] = [];
  private readonly known = new Map<string, { vertices: number; own: number | null }>();
  private readonly knownIndices = new Map<string, number>();
  /** Bytes of all vertices. */
  private size = 0;

  constructor(
    private readonly gltf: Gltf,
    private readonly decodeDraco: DracoDecoder | undefined,
    private readonly note: (feature: string, where: string) => void,
  ) {}

  /**
   * The parts of a mesh. `skinned`: a node bends it with joints. `weights`: how far each shape key
   * is applied; that is built in, because a shape key cannot change while the model is shown.
   */
  async parts(
    mesh: number,
    skinned: boolean,
    weights: readonly number[],
    materials: readonly Material[],
    fallback: Material,
  ): Promise<Part[]> {
    const json = this.gltf.item('meshes', mesh, 'A node');
    const name = json['name'];
    const where = `mesh ${typeof name === 'string' ? `"${name}"` : mesh}`;
    const out: Part[] = [];
    for (const item of array(json['primitives'])) {
      const primitive = object(item);
      const mode = finite(primitive['mode'], TRIANGLES);
      if (mode !== TRIANGLES && mode !== TRIANGLE_STRIP && mode !== TRIANGLE_FAN) {
        this.note(mode === 0 ? 'points' : 'lines', where);
        continue;
      }
      for (const e of Object.keys(object(primitive['extensions']))) {
        if (e !== 'KHR_draco_mesh_compression') this.note(e, where);
      }
      const index = primitive['material'];
      const material = index === undefined ? fallback : materials[index as number];
      if (material === undefined) {
        throw new ModelError(`${where} refers to a material that does not exist`);
      }
      const part = await this.part(primitive, mode, skinned, weights, material, where);
      if (part === null) continue;
      out.push({ ...part, material: index === undefined ? null : (index as number) });
    }
    return out;
  }

  /** The attributes that a part needs for its material. */
  private wanted(attributes: Json, skinned: boolean, material: Material): AttributeName[] {
    const { textures, unlit } = material;
    const has = (name: string): boolean => attributes[name] !== undefined;
    const lit = !unlit && has('NORMAL');
    return ATTRIBUTES.filter((name) => {
      if (!has(name)) return false;
      switch (name) {
        case 'NORMAL':
          return lit;
        case 'TANGENT':
          return lit && (textures.normal !== undefined || textures.clearcoatNormal !== undefined);
        case 'TEXCOORD_0':
          // Also without a texture: `material.<name>.baseColorMap` can set one (02 § 2.14.2).
          return !unlit || Object.keys(textures).length > 0;
        case 'TEXCOORD_1':
          return Object.values(textures).some((t) => t.coordinates === 1);
        case 'JOINTS_0':
        case 'WEIGHTS_0':
          return skinned && has('JOINTS_0') && has('WEIGHTS_0');
        default:
          return true;
      }
    });
  }

  private async part(
    primitive: Json,
    mode: number,
    skinned: boolean,
    weights: readonly number[],
    material: Material,
    where: string,
  ): Promise<Omit<Part, 'material'> | null> {
    const attributes = object(primitive['attributes']);
    if (attributes['POSITION'] === undefined) return null;
    const corners = this.gltf.describe(primitive['indices'] ?? attributes['POSITION'], where).count;
    if (corners < 3) return null;
    if (skinned && attributes['JOINTS_1'] !== undefined) {
      this.note('more than 4 joints per vertex', where);
    }
    const names = this.wanted(attributes, skinned, material);
    const flat = !material.unlit && !names.includes('NORMAL');
    const packed = this.packed(primitive);
    const targets = array(primitive['targets']).map(object);
    const bent = targets.some((_, i) => (weights[i] ?? 0) !== 0);

    // Parts with the same key have the same vertices, and the same indices where the vertices
    // were put together for them.
    const own = packed !== null || flat || primitive['indices'] === undefined;
    const source = packed === null ? '' : `draco ${String(packed['bufferView'])}`;
    const indexKey = `${String(primitive['indices'])} ${mode} ${source}`;
    const key = [
      ...names.map((n) => `${n} ${String(attributes[n])}`),
      flat ? 'flat' : '',
      bent ? JSON.stringify([targets, weights]) : '',
      own ? indexKey : '',
    ].join(',');

    let known = this.known.get(key);
    if (known === undefined) {
      known = await this.read(
        primitive,
        names,
        mode,
        flat,
        bent ? { targets, weights } : null,
        where,
      );
      this.known.set(key, known);
    }
    const { count } = this.vertexSets[known.vertices] as VertexSet;
    let indices = known.own ?? this.knownIndices.get(indexKey);
    if (indices === undefined) {
      const list = this.gltf.accessor(primitive['indices'], where);
      if (list.size !== 1 || list.type === FLOAT || list.type === BYTE || list.type === SHORT) {
        throw new ModelError(`${where} has indices of a wrong type`);
      }
      indices = this.addIndices(asTriangles(Uint32Array.from(list.data), mode));
      this.knownIndices.set(indexKey, indices);
    }
    const { values, largest } = this.indexSets[indices] as { values: Uint32Array; largest: number };
    if (largest >= count) throw new ModelError(`${where} has an index without a vertex`);
    return { vertices: known.vertices, indices, triangles: values.length / 3 };
  }

  private addIndices(values: Uint32Array): number {
    let largest = 0;
    for (const v of values) if (v > largest) largest = v;
    return this.indexSets.push({ values, largest }) - 1;
  }

  /** The Draco data of a part, or null if its numbers are in the file as they are. */
  private packed(primitive: Json): Json | null {
    const draco = extension(primitive, 'KHR_draco_mesh_compression');
    if (draco === null || this.decodeDraco !== undefined) return draco;
    const plain = this.gltf.hasData(object(primitive['attributes'])['POSITION']);
    if (plain && !this.gltf.requires('KHR_draco_mesh_compression')) return null;
    throw new ModelError('it needs KHR_draco_mesh_compression, and no decoder for it is given');
  }

  /** Reads the vertices of a part; `own` are its indices when they belong to these vertices. */
  private async read(
    primitive: Json,
    names: readonly AttributeName[],
    mode: number,
    flat: boolean,
    shape: { targets: readonly Json[]; weights: readonly number[] } | null,
    where: string,
  ): Promise<{ vertices: number; own: number | null }> {
    const attributes = object(primitive['attributes']);
    const packed = this.packed(primitive);
    const unpacked = packed === null ? null : await this.decode(packed, attributes, where);
    let streams: Streams = new Map();
    for (const name of names) {
      const list = unpacked?.streams.get(name) ?? this.gltf.accessor(attributes[name], where);
      const { sizes, types } = ALLOWED[name];
      if (!sizes.includes(list.size) || !types.includes(list.type)) {
        throw new ModelError(`${where} has ${name} numbers of a wrong type`);
      }
      // Colors and weights are always 0 to 1, also when a file does not say so.
      const part = (name === 'COLOR_0' || name === 'WEIGHTS_0') && list.type !== FLOAT;
      streams.set(name, this.clean(part ? { ...list, normalized: true } : list, where));
    }
    let count = (streams.get('POSITION') as NumberList).count;
    for (const [name, list] of streams) {
      if (list.count < count) throw new ModelError(`${where} has too few ${name} numbers`);
    }
    if (shape !== null) this.applyShape(streams, shape.targets, shape.weights, where);
    const box = boxOf(streams.get('POSITION') as NumberList);
    const joints = streams.get('JOINTS_0');
    const weights = streams.get('WEIGHTS_0');
    let jointCount = 0;
    if (joints !== undefined && weights !== undefined) {
      const [j, w] = cleanSkin(joints, weights);
      streams.set('JOINTS_0', j).set('WEIGHTS_0', w);
      for (const v of j.data) jointCount = Math.max(jointCount, v + 1);
    }

    let triangles = unpacked?.indices ?? null;
    if (triangles === null && (flat || primitive['indices'] === undefined)) {
      const list =
        primitive['indices'] === undefined
          ? Uint32Array.from({ length: count }, (_, i) => i)
          : Uint32Array.from(this.gltf.accessor(primitive['indices'], where).data);
      triangles = asTriangles(list, mode);
    }
    if (triangles?.some((v) => v >= count)) {
      throw new ModelError(`${where} has an index without a vertex`);
    }
    if (flat && triangles !== null) {
      streams = withFlatNormals(streams, triangles);
      count = triangles.length;
      triangles = triangles.map((_, i) => i);
    }
    let set = interleave(streams, count);
    if (triangles !== null && (flat || unpacked === null)) {
      // Nothing said which vertices are the same.
      const welded = weld(set);
      set = welded.set;
      triangles = triangles.map((v) => welded.indices[v] as number);
    }
    this.size += set.bytes.length;
    if (this.size > MAX_SECTION_BYTES) throw new ModelError('it is too large');
    const vertices = this.vertexSets.push({ ...set, joints: jointCount, box }) - 1;
    return { vertices, own: triangles === null ? null : this.addIndices(triangles) };
  }

  /** Numbers that are none, or too large, become 0. */
  private clean(list: NumberList, where: string): NumberList {
    if (list.type !== FLOAT || list.data.every((v: number) => Number.isFinite(v))) return list;
    this.note('numbers that are not finite', where);
    return { ...list, data: Float32Array.from(list.data, (v) => (Number.isFinite(v) ? v : 0)) };
  }

  /** Adds the differences of shape keys to the positions and normals. */
  private applyShape(
    streams: Streams,
    targets: readonly Json[],
    weights: readonly number[],
    where: string,
  ): void {
    for (const name of ['POSITION', 'NORMAL'] as const) {
      const base = streams.get(name);
      if (base === undefined) continue;
      const sum = Float64Array.from(floats(base).data);
      targets.forEach((target, t) => {
        const weight = weights[t] ?? 0;
        if (weight === 0 || target[name] === undefined) return;
        const delta = this.clean(this.gltf.accessor(target[name], where), where);
        if (delta.size !== 3 || delta.count < base.count) {
          throw new ModelError(`${where} has a damaged shape key`);
        }
        for (let i = 0; i < base.count; i++) {
          for (let k = 0; k < 3; k++) {
            sum[i * 3 + k] = (sum[i * 3 + k] as number) + weight * value(delta, i, k);
          }
        }
      });
      const data = Float32Array.from(sum, (v) => Math.min(3e38, Math.max(-3e38, v)));
      streams.set(name, { data, type: FLOAT, size: 3, count: base.count, normalized: false });
    }
  }

  /** The vertices and triangles of Draco data, with the number types of the accessors. */
  private async decode(
    packed: Json,
    attributes: Json,
    where: string,
  ): Promise<{ streams: Streams; indices: Uint32Array }> {
    const numbers: Record<string, number> = {};
    for (const [name, number] of Object.entries(object(packed['attributes']))) {
      if (typeof number === 'number' && attributes[name] !== undefined) numbers[name] = number;
    }
    const bytes = this.gltf.bufferView(packed['bufferView'], where);
    const mesh = await (this.decodeDraco as DracoDecoder)(bytes, numbers);
    const streams: Streams = new Map();
    for (const name of ATTRIBUTES) {
      const values = mesh.attributes[name];
      if (numbers[name] === undefined || values === undefined) continue;
      const { type, size, normalized } = this.gltf.describe(attributes[name], where);
      const data = makeNumbers(type, values.length);
      data.set(values);
      streams.set(name, { data, type, size, count: Math.floor(values.length / size), normalized });
    }
    const indices = asTriangles(Uint32Array.from(mesh.indices), TRIANGLES);
    if (indices.length === 0) throw new ModelError(`${where} has empty Draco data`);
    return { streams, indices };
  }
}
