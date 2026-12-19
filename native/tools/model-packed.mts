/**
 * glTF files with packed meshes and pictures, for the tests of the model preparation: meshopt
 * (`EXT_` and `KHR_meshopt_compression`, with every filter), Draco and Basis Universal. The encoders
 * are libraries that other packages of the repository bring along.
 */
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { GlbBuilder, primitive, sheet } from '../../packages/deploy/src/model-samples.ts';

const STORE = resolve(import.meta.dirname, '../../node_modules/.pnpm');

/** A library that is not a dependency of this repository itself. */
async function library(name: string, file: string): Promise<Record<string, never>> {
  const folder = readdirSync(STORE).find((f) => f.startsWith(`${name}@`));
  if (folder === undefined) throw new Error(`${name} is not installed`);
  return import(pathToFileURL(join(STORE, folder, 'node_modules', name, file)).href);
}

interface Encoder {
  ready: Promise<void>;
  encodeGltfBuffer(
    bytes: Uint8Array,
    count: number,
    stride: number,
    mode: string,
    version?: number,
  ): Uint8Array;
  encodeFilterOct(data: Float32Array, count: number, stride: number, bits: number): Uint8Array;
  encodeFilterQuat(data: Float32Array, count: number, stride: number, bits: number): Uint8Array;
  encodeFilterExp(data: Float32Array, count: number, stride: number, bits: number): Uint8Array;
  encodeFilterColor(data: Float32Array, count: number, stride: number, bits: number): Uint8Array;
}

export async function meshoptEncoder(): Promise<Encoder> {
  const { MeshoptEncoder } = await library('meshoptimizer', 'index.js');
  const encoder = MeshoptEncoder as unknown as Encoder;
  await encoder.ready;
  return encoder;
}

const bytesOf = (a: ArrayBufferView): Uint8Array =>
  new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

/** Four numbers per item from three, the last one `w`. */
function four(data: ArrayLike<number>, w: number): Float32Array {
  return Float32Array.from({ length: (data.length / 3) * 4 }, (_, i) =>
    i % 4 === 3 ? w : (data[Math.floor(i / 4) * 3 + (i % 4)] as number),
  );
}

async function meshopt(extension: string, version: number): Promise<Uint8Array> {
  const encoder = await meshoptEncoder();
  const g = new GlbBuilder();
  g.use(extension, 'KHR_mesh_quantization');
  g.json['extensionsRequired'] = [extension] as never;
  const pack = (data: ArrayBufferView, count: number, mode: string, filter = 'NONE'): number => {
    const byteStride = data.byteLength / count;
    const packed = encoder.encodeGltfBuffer(bytesOf(data), count, byteStride, mode, version);
    const fields = {
      ...g.bytes(packed),
      byteStride,
      count,
      mode,
      ...(filter === 'NONE' ? {} : { filter }),
    };
    return g.add('bufferViews', {
      buffer: 0,
      byteLength: data.byteLength,
      ...(mode === 'ATTRIBUTES' && byteStride <= 252 ? { byteStride } : {}),
      extensions: { [extension]: fields },
    });
  };
  const s = sheet(20);
  const count = s.positions.length / 3;
  const item = (
    bufferView: number,
    componentType: number,
    type: string,
    n: number,
    more = {},
  ): number => g.add('accessors', { bufferView, componentType, type, count: n, ...more });
  const box = { min: [-0.5, -0.25, -0.5], max: [0.5, 0.25, 0.5] };
  const indices = item(
    pack(s.indices, s.indices.length, 'TRIANGLES'),
    5123,
    'SCALAR',
    s.indices.length,
  );
  const wide = Uint32Array.from(s.indices);
  const sequence = item(pack(wide, wide.length, 'INDICES'), 5125, 'SCALAR', wide.length);
  const one = { normalized: true };
  const normals = four(s.normals, 0);
  const colors = Float32Array.from({ length: count * 4 }, (_, i) => ((i * 7) % 101) / 100);
  const exponents = encoder.encodeFilterExp(s.positions, count, 12, 15);
  const color = extension.startsWith('KHR');
  g.mesh([
    {
      attributes: {
        POSITION: item(pack(s.positions, count, 'ATTRIBUTES'), 5126, 'VEC3', count, box),
        NORMAL: item(
          pack(encoder.encodeFilterOct(normals, count, 4, 8), count, 'ATTRIBUTES', 'OCTAHEDRAL'),
          5120,
          'VEC3',
          count,
          one,
        ),
        TEXCOORD_0: item(pack(s.uvs, count, 'ATTRIBUTES'), 5126, 'VEC2', count),
        ...(color
          ? {
              COLOR_0: item(
                pack(encoder.encodeFilterColor(colors, count, 4, 8), count, 'ATTRIBUTES', 'COLOR'),
                5121,
                'VEC4',
                count,
                one,
              ),
            }
          : {}),
      },
      indices,
    },
    {
      attributes: {
        POSITION: item(
          pack(exponents, count, 'ATTRIBUTES', 'EXPONENTIAL'),
          5126,
          'VEC3',
          count,
          box,
        ),
        NORMAL: item(
          pack(encoder.encodeFilterOct(normals, count, 8, 14), count, 'ATTRIBUTES', 'OCTAHEDRAL'),
          5122,
          'VEC3',
          count,
          one,
        ),
        ...(color
          ? {
              COLOR_0: item(
                pack(encoder.encodeFilterColor(colors, count, 8, 12), count, 'ATTRIBUTES', 'COLOR'),
                5123,
                'VEC4',
                count,
                one,
              ),
            }
          : {}),
      },
      indices: sequence,
    },
  ]);
  g.node({ name: 'Packed', mesh: 0 });
  // Turns around all axes, so that each of the four numbers is the largest one somewhere.
  const turns = Float32Array.from({ length: 64 * 4 }, (_, i) => Math.sin(i * 1.7 + (i % 4)));
  for (let i = 0; i < turns.length; i += 4) {
    const length = Math.hypot(...turns.subarray(i, i + 4));
    for (let k = 0; k < 4; k++) turns[i + k] = (turns[i + k] as number) / length;
  }
  const times = Float32Array.from({ length: 64 }, (_, i) => i / 10);
  g.add('animations', {
    name: 'Turn',
    samplers: [
      {
        input: item(pack(times, 64, 'ATTRIBUTES'), 5126, 'SCALAR', 64, { min: [0], max: [6.3] }),
        output: item(
          pack(encoder.encodeFilterQuat(turns, 64, 8, 12), 64, 'ATTRIBUTES', 'QUATERNION'),
          5122,
          'VEC4',
          64,
          one,
        ),
      },
    ],
    channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }],
  });
  g.scene();
  return g.build();
}

/** A Draco mesh 2.2 without compression, the simplest form that the decoder reads. */
function dracoMesh(
  indices: ArrayLike<number>,
  attributes: { kind: number; type: number; size: number; data: ArrayBufferView }[],
  points: number,
): Uint8Array {
  const out: number[] = [...'DRACO'].map((c) => c.charCodeAt(0));
  const v = (n: number): void => {
    for (; n >= 0x80; n >>>= 7) out.push((n & 0x7f) | 0x80);
    out.push(n);
  };
  out.push(2, 2, 1, 0, 0, 0);
  v(indices.length / 3);
  v(points);
  out.push(1);
  for (const i of Array.from(indices)) out.push(...(points < 256 ? [i] : [i & 0xff, i >> 8]));
  out.push(1);
  v(attributes.length);
  attributes.forEach((a, id) => {
    out.push(a.kind, a.type, a.size, 0);
    v(id);
  });
  for (let i = 0; i < attributes.length; i++) out.push(0);
  for (const a of attributes) out.push(...bytesOf(a.data));
  return Uint8Array.from(out);
}

function draco(): Uint8Array {
  const g = new GlbBuilder();
  g.use('KHR_draco_mesh_compression');
  g.json['extensionsRequired'] = ['KHR_draco_mesh_compression'] as never;
  const s = sheet(5);
  const count = s.positions.length / 3;
  const colors = Uint8Array.from({ length: count * 4 }, (_, i) => (i * 11) % 256);
  const bytes = dracoMesh(
    s.indices,
    [
      { kind: 0, type: 9, size: 3, data: s.positions },
      { kind: 1, type: 9, size: 3, data: s.normals },
      { kind: 3, type: 9, size: 2, data: s.uvs },
      { kind: 2, type: 2, size: 4, data: colors },
    ],
    count,
  );
  const described = (componentType: number, type: string, more = {}): number =>
    g.add('accessors', { componentType, type, count, ...more });
  const box = { min: [-0.5, -0.25, -0.5], max: [0.5, 0.25, 0.5] };
  const part = {
    attributes: {
      POSITION: described(5126, 'VEC3', box),
      NORMAL: described(5126, 'VEC3'),
      TEXCOORD_0: described(5126, 'VEC2'),
      COLOR_0: described(5121, 'VEC4', { normalized: true }),
    },
    indices: g.add('accessors', { componentType: 5123, type: 'SCALAR', count: s.indices.length }),
    extensions: {
      KHR_draco_mesh_compression: {
        bufferView: g.view(bytes),
        attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, COLOR_0: 3 },
      },
    },
  };
  g.mesh([part]);
  g.node({ name: 'Draco', mesh: 0 });
  g.scene();
  return g.build();
}

/** A picture of 8 × 8 pixels, as pixels and as KTX2. */
export async function ktx2Picture(): Promise<{ data: Uint8Array; ktx2: Uint8Array }> {
  const data = Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : i % 4 === 0 ? (i >> 5) * 32 : 128,
  );
  const { encodeToKTX2 } = await library('ktx2-encoder', 'dist/node/index.js');
  const encode = encodeToKTX2 as unknown as (
    bytes: Uint8Array,
    options: object,
  ) => Promise<Uint8Array>;
  const ktx2 = await encode(Uint8Array.of(0), {
    isUASTC: true,
    generateMipmap: false,
    imageDecoder: () => Promise.resolve({ data, width: 8, height: 8 }),
  });
  return { data, ktx2 };
}

async function basis(): Promise<Uint8Array> {
  const g = new GlbBuilder();
  g.use('KHR_texture_basisu');
  g.json['extensionsRequired'] = ['KHR_texture_basisu'] as never;
  const { ktx2 } = await ktx2Picture();
  const source = g.add('images', { mimeType: 'image/ktx2', bufferView: g.view(ktx2) });
  const texture = g.add('textures', { extensions: { KHR_texture_basisu: { source } } });
  g.add('materials', {
    name: 'Sign',
    pbrMetallicRoughness: { baseColorTexture: { index: texture } },
  });
  g.mesh([primitive(g, sheet(2), { material: 0 })]);
  g.node({ name: 'Sign', mesh: 0 });
  g.scene();
  return g.build();
}

export async function packedSamples(): Promise<Record<string, Uint8Array>> {
  return {
    'meshopt-ext': await meshopt('EXT_meshopt_compression', 0),
    'meshopt-khr': await meshopt('KHR_meshopt_compression', 1),
    draco: draco(),
    basis: await basis(),
  };
}
