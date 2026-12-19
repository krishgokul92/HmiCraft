/** The nodes, skins and clips of a glTF file, in the order of the package (12.10). */
import { ModelError } from './model-error';
import {
  array,
  extension,
  finite,
  FLOAT,
  isObject,
  normalizedScale,
  numbers,
  object,
  type Gltf,
  type Json,
  type NumberList,
} from './model-gltf';
import { decompose, type Transform } from './model-math';
import { nameOf } from './model-material';

export interface SceneNode {
  /** Null for the copies of an instanced mesh, which the file does not name. */
  name: string | null;
  /** A node before this one, or null. */
  parent: number | null;
  transform: Transform;
  /** glTF numbers. */
  mesh: number | null;
  skin: number | null;
  weights: readonly number[];
  /** 02 § 2.14.2, with the order of the nodes above it already worked in. */
  drawOrder: number;
}

export interface SceneNodes {
  /** Parents before their children; first the nodes that are shown, then the others. */
  nodes: SceneNode[];
  shown: number;
  /** The place of each glTF node in `nodes`. */
  places: number[];
}

/** More than any scene for an HMI has; keeps a damaged count from asking for all memory. */
const MAX_NODES = 1 << 16;

/** Extensions of nodes that change nothing to look at, or that are carried over. */
const KNOWN_EXTENSIONS: ReadonlySet<string> = new Set([
  'EXT_mesh_gpu_instancing',
  'KHR_xmp_json_ld',
]);

function transformOf(node: Json): Transform {
  if (node['matrix'] !== undefined) {
    return decompose(numbers(node['matrix'], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  }
  return {
    position: numbers(node['translation'], [0, 0, 0]),
    rotation: numbers(node['rotation'], [0, 0, 0, 1]),
    scale: numbers(node['scale'], [1, 1, 1]),
  };
}

/** The places of the copies of a mesh (`EXT_mesh_gpu_instancing`). */
function copiesOf(gltf: Gltf, instancing: Json, where: string): Transform[] {
  const attributes = object(instancing['attributes']);
  const read = (name: string, size: number): NumberList | null => {
    if (attributes[name] === undefined) return null;
    const list = gltf.accessor(attributes[name], where);
    if (list.size !== size) throw new ModelError(`${where} has damaged copies of its mesh`);
    return list;
  };
  const position = read('TRANSLATION', 3);
  const rotation = read('ROTATION', 4);
  const scale = read('SCALE', 3);
  const lists = [position, rotation, scale].filter((l) => l !== null);
  if (lists.length === 0) return [];
  const count = Math.min(...lists.map((l) => l.count));
  if (count > MAX_NODES) throw new ModelError('it has too many nodes');
  const item = (list: NumberList | null, i: number, fallback: number[]): number[] => {
    if (list === null) return fallback;
    const k = list.normalized ? normalizedScale(list.type) : 1;
    return fallback.map((d, c) => finite((list.data[i * list.size + c] as number) * k, d));
  };
  return Array.from({ length: count }, (_, i) => ({
    position: item(position, i, [0, 0, 0]),
    rotation: item(rotation, i, [0, 0, 0, 1]),
    scale: item(scale, i, [1, 1, 1]),
  }));
}

export function readNodes(gltf: Gltf, note: (feature: string, where: string) => void): SceneNodes {
  const all = gltf.items('nodes').map(object);
  const children = all.map((node) => array(node['children']));
  const parents: (number | null)[] = all.map(() => null);
  children.forEach((list, i) => {
    for (const c of list) {
      gltf.item('nodes', c, `nodes[${i}]`);
      if (parents[c as number] !== null)
        throw new ModelError(`nodes[${String(c)}] has two parents`);
      parents[c as number] = i;
    }
  });

  const nodes: SceneNode[] = [];
  const places: number[] = all.map(() => -1);
  /** Adds a node and everything under it, each node before its children. */
  const add = (root: number, shown: boolean): void => {
    const waiting = [root];
    for (let index = waiting.pop(); index !== undefined; index = waiting.pop()) {
      const node = all[index] as Json;
      if (places[index] !== -1) throw new ModelError(`nodes[${index}] is in the scene twice`);
      const above = parents[index] as number | null;
      const parent = above === null ? null : (places[above] as number);
      const name = nameOf(node, index, 'node_');
      const where = `node "${name}"`;
      const order = object(node['extras'])['drawOrder'];
      const mesh = shown && node['mesh'] !== undefined ? (node['mesh'] as number) : null;
      if (mesh !== null) gltf.item('meshes', mesh, where);
      const meshWeights = object(gltf.items('meshes')[mesh ?? -1])['weights'];
      const weights = array(node['weights'] ?? meshWeights).map((w) => finite(w, 0));
      const drawOrder = finite(order, parent === null ? 0 : (nodes[parent] as SceneNode).drawOrder);
      const skin = mesh !== null && node['skin'] !== undefined ? (node['skin'] as number) : null;
      const instancing = mesh === null ? null : extension(node, 'EXT_mesh_gpu_instancing');
      const copies = instancing === null ? [] : copiesOf(gltf, instancing, where);

      const own = nodes.length;
      places[index] = own;
      const copied = copies.length > 0;
      const transform = transformOf(node);
      nodes.push({
        name,
        parent,
        transform,
        mesh: copied ? null : mesh,
        skin: copied ? null : skin,
        weights,
        drawOrder,
      });
      for (const t of copies) {
        nodes.push({ name: null, parent: own, transform: t, mesh, skin: null, weights, drawOrder });
      }
      if (shown) {
        for (const e of Object.keys(object(node['extensions']))) {
          if (!KNOWN_EXTENSIONS.has(e)) note(e, where);
        }
        if (object(instancing?.['attributes'])['_COLOR_0'] !== undefined) {
          note('colors of the copies of a mesh', where);
        }
      }
      if (nodes.length > MAX_NODES) throw new ModelError('it has too many nodes');
      // The last one added comes out first.
      const below = children[index] as readonly unknown[];
      for (let k = below.length - 1; k >= 0; k--) waiting.push(below[k] as number);
    }
  };

  const scenes = gltf.items('scenes');
  // Without scenes, everything is shown.
  const roots =
    scenes.length === 0
      ? all.map((_, i) => i).filter((i) => parents[i] === null)
      : array(gltf.item('scenes', gltf.json['scene'] ?? 0, 'The file')['nodes']);
  for (const r of roots) {
    gltf.item('nodes', r, 'The scene');
    if (parents[r as number] !== null) {
      throw new ModelError(`The scene shows nodes[${String(r)}], which belongs to another node`);
    }
    add(r as number, true);
  }
  const shown = nodes.length;
  all.forEach((_, i) => {
    if (parents[i] === null && places[i] === -1) add(i, false);
  });
  if (places.includes(-1)) throw new ModelError('its nodes contain each other');
  return { nodes, shown, places };
}

export interface Skin {
  /** Places in `SceneNodes.nodes`. */
  joints: number[];
  /** 16 per joint, columns first. */
  matrices: Float32Array;
}

export function readSkin(gltf: Gltf, index: number, places: readonly number[]): Skin {
  const skin = gltf.item('skins', index, 'A node');
  const where = `skins[${index}]`;
  const joints = array(skin['joints']).map((j) => {
    gltf.item('nodes', j, where);
    return places[j as number] as number;
  });
  const matrices = new Float32Array(joints.length * 16);
  if (skin['inverseBindMatrices'] === undefined) {
    for (let i = 0; i < joints.length; i++) {
      for (let k = 0; k < 4; k++) matrices[i * 16 + k * 5] = 1;
    }
    return { joints, matrices };
  }
  const list = gltf.accessor(skin['inverseBindMatrices'], where);
  if (list.size !== 16 || list.type !== FLOAT || list.count < joints.length) {
    throw new ModelError(`${where} has damaged matrices`);
  }
  matrices.set(list.data.subarray(0, matrices.length));
  if (!matrices.every((v) => Number.isFinite(v))) {
    throw new ModelError(`${where} has matrices with numbers that are not finite`);
  }
  return { joints, matrices };
}

export const PATHS = ['translation', 'rotation', 'scale'] as const;
export const INTERPOLATIONS = ['STEP', 'LINEAR', 'CUBICSPLINE'] as const;

export interface Channel {
  node: number;
  /** A number in `PATHS` and one in `INTERPOLATIONS`. */
  path: number;
  interpolation: number;
  /** A number in `Clips.timelines`. */
  timeline: number;
  values: Float32Array;
}

export interface Clips {
  clips: { name: string; duration: number; channels: Channel[] }[];
  /** Key times in seconds; channels share them. */
  timelines: Float32Array[];
}

export function readClips(
  gltf: Gltf,
  places: readonly number[],
  note: (feature: string, where: string) => void,
): Clips {
  const timelines: Float32Array[] = [];
  const known = new Map<unknown, number>();
  const timeline = (input: unknown, where: string): number => {
    const number = known.get(input);
    if (number !== undefined) return number;
    const list = gltf.accessor(input, where);
    const times = list.data;
    if (list.size !== 1 || !(times instanceof Float32Array)) {
      throw new ModelError(`${where} has key times of a wrong type`);
    }
    if (times.length === 0) throw new ModelError(`${where} has no keys`);
    times.forEach((t, i) => {
      const before = i === 0 ? -Infinity : (times[i - 1] as number);
      if (!Number.isFinite(t) || t < before) {
        throw new ModelError(`${where} has key times that do not go forward`);
      }
    });
    known.set(input, timelines.length);
    return timelines.push(times) - 1;
  };

  const clips = gltf.items('animations').map((item, i) => {
    const name = nameOf(item, i, 'animation_');
    const where = `clip "${name}"`;
    const samplers = array(object(item)['samplers']);
    let duration = 0;
    const channels: Channel[] = [];
    for (const c of array(object(item)['channels'])) {
      const channel = object(c);
      const target = object(channel['target']);
      if (target['node'] === undefined) {
        for (const e of Object.keys(object(target['extensions']))) note(e, where);
        continue;
      }
      gltf.item('nodes', target['node'], where);
      const sampler = samplers[channel['sampler'] as number];
      if (!isObject(sampler)) throw new ModelError(`${where} has a channel without a sampler`);
      const keys = timeline(sampler['input'], where);
      const times = timelines[keys] as Float32Array;
      // Also a channel that is not carried over makes the clip as long as it is today.
      duration = Math.max(duration, times[times.length - 1] as number);
      const path = PATHS.indexOf(target['path'] as (typeof PATHS)[number]);
      if (path < 0) {
        const what = target['path'] === 'weights' ? 'moving shape keys' : String(target['path']);
        note(what, where);
        continue;
      }
      const how = (sampler['interpolation'] ?? 'LINEAR') as (typeof INTERPOLATIONS)[number];
      const interpolation = INTERPOLATIONS.indexOf(how);
      if (interpolation < 0) throw new ModelError(`${where} has an unknown interpolation`);
      const list = gltf.accessor(sampler['output'], where);
      const size = path === 1 ? 4 : 3;
      const needed = times.length * size * (how === 'CUBICSPLINE' ? 3 : 1);
      if (list.size !== size || list.data.length < needed) {
        throw new ModelError(`${where} has the wrong number of values`);
      }
      const scale = list.normalized ? normalizedScale(list.type) : 1;
      const values = new Float32Array(needed);
      for (let k = 0; k < needed; k++) values[k] = finite((list.data[k] as number) * scale, 0);
      const node = places[target['node'] as number] as number;
      channels.push({ node, path, interpolation, timeline: keys, values });
    }
    return { name, duration, channels };
  });
  return { clips, timelines };
}
