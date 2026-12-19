/**
 * The host decoders of `prepareModel` for Node: the WebAssembly modules that come with three.js,
 * as the editor has them in its window.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import type { DecodedMesh, ModelDecoders } from '../src/model';

const require = createRequire(import.meta.url);
const LIBS = join(dirname(require.resolve('three/examples/jsm/libs/fflate.module.js')));

/** Runs a script made by Emscripten and gives what it exports. */
function load(folder: string, script: string, wasm: string): (options: object) => unknown {
  const dir = join(LIBS, folder);
  const module = { exports: {} as (options: object) => unknown };
  new Function(
    'module',
    'exports',
    'require',
    '__dirname',
    '__filename',
    readFileSync(join(dir, script), 'utf8'),
  )(module, module.exports, require, dir, join(dir, script));
  const wasmBinary = new Uint8Array(readFileSync(join(dir, wasm)));
  return (options) => module.exports({ ...options, wasmBinary });
}

interface List {
  size(): number;
  GetValue(i: number): number;
}
interface DracoModule {
  Decoder: new () => {
    DecodeArrayToMesh(
      data: Int8Array,
      size: number,
      mesh: unknown,
    ): { ok(): boolean; error_msg(): string };
    GetAttributeByUniqueId(mesh: unknown, id: number): { data_type(): number };
    GetAttributeFloatForAllPoints(mesh: unknown, attribute: unknown, out: List): boolean;
    GetAttributeInt32ForAllPoints(mesh: unknown, attribute: unknown, out: List): boolean;
    GetFaceFromMesh(mesh: unknown, face: number, out: List): boolean;
  };
  Mesh: new () => { num_faces(): number; num_points(): number };
  DracoFloat32Array: new () => List;
  DracoInt32Array: new () => List;
}
const DRACO_FLOAT32 = 9;

interface BasisModule {
  initializeBasis(): void;
  KTX2File: new (bytes: Uint8Array) => {
    isValid(): boolean;
    getWidth(): number;
    getHeight(): number;
    startTranscoding(): boolean;
    getImageTranscodedSizeInBytes(
      level: number,
      layer: number,
      face: number,
      format: number,
    ): number;
    transcodeImage(
      out: Uint8Array,
      level: number,
      layer: number,
      face: number,
      format: number,
      flags: number,
      channel0: number,
      channel1: number,
    ): boolean;
    close(): void;
    delete(): void;
  };
}
const RGBA32 = 13;

/** Decoders for `prepareModel`. */
export async function nodeDecoders(): Promise<Required<ModelDecoders>> {
  const draco = (await load(
    'draco',
    'draco_wasm_wrapper.js',
    'draco_decoder.wasm',
  )({})) as DracoModule;
  const basis = (await load(
    'basis',
    'basis_transcoder.js',
    'basis_transcoder.wasm',
  )({})) as BasisModule;
  basis.initializeBasis();
  return {
    async draco(bytes, attributes): Promise<DecodedMesh> {
      const decoder = new draco.Decoder();
      const mesh = new draco.Mesh();
      const data = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const status = decoder.DecodeArrayToMesh(data, data.length, mesh);
      if (!status.ok()) throw new Error(status.error_msg());
      const list = (out: List): number[] =>
        Array.from({ length: out.size() }, (_, i) => out.GetValue(i));
      const found: Record<string, number[]> = {};
      for (const [name, id] of Object.entries(attributes)) {
        const attribute = decoder.GetAttributeByUniqueId(mesh, id);
        const float = attribute.data_type() === DRACO_FLOAT32;
        const out = float ? new draco.DracoFloat32Array() : new draco.DracoInt32Array();
        if (float) decoder.GetAttributeFloatForAllPoints(mesh, attribute, out);
        else decoder.GetAttributeInt32ForAllPoints(mesh, attribute, out);
        found[name] = list(out);
      }
      const indices: number[] = [];
      const face = new draco.DracoInt32Array();
      for (let i = 0; i < mesh.num_faces(); i++) {
        decoder.GetFaceFromMesh(mesh, i, face);
        indices.push(face.GetValue(0), face.GetValue(1), face.GetValue(2));
      }
      return { indices, attributes: found };
    },
    async basis(ktx2) {
      const file = new basis.KTX2File(ktx2);
      try {
        if (!file.isValid() || !file.startTranscoding()) throw new Error('not a KTX2 picture');
        const data = new Uint8Array(file.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32));
        if (!file.transcodeImage(data, 0, 0, 0, RGBA32, 0, -1, -1)) throw new Error('damaged KTX2');
        return { width: file.getWidth(), height: file.getHeight(), data };
      } finally {
        file.close();
        file.delete();
      }
    },
  };
}
