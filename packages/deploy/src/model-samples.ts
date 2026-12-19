/**
 * Small glTF files made by hand, one per feature: for the unit tests of `model.ts`, and for the
 * comparison with three.js (`native/tools/model-compare.mts`). Not part of the deploy tool.
 */
import {
  BYTE,
  FLOAT,
  SHORT,
  UNSIGNED_BYTE,
  UNSIGNED_INT,
  UNSIGNED_SHORT,
  type Numbers,
} from './model-gltf';

type Fields = Record<string, unknown>;

function typeOf(data: Numbers): number {
  if (data instanceof Int8Array) return BYTE;
  if (data instanceof Uint8Array) return UNSIGNED_BYTE;
  if (data instanceof Int16Array) return SHORT;
  if (data instanceof Uint16Array) return UNSIGNED_SHORT;
  if (data instanceof Uint32Array) return UNSIGNED_INT;
  return FLOAT;
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

/** Text as JSON that has only ASCII characters. */
function asciiJson(value: unknown): Uint8Array {
  const text = JSON.stringify(value);
  return ascii(
    text.replace(/[^\0-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`),
  );
}

/** Puts a `.glb` together. */
export class GlbBuilder {
  readonly json: Record<string, Fields[]> & { [key: string]: unknown } = {} as never;
  private readonly chunks: Uint8Array[] = [];
  private size = 0;

  constructor() {
    Object.assign(this.json, { asset: { version: '2.0' }, scene: 0 });
  }

  /** Adds an item to a list of the file and returns its number. */
  add(list: string, item: Fields): number {
    const items = (this.json[list] ??= []) as Fields[];
    return items.push(item) - 1;
  }

  use(...extensions: string[]): void {
    const known = ((this.json as Fields)['extensionsUsed'] ??= []) as string[];
    for (const e of extensions) if (!known.includes(e)) known.push(e);
  }

  bytes(data: ArrayBufferView): { buffer: number; byteOffset: number; byteLength: number } {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const byteOffset = this.size;
    const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    padded.set(bytes);
    this.chunks.push(padded);
    this.size += padded.length;
    return { buffer: 0, byteOffset, byteLength: bytes.length };
  }

  view(data: ArrayBufferView, more: Fields = {}): number {
    return this.add('bufferViews', { ...this.bytes(data), ...more });
  }

  accessor(data: Numbers, size: number, more: Fields = {}): number {
    const type = size === 16 ? 'MAT4' : ['', 'SCALAR', 'VEC2', 'VEC3', 'VEC4'][size];
    const item: Fields = {
      componentType: typeOf(data),
      type,
      count: data.length / size,
      ...('bufferView' in more ? {} : { bufferView: this.view(data) }),
      ...more,
    };
    if (size === 3) {
      const column = (k: number): number[] => [...data].filter((_, i) => i % 3 === k);
      item['min'] = [0, 1, 2].map((k) => column(k).reduce((a, b) => Math.min(a, b)));
      item['max'] = [0, 1, 2].map((k) => column(k).reduce((a, b) => Math.max(a, b)));
    }
    return this.add('accessors', item);
  }

  mesh(primitives: Fields[], more: Fields = {}): number {
    return this.add('meshes', { primitives, ...more });
  }

  node(item: Fields): number {
    return this.add('nodes', item);
  }

  /** A scene with these nodes, or with all that are nobody's child. */
  scene(nodes?: number[]): number {
    const all = this.json['nodes'] ?? [];
    const children = new Set(all.flatMap((n) => (n['children'] as number[] | undefined) ?? []));
    const roots = all.map((_, i) => i).filter((i) => !children.has(i));
    return this.add('scenes', { nodes: nodes ?? roots });
  }

  build(): Uint8Array {
    if (this.size > 0) this.json['buffers'] = [{ byteLength: this.size }];
    const json = asciiJson(this.json);
    const jsonSize = Math.ceil(json.length / 4) * 4;
    const total = 12 + 8 + jsonSize + (this.size > 0 ? 8 + this.size : 0);
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    [0x46546c67, 2, total, jsonSize, 0x4e4f534a].forEach((v, i) => view.setUint32(i * 4, v, true));
    out.fill(0x20, 20, 20 + jsonSize);
    out.set(json, 20);
    if (this.size > 0) {
      view.setUint32(20 + jsonSize, this.size, true);
      view.setUint32(24 + jsonSize, 0x004e4942, true);
      let at = 28 + jsonSize;
      for (const c of this.chunks) {
        out.set(c, at);
        at += c.length;
      }
    }
    return out;
  }
}

export interface Shape {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint16Array;
}

/** A wavy sheet of `n` × `n` squares. */
export function sheet(n: number, size = 1): Shape {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let y = 0; y <= n; y++) {
    for (let x = 0; x <= n; x++) {
      const [u, v] = [x / n, y / n];
      const bend = (u - 0.5) * (v - 0.5);
      positions.push((u - 0.5) * size, bend * size, (v - 0.5) * size);
      const length = Math.sqrt(1 + (v - 0.5) ** 2 + (u - 0.5) ** 2);
      normals.push((0.5 - v) / length, 1 / length, (0.5 - u) / length);
      uvs.push(u * 2, v);
    }
  }
  const indices: number[] = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const a = y * (n + 1) + x;
      indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
    }
  }
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint16Array.from(indices),
  };
}

/** Attributes and indices of a shape, as fields of a primitive. */
export function primitive(g: GlbBuilder, s: Shape, more: Fields = {}): Fields {
  return {
    attributes: {
      POSITION: g.accessor(s.positions, 3),
      NORMAL: g.accessor(s.normals, 3),
      TEXCOORD_0: g.accessor(s.uvs, 2),
    },
    indices: g.accessor(s.indices, 1),
    ...more,
  };
}

/** A PNG with one pixel. */
const PNG =
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154780163389162f41f0005b4025eed4a78390000000049454e44ae426082';

function picture(g: GlbBuilder, name: string): number {
  const bytes = (PNG.match(/../g) ?? []).map((h) => Number.parseInt(h, 16));
  // What follows the end of a PNG does not count; here it makes the pictures different.
  const view = g.view(Uint8Array.of(...bytes, name.charCodeAt(0)));
  return g.add('images', { name, mimeType: 'image/png', bufferView: view });
}

function quantized(): Uint8Array {
  const g = new GlbBuilder();
  g.use('KHR_mesh_quantization');
  const s = sheet(6);
  const whole = (data: Float32Array, size: number, most: number): number[] => {
    const out: number[] = [];
    data.forEach((v, i) => {
      out.push(Math.round(v * most));
      // Three numbers of less than 4 bytes have a gap behind them.
      if (size === 3 && i % 3 === 2) out.push(0);
    });
    return out;
  };
  const padded = (data: Numbers, stride: number, more: Fields): number => {
    const type = typeOf(data);
    const count = data.length / 4;
    const bufferView = g.view(data, { byteStride: stride });
    const column = (k: number): number[] => [...data].filter((_, i) => i % 4 === k);
    return g.add('accessors', {
      bufferView,
      componentType: type,
      type: 'VEC3',
      count,
      min: [0, 1, 2].map((k) => Math.min(...column(k))),
      max: [0, 1, 2].map((k) => Math.max(...column(k))),
      ...more,
    });
  };
  const normalized = { normalized: true };
  const indices = g.accessor(s.indices, 1);
  const NORMAL = padded(Int8Array.from(whole(s.normals, 3, 127)), 4, normalized);
  const uv = Uint16Array.from(s.uvs, (v) => Math.round(v * 32767));
  const colors = Uint8Array.from(
    { length: (s.positions.length / 3) * 4 },
    (_, i) => (i * 37) % 256,
  );
  const bytes = Uint8Array.from(whole(s.positions, 3, 100), (v) => v + 128);
  g.mesh([
    {
      attributes: {
        POSITION: padded(Int16Array.from(whole(s.positions, 3, 32767)), 8, normalized),
        NORMAL,
        TEXCOORD_0: g.accessor(uv, 2, normalized),
        COLOR_0: g.accessor(colors, 4, normalized),
      },
      indices,
    },
    // Whole numbers that stand for themselves.
    { attributes: { POSITION: padded(bytes, 4, {}), NORMAL }, indices },
  ]);
  g.node({ name: 'Small', mesh: 0, scale: [2, 3, 2], translation: [0, 1, 0] });
  g.scene();
  return g.build();
}

function interleaved(): Uint8Array {
  const g = new GlbBuilder();
  const s = sheet(4);
  const count = s.positions.length / 3;
  const all = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    all.set(s.positions.subarray(i * 3, i * 3 + 3), i * 9);
    all.set(s.normals.subarray(i * 3, i * 3 + 3), i * 9 + 3);
    all.set(s.uvs.subarray(i * 2, i * 2 + 2), i * 9 + 6);
  }
  const bufferView = g.view(all, { byteStride: 36 });
  const part = (type: string, byteOffset: number): number =>
    g.add('accessors', {
      bufferView,
      byteOffset,
      componentType: FLOAT,
      type,
      count,
      ...(byteOffset === 0 ? { min: [-0.5, -0.25, -0.5], max: [0.5, 0.25, 0.5] } : {}),
    });
  const indices = g.accessor(Uint8Array.from(s.indices), 1);
  const attributes = {
    POSITION: part('VEC3', 0),
    NORMAL: part('VEC3', 12),
    TEXCOORD_0: part('VEC2', 24),
  };
  g.mesh([{ attributes, indices }]);
  g.node({ name: 'Interleaved', mesh: 0 });
  g.scene();
  return g.build();
}

function sparse(): Uint8Array {
  const g = new GlbBuilder();
  const s = sheet(3);
  const places = Uint8Array.of(1, 5, 15);
  const values = Float32Array.of(0, 2, 0, 1, 2, 3, -1, 0.5, -2);
  const replaced = {
    count: 3,
    indices: { bufferView: g.view(places), componentType: UNSIGNED_BYTE },
    values: { bufferView: g.view(values) },
  };
  const indices = g.accessor(s.indices, 1);
  const NORMAL = g.accessor(s.normals, 3);
  const changed = g.accessor(s.positions, 3, { sparse: replaced });
  const alone = g.accessor(new Float32Array(48), 3, { bufferView: undefined, sparse: replaced });
  [-0.25, 0].forEach((y, i) => {
    const accessor = (g.json['accessors'] as Fields[])[[changed, alone][i] as number] as Fields;
    Object.assign(accessor, { min: [-1, y, -2], max: [1, 2, 3] });
  });
  g.mesh([{ attributes: { POSITION: changed, NORMAL }, indices }]);
  g.mesh([{ attributes: { POSITION: alone, NORMAL }, indices }]);
  g.node({ name: 'Changed', mesh: 0 });
  g.node({ name: 'From nothing', mesh: 1 });
  g.scene();
  return g.build();
}

/** Strips, fans and loose triangles, all without normals; and lines and points. */
function drawModes(): Uint8Array {
  const g = new GlbBuilder();
  const zigzag: number[] = [];
  for (let i = 0; i < 9; i++) zigzag.push(i * 0.5, i % 2, (i * i) / 20);
  const fan = [0, 0, 1];
  for (let i = 0; i < 7; i++) fan.push(Math.cos(i), Math.sin(i), i / 10);
  const strip = g.accessor(Float32Array.from(zigzag), 3);
  const order = g.accessor(Uint32Array.of(8, 7, 6, 5, 4, 3, 2, 1), 1);
  const round = g.accessor(Float32Array.from(fan), 3);
  const s = sheet(3);
  const loose = Float32Array.from(
    [...s.indices].flatMap((i) => [...s.positions.slice(i * 3, i * 3 + 3)]),
  );
  g.mesh([
    { attributes: { POSITION: strip }, mode: 5 },
    { attributes: { POSITION: strip }, indices: order, mode: 5 },
    { attributes: { POSITION: round }, mode: 6 },
    { attributes: { POSITION: g.accessor(loose, 3) } },
    { attributes: { POSITION: g.accessor(s.positions, 3) }, indices: g.accessor(s.indices, 1) },
  ]);
  g.mesh(
    [
      { attributes: { POSITION: strip }, mode: 0 },
      { attributes: { POSITION: strip }, mode: 3 },
    ],
    { name: 'Wires' },
  );
  g.node({ name: 'Modes', mesh: 0 });
  g.node({ name: 'Loose ends', mesh: 1 });
  g.scene();
  return g.build();
}

/** Matrices (turned, scaled, mirrored), nested nodes, and names that three.js changes. */
function hierarchy(): Uint8Array {
  const g = new GlbBuilder();
  const body = g.mesh([primitive(g, sheet(2))], { name: 'Body' });
  const [c, s] = [0.8, 0.6];
  g.node({ name: 'Root.1', children: [1, 2, 3], translation: [1, 2, 3], extras: { drawOrder: 2 } });
  // Turned about y, scaled by 2, 3 and 0.5, moved.
  g.node({
    name: 'Wheel [front]',
    mesh: body,
    matrix: [2 * c, 0, -2 * s, 0, 0, 3, 0, 0, 0.5 * s, 0, 0.5 * c, 0, 4, 5, 6, 1],
    children: [4],
  });
  g.node({
    name: 'Wheel [front]',
    mesh: body,
    matrix: [-1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, -4, 0, 0, 1],
    extras: { drawOrder: -1.5 },
  });
  // Half a turn about x: the three branches of the quaternion of a matrix.
  g.node({ matrix: [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1], children: [5, 6] });
  g.node({ name: 'Räder 🚗', rotation: [0, 0.6, 0, 0.8], scale: [1, -1, 1], mesh: body });
  g.node({ matrix: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1], mesh: body });
  g.node({ matrix: [-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], mesh: body });
  g.scene();
  return g.build();
}

/** A sheet that two joints bend, with all kinds of keys. */
export function skinned(): Uint8Array {
  const g = new GlbBuilder();
  const s = sheet(4);
  const count = s.positions.length / 3;
  const joints = new Uint8Array(count * 4);
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const x = (s.positions[i * 3] as number) + 0.5;
    joints.set([0, 1, 77, 200], i * 4);
    // Do not add up to 1, and one vertex has none at all.
    if (i !== 3) weights.set([(1 - x) * 2, x * 2, 0, 0], i * 4);
  }
  const part = primitive(g, s);
  Object.assign(part['attributes'] as Fields, {
    JOINTS_0: g.accessor(joints, 4),
    WEIGHTS_0: g.accessor(weights, 4),
  });
  const short = Uint8Array.from(weights, (w) => Math.round(Math.min(1, w) * 255));
  const second = { ...part, attributes: { ...(part['attributes'] as Fields) } };
  Object.assign(second.attributes, {
    JOINTS_0: g.accessor(Uint16Array.from(joints), 4),
    WEIGHTS_0: g.accessor(short, 4, { normalized: true }),
  });
  g.mesh([part], { name: 'Skin' });
  g.mesh([second]);
  const inverse = Float32Array.of(
    ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, 0, 0, 1],
    ...[1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.1, 0, 0, 1],
  );
  g.add('skins', { joints: [2, 3], inverseBindMatrices: g.accessor(inverse, 16) });
  g.add('skins', { joints: [3, 2], skeleton: 2 });
  // The place of a skinned node itself does nothing.
  g.node({ name: 'Figure', mesh: 0, skin: 0, translation: [10, 0, 0] });
  g.node({ name: 'Second', mesh: 1, skin: 1 });
  g.node({ name: 'Hip', translation: [-0.5, 0.5, 0], children: [3] });
  g.node({ name: 'Arm', translation: [0.6, 0, 0], rotation: [0, 0, 0.6, 0.8] });

  const times = g.accessor(Float32Array.of(0, 0.5, 1.25, 2), 1);
  const late = g.accessor(Float32Array.of(0.4, 1.1), 1);
  const turns = [0, 0, 0, 1, 0, 0, 0.6, 0.8, 0, 0, -0.6, -0.8, 0.6, 0, 0, 0.8];
  const slope = [0.3, -0.2, 0.4, 0.1];
  const curve = [0, 1, 2, 3].flatMap((k) => [
    ...slope.map((v) => v * k),
    ...turns.slice(k * 4, k * 4 + 4),
    ...slope.map((v) => -v),
  ]);
  const places = Float32Array.of(0, 0, 0, 0, 1, 0, 1, 1, 0, 2, 0, 1);
  const samplers = [
    { input: times, output: g.accessor(Float32Array.from(turns), 4), interpolation: 'LINEAR' },
    { input: times, output: g.accessor(places, 3) },
    {
      input: late,
      output: g.accessor(Float32Array.of(1, 1, 1, 2, 0.5, 1), 3),
      interpolation: 'STEP',
    },
    { input: times, output: g.accessor(Float32Array.from(curve), 4), interpolation: 'CUBICSPLINE' },
    {
      input: late,
      output: g.accessor(Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 0, -1, 0, 2, 0, 3, 0, 0, 0, 0), 3),
      interpolation: 'CUBICSPLINE',
    },
    {
      input: times,
      output: g.accessor(
        Int16Array.from(turns, (v) => Math.round(v * 32767)),
        4,
        { normalized: true },
      ),
    },
  ];
  const channel = (sampler: number, node: number, path: string): Fields => ({
    sampler,
    target: { node, path },
  });
  g.add('animations', {
    name: 'Wave',
    samplers,
    channels: [channel(0, 3, 'rotation'), channel(1, 2, 'translation'), channel(2, 3, 'scale')],
  });
  g.add('animations', {
    samplers,
    channels: [channel(3, 3, 'rotation'), channel(4, 2, 'translation')],
  });
  g.add('animations', { name: 'Short', samplers, channels: [channel(5, 2, 'rotation')] });
  g.scene();
  return g.build();
}

/** Shape keys: one mesh with fixed weights, the same one bent otherwise, and a moving one. */
function shapeKeys(): Uint8Array {
  const g = new GlbBuilder();
  const s = sheet(3);
  const up = new Float32Array(s.positions.length);
  for (let i = 1; i < up.length; i += 3) up[i] = i / up.length;
  const tilt = s.normals.map((v) => -v / 3);
  const small = Int8Array.from(up, (v) => Math.round(v * 127));
  const targets = [
    { POSITION: g.accessor(up, 3), NORMAL: g.accessor(tilt, 3) },
    { POSITION: g.accessor(small, 3, { normalized: true }), NORMAL: g.accessor(tilt, 3) },
  ];
  g.mesh([primitive(g, s, { targets })], { weights: [0.5, 0] });
  g.node({ name: 'By the mesh', mesh: 0 });
  g.node({ name: 'By the node', mesh: 0, weights: [-1, 0.25], translation: [2, 0, 0] });
  const input = g.accessor(Float32Array.of(0, 3), 1);
  const output = g.accessor(Float32Array.of(0, 0, 1, 1), 1);
  g.add('animations', {
    name: 'Morph',
    samplers: [{ input, output }],
    channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }],
  });
  g.scene();
  return g.build();
}

/** Every value and every picture a material can have. */
export function materials(): Uint8Array {
  const g = new GlbBuilder();
  g.use(
    'KHR_texture_transform',
    'KHR_materials_unlit',
    'KHR_materials_emissive_strength',
    'KHR_materials_clearcoat',
    'KHR_materials_ior',
    'KHR_materials_specular',
    'KHR_materials_sheen',
  );
  // Colors, numbers and directions: three.js takes an image that is used for two of them as a color.
  const images = ['a', 'b', 'c'].map((name) => picture(g, name));
  const samplers = [
    g.add('samplers', { magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33648 }),
    g.add('samplers', { magFilter: 9729, minFilter: 9985, wrapS: 10497 }),
  ];
  const texture = (image: number, sampler?: number): number =>
    g.add('textures', {
      source: images[image],
      ...(sampler === undefined ? {} : { sampler: samplers[sampler] }),
    });
  const colorMaps = [texture(0), texture(0, 0), texture(0, 1)];
  const valueMaps = [texture(1), texture(1, 0), texture(1, 1)];
  const bumpMaps = [texture(2), texture(2, 0)];
  const moved = (t: Fields): Fields => ({ extensions: { KHR_texture_transform: t } });
  g.add('materials', {
    name: 'Full',
    pbrMetallicRoughness: {
      baseColorFactor: [0.2, 0.4, 0.6, 0.8],
      metallicFactor: 0.25,
      roughnessFactor: 0.75,
      baseColorTexture: { index: colorMaps[0] },
      metallicRoughnessTexture: { index: valueMaps[1], texCoord: 1 },
    },
    normalTexture: {
      index: bumpMaps[0],
      scale: 0.5,
      ...moved({ scale: [2, 3], offset: [0.1, 0.2] }),
    },
    occlusionTexture: {
      index: valueMaps[2],
      strength: 0.3,
      ...moved({ rotation: 0.7, offset: [1, 2] }),
    },
    emissiveFactor: [1, 0.5, 0.25],
    emissiveTexture: {
      index: colorMaps[1],
      ...moved({ texCoord: 1, scale: [-1, 1], rotation: -2.5 }),
    },
    alphaMode: 'BLEND',
    doubleSided: true,
    extensions: {
      KHR_materials_emissive_strength: { emissiveStrength: 4 },
      KHR_materials_clearcoat: {
        clearcoatFactor: 0.9,
        clearcoatRoughnessFactor: 0.1,
        clearcoatTexture: { index: valueMaps[0] },
        clearcoatRoughnessTexture: { index: valueMaps[2] },
        clearcoatNormalTexture: { index: bumpMaps[1], scale: 2 },
      },
      KHR_materials_ior: { ior: 1.33 },
      KHR_materials_specular: {
        specularFactor: 0.7,
        specularColorFactor: [0.9, 0.8, 0.7],
        specularTexture: { index: valueMaps[1] },
        specularColorTexture: { index: colorMaps[2] },
      },
    },
  });
  g.add('materials', { name: 'Holes', alphaMode: 'MASK', alphaCutoff: 0.25 });
  g.add('materials', { alphaMode: 'MASK' });
  g.add('materials', {
    name: 'Shadow',
    pbrMetallicRoughness: {
      baseColorFactor: [0, 0, 0, 0.5],
      baseColorTexture: { index: colorMaps[1] },
    },
    normalTexture: { index: bumpMaps[0] },
    alphaMode: 'BLEND',
    extensions: { KHR_materials_unlit: {} },
  });
  g.add('materials', {
    name: 'Cloth',
    extensions: {
      KHR_materials_sheen: { sheenColorFactor: [1, 0, 0] },
      KHR_materials_ior: { ior: 0 },
    },
  });
  g.add('materials', { name: 'Never used', normalTexture: { index: valueMaps[0] } });

  const s = sheet(2);
  const count = s.positions.length / 3;
  const base = primitive(g, s);
  const tangents = new Float32Array(count * 4);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    tangents.set([1, 0, 0, i % 2 === 0 ? 1 : -1], i * 4);
    colors.set([i / count, 1 - i / count, 0.5], i * 3);
  }
  const TEXCOORD_1 = g.accessor(
    s.uvs.map((v) => 1 - v),
    2,
  );
  const attributes = base['attributes'] as Fields;
  const full = { ...attributes, TEXCOORD_1, TANGENT: g.accessor(tangents, 4) };
  const { NORMAL: _, ...bare } = attributes;
  g.mesh([
    { ...base, attributes: full, material: 0 },
    { ...base, attributes: { ...attributes, TEXCOORD_1 }, material: 0 },
    { ...base, material: 1 },
    { ...base, attributes: { ...full, COLOR_0: g.accessor(colors, 3) }, material: 2 },
    { ...base, attributes: full, material: 3 },
    { ...base, material: 4 },
    { ...base },
    { ...base, attributes: bare, material: 1 },
    { ...base, attributes: bare, material: 3 },
  ]);
  g.node({ name: 'All', mesh: 0 });
  g.scene();
  return g.build();
}

function instanced(): Uint8Array {
  const g = new GlbBuilder();
  g.use('EXT_mesh_gpu_instancing');
  const mesh = g.mesh([primitive(g, sheet(2))]);
  const TRANSLATION = g.accessor(Float32Array.of(0, 0, 0, 1, 0, 0, 2, 0, 1), 3);
  const ROTATION = g.accessor(
    Int16Array.of(0, 0, 0, 32767, 0, 19660, 0, 26214, 0, 0, 32767, 0),
    4,
    {
      normalized: true,
    },
  );
  const SCALE = g.accessor(Float32Array.of(1, 1, 1, 2, 1, 0.5, 1, 1, 1), 3);
  const attributes = { TRANSLATION, ROTATION, SCALE };
  g.node({
    name: 'Trees',
    mesh,
    rotation: [0.6, 0, 0, 0.8],
    extensions: { EXT_mesh_gpu_instancing: { attributes } },
    children: [1],
  });
  g.node({ name: 'Child', mesh, translation: [0, 3, 0] });
  g.scene();
  return g.build();
}

/** Two scenes of which the second one is shown, and a mesh with a joint in the first. */
function scenes(): Uint8Array {
  const g = new GlbBuilder();
  const s = sheet(2);
  const count = s.positions.length / 3;
  const part = primitive(g, s);
  Object.assign(part['attributes'] as Fields, {
    JOINTS_0: g.accessor(new Uint8Array(count * 4), 4),
    WEIGHTS_0: g.accessor(
      Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)),
      4,
    ),
  });
  g.mesh([part]);
  g.add('skins', { joints: [1] });
  g.node({ name: 'Hidden', mesh: 0, children: [1] });
  g.node({ name: 'Joint', translation: [0, 0, 0] });
  g.node({ name: 'Shown', mesh: 0, skin: 0 });
  g.node({ name: 'Plain', mesh: g.mesh([part]), translation: [5, 0, 0] });
  g.scene([0]);
  g.scene([3, 2]);
  g.json['scene'] = 1 as never;
  return g.build();
}

/** More vertices than 16 bits can count, and parts that share them. */
function large(): Uint8Array {
  const g = new GlbBuilder();
  const s = sheet(260);
  const all = Uint32Array.from({ length: 260 * 260 * 6 }, (_, i) => {
    const square = Math.floor(i / 6);
    const a = Math.floor(square / 260) * 261 + (square % 260);
    return a + ([0, 261, 1, 1, 261, 262][i % 6] as number);
  });
  const attributes = { POSITION: g.accessor(s.positions, 3), NORMAL: g.accessor(s.normals, 3) };
  const half = all.length / 2;
  g.mesh([
    { attributes, indices: g.accessor(all.slice(0, half), 1) },
    { attributes, indices: g.accessor(all.slice(half), 1) },
  ]);
  g.node({ name: 'Large', mesh: 0 });
  g.scene();
  return g.build();
}

/** A file without a `.glb` around it, with its data in an address. */
function text(): Uint8Array {
  const data = Uint8Array.from(new Uint8Array(Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0).buffer));
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let base64 = '';
  for (let i = 0; i < data.length; i += 3) {
    const bits =
      ((data[i] as number) << 16) | ((data[i + 1] as number) << 8) | (data[i + 2] as number);
    for (let k = 18; k >= 0; k -= 6) base64 += letters[(bits >> k) & 63];
  }
  return asciiJson({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: `data:application/octet-stream;base64,${base64}` }],
  });
}

function empty(): Uint8Array {
  const g = new GlbBuilder();
  g.node({ name: 'Nothing' });
  g.scene();
  return g.build();
}

export const SAMPLES: Readonly<Record<string, () => Uint8Array>> = {
  quantized,
  interleaved,
  sparse,
  drawModes,
  hierarchy,
  skinned,
  shapeKeys,
  materials,
  instanced,
  scenes,
  large,
  text,
  empty,
};

const VALUES: readonly unknown[] = [
  ...[0, 1, -1, 2, 3, 0.5, 255, 65535, 4294967295, 1e9, 1e300, -1e300, 5120, 5123, 5126],
  ...[null, true, '', 'VEC3', 'SCALAR', [], {}, [0]],
];

/** Whole numbers below a limit that look random, the same ones for the same seed. */
export function seededRandom(seed: number): (limit: number) => number {
  let state = seed;
  return (limit) => {
    state = Number((BigInt(state) * 48271n) % 0x7fffffffn);
    return state % limit;
  };
}

/** A damaged copy of a file: a few values of the JSON are changed, or a few bytes. */
export function damage(file: Uint8Array, random: (limit: number) => number): Uint8Array {
  const isGlb = file[0] === 0x67;
  if (random(3) === 0 || !isGlb) {
    const out = file.slice(0, random(10) === 0 ? random(file.length) : undefined);
    for (let k = 1 + random(4); k > 0; k--) out[random(out.length + 1)] = random(256);
    return out;
  }
  const length = new DataView(file.buffer).getUint32(12, true);
  const json: unknown = JSON.parse(String.fromCharCode(...file.subarray(20, 20 + length)));
  for (let k = 1 + random(2); k > 0; k--) {
    // Goes down to a random place, seldom to one high up.
    let at = json as Record<string, unknown>;
    for (;;) {
      const keys = Object.keys(at);
      const key = keys[random(keys.length + 1)];
      if (key === undefined) break;
      const next = at[key];
      if (typeof next === 'object' && next !== null && random(12) !== 0) {
        at = next as Record<string, unknown>;
        continue;
      }
      if (random(8) === 0) delete at[key];
      else if (typeof next === 'number' && random(2) === 0) at[key] = next + random(5) - 2;
      // A copy: the lists and objects among them may be changed later.
      else at[key] = JSON.parse(JSON.stringify(VALUES[random(VALUES.length)]));
      break;
    }
  }
  const text = JSON.stringify(json);
  const size = Math.ceil(text.length / 4) * 4;
  const rest = file.subarray(20 + length);
  const out = new Uint8Array(20 + size + rest.length).fill(0x20);
  out.set(file.subarray(0, 20));
  const view = new DataView(out.buffer);
  view.setUint32(8, out.length, true);
  view.setUint32(12, size, true);
  for (let i = 0; i < text.length; i++) out[20 + i] = text.charCodeAt(i);
  out.set(rest, 20 + size);
  return out;
}
