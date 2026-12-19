/**
 * Turns a glTF 2.0 model into data that the native engine draws as it is (12.10): no JSON, no
 * packed meshes, no strips, vertices and indices ready for the graphics chip. Positions, normals
 * and colors, names and clips are those that today's engine (three.js, `three-layer.ts` of
 * renderer-web) shows, and the same file always gives the same bytes.
 *
 * - `model-gltf.ts` reads the file, `model-meshopt.ts` unpacks its buffers.
 * - `model-scene.ts` reads nodes, skins and clips, `model-mesh.ts` vertices and triangles,
 *   `model-material.ts` materials and pictures.
 * - `model-section.ts` writes the section and describes its format.
 */
import type { ModelInfo } from '@hmicraft/runtime-core';

import { ModelError } from './model-error';
import { array, Gltf, object } from './model-gltf';
import {
  DEFAULT_MATERIAL,
  linearToHex,
  MaterialReader,
  nameOf,
  type BasisDecoder,
  type Material,
  type ModelPicture,
} from './model-material';
import { compose, IDENTITY, multiply, type Matrix } from './model-math';
import { MeshReader, type Box, type DracoDecoder, type VertexSet } from './model-mesh';
import { readClips, readNodes, readSkin, type SceneNode, type Skin } from './model-scene';
import { writeModel, type ModelMesh } from './model-section';

export type { DecodedMesh } from './model-mesh';
export type { ModelPicture } from './model-material';
export { MODEL_VERSION } from './model-section';

export interface ModelDecoders {
  /** `KHR_draco_mesh_compression` and `KHR_texture_basisu`: WebAssembly modules of the host. */
  draco?: DracoDecoder;
  basis?: BasisDecoder;
}

export interface PreparedModel {
  section: Uint8Array;
  /**
   * The pictures of the materials in the order in which the section counts them. An image that is
   * used as colors, as numbers and as a normal map has an entry for each.
   */
  pictures: ModelPicture[];
  /** What today's engine says of the model once it has loaded it. */
  info: ModelInfo;
  /** What is not carried over: each feature once, with the materials, nodes or meshes that use it. */
  warnings: string[];
}

export type PrepareResult = { ok: true; model: PreparedModel } | { ok: false; error: string };

/** Extensions that a file may require and that the reader knows, besides those of materials. */
const READ_EXTENSIONS: ReadonlySet<string> = new Set([
  'KHR_draco_mesh_compression',
  'KHR_mesh_quantization',
  'EXT_meshopt_compression',
  'KHR_meshopt_compression',
  'KHR_texture_basisu',
  'KHR_texture_transform',
  'EXT_texture_webp',
  'EXT_texture_avif',
  'EXT_mesh_gpu_instancing',
]);

/** How many places a warning names before it only counts them. */
const MAX_NAMED = 3;

/** Features that are not carried over, with where they were found. */
class Notes {
  private readonly places = new Map<string, Set<string>>();

  readonly add = (feature: string, where: string): void => {
    const known = this.places.get(feature);
    if (known === undefined) this.places.set(feature, new Set([where]));
    else known.add(where);
  };

  has(feature: string): boolean {
    return this.places.has(feature);
  }

  get texts(): string[] {
    return [...this.places].map(([feature, where]) => {
      const named = [...where].slice(0, MAX_NAMED).join(', ');
      const more = where.size > MAX_NAMED ? ` and ${where.size - MAX_NAMED} more` : '';
      return `Not carried over: ${feature} (${named}${more})`;
    });
  }
}

/** The box around everything that is shown, as `stats.bounds` of an asset has it (02 § 2.12). */
function boxOfScene(
  nodes: readonly SceneNode[],
  shown: number,
  meshes: readonly (ModelMesh | null)[],
  sets: readonly VertexSet[],
): Box {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const worlds: Matrix[] = [];
  nodes.slice(0, shown).forEach((node, i) => {
    const parent = node.parent === null ? IDENTITY : (worlds[node.parent] as Matrix);
    const world = multiply(parent, compose(node.transform));
    worlds.push(world);
    for (const part of meshes[i]?.parts ?? []) {
      const { box } = sets[part.vertices] as VertexSet;
      for (let corner = 0; corner < 8; corner++) {
        const p = [0, 1, 2].map((k) => (corner & (1 << k) ? box.max[k] : box.min[k]) as number);
        for (let r = 0; r < 3; r++) {
          let v = world[12 + r] as number;
          for (let c = 0; c < 3; c++) v += (world[c * 4 + r] as number) * (p[c] as number);
          min[r] = Math.min(min[r] as number, v);
          max[r] = Math.max(max[r] as number, v);
        }
      }
    }
  });
  // Nothing to see, or places too far away to calculate with.
  if (![...min, ...max].every(Number.isFinite)) return { min: [0, 0, 0], max: [0, 0, 0] };
  return { min, max };
}

async function prepare(
  glb: Uint8Array,
  options: { scale: number; decoders?: ModelDecoders },
): Promise<PreparedModel> {
  const gltf = new Gltf(glb);
  const notes = new Notes();
  const { nodes, shown, places } = readNodes(gltf, notes.add);

  // Materials that nothing shows keep their values, for overrides, but not their pictures.
  const meshNumbers = new Set(nodes.flatMap((n) => (n.mesh === null ? [] : [n.mesh])));
  const usedMaterials = new Set(
    [...meshNumbers].flatMap((m) =>
      array(object(gltf.items('meshes')[m])['primitives']).map((p) => object(p)['material']),
    ),
  );
  const reader = new MaterialReader(gltf, options.decoders?.basis, notes.add);
  const materials: Material[] = [];
  for (let i = 0; i < gltf.items('materials').length; i++) {
    materials.push(await reader.material(i, usedMaterials.has(i)));
  }

  const meshReader = new MeshReader(gltf, options.decoders?.draco, notes.add);
  const skins: Skin[] = [];
  const skinNumbers = new Map<number, number>();
  const meshes: ModelMesh[] = [];
  const known = new Map<string, number>();
  const placed = [];
  for (const { weights, ...node } of nodes) {
    let mesh: number | null = null;
    if (node.mesh !== null) {
      const key = JSON.stringify([node.mesh, node.skin !== null, weights]);
      const same = known.get(key);
      mesh = same ?? meshes.length;
      if (same === undefined) {
        const bent = node.skin !== null;
        const all = await meshReader.parts(node.mesh, bent, weights, materials, DEFAULT_MATERIAL);
        meshes.push({ parts: all });
        known.set(key, mesh);
      }
    }
    const parts = mesh === null ? [] : (meshes[mesh] as ModelMesh).parts;
    const joints = Math.max(
      0,
      ...parts.map((p) => (meshReader.vertexSets[p.vertices] as VertexSet).joints),
    );
    // Without joints in its vertices a mesh moves with its node, as if it had no skin.
    let skin: number | null = null;
    if (node.skin !== null && joints > 0) {
      skin = skinNumbers.get(node.skin) ?? skins.length;
      if (skin === skins.length) {
        skins.push(readSkin(gltf, node.skin, places));
        skinNumbers.set(node.skin, skin);
      }
      if ((skins[skin] as Skin).joints.length < joints) {
        throw new ModelError(
          `node "${String(node.name)}" uses a joint that its skin does not have`,
        );
      }
    }
    placed.push({ ...node, mesh: parts.length === 0 ? null : mesh, skin });
  }

  const clips = readClips(gltf, places, notes.add);
  for (const name of gltf.items('extensionsRequired').map(String)) {
    if (READ_EXTENSIONS.has(name) || name.startsWith('KHR_materials_') || notes.has(name)) continue;
    notes.add(name, 'the file requires it');
  }

  const bare = meshes.some((m) => m.parts.some((p) => p.material === null));
  const triangles = placed.reduce((sum, { mesh }) => {
    const parts = mesh === null ? [] : (meshes[mesh] as ModelMesh).parts;
    return sum + parts.reduce((n, p) => n + p.triangles, 0);
  }, 0);
  const shapes = placed.map(({ mesh }) => (mesh === null ? null : (meshes[mesh] as ModelMesh)));
  const section = writeModel({
    scale: options.scale > 0 ? options.scale : 1,
    box: boxOfScene(nodes, shown, shapes, meshReader.vertexSets),
    triangles,
    nodes: placed,
    shownNodes: shown,
    meshes,
    vertexSets: meshReader.vertexSets,
    indexSets: meshReader.indexSets,
    materials: bare ? [...materials, DEFAULT_MATERIAL] : materials,
    pictureCount: reader.pictures.length,
    skins,
    clips,
  });

  const gltfNodes = gltf.items('nodes');
  return {
    section,
    pictures: reader.pictures,
    info: {
      materials: materials.map((m) => ({
        name: m.name ?? '',
        baseColor: linearToHex(m.baseColor),
        metallic: m.metallic,
        roughness: m.roughness,
        emissive: linearToHex(m.emissive),
        emissiveIntensity: m.emissiveStrength,
        opacity: m.baseColor[3] as number,
        alphaMode: m.alphaMode,
      })),
      nodes: gltfNodes.map((n, i) => {
        const parent = (nodes[places[i] as number] as SceneNode).parent;
        return {
          name: nameOf(n, i, 'node_'),
          parent: parent === null ? null : (nodes[parent] as SceneNode).name,
        };
      }),
      clips: clips.clips.map((c) => ({ name: c.name, durationMs: c.duration * 1000 })),
      triangles,
    },
    warnings: notes.texts,
  };
}

/**
 * Prepares a model. `scale` is that of the asset (02 § 2.12). A file that is damaged, or that needs
 * a decoder that is not given, gives an error that says why.
 */
export async function prepareModel(
  glb: Uint8Array,
  options: { scale: number; decoders?: ModelDecoders },
): Promise<PrepareResult> {
  try {
    return { ok: true, model: await prepare(glb, options) };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    // Anything else than a `ModelError` comes from a decoder, or from a file so damaged that no
    // check was made for it.
    return { ok: false, error: e instanceof ModelError ? reason : `it cannot be read: ${reason}` };
  }
}
