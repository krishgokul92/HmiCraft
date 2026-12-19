import { createAssetMeta, loadProject } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import {
  FALLBACK_NAME,
  GltfError,
  decodeDataUri,
  gltfStats,
  importGltf,
  isGlb,
  parseGltf,
  placeholderPng,
  sniffImageMime,
  writeGlb,
  type GltfObject,
  type GltfResolver,
} from './gltf';
import { imageSize } from './image-size';

// ---- fixtures built in the test ---------------------------------------------------------------

/** Collects binary data, 4-byte aligned, and hands out bufferView ranges. */
class Bin {
  private readonly parts: number[] = [];

  add(bytes: Uint8Array | number[]): { byteOffset: number; byteLength: number } {
    while (this.parts.length % 4 !== 0) this.parts.push(0);
    const byteOffset = this.parts.length;
    for (const b of bytes) this.parts.push(b);
    return { byteOffset, byteLength: bytes.length };
  }

  floats(values: number[]): { byteOffset: number; byteLength: number } {
    const dv = new DataView(new ArrayBuffer(values.length * 4));
    values.forEach((v, i) => dv.setFloat32(i * 4, v, true));
    return this.add(new Uint8Array(dv.buffer));
  }

  shorts(values: number[]): { byteOffset: number; byteLength: number } {
    const dv = new DataView(new ArrayBuffer(values.length * 2));
    values.forEach((v, i) => dv.setUint16(i * 2, v, true));
    return this.add(new Uint8Array(dv.buffer));
  }

  get bytes(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  return b;
}

function jpeg(width: number, height: number): Uint8Array {
  const b = new Uint8Array(2 + 18 + 19);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  b.set([0xff, 0xc0, 0x00, 0x11, 0x08], 20);
  const dv = new DataView(b.buffer);
  dv.setUint16(25, height);
  dv.setUint16(27, width);
  return b;
}

function ktx2(width: number, height: number, levels: number): Uint8Array {
  const b = new Uint8Array(80 + Math.max(1, levels) * 24);
  b.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(b.buffer);
  [0, 1, width, height, 0, 0, 1, levels, 1].forEach((v, i) => dv.setUint32(12 + i * 4, v, true));
  return b;
}

const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

/** A self-contained GLB fixture with meshes, a node tree, materials, clips and textures. */
function richGltf(): { json: GltfObject; bin: Uint8Array } {
  const bin = new Bin();
  const views = [
    bin.floats(new Array<number>(24).fill(0.5)), // 0: box positions
    bin.shorts(new Array<number>(36).fill(0)), // 1: box indices
    bin.floats(new Array<number>(18).fill(0.25)), // 2: strip positions
    bin.floats([0, 1, 2.5]), // 3: clip 0 input
    bin.floats([0, 0.5, 1.25]), // 4: clip 1 input (no max)
    bin.floats(new Array<number>(9).fill(0)), // 5: clip output
    bin.add(png(256, 128)), // 6
    bin.add(jpeg(64, 64)), // 7
    bin.add(png(1024, 1024)), // 8: an image no material uses
  ];
  const bytes = bin.bytes;
  const json: GltfObject = {
    asset: { version: '2.0', generator: 'test' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { name: 'Body', mesh: 0, children: [1, 2] },
      { name: 'DoorFL', mesh: 0, translation: [2, 0, 0] },
      { mesh: 1 },
      { name: 'Unused', mesh: 0 },
    ],
    meshes: [
      { name: 'box', primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] },
      {
        name: 'strip',
        primitives: [
          { attributes: { POSITION: 2 }, mode: 5, material: 1 },
          { attributes: { POSITION: 2 }, mode: 1 },
        ],
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 8,
        type: 'VEC3',
        min: [-1, -1, -1],
        max: [1, 1, 1],
      },
      { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' },
      {
        bufferView: 2,
        componentType: 5126,
        count: 6,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [0.5, 0.5, 0.5],
      },
      { bufferView: 3, componentType: 5126, count: 3, type: 'SCALAR', min: [0], max: [2.5] },
      { bufferView: 4, componentType: 5126, count: 3, type: 'SCALAR' },
      { bufferView: 5, componentType: 5126, count: 3, type: 'VEC3' },
    ],
    materials: [
      { name: 'Paint', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { normalTexture: { index: 1 } },
      { name: 'Paint' },
    ],
    textures: [{ source: 0 }, { source: 1, sampler: 0 }, { source: 2 }],
    samplers: [{ minFilter: 9729 }],
    images: [
      { bufferView: 6, mimeType: 'image/png' },
      { bufferView: 7, mimeType: 'image/jpeg' },
      { bufferView: 8, mimeType: 'image/png' },
    ],
    animations: [
      {
        name: 'DoorsOpen',
        samplers: [{ input: 3, output: 5 }],
        channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }],
      },
      {
        samplers: [{ input: 4, output: 5 }],
        channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }],
      },
    ],
    bufferViews: views.map((v) => ({ buffer: 0, ...v })),
    buffers: [{ byteLength: bytes.length }],
  };
  return { json, bin: bytes };
}

async function failure(promise: Promise<unknown>): Promise<GltfError> {
  try {
    await promise;
  } catch (e) {
    if (e instanceof GltfError) return e;
    throw e;
  }
  throw new Error('expected a GltfError');
}

function syncFailure(fn: () => unknown): GltfError {
  try {
    fn();
  } catch (e) {
    if (e instanceof GltfError) return e;
    throw e;
  }
  throw new Error('expected a GltfError');
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const gltfText = (json: GltfObject): Uint8Array => text(JSON.stringify(json));

function resolverFor(files: Record<string, Uint8Array>): GltfResolver & { calls: string[] } {
  const calls: string[] = [];
  const fn = (path: string): Promise<Uint8Array | null> => {
    calls.push(path);
    return Promise.resolve(files[path] ?? null);
  };
  return Object.assign(fn, { calls });
}

// ---- tests --------------------------------------------------------------------------------------

describe('02.12 glTF import: GLB container', () => {
  it('02.12 writeGlb writes the header, a space-padded JSON chunk and a zero-padded BIN chunk', () => {
    const glb = writeGlb({ asset: { version: '2.0' } }, Uint8Array.from([1, 2, 3, 4, 5]));
    const dv = new DataView(glb.buffer);
    const jsonLength = dv.getUint32(12, true);
    expect(isGlb(glb)).toBe(true);
    expect(dv.getUint32(4, true)).toBe(2);
    expect(dv.getUint32(8, true)).toBe(glb.length);
    expect(jsonLength % 4).toBe(0);
    expect(dv.getUint32(16, true)).toBe(0x4e4f534a);
    expect(glb[20 + jsonLength - 1]).toBe(0x20);
    const binAt = 20 + jsonLength;
    expect(dv.getUint32(binAt, true)).toBe(8);
    expect(dv.getUint32(binAt + 4, true)).toBe(0x004e4942);
    expect([...glb.subarray(binAt + 8)]).toEqual([1, 2, 3, 4, 5, 0, 0, 0]);
    const parsed = parseGltf(glb);
    expect(parsed.container).toBe('glb');
    expect([...(parsed.bin ?? [])]).toEqual([1, 2, 3, 4, 5, 0, 0, 0]);
    expect(writeGlb({ asset: { version: '2.0' } }, null).length).toBe(20 + jsonLength);
  });

  it('02.12 tolerates a JSON chunk padded with NULs instead of spaces', () => {
    const glb = writeGlb({ asset: { version: '2.0' }, nodes: [{ name: 'N' }] }, null);
    const jsonLength = new DataView(glb.buffer).getUint32(12, true);
    let padded = 0;
    for (let i = 20 + jsonLength - 1; glb[i] === 0x20; i--) {
      glb[i] = 0;
      padded++;
    }
    expect(padded).toBeGreaterThan(0);
    expect(parseGltf(glb).json['nodes']).toEqual([{ name: 'N' }]);
  });

  it('02.12 the stats go into createAssetMeta as they are and validate', async () => {
    const result = await importGltf(writeGlb(richGltf().json, richGltf().bin));
    const { store } = loadProject([]);
    const cmd = createAssetMeta('assets/models/car.glb', { kind: 'model', stats: result.stats });
    store.apply(cmd);
    expect(store.getDoc(cmd.result.assetId)?.data['stats']).toEqual(result.stats);
    expect(store.validate([cmd.result.assetId]).filter((p) => p.severity !== 'info')).toEqual([]);
  });

  it('02.12 a self-contained .glb is stored as-is, with its stats', async () => {
    const { json, bin } = richGltf();
    const glb = writeGlb(json, bin);
    const result = await importGltf(glb);
    expect(result.packed).toBe(false);
    expect(result.glb).toBe(glb);
    expect(result.missing).toEqual([]);
    expect(result.stats).toEqual({
      triangles: 28,
      materials: ['Paint', 'material_1'],
      nodes: ['Body', 'DoorFL', 'node_2'],
      clips: ['DoorsOpen', 'animation_1'],
      textureMB: 0.18,
      maxTextureSize: 256,
      bounds: { min: [-1, -1, -1], max: [3, 1, 1] },
    });
  });
});

describe('02.12 glTF import: stats', () => {
  const report = gltfStats({ ...richGltf(), container: 'glb' });

  it('02.12 triangles count each mesh once per node of the default scene, per primitive mode', () => {
    // Body (12) + DoorFL (12, same mesh) + node 2 (strip: 6 − 2 = 4, lines: 0); "Unused" is in no scene.
    expect(report.stats.triangles).toBe(28);
  });

  it('02.12 materials, nodes and clips: names in order, stable fallbacks for unnamed ones, reported', () => {
    expect(report.stats.materials).toEqual(['Paint', 'material_1']);
    expect(report.stats.nodes).toEqual(['Body', 'DoorFL', 'node_2']);
    expect(report.stats.clips).toEqual(['DoorsOpen', 'animation_1']);
    expect(report.clips).toEqual([
      { name: 'DoorsOpen', durationSec: 2.5 },
      { name: 'animation_1', durationSec: 1.25 },
    ]);
    expect(report.warnings).toEqual([
      '1 material has no name; listed as material_1',
      'Several materials are named "Paint"; an override of "Paint" applies to all of them',
      '1 node has no name; listed as node_2',
      '1 clip has no name; listed as animation_1',
    ]);
    expect(FALLBACK_NAME.clip(3)).toBe('animation_3');
  });

  it('02.12 textureMB: images used by materials, RGBA8, ×4/3 with mipmapping samplers', () => {
    expect(report.textures).toEqual([
      {
        image: 0,
        label: 'images[0]',
        mimeType: 'image/png',
        width: 256,
        height: 128,
        mipmaps: true,
        bytes: 174763,
      },
      {
        image: 1,
        label: 'images[1]',
        mimeType: 'image/jpeg',
        width: 64,
        height: 64,
        mipmaps: false,
        bytes: 16384,
      },
    ]);
    expect(report.stats.textureMB).toBe(0.18);
    expect(report.maxTextureSize).toBe(256);
    expect(report.stats.maxTextureSize).toBe(256);
  });

  it('02.12 bounds of the default scene from POSITION min/max and node transforms', () => {
    expect(report.bounds).toEqual({ min: [-1, -1, -1], max: [3, 1, 1] });
    expect(report.stats.bounds).toEqual(report.bounds);
  });

  it('02.12 GPU instancing multiplies triangles; without scenes every root node counts', () => {
    const report2 = gltfStats({
      container: 'gltf',
      bin: null,
      json: {
        asset: { version: '2.0' },
        extensionsUsed: ['EXT_mesh_gpu_instancing'],
        nodes: [
          { mesh: 0, extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } },
          {
            name: 'parent',
            children: [2],
            matrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 10, 0, 1],
          },
          { name: 'child', mesh: 0, rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] },
        ],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
        accessors: [
          { componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 0, 0] },
          { componentType: 5126, count: 50, type: 'VEC3' },
        ],
      },
    });
    expect(report2.stats.triangles).toBe(50 + 1);
    expect(report2.stats.nodes).toEqual(['node_0', 'parent', 'child']);
    // The child is turned 90° about Z (x → y) and scaled ×2 and moved up 10 by its parent.
    expect(report2.bounds?.min.map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([0, 0, 0]);
    expect(report2.bounds?.max.map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([1, 12, 0]);
    // The meta keeps them to 4 decimals, without rounding noise or negative zeros.
    expect(report2.stats.bounds).toEqual({ min: [0, 0, 0], max: [1, 12, 0] });
  });

  it('02.12 KHR_mesh_quantization: normalized POSITION bounds are scaled to [-1, 1]', () => {
    const r = gltfStats({
      container: 'gltf',
      bin: null,
      json: {
        asset: { version: '2.0' },
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [
          {
            componentType: 5122,
            normalized: true,
            count: 3,
            type: 'VEC3',
            min: [-32767, 0, 0],
            max: [32767, 16384, 0],
          },
        ],
      },
    });
    expect(r.bounds?.min).toEqual([-1, 0, 0]);
    expect(r.bounds?.max[1]).toBeCloseTo(0.5, 3);
    expect(r.stats.bounds).toEqual({ min: [-1, 0, 0], max: [1, 0.5, 0] });
  });

  it('02.12 an empty glTF has zero stats and no bounds; unknown required extensions are reported', () => {
    const r = gltfStats({
      container: 'gltf',
      bin: null,
      json: {
        asset: { version: '2.0' },
        extensionsRequired: ['VENDOR_magic', 'KHR_texture_basisu'],
      },
    });
    expect(r.stats).toEqual({
      triangles: 0,
      materials: [],
      nodes: [],
      clips: [],
      textureMB: 0,
      maxTextureSize: 0,
    });
    expect(r.bounds).toBeNull();
    expect(r.warnings).toEqual([
      'The file requires the VENDOR_magic extension, which HmiCraft may not support; it may not load',
    ]);
  });

  it('02.12 a clip whose input accessor has no max and no readable data is reported', () => {
    const r = gltfStats({
      container: 'gltf',
      bin: null,
      json: {
        asset: { version: '2.0' },
        accessors: [{ componentType: 5126, count: 2, type: 'SCALAR' }],
        animations: [{ name: 'Wave', samplers: [{ input: 0, output: 0 }], channels: [] }],
      },
    });
    expect(r.clips).toEqual([{ name: 'Wave', durationSec: 0 }]);
    expect(r.warnings).toEqual([
      'The length of clip "Wave" could not be read (an input accessor has no max)',
    ]);
  });
});

describe('02.12 glTF import: packing a .gltf into one .glb', () => {
  function externalGltf(): {
    json: GltfObject;
    files: Record<string, Uint8Array>;
    binA: Uint8Array;
    binB: Uint8Array;
  } {
    const a = new Bin();
    a.floats([0, 0, 0, 1, 0, 0, 1, 1, 0]);
    a.shorts([0, 1, 2]);
    const binA = a.bytes; // 42 bytes: the next buffer must be realigned
    const b = new Bin();
    b.floats([0, 4]);
    const binB = b.bytes;
    const files = {
      'model.bin': binA,
      'textures/paint base.png': png(512, 256),
      'env.ktx2': ktx2(1024, 1024, 11),
    };
    const json: GltfObject = {
      asset: { version: '2.0' },
      extensionsUsed: [
        'KHR_draco_mesh_compression',
        'KHR_texture_basisu',
        'KHR_materials_clearcoat',
      ],
      extensionsRequired: ['KHR_draco_mesh_compression', 'KHR_texture_basisu'],
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'Tri', mesh: 0 }],
      meshes: [
        {
          primitives: [
            {
              attributes: { POSITION: 0 },
              indices: 1,
              material: 0,
              extensions: {
                KHR_draco_mesh_compression: { bufferView: 1, attributes: { POSITION: 0 } },
              },
            },
          ],
        },
      ],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: 'VEC3',
          min: [0, 0, 0],
          max: [1, 1, 0],
        },
        { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
        { bufferView: 2, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [4] },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: 36 },
        { buffer: 0, byteOffset: 36, byteLength: 6 },
        { buffer: 1, byteLength: 8 },
      ],
      buffers: [
        { uri: 'model.bin', byteLength: binA.length },
        { uri: `data:application/octet-stream;base64,${base64(binB)}`, byteLength: binB.length },
      ],
      materials: [
        {
          name: 'Paint',
          pbrMetallicRoughness: {
            baseColorTexture: { index: 0 },
            metallicRoughnessTexture: { index: 1 },
          },
          extensions: { KHR_materials_clearcoat: { clearcoatTexture: { index: 2 } } },
        },
      ],
      textures: [
        { source: 0 },
        { source: 1, sampler: 0 },
        { source: 0, extensions: { KHR_texture_basisu: { source: 2 } } },
      ],
      samplers: [{ minFilter: 9987 }],
      images: [
        { uri: 'textures/paint%20base.png' },
        { uri: `data:image/jpeg;base64,${base64(jpeg(32, 16))}` },
        { uri: 'env.ktx2' },
      ],
      animations: [
        {
          name: 'Spin',
          samplers: [{ input: 2, output: 2 }],
          channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }],
        },
      ],
    };
    return { json, files, binA, binB };
  }

  it('02.12 buffers, external images and data: URIs move into the BIN chunk; extensions stay', async () => {
    const { json, files, binA, binB } = externalGltf();
    const resolve = resolverFor(files);
    const result = await importGltf(gltfText(json), { resolve });
    expect(resolve.calls).toEqual(['model.bin', 'textures/paint base.png', 'env.ktx2']);
    expect(result.packed).toBe(true);
    expect(result.missing).toEqual([]);
    expect(result.warnings).toEqual([]);
    const packed = parseGltf(result.glb);
    const bin = packed.bin ?? new Uint8Array();
    const out = packed.json;
    expect(out['buffers']).toEqual([{ byteLength: 85 + 3 + 39 + 1 + 344 }]);
    expect(out['bufferViews']).toEqual([
      { buffer: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 6 },
      { buffer: 0, byteOffset: 44, byteLength: 8 },
      { buffer: 0, byteOffset: 52, byteLength: 33 },
      { buffer: 0, byteOffset: 88, byteLength: 39 },
      { buffer: 0, byteOffset: 128, byteLength: 344 },
    ]);
    expect(out['images']).toEqual([
      { bufferView: 3, mimeType: 'image/png' },
      { bufferView: 4, mimeType: 'image/jpeg' },
      { bufferView: 5, mimeType: 'image/ktx2' },
    ]);
    expect([...bin.subarray(0, 42)]).toEqual([...binA]);
    expect([...bin.subarray(44, 52)]).toEqual([...binB]);
    expect(imageSize(bin.subarray(52, 85))).toEqual({ width: 512, height: 256 });
    for (const key of [
      'meshes',
      'materials',
      'textures',
      'extensionsUsed',
      'extensionsRequired',
      'accessors',
      'animations',
    ])
      expect(out[key]).toEqual(json[key]);
    expect(result.stats).toEqual({
      triangles: 1,
      materials: ['Paint'],
      nodes: ['Tri'],
      clips: ['Spin'],
      // 512×256 PNG and 32×16 JPEG with mipmaps, 1024² KTX2 with 11 stored levels.
      textureMB: 6,
      maxTextureSize: 1024,
      bounds: { min: [0, 0, 0], max: [1, 1, 0] },
    });
    expect(result.clips).toEqual([{ name: 'Spin', durationSec: 4 }]);
    expect(result.textures.map((t) => [t.label, t.width, t.mipmaps, t.bytes])).toEqual([
      ['images[0]', 512, true, 699051],
      ['images[1]', 32, true, 2731],
      ['images[2]', 1024, true, 5592405],
    ]);
    expect(result.maxTextureSize).toBe(1024);
  });

  it('02.12 meshopt: compressed ranges move into the BIN buffer, fallback buffers stay separate', async () => {
    const json: GltfObject = {
      asset: { version: '2.0' },
      extensionsUsed: ['EXT_meshopt_compression'],
      extensionsRequired: ['EXT_meshopt_compression'],
      buffers: [
        { byteLength: 24, extensions: { EXT_meshopt_compression: { fallback: true } } },
        { uri: 'a.bin', byteLength: 6 },
        { uri: 'compressed.bin', byteLength: 10 },
      ],
      bufferViews: [
        {
          buffer: 0,
          byteLength: 24,
          byteStride: 12,
          extensions: {
            EXT_meshopt_compression: {
              buffer: 2,
              byteOffset: 2,
              byteLength: 8,
              byteStride: 12,
              count: 2,
              mode: 'ATTRIBUTES',
            },
          },
        },
        { buffer: 1, byteLength: 6 },
      ],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 2,
          type: 'VEC3',
          min: [0, 0, 0],
          max: [1, 1, 1],
        },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }] }],
      nodes: [{ name: 'Points', mesh: 0 }],
    };
    const resolve = resolverFor({
      'a.bin': Uint8Array.from([1, 2, 3, 4, 5, 6]),
      'compressed.bin': Uint8Array.from([9, 9, 7, 7, 7, 7, 7, 7, 7, 7]),
    });
    const result = await importGltf(gltfText(json), { resolve });
    const out = parseGltf(result.glb);
    expect(out.json['buffers']).toEqual([
      { byteLength: 18 },
      { byteLength: 24, extensions: { EXT_meshopt_compression: { fallback: true } } },
    ]);
    expect(out.json['bufferViews']).toEqual([
      {
        buffer: 1,
        byteLength: 24,
        byteStride: 12,
        extensions: {
          EXT_meshopt_compression: {
            buffer: 0,
            byteOffset: 10,
            byteLength: 8,
            byteStride: 12,
            count: 2,
            mode: 'ATTRIBUTES',
          },
        },
      },
      { buffer: 0, byteLength: 6 },
    ]);
    expect([...(out.bin ?? new Uint8Array()).subarray(8, 18)]).toEqual([
      9, 9, 7, 7, 7, 7, 7, 7, 7, 7,
    ]);
    expect(result.stats.triangles).toBe(0);
  });

  it('02.12 a .glb that points at external files is repacked', async () => {
    const bin = new Bin();
    const v = bin.floats([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const json: GltfObject = {
      asset: { version: '2.0' },
      buffers: [{ byteLength: bin.bytes.length }],
      bufferViews: [{ buffer: 0, ...v }],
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
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
      nodes: [{ mesh: 0 }],
      materials: [{ name: 'M', emissiveTexture: { index: 0 } }],
      textures: [{ source: 0 }],
      images: [{ uri: 'tex.png' }],
    };
    const result = await importGltf(writeGlb(json, bin.bytes), {
      resolve: resolverFor({ 'tex.png': png(8, 8) }),
    });
    expect(result.packed).toBe(true);
    const out = parseGltf(result.glb).json;
    expect(out['images']).toEqual([{ bufferView: 1, mimeType: 'image/png' }]);
    expect(result.textures.map((t) => t.width)).toEqual([8]);
  });

  it('02.12 missing buffers fail with the list of missing files', async () => {
    const { json } = externalGltf();
    const error = await failure(importGltf(gltfText(json), { resolve: resolverFor({}) }));
    expect(error.code).toBe('missingFiles');
    expect(error.missing).toEqual(['model.bin', 'textures/paint base.png', 'env.ktx2']);
    expect(error.message).toBe('Missing 3 files: model.bin, textures/paint base.png, env.ktx2');
    const noResolver = await failure(importGltf(gltfText(json)));
    expect(noResolver.code).toBe('missingFiles');
  });

  it('02.12 a missing image gets a placeholder and is reported, or fails on request', async () => {
    const { json, files } = externalGltf();
    const partial = { ...files };
    delete partial['env.ktx2'];
    const result = await importGltf(gltfText(json), { resolve: resolverFor(partial) });
    expect(result.missing).toEqual(['env.ktx2']);
    expect(result.warnings).toEqual(['env.ktx2 is missing; a placeholder texture was embedded']);
    const out = parseGltf(result.glb);
    expect(out.json['images']).toEqual([
      { bufferView: 3, mimeType: 'image/png' },
      { bufferView: 4, mimeType: 'image/jpeg' },
      { bufferView: 5, mimeType: 'image/png' },
    ]);
    expect(result.textures[2]).toMatchObject({ width: 1, height: 1 });
    const strict = await failure(
      importGltf(gltfText(json), { resolve: resolverFor(partial), missingImages: 'fail' }),
    );
    expect(strict.missing).toEqual(['env.ktx2']);
  });

  it('02.12 URLs are not downloaded: they count as missing', async () => {
    const json: GltfObject = {
      asset: { version: '2.0' },
      images: [{ uri: 'https://example.com/a.png' }],
    };
    const result = await importGltf(gltfText(json), { resolve: resolverFor({}) });
    expect(result.missing).toEqual(['https://example.com/a.png']);
    expect(result.warnings[0]).toBe(
      'images[0] points at https://example.com/a.png; URLs are not downloaded',
    );
  });
});

describe('02.12 glTF import: invalid files', () => {
  it('02.12 rejects files that are not glTF, glTF 1.0 and too-new versions', () => {
    expect(syncFailure(() => parseGltf(png(4, 4))).code).toBe('notGltf');
    expect(syncFailure(() => parseGltf(text('{"hello": 1}'))).message).toBe(
      'Not a glTF 2.0 file: "asset.version" is missing',
    );
    expect(syncFailure(() => parseGltf(text('{"asset":{"version":"1.0"}}'))).code).toBe(
      'unsupportedVersion',
    );
    expect(syncFailure(() => parseGltf(text('{"meshes":{"a":{}}}'))).code).toBe(
      'unsupportedVersion',
    );
    expect(
      syncFailure(() => parseGltf(text('{"asset":{"version":"2.0","minVersion":"2.1"}}'))).message,
    ).toBe('This file needs glTF 2.1; only 2.0 is supported');
    const v1 = writeGlb({ asset: { version: '2.0' } }, null);
    new DataView(v1.buffer).setUint32(4, 1, true);
    expect(syncFailure(() => parseGltf(v1)).message).toBe(
      'This is a glTF 1.0 binary; only glTF 2.0 is supported (convert it, e.g. with Blender)',
    );
  });

  it('02.12 rejects truncated GLBs, broken JSON and a BIN chunk shorter than its buffer', async () => {
    const { json, bin } = richGltf();
    const glb = writeGlb(json, bin);
    const cut = syncFailure(() => parseGltf(glb.subarray(0, glb.length - 10)));
    expect(cut.code).toBe('truncated');
    expect(cut.message).toBe(
      `The file is truncated: the GLB header declares ${glb.length} bytes, but there are ${glb.length - 10}`,
    );
    expect(syncFailure(() => parseGltf(glb.subarray(0, 8))).code).toBe('truncated');
    expect(syncFailure(() => parseGltf(text('{"asset": '))).code).toBe('invalidJson');
    const short = writeGlb({ ...json, buffers: [{ byteLength: bin.length + 64 }] }, bin);
    expect((await failure(importGltf(short))).code).toBe('truncated');
    const bad = await failure(
      importGltf(
        gltfText({
          asset: { version: '2.0' },
          buffers: [{ uri: 'a.bin', byteLength: 10 }],
        }),
        { resolve: resolverFor({ 'a.bin': Uint8Array.from([1, 2, 3]) }) },
      ),
    );
    expect(bad.message).toBe('a.bin has 3 bytes, but buffers[0] declares 10');
  });

  it('02.12 rejects bad indices, out-of-range bufferViews and node cycles', async () => {
    const { json, bin } = richGltf();
    const withNodes = (nodes: unknown[]): Uint8Array => writeGlb({ ...json, nodes }, bin);
    expect((await failure(importGltf(withNodes([{ mesh: 9 }])))).message).toBe(
      'nodes[0].mesh refers to mesh 9, but there are 2',
    );
    expect((await failure(importGltf(withNodes([{ children: [0] }])))).message).toBe(
      'The node hierarchy has a cycle at nodes[0]',
    );
    const views = writeGlb(
      { ...json, bufferViews: [{ buffer: 0, byteOffset: bin.length, byteLength: 4 }] },
      bin,
    );
    expect((await failure(importGltf(views))).message).toBe(
      `bufferViews[0] ends at byte ${bin.length + 4}, past the end of buffers[0]`,
    );
    expect(
      syncFailure(() =>
        gltfStats({ container: 'gltf', bin: null, json: { asset: { version: '2.0' }, nodes: {} } }),
      ).message,
    ).toBe('"nodes" must be an array');
  });
});

describe('02.12 glTF import: helpers', () => {
  it('02.12 data: URIs (base64 and percent-encoded) and image sniffing', () => {
    expect(decodeDataUri(`data:image/png;base64,${base64(Uint8Array.from([1, 2, 255]))}`)).toEqual({
      mimeType: 'image/png',
      bytes: Uint8Array.from([1, 2, 255]),
    });
    const plain = decodeDataUri('data:,A%20b');
    expect(plain?.mimeType).toBeNull();
    expect([...(plain?.bytes ?? [])]).toEqual([65, 32, 98]);
    expect(decodeDataUri('data:;base64,***')).toBeNull();
    expect(sniffImageMime(png(1, 1))).toBe('image/png');
    expect(sniffImageMime(jpeg(1, 1))).toBe('image/jpeg');
    expect(sniffImageMime(ktx2(4, 4, 1))).toBe('image/ktx2');
    expect(sniffImageMime(Uint8Array.from([1, 2, 3]))).toBeNull();
  });

  it('02.12 the placeholder is a valid 1×1 PNG (checked CRCs and zlib adler32)', () => {
    const bytes = placeholderPng([10, 20, 30, 255]);
    expect(imageSize(bytes)).toEqual({ width: 1, height: 1 });
    const crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = (data: Uint8Array): number => {
      let c = 0xffffffff;
      for (const b of data) c = (crcTable[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const dv = new DataView(bytes.buffer);
    const chunks: string[] = [];
    for (let at = 8; at < bytes.length;) {
      const length = dv.getUint32(at);
      const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      expect(dv.getUint32(at + 8 + length)).toBe(crc(bytes.subarray(at + 4, at + 8 + length)));
      if (type === 'IDAT') {
        const z = bytes.subarray(at + 8, at + 8 + length);
        const raw = z.subarray(7, 12);
        expect([...raw]).toEqual([0, 10, 20, 30, 255]);
        let a = 1;
        let b = 0;
        for (const x of raw) {
          a = (a + x) % 65521;
          b = (b + a) % 65521;
        }
        expect(new DataView(z.buffer, z.byteOffset).getUint32(12)).toBe(((b << 16) | a) >>> 0);
      }
      chunks.push(type);
      at += 12 + length;
    }
    expect(chunks).toEqual(['IHDR', 'IDAT', 'IEND']);
  });
});
