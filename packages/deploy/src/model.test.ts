import { describe, expect, it } from 'vitest';

import { prepareModel, type ModelDecoders, type PreparedModel } from './model';
import { compose, decompose, sinCos, srgbByte } from './model-math';
import { decodeMeshopt, type MeshoptFilter, type MeshoptMode } from './model-meshopt';
import {
  damage,
  GlbBuilder,
  materials,
  primitive,
  SAMPLES,
  seededRandom,
  sheet,
  skinned,
} from './model-samples';

const NONE = 0xffffffff;
const ATTRIBUTES = ['position', 'normal', 'tangent', 'uv', 'uv1', 'color', 'joints', 'weights'];
const TYPE_BYTES = [1, 1, 2, 2, 0, 4, 4];

type Four = [number, number, number, number];

interface VertexSet {
  count: number;
  stride: number;
  joints: number;
  /** Type, normalized, size and offset of each attribute that the vertices have. */
  attributes: Record<string, Four>;
  /** The numbers of an attribute, as they lie in the bytes. */
  values(name: string): number[];
}

/** Reads a section as the engine does, as far as the tests need it. */
function read(section: Uint8Array) {
  const view = new DataView(section.buffer, section.byteOffset, section.length);
  const u32 = (at: number): number => view.getUint32(at, true);
  const f32 = (at: number): number => view.getFloat32(at, true);
  const u8s = (at: number, n: number): number[] => [...section.subarray(at, at + n)];
  const floats = (at: number, n: number): number[] =>
    Array.from({ length: n }, (_, i) => f32(at + i * 4));
  let end = 128;
  const block = (size: number): number => {
    const start = Math.ceil(end / 16) * 16;
    end = start + size;
    return start;
  };
  /** The records of a table, whose number is at `count` in the header. */
  const table = <T>(count: number, size: number, item: (at: number) => T): T[] => {
    const n = u32(count);
    const start = block(n * size);
    return Array.from({ length: n }, (_, i) => item(start + i * size));
  };
  const nodes = table(40, 64, (at) => ({
    name: u32(at),
    parent: u32(at + 4),
    mesh: u32(at + 8),
    skin: u32(at + 12),
    position: floats(at + 16, 3),
    rotation: floats(at + 28, 4),
    scale: floats(at + 44, 3),
    drawOrder: f32(at + 56),
  }));
  const meshes = table(48, 16, (at) => ({ first: u32(at), count: u32(at + 4) }));
  const parts = table(52, 40, (at) => ({
    vertices: u32(at),
    indices: u32(at + 4),
    material: u32(at + 8),
    min: floats(at + 16, 3),
    max: floats(at + 28, 3),
  }));
  const vertexRows = table(56, 48, (at) => at);
  const indexRows = table(60, 16, (at) => at);
  const materialRows = table(64, 144, (at) => ({
    name: u32(at),
    alphaMode: section[at + 4],
    doubleSided: section[at + 5],
    unlit: section[at + 6],
    baseColor: floats(at + 8, 4),
    values: floats(at + 24, 17),
    srgb: u8s(at + 92, 8),
    textures: Array.from({ length: 10 }, (_, i) => u32(at + 100 + i * 4)),
  }));
  const textures = table(68, 36, (at) => ({
    picture: u32(at),
    modes: u8s(at + 4, 5),
    transform: floats(at + 12, 6),
  }));
  const skins = table(76, 16, (at) => ({
    joint: u32(at),
    count: u32(at + 4),
    matrices: u32(at + 8),
  }));
  const joints = table(80, 4, u32);
  const clips = table(84, 16, (at) => ({
    name: u32(at),
    duration: f32(at + 4),
    first: u32(at + 8),
    count: u32(at + 12),
  }));
  const channels = table(88, 16, (at) => ({
    node: u32(at),
    path: section[at + 4],
    interpolation: section[at + 5],
    timeline: u32(at + 8),
    values: u32(at + 12),
  }));
  const timelines = table(92, 8, (at) => ({ first: u32(at), count: u32(at + 4) }));
  const numbers = table(96, 4, f32);
  const texts = block(u32(100));
  const vertexStart = block(u32(104));
  const indexStart = block(u32(108));
  expect(end).toBe(section.length);

  const text = (i: number): string | null => {
    if (i === NONE) return null;
    const body = texts + 4 + u32(texts) * 8 + u32(texts + 4 + i * 8);
    const length = u32(texts + 8 + i * 8);
    const unit = (k: number): number =>
      length & 1 ? view.getUint16(body + k * 2, true) : view.getUint8(body + k);
    return String.fromCharCode(...Array.from({ length: length >> 1 }, (_, k) => unit(k)));
  };
  const number = (type: number, at: number): number => {
    switch (type) {
      case 0:
        return view.getInt8(at);
      case 1:
        return view.getUint8(at);
      case 2:
        return view.getInt16(at, true);
      case 3:
        return view.getUint16(at, true);
      default:
        return f32(at);
    }
  };
  return {
    version: u32(4),
    scale: f32(8),
    triangles: u32(12),
    box: floats(16, 6),
    shown: u32(44),
    pictures: u32(72),
    nodes: nodes.map((n) => ({ ...n, name: text(n.name) })),
    meshes: meshes.map((m) => parts.slice(m.first, m.first + m.count)),
    parts,
    vertexSets: vertexRows.map((at): VertexSet => {
      const [offset, count, stride] = [u32(at), u32(at + 4), u32(at + 8)];
      expect(offset % 16).toBe(0);
      const attributes: VertexSet['attributes'] = {};
      ATTRIBUTES.forEach((name, i) => {
        const place = u8s(at + 16 + i * 4, 4) as Four;
        if (place[2] !== 0) attributes[name] = place;
      });
      const values = (name: string): number[] => {
        const [type, , size, place] = attributes[name] as Four;
        return Array.from({ length: count * size }, (_, k) => {
          const vertex = vertexStart + offset + Math.floor(k / size) * stride;
          return number(type, vertex + place + (k % size) * (TYPE_BYTES[type] as number));
        });
      };
      return { count, stride, joints: u32(at + 12), attributes, values };
    }),
    indexSets: indexRows.map((row) => {
      const [offset, count, limit, bytes] = [u32(row), u32(row + 4), u32(row + 8), u32(row + 12)];
      expect(offset % 16).toBe(0);
      const at = indexStart + offset;
      const values = Array.from({ length: count }, (_, i) =>
        bytes === 2 ? view.getUint16(at + i * 2, true) : u32(at + i * 4),
      );
      return { limit, bytes, values };
    }),
    materials: materialRows.map((m) => ({ ...m, name: text(m.name) })),
    textures,
    skins: skins.map((s) => ({
      joints: joints.slice(s.joint, s.joint + s.count),
      matrices: numbers.slice(s.matrices, s.matrices + s.count * 16),
    })),
    clips: clips.map((c) => ({
      name: text(c.name),
      duration: c.duration,
      channels: channels.slice(c.first, c.first + c.count).map((channel) => {
        const { first, count } = timelines[channel.timeline] as { first: number; count: number };
        const times = numbers.slice(first, first + count);
        return { ...channel, times, values: numbers.slice(channel.values) };
      }),
    })),
  };
}

const withDecoders = (decoders?: ModelDecoders): { decoders?: ModelDecoders } =>
  decoders === undefined ? {} : { decoders };

async function prepare(
  glb: Uint8Array,
  decoders?: ModelDecoders,
  scale = 1,
): Promise<PreparedModel> {
  const r = await prepareModel(glb, { scale, ...withDecoders(decoders) });
  if (!r.ok) throw new Error(r.error);
  return r.model;
}

/** Why a file is refused, or nothing. */
async function errorOf(glb: Uint8Array, decoders?: ModelDecoders): Promise<string> {
  const r = await prepareModel(glb, { scale: 1, ...withDecoders(decoders) });
  return r.ok ? '' : r.error;
}

const sample = (name: string): Uint8Array => (SAMPLES[name] as () => Uint8Array)();

/** A file with one sheet that a test changes before it is written. */
function build(change: (g: GlbBuilder, part: Record<string, unknown>) => void): Uint8Array {
  const g = new GlbBuilder();
  const part = primitive(g, sheet(2));
  g.mesh([part]);
  g.node({ name: 'Sheet', mesh: 0 });
  g.scene();
  change(g, part);
  return g.build();
}

const near = (values: readonly number[], expected: readonly number[]): void => {
  expect(values.length).toBe(expected.length);
  values.forEach((v, i) => expect(v).toBeCloseTo(expected[i] as number, 4));
};

describe('arithmetic that is the same on every computer', () => {
  it('calculates sine and cosine', () => {
    for (let x = -20; x < 20; x += 0.0731) {
      const [sin, cos] = sinCos(x);
      expect(Math.abs(sin - Math.sin(x))).toBeLessThan(1e-14);
      expect(Math.abs(cos - Math.cos(x))).toBeLessThan(1e-14);
    }
    expect(sinCos(0)).toEqual([0, 1]);
  });

  it('turns linear colors into the same sRGB bytes as today’s engine', () => {
    const today = (c: number): number =>
      Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055) * 255);
    for (let i = 0; i <= 20000; i++) {
      if (srgbByte(i / 20000) !== today(i / 20000)) expect.fail(`${i / 20000}`);
    }
    expect([srgbByte(-1), srgbByte(2), srgbByte(NaN)]).toEqual([0, 255, 0]);
  });

  it('takes matrices apart and puts them together again', () => {
    for (const scale of [
      [1, 1, 1],
      [2, 0.5, 3],
      [-1, 2, 1],
    ]) {
      const m = compose({ position: [1, 2, 3], rotation: [0.48, 0.64, 0, 0.6], scale });
      near([...compose(decompose(m))], [...m]);
    }
    expect(decompose(new Array<number>(16).fill(0)).scale).toEqual([1, 1, 1]);
  });
});

describe('nodes and names (02 § 2.14.2)', () => {
  it('lists parents before children, with names, places and drawing order', async () => {
    const { section, info } = await prepare(sample('hierarchy'));
    const s = read(section);
    expect(s.nodes.map((n) => [n.name, n.parent, n.drawOrder])).toEqual([
      ['Root.1', NONE, 2],
      ['Wheel [front]', 0, 2],
      ['Räder 🚗', 1, 2],
      ['Wheel [front]', 0, -1.5],
      // Items without a name are called by their number, as in `gltf-info.ts`.
      ['node_3', 0, 2],
      ['node_5', 4, 2],
      ['node_6', 4, 2],
    ]);
    expect(s.shown).toBe(7);
    expect(info.nodes[5]).toEqual({ name: 'node_5', parent: 'node_3' });
    // All of them show the same mesh, which is there once.
    expect(s.meshes.length).toBe(1);
    expect(s.triangles).toBe(5 * 8);
    near(s.nodes[1]?.position ?? [], [4, 5, 6]);
    near(s.nodes[1]?.scale ?? [], [2, 3, 0.5]);
    near(s.nodes[3]?.scale ?? [], [-1, 1, 1]);
  });

  it('shows the default scene and keeps the other nodes for joints', async () => {
    const s = read((await prepare(sample('scenes'))).section);
    expect(s.nodes.map((n) => n.name)).toEqual(['Plain', 'Shown', 'Hidden', 'Joint']);
    expect(s.shown).toBe(2);
    expect(s.nodes[2]?.mesh).toBe(NONE);
    expect(s.skins[0]?.joints).toEqual([3]);
  });

  it('draws each copy of an instanced mesh as a node without a name', async () => {
    const { section, info } = await prepare(sample('instanced'));
    const s = read(section);
    expect(s.nodes.map((n) => n.name)).toEqual(['Trees', null, null, null, 'Child']);
    expect(s.nodes[0]?.mesh).toBe(NONE);
    expect(s.nodes[2]).toMatchObject({ parent: 0, position: [1, 0, 0], scale: [2, 1, 0.5] });
    expect(s.nodes[4]?.parent).toBe(0);
    expect(info.triangles).toBe(4 * 8);
    expect(info.nodes.length).toBe(2);
  });

  it('refuses trees that are none', async () => {
    const nodes = (...list: object[]): Uint8Array =>
      build((g) => {
        g.json['nodes'] = list as never;
      });
    const two = nodes({ children: [1] }, { children: [2] }, { children: [1] });
    expect(await errorOf(two)).toMatch(/two parents/);
    expect(await errorOf(nodes({}, { children: [2] }, { children: [1] }))).toMatch(
      /contain each other/,
    );
    expect(await errorOf(nodes({ children: [0] }))).toMatch(/belongs to another node/);
    expect(await errorOf(nodes({ children: [7] }))).toMatch(/nodes\[7\], which does not exist/);
  });

  it('keeps the box of the scene and the scale of the asset', async () => {
    const glb = build((g) =>
      Object.assign(g.json['nodes']?.[0] as object, { translation: [10, 0, 0] }),
    );
    const s = read((await prepare(glb, undefined, 0.5)).section);
    expect(s.scale).toBe(0.5);
    near(s.box, [9.5, -0.25, -0.5, 10.5, 0.25, 0.5]);
    expect(read((await prepare(glb, undefined, -3)).section).scale).toBe(1);
  });

  it('has only numbers that can be calculated with, whatever the file says', async () => {
    const matrix = [1, 0, 0, 0, 0, -1e300, 0, 0, 0, 0, -1, 0, 1e300, 0, 0, 1];
    const s = read(
      (await prepare(build((g) => Object.assign(g.json['nodes']?.[0] as object, { matrix }))))
        .section,
    );
    expect(s.nodes[0]).toMatchObject({ rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
    expect([...(s.nodes[0]?.position ?? []), ...s.box].every(Number.isFinite)).toBe(true);
  });
});

describe('vertices and triangles', () => {
  it('keeps small number types, each attribute at a multiple of 4 bytes', async () => {
    const s = read((await prepare(sample('quantized'))).section);
    expect(s.vertexSets.map((v) => [v.stride, v.attributes])).toEqual([
      [
        20,
        { position: [2, 1, 3, 0], normal: [0, 1, 3, 8], uv: [3, 1, 2, 12], color: [1, 1, 4, 16] },
      ],
      [8, { position: [1, 0, 3, 0], normal: [0, 1, 3, 4] }],
    ]);
    // Both parts use the same triangles.
    expect(s.parts.map((p) => p.indices)).toEqual([0, 0]);
    expect(s.indexSets[0]?.bytes).toBe(2);
    expect(s.parts[0]?.max[0]).toBeCloseTo(0.5, 4);
    expect(s.parts[1]?.max[0]).toBe(178);
  });

  it('reads interleaved buffers and 8-bit indices', async () => {
    const shape = sheet(4);
    const s = read((await prepare(sample('interleaved'))).section);
    expect(s.vertexSets[0]?.values('position')).toEqual([...shape.positions]);
    expect(s.vertexSets[0]?.values('normal')).toEqual([...shape.normals]);
    expect(s.vertexSets[0]?.values('uv')).toEqual([...shape.uvs]);
    expect(s.indexSets[0]?.values).toEqual([...shape.indices]);
  });

  it('puts sparse items in their places', async () => {
    const s = read((await prepare(sample('sparse'))).section);
    const changed = s.vertexSets[0]?.values('position') ?? [];
    const alone = s.vertexSets[1]?.values('position') ?? [];
    expect(changed.slice(3, 6)).toEqual([0, 2, 0]);
    expect(changed.slice(0, 3)).toEqual([...sheet(3).positions.slice(0, 3)]);
    expect(alone.slice(45)).toEqual([-1, 0.5, -2]);
    expect(alone.slice(0, 3)).toEqual([0, 0, 0]);
  });

  it('turns strips and fans into triangles', async () => {
    const { section, warnings } = await prepare(sample('drawModes'));
    const s = read(section);
    const triangles = s.parts.map((p) => (s.indexSets[p.indices]?.values.length ?? 0) / 3);
    expect(triangles).toEqual([7, 6, 6, 18, 18]);
    expect(warnings).toEqual([
      'Not carried over: points (mesh "Wires")',
      'Not carried over: lines (mesh "Wires")',
    ]);
  });

  it('gives a mesh without normals those of its triangles', async () => {
    const square = Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0);
    const order = Uint16Array.of(0, 1, 2, 0, 2, 3, 0, 1, 2, 0, 0, 1);
    const glb = build((g, part) => {
      part['attributes'] = { POSITION: g.accessor(square, 3) };
      part['indices'] = g.accessor(order, 1);
    });
    const s = read((await prepare(glb)).section);
    // Equal corners of triangles that face the same way stay one vertex.
    expect(s.vertexSets[0]?.count).toBe(4);
    expect(s.vertexSets[0]?.values('normal')).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(s.indexSets[0]?.values).toEqual([...order]);
  });

  it('uses 32-bit indices only where they are needed, and shares vertices', async () => {
    const s = read((await prepare(sample('large'))).section);
    expect(s.vertexSets.length).toBe(1);
    expect(s.vertexSets[0]?.count).toBe(261 * 261);
    expect(s.indexSets.map((i) => i.bytes)).toEqual([2, 4]);
    expect(s.indexSets[1]?.limit).toBe(261 * 261);
  });

  it('applies shape keys with the weights of the file', async () => {
    const { section, warnings } = await prepare(sample('shapeKeys'));
    const s = read(section);
    const base = sheet(3);
    expect(s.meshes.length).toBe(2);
    const y = s.vertexSets[0]?.values('position')[4] as number;
    expect(y).toBeCloseTo((base.positions[4] as number) + 0.5 * (4 / 48), 6);
    const normal = s.vertexSets[1]?.values('normal')[1] as number;
    expect(normal).toBeCloseTo((base.normals[1] as number) * (1 + 1 / 3 - 1 / 12), 6);
    expect(warnings).toEqual(['Not carried over: moving shape keys (clip "Morph")']);
  });

  it('replaces numbers that are not finite and says so', async () => {
    const glb = build((g, part) => {
      const { normals } = sheet(2);
      normals[4] = NaN;
      normals[5] = Infinity;
      Object.assign(part['attributes'] as object, { NORMAL: g.accessor(normals, 3) });
    });
    const { section, warnings } = await prepare(glb);
    expect(read(section).vertexSets[0]?.values('normal').slice(4, 6)).toEqual([0, 0]);
    expect(warnings).toEqual(['Not carried over: numbers that are not finite (mesh 0)']);
  });

  it('does not call floats normalized', async () => {
    const glb = build((g, part) => {
      const colors = g.accessor(new Float32Array(36).fill(1), 4, { normalized: true });
      Object.assign(part['attributes'] as object, { COLOR_0: colors });
    });
    const s = read((await prepare(glb)).section);
    expect(s.vertexSets[0]?.attributes['color']).toEqual([6, 0, 4, 32]);
  });

  it('refuses numbers that do not fit together', async () => {
    const indices = (data: Uint16Array | Float32Array): Uint8Array =>
      build((g, part) => (part['indices'] = g.accessor(data, 1)));
    expect(await errorOf(indices(Uint16Array.of(0, 1, 9)))).toMatch(/index without a vertex/);
    expect(await errorOf(indices(Float32Array.of(0, 1, 2)))).toMatch(/indices of a wrong type/);
    const normals = (data: Float32Array, size: number): Uint8Array =>
      build((g, part) =>
        Object.assign(part['attributes'] as object, { NORMAL: g.accessor(data, size) }),
      );
    expect(await errorOf(normals(new Float32Array(3), 3))).toMatch(/too few NORMAL/);
    expect(await errorOf(normals(new Float32Array(18), 2))).toMatch(/NORMAL numbers of a wrong/);
    expect(await errorOf(build((_, part) => (part['material'] = 3)))).toMatch(
      /material that does not exist/,
    );
    const count = (n: number): Uint8Array =>
      build((g) => Object.assign(g.json['accessors']?.[0] as object, { count: n }));
    expect(await errorOf(count(1000))).toMatch(/past the end/);
    expect(await errorOf(count(1e12))).toMatch(/wrong number of items/);
  });
});

describe('skins and clips', () => {
  it('has weights that add up to 1 and no joints without weight', async () => {
    const s = read((await prepare(skinned())).section);
    const [floats, bytes] = s.vertexSets as [VertexSet, VertexSet];
    expect([floats.joints, bytes.joints]).toEqual([2, 2]);
    const weights = floats.values('weights');
    for (let i = 0; i < weights.length; i += 4) {
      near([weights.slice(i, i + 4).reduce((a, b) => a + b)], [1]);
    }
    expect(weights.slice(12, 16)).toEqual([1, 0, 0, 0]);
    expect(Math.max(...floats.values('joints'))).toBe(1);
    expect(bytes.attributes['joints']?.[0]).toBe(3);
    expect(bytes.attributes['weights']?.slice(0, 2)).toEqual([1, 1]);
    expect(s.skins.map((k) => k.joints)).toEqual([
      [2, 3],
      [3, 2],
    ]);
    expect(s.skins[1]?.matrices.slice(0, 5)).toEqual([1, 0, 0, 0, 0]);
  });

  it('keeps names, lengths, keys and values', async () => {
    const { section, info } = await prepare(skinned());
    const s = read(section);
    expect(info.clips).toEqual([
      { name: 'Wave', durationMs: 2000 },
      { name: 'animation_1', durationMs: 2000 },
      { name: 'Short', durationMs: 2000 },
    ]);
    expect(s.clips.map((c) => [c.name, c.duration])).toEqual([
      ['Wave', 2],
      ['animation_1', 2],
      ['Short', 2],
    ]);
    const keys = [0, 0.5, 1.25, 2];
    expect(s.clips[0]?.channels.map((c) => [c.node, c.path, c.interpolation, c.times])).toEqual([
      [3, 1, 1, keys],
      [2, 0, 1, keys],
      [3, 2, 0, [0.4, 1.1].map(Math.fround)],
    ]);
    // Three values per key: slope, value, slope.
    expect(s.clips[1]?.channels[1]?.values.slice(0, 9)).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 0]);
    near(s.clips[2]?.channels[0]?.values.slice(8, 12) ?? [], [0, 0, -0.6, -0.8]);
  });

  it('moves a mesh with its node when its vertices have no joints', async () => {
    const glb = build((g) => {
      g.add('skins', { joints: [0] });
      Object.assign(g.json['nodes']?.[0] as object, { skin: 0 });
    });
    const s = read((await prepare(glb)).section);
    expect(s.nodes[0]?.skin).toBe(NONE);
    expect(s.skins).toEqual([]);
  });

  it('shows a skinned mesh also at a node without a skin', async () => {
    const g = new GlbBuilder();
    const part = primitive(g, sheet(1));
    Object.assign(part['attributes'] as object, {
      JOINTS_0: g.accessor(new Uint8Array(16), 4),
      WEIGHTS_0: g.accessor(new Uint8Array(16).fill(255), 4, { normalized: true }),
    });
    g.mesh([part]);
    g.add('skins', { joints: [0] });
    g.node({ mesh: 0 });
    g.node({ mesh: 0, skin: 0 });
    g.scene();
    const s = read((await prepare(g.build())).section);
    expect(s.nodes.map((n) => [n.mesh, n.skin])).toEqual([
      [0, NONE],
      [1, 0],
    ]);
    expect(s.vertexSets.map((v) => v.joints)).toEqual([0, 1]);
  });

  it('refuses clips and skins that cannot be followed', async () => {
    const clip = (times: number[], more: object = {}): Uint8Array =>
      build((g) => {
        const input = g.accessor(Float32Array.from(times), 1);
        const output = g.accessor(Float32Array.of(0, 0, 0, 1, 1, 1), 3);
        g.add('animations', {
          samplers: [{ input, output, ...more }],
          channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
        });
      });
    expect(await errorOf(clip([0, 1]))).toBe('');
    expect(await errorOf(clip([1, 0]))).toMatch(/do not go forward/);
    expect(await errorOf(clip([0, NaN]))).toMatch(/do not go forward/);
    expect(await errorOf(clip([0, 1, 2]))).toMatch(/wrong number of values/);
    expect(await errorOf(clip([0, 1], { interpolation: 'CUBICSPLINE' }))).toMatch(/wrong number/);
    expect(await errorOf(clip([0, 1], { interpolation: 'OTHER' }))).toMatch(/unknown interpol/);
    const joint = build((g, part) => {
      Object.assign(part['attributes'] as object, {
        JOINTS_0: g.accessor(new Uint8Array(36).fill(4), 4),
        WEIGHTS_0: g.accessor(new Float32Array(36).fill(0.25), 4),
      });
      g.add('skins', { joints: [0] });
      Object.assign(g.json['nodes']?.[0] as object, { skin: 0 });
    });
    expect(await errorOf(joint)).toMatch(/joint that its skin does not have/);
  });
});

describe('materials and pictures', () => {
  it('carries all values', async () => {
    const { section, info } = await prepare(materials());
    const s = read(section);
    const [full, holes, mask, shadow, cloth, , bare] = s.materials;
    expect(s.materials.map((m) => m.name)).toEqual([
      'Full',
      'Holes',
      'material_2',
      'Shadow',
      'Cloth',
      'Never used',
      // For the part that has none.
      null,
    ]);
    expect([full?.alphaMode, holes?.alphaMode, mask?.alphaMode]).toEqual([2, 1, 1]);
    expect([full?.doubleSided, shadow?.unlit]).toEqual([1, 1]);
    near(full?.baseColor ?? [], [0.2, 0.4, 0.6, 0.8]);
    // Metal and roughness, emissive (4), normal scale, occlusion, cutoff, clear coat (3), index of
    // refraction, specular and its color.
    const own = [0.25, 0.75, 1, 0.5, 0.25, 4, 0.5, 0.3, 0.5, 0.9, 0.1, 2, 1.33, 0.7, 0.9, 0.8, 0.7];
    const usual = [1, 1, 0, 0, 0, 1, 1, 1, 0.25, 0, 0, 1, 1.5, 1, 1, 1, 1];
    near(full?.values ?? [], own);
    near(holes?.values ?? [], usual);
    expect(cloth?.values[12]).toBe(1000);
    expect(bare?.values.slice(0, 2)).toEqual([1, 1]);
    expect(full?.srgb).toEqual([124, 170, 203, 255, 255, 188, 137, 255]);
    expect(info.materials[0]).toEqual({
      name: 'Full',
      baseColor: '#7CAACBFF',
      metallic: 0.25,
      roughness: 0.75,
      emissive: '#FFBC89FF',
      emissiveIntensity: 4,
      opacity: 0.8,
      alphaMode: 'blend',
    });
  });

  it('has the textures and vertices that the materials use, and no others', async () => {
    const { section, pictures, warnings } = await prepare(materials());
    const s = read(section);
    const used = s.materials.map((m) => m.textures.filter((t) => t !== NONE).length);
    // An unlit material has only its color. The pictures of a material that nothing shows stay out.
    expect(used).toEqual([10, 0, 0, 1, 0, 0, 0]);
    expect(pictures.map((p) => [p.color, p.normal])).toEqual([
      [true, false],
      [false, false],
      [false, true],
    ]);
    expect(s.pictures).toBe(3);
    expect(warnings).toEqual(['Not carried over: KHR_materials_sheen (material "Cloth")']);
    const attributes = s.parts.map((p) =>
      Object.keys(s.vertexSets[p.vertices]?.attributes ?? {}).join(' '),
    );
    expect(attributes).toEqual([
      'position normal tangent uv uv1',
      'position normal uv uv1',
      'position normal uv',
      'position normal uv color',
      'position uv',
      'position normal uv',
      'position normal uv',
      'position normal uv',
      'position uv',
    ]);
    expect(s.parts[6]?.material).toBe(6);
  });

  it('keeps how a texture is read and moved', async () => {
    const s = read((await prepare(materials())).section);
    const of = (use: number) => s.textures[s.materials[0]?.textures[use] as number];
    expect(of(0)?.modes).toEqual([0, 0, 0, 1, 5]);
    expect(of(1)?.modes).toEqual([1, 1, 2, 0, 0]);
    expect(of(3)?.modes).toEqual([0, 0, 0, 1, 3]);
    near(of(2)?.transform ?? [], [2, 0, 0.1, 0, 3, 0.2]);
    const [c, d] = [Math.cos(0.7), Math.sin(0.7)];
    near(of(3)?.transform ?? [], [c, d, 1, -d, c, 2]);
    expect(of(4)?.modes[0]).toBe(1);
  });

  it('gives an image an entry for each way it is used', async () => {
    const glb = build((g, part) => {
      const bufferView = g.view(Uint8Array.of(1, 2));
      const source = g.add('images', { mimeType: 'image/png', bufferView });
      const texture = { index: g.add('textures', { source }) };
      part['material'] = g.add('materials', {
        pbrMetallicRoughness: { baseColorTexture: texture, metallicRoughnessTexture: texture },
        normalTexture: texture,
        occlusionTexture: texture,
        emissiveTexture: texture,
      });
    });
    const { section, pictures } = await prepare(glb);
    expect(pictures).toHaveLength(3);
    expect(pictures[0]).toEqual({
      color: true,
      normal: false,
      kind: 'file',
      bytes: Uint8Array.of(1, 2),
      mimeType: 'image/png',
    });
    expect(read(section).textures.map((t) => t.picture)).toEqual([0, 1, 2, 1, 0]);
  });

  it('reports pictures and coordinates it cannot use', async () => {
    const glb = build((g, part) => {
      const outside = g.add('textures', { source: g.add('images', { uri: 'paint.png' }) });
      const inside = g.add('textures', {
        source: g.add('images', { uri: 'data:image/png;base64,AQID' }),
      });
      part['material'] = g.add('materials', {
        name: 'Paint',
        pbrMetallicRoughness: { baseColorTexture: { index: outside } },
        emissiveTexture: { index: inside, texCoord: 3 },
        occlusionTexture: { index: inside },
      });
    });
    const { pictures, warnings } = await prepare(glb);
    const bytes = Uint8Array.of(1, 2, 3);
    expect(pictures).toEqual([
      { color: false, normal: false, kind: 'file', bytes, mimeType: 'image/png' },
    ]);
    expect(warnings).toEqual([
      'Not carried over: a picture that is not inside the file (material "Paint")',
      'Not carried over: texture coordinates number 3 (material "Paint")',
    ]);
  });

  it('names where a feature is used, and only counts many places', async () => {
    const glb = build((g) => {
      g.json['extensionsRequired'] = ['KHR_new'] as never;
      for (const name of ['A', 'B', 'C', 'D', 'E']) {
        g.node({ name, extensions: { KHR_lights_punctual: { light: 0 } } });
      }
      g.json['scenes'] = [{ nodes: [1, 2, 3, 4, 5] }];
    });
    expect((await prepare(glb)).warnings).toEqual([
      'Not carried over: KHR_lights_punctual (node "A", node "B", node "C" and 2 more)',
      'Not carried over: KHR_new (the file requires it)',
    ]);
  });
});

describe('decoders of the host', () => {
  function packed(): Uint8Array {
    const g = new GlbBuilder();
    const bufferView = g.view(Uint8Array.of(1, 2, 3));
    const count = 3;
    const attributes = { POSITION: 5, COLOR_0: 7, _OTHER: 9 };
    const item = (componentType: number, type: string, more = {}): number =>
      g.add('accessors', { componentType, type, count, ...more });
    g.mesh([
      {
        attributes: {
          POSITION: item(5126, 'VEC3'),
          COLOR_0: item(5121, 'VEC4', { normalized: true }),
        },
        indices: item(5123, 'SCALAR'),
        extensions: { KHR_draco_mesh_compression: { bufferView, attributes } },
      },
    ]);
    g.node({ mesh: 0 });
    g.scene();
    g.json['extensionsRequired'] = ['KHR_draco_mesh_compression'] as never;
    return g.build();
  }

  it('asks for Draco meshes by the names of glTF and keeps the types of the accessors', async () => {
    const asked: unknown[] = [];
    const s = read(
      (
        await prepare(packed(), {
          draco: (bytes, attributes) => {
            asked.push([...bytes], attributes);
            return Promise.resolve({
              indices: [2, 1, 0],
              attributes: {
                POSITION: [0, 0, 0, 1, 0, 0, 0, 1, 0],
                COLOR_0: [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 128],
              },
            });
          },
        })
      ).section,
    );
    expect(asked).toEqual([[1, 2, 3], { POSITION: 5, COLOR_0: 7 }]);
    expect(s.vertexSets[0]?.attributes['color']?.slice(0, 3)).toEqual([1, 1, 4]);
    expect(s.vertexSets[0]?.values('color').slice(8)).toEqual([255, 0, 0, 255]);
    // Without normals in the file, the triangle has its own: it faces away.
    expect(s.vertexSets[0]?.values('normal').slice(0, 3)).toEqual([0, 0, -1]);
  });

  it('names the extension that needs a decoder, and passes on what a decoder says', async () => {
    const error = 'it needs KHR_draco_mesh_compression, and no decoder for it is given';
    expect(await errorOf(packed())).toBe(error);
    const draco = (): Promise<never> => Promise.reject(new Error('bad bytes'));
    expect(await errorOf(packed(), { draco })).toBe('it cannot be read: bad bytes');
    const empty = () => Promise.resolve({ indices: [], attributes: { POSITION: [], COLOR_0: [] } });
    expect(await errorOf(packed(), { draco: empty })).toBe('mesh 0 has empty Draco data');
  });

  it('decodes Basis Universal pictures, or takes the other picture of the texture', async () => {
    const image = (g: GlbBuilder, mimeType: string, byte: number): number =>
      g.add('images', { mimeType, bufferView: g.view(Uint8Array.of(byte)) });
    const glb = (more: object = {}): Uint8Array =>
      build((g, part) => {
        const source = image(g, 'image/ktx2', 9);
        image(g, 'image/png', 8);
        const index = g.add('textures', {
          ...more,
          extensions: { KHR_texture_basisu: { source } },
        });
        part['material'] = g.add('materials', { emissiveTexture: { index } });
      });
    const data = Uint8Array.of(9, 0, 0, 255);
    const basis: ModelDecoders['basis'] = (bytes) => {
      expect([...bytes]).toEqual([9]);
      return Promise.resolve({ width: 1, height: 1, data });
    };
    expect((await prepare(glb(), { basis })).pictures).toEqual([
      { color: true, normal: false, kind: 'pixels', width: 1, height: 1, data },
    ]);
    const other = (await prepare(glb({ source: 1 }))).pictures[0];
    expect(other).toMatchObject({ kind: 'file', bytes: Uint8Array.of(8) });
    expect(await errorOf(glb())).toBe(
      'it needs KHR_texture_basisu, and no decoder for it is given',
    );
  });
});

describe('meshopt compression', () => {
  // Made with the encoder of meshoptimizer 1.1.1. `native/tools/model-packed.mts` makes whole files,
  // and `model-compare.mts` compares them with its decoder.
  const TRIANGLES = 'e1f010fefff00cff020202007687566778a9866589689801690000';
  const SEQUENCE = 'd100040481b51802040300000000';
  const VERTICES = [
    'a000000700ffff80804040404020202020202020ff0000002010101001380080007c0000053333cccfffffff' +
      'ffffffffffff33000000ffff053807e01f7e7d7e7d7e80000000000000000000000000000000000000000000' +
      '0000000000000000000000000000',
    'a13a5a00000080804040404020202020202020201010100106007d0100c864ffffffffffff0200ff053817e0' +
      '5f7f7e7f7e7f81000000000000000000000000000000000000000000000000000101',
  ];
  const DIRECTIONS =
    'a0013f0000006c9257013f000000706f45000000000000000000000000000000000000000000000000000000' +
    '000000007f7f00';
  const ROTATIONS =
    'a0013f0000004c9773013f000000366d640103000000bf01030000002c0103000000c001030000002d010d00' +
    '00000300000000000000000000000000000000000000000000000000000000000000ff1f';
  const FLOATS =
    'a001300000000f0000013000000011013000000010012000000001200000000130000000110001300000009f' +
    '01100000000130000000110000000000000000000000000000000000000000080000fdfcfffffd002000fd';
  const COLORS = 'a1ff004ccd009c66007e00007d7f00000000000000000000000000000000000000407fc1ff00';

  const decode = (
    hex: string,
    count: number,
    stride: number,
    mode: MeshoptMode,
    filter: MeshoptFilter = 'NONE',
  ): ArrayBuffer => {
    const bytes = Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16));
    return decodeMeshopt(bytes, count, stride, mode, filter).buffer as ArrayBuffer;
  };

  it('unpacks triangles and lists of indices', () => {
    const triangles = [0, 1, 2, 2, 1, 3, 4, 6, 5, 7, 8, 9];
    expect([...new Uint16Array(decode(TRIANGLES, 12, 2, 'TRIANGLES'))]).toEqual(triangles);
    expect([...new Uint32Array(decode(TRIANGLES, 12, 4, 'TRIANGLES'))]).toEqual(triangles);
    const list = [0, 1, 2, 100000, 1, 2, 99999];
    expect([...new Uint32Array(decode(SEQUENCE, 7, 4, 'INDICES'))]).toEqual(list);
  });

  it('unpacks vertices of both versions', () => {
    const vertices = Array.from({ length: 20 }, (_, i) => [i / 4, (i * i) % 7]).flat();
    for (const hex of VERTICES) {
      expect([...new Float32Array(decode(hex, 20, 8, 'ATTRIBUTES'))]).toEqual(vertices);
    }
  });

  it('applies the filters', () => {
    const directions = new Int8Array(decode(DIRECTIONS, 4, 4, 'ATTRIBUTES', 'OCTAHEDRAL'));
    expect([...directions]).toEqual([0, 127, 0, 0, 76, -102, 0, 0, 0, 0, -127, 0, 60, 76, -82, 0]);
    const rotations = new Int16Array(decode(ROTATIONS, 4, 8, 'ATTRIBUTES', 'QUATERNION'));
    const expected = [0, 0, 0, 1, 0.6, 0, 0, 0.8, 0, 0.8, -0.6, 0, 0.5, 0.5, 0.5, -0.5];
    rotations.forEach((v, i) => expect(v / 32767).toBeCloseTo(expected[i] as number, 3));
    const floats = new Float32Array(decode(FLOATS, 2, 12, 'ATTRIBUTES', 'EXPONENTIAL'));
    expect([...floats]).toEqual([1, -0.5, 1024, 0, 2 ** -10, -3]);
    const colors = new Uint8Array(decode(COLORS, 3, 4, 'ATTRIBUTES', 'COLOR'));
    expect([...colors]).toEqual([254, 1, 0, 255, 51, 102, 153, 128, 255, 255, 255, 0]);
  });

  it('refuses damaged data', () => {
    const damaged = /damaged/;
    expect(() => decode(TRIANGLES.slice(0, -2), 12, 2, 'TRIANGLES')).toThrow(damaged);
    expect(() => decode(TRIANGLES, 18, 2, 'TRIANGLES')).toThrow(damaged);
    expect(() => decode(TRIANGLES, 12, 2, 'ATTRIBUTES')).toThrow(damaged);
    expect(() => decode(TRIANGLES, 12, 3, 'TRIANGLES')).toThrow(damaged);
    expect(() => decode(SEQUENCE, 6, 4, 'INDICES')).toThrow(damaged);
    expect(() => decode(SEQUENCE, 8, 4, 'INDICES')).toThrow(damaged);
    for (const hex of VERTICES) {
      expect(() => decode(hex, 80, 8, 'ATTRIBUTES')).toThrow(damaged);
      expect(() => decode(hex, 20, 12, 'ATTRIBUTES')).toThrow(damaged);
      // Asks for no memory that the data cannot fill.
      expect(() => decode(hex, 1 << 24, 256, 'ATTRIBUTES')).toThrow(damaged);
    }
  });
});

describe('every file', () => {
  it('gives the same bytes every time', async () => {
    for (const make of Object.values(SAMPLES)) {
      const first = await prepareModel(make(), { scale: 1 });
      expect(first.ok).toBe(true);
      expect(await prepareModel(make(), { scale: 1 })).toEqual(first);
    }
  });

  it('may be a .gltf with its data inside', async () => {
    expect((await prepare(sample('text'))).info.triangles).toBe(1);
  });

  it('is refused when it is not a glTF file', async () => {
    const letters = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));
    const none = 'it is not a glTF 2.0 file (.glb or .gltf)';
    expect(await errorOf(new Uint8Array(0))).toBe(none);
    expect(await errorOf(letters('hello'))).toBe(none);
    expect(await errorOf(letters('[]'))).toBe(none);
    expect(await errorOf(letters('{"asset":{"version":"1.0"}}'))).toBe('it is not a glTF 2.0 file');
    const old = sample('empty');
    old[4] = 1;
    expect(await errorOf(old)).toBe('it is not a glTF 2.0 file');
    const good = sample('skinned');
    expect(await errorOf(good.subarray(0, good.length - 8))).toBe('the file is cut off');
    const apart = { buffers: [{ uri: 'body.bin' }], bufferViews: [{ buffer: 0, byteLength: 36 }] };
    const accessors = [{ bufferView: 0, componentType: 5126, type: 'VEC3', count: 3 }];
    const meshes = [{ primitives: [{ attributes: { POSITION: 0 } }] }];
    const file = { asset: { version: '2.0' }, nodes: [{ mesh: 0 }], meshes, accessors, ...apart };
    expect(await errorOf(letters(JSON.stringify(file)))).toBe(
      'its data is in another file ("body.bin")',
    );
  });

  it('never breaks the tool, however it is damaged', { timeout: 60_000 }, async () => {
    const random = seededRandom(1);
    let refused = 0;
    let prepared = 0;
    const names = Object.keys(SAMPLES).filter((n) => n !== 'large');
    for (let i = 0; i < 4000; i++) {
      const file = damage(sample(names[i % names.length] as string), random);
      const r = await prepareModel(file, { scale: 1 });
      if (r.ok) prepared++;
      else refused++;
    }
    expect(refused).toBeGreaterThan(1000);
    expect(prepared).toBeGreaterThan(500);
  });
});
