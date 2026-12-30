/**
 * A cabin model of one's own for the in-vehicle view (07 § 7.15): finds the displays and the eyes in a
 * GLB by the names of its nodes, and turns the model so that the driver looks along -z.
 */
import { parseGltf, writeGlb, type GltfObject } from '../project/gltf';
import type { CabinInfo } from './cabin-look';
import type { Car } from './cars';
import type { Vec3 } from './geometry';

/** The names of the nodes, upper and lower case alike. */
export const NODE_NAMES = {
  cluster: 'ClusterDisplay',
  center: 'CenterDisplay',
  driver: 'DriverEye',
  passenger: 'PassengerEye',
} as const;

export interface OwnModel {
  car: Car;
  /** The model with a glass of its own for each display. */
  glb: Uint8Array;
  /** How far it is turned about the vertical axis, degrees. */
  yaw: number;
  /** Whether it says itself where the driver's eyes are. */
  hasEyes: boolean;
}

type Mat4 = readonly number[];

const isObject = (v: unknown): v is GltfObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const listOf = (json: GltfObject, key: string): GltfObject[] =>
  Array.isArray(json[key]) ? (json[key] as unknown[]).filter(isObject) : [];
const numbers = (v: unknown, otherwise: readonly number[]): readonly number[] =>
  Array.isArray(v) && v.length === otherwise.length && v.every((x) => typeof x === 'number')
    ? (v as number[])
    : otherwise;

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Columns first, as in glTF: first `b`, then `a`. */
const times = (a: Mat4, b: Mat4): Mat4 =>
  Array.from({ length: 16 }, (_, i) =>
    [0, 1, 2, 3].reduce(
      (s, k) => s + (a[k * 4 + (i % 4)] ?? 0) * (b[Math.floor(i / 4) * 4 + k] ?? 0),
      0,
    ),
  );
const place = (m: Mat4, p: Vec3): Vec3 => {
  const row = (r: number): number =>
    (m[r] ?? 0) * p[0] + (m[4 + r] ?? 0) * p[1] + (m[8 + r] ?? 0) * p[2] + (m[12 + r] ?? 0);
  return [row(0), row(1), row(2)];
};

function localOf(node: GltfObject): Mat4 {
  if (Array.isArray(node['matrix'])) return numbers(node['matrix'], IDENTITY);
  const [tx = 0, ty = 0, tz = 0] = numbers(node['translation'], [0, 0, 0]);
  const [x = 0, y = 0, z = 0, w = 1] = numbers(node['rotation'], [0, 0, 0, 1]);
  const [sx = 1, sy = 1, sz = 1] = numbers(node['scale'], [1, 1, 1]);
  return [
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ];
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const scaled = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: Vec3): Vec3 => scaled(a, 1 / (Math.hypot(...a) || 1));

/** The nodes of the model in its scene, with their places. */
class Nodes {
  readonly nodes: GltfObject[];
  private readonly parents = new Map<number, number>();

  constructor(private readonly json: GltfObject) {
    this.nodes = listOf(json, 'nodes');
    this.nodes.forEach((n, i) => {
      for (const c of numberList(n['children'])) this.parents.set(c, i);
    });
  }

  find(name: string): number | null {
    const wanted = name.toLowerCase();
    const i = this.nodes.findIndex((n) => String(n['name'] ?? '').toLowerCase() === wanted);
    return i < 0 ? null : i;
  }

  world(index: number): Mat4 {
    let m = localOf(this.nodes[index] ?? {});
    let up = this.parents.get(index);
    for (let steps = 0; up !== undefined && steps < 1000; steps++) {
      m = times(localOf(this.nodes[up] ?? {}), m);
      up = this.parents.get(up);
    }
    return m;
  }

  /** The node or the first one below it that has a mesh. */
  meshNode(index: number, depth = 0): number | null {
    const node = this.nodes[index];
    if (node === undefined || depth > 50) return null;
    if (typeof node['mesh'] === 'number') return index;
    for (const c of numberList(node['children'])) {
      const found = this.meshNode(c, depth + 1);
      if (found !== null) return found;
    }
    return null;
  }

  primitives(index: number): GltfObject[] {
    const mesh = listOf(this.json, 'meshes')[Number(this.nodes[index]?.['mesh'])];
    return mesh === undefined ? [] : listOf(mesh, 'primitives');
  }
}

const numberList = (v: unknown): number[] =>
  Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];

/** The numbers of an accessor that is stored plainly; null for a compressed one. */
function readAccessor(json: GltfObject, bin: Uint8Array | null, index: unknown): number[] | null {
  const a = listOf(json, 'accessors')[Number(index)];
  const view = a && listOf(json, 'bufferViews')[Number(a['bufferView'])];
  if (a === undefined || view === undefined || bin === null || a['sparse'] !== undefined)
    return null;
  if (isObject(view['extensions']) || Number(view['buffer']) !== 0) return null;
  const kinds: Record<number, [number, (d: DataView, at: number) => number]> = {
    5121: [1, (d, at) => d.getUint8(at)],
    5123: [2, (d, at) => d.getUint16(at, true)],
    5125: [4, (d, at) => d.getUint32(at, true)],
    5126: [4, (d, at) => d.getFloat32(at, true)],
  };
  const kind = kinds[Number(a['componentType'])];
  if (kind === undefined || a['normalized'] === true) return null;
  const [size, read] = kind;
  const width = a['type'] === 'VEC3' ? 3 : 1;
  const step = Number(view['byteStride'] ?? 0) || size * width;
  const from = Number(view['byteOffset'] ?? 0) + Number(a['byteOffset'] ?? 0);
  const count = Number(a['count']);
  if (!(count > 0) || from + step * (count - 1) + size * width > bin.length) return null;
  const data = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  return Array.from({ length: count * width }, (_, i) =>
    read(data, from + step * Math.floor(i / width) + size * (i % width)),
  );
}

interface Surface {
  center: Vec3;
  right: Vec3;
  up: Vec3;
  /** Toward whoever looks at it. */
  normal: Vec3;
  /** Meters. */
  width: number;
  height: number;
}

/** Points of a surface in the model, and where it faces as its triangles are drawn. */
function pointsOf(
  json: GltfObject,
  bin: Uint8Array | null,
  nodes: Nodes,
  index: number,
): { points: Vec3[]; faces: Vec3 | null } {
  const world = nodes.world(index);
  const points: Vec3[] = [];
  let faces: Vec3 = [0, 0, 0];
  let known = true;
  for (const p of nodes.primitives(index)) {
    const position = isObject(p['attributes']) ? p['attributes']['POSITION'] : undefined;
    const compressed =
      isObject(p['extensions']) && p['extensions']['KHR_draco_mesh_compression'] !== undefined;
    const plain = compressed ? null : readAccessor(json, bin, position);
    if (plain === null) {
      // Compressed: the box around it is known all the same.
      known = false;
      const a = listOf(json, 'accessors')[Number(position)];
      const lo = numbers(a?.['min'], [0, 0, 0]);
      const hi = numbers(a?.['max'], [0, 0, 0]);
      for (let i = 0; i < 8; i++) {
        const corner = [0, 1, 2].map((k) => ((i >> k) & 1 ? hi[k] : lo[k]) ?? 0);
        points.push(place(world, corner as unknown as Vec3));
      }
      continue;
    }
    const own: Vec3[] = [];
    for (let i = 0; i + 2 < plain.length; i += 3)
      own.push(place(world, [plain[i] ?? 0, plain[i + 1] ?? 0, plain[i + 2] ?? 0]));
    const order =
      p['indices'] === undefined ? own.map((_, i) => i) : readAccessor(json, bin, p['indices']);
    if (order === null) known = false;
    for (let i = 0; order !== null && i + 2 < order.length; i += 3) {
      const [a, b, c] = [own[order[i] ?? 0], own[order[i + 1] ?? 0], own[order[i + 2] ?? 0]];
      if (a === undefined || b === undefined || c === undefined) continue;
      const n = cross(sub(b, a), sub(c, a));
      faces = [faces[0] + n[0], faces[1] + n[1], faces[2] + n[2]];
    }
    points.push(...own);
  }
  return { points, faces: known && Math.hypot(...faces) > 1e-12 ? unit(faces) : null };
}

/** The direction in which points lie closest together: across a flat surface. */
function flatness(points: readonly Vec3[]): Vec3 {
  const n = Math.max(1, points.length);
  const mid = scaled(
    points.reduce<Vec3>((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0]),
    1 / n,
  );
  // The two directions of the largest spread, by going along them again and again.
  const spread = (v: Vec3, not: Vec3 | null): Vec3 => {
    let out: Vec3 = [0, 0, 0];
    for (const p of points) {
      const d = sub(p, mid);
      const k = dot(d, v);
      out = [out[0] + d[0] * k, out[1] + d[1] * k, out[2] + d[2] * k];
    }
    return not === null ? out : sub(out, scaled(not, dot(out, not)));
  };
  const largest = (not: Vec3 | null): Vec3 => {
    let best: Vec3 = [1, 0, 0];
    let most = -1;
    for (const start of [
      [1, 0.1, 0.2],
      [0.1, 1, 0.2],
      [0.2, 0.1, 1],
    ] as Vec3[]) {
      let v = unit(not === null ? start : sub(start, scaled(not, dot(start, not))));
      for (let i = 0; i < 60; i++) v = unit(spread(v, not));
      const size = Math.hypot(...spread(v, not));
      if (size > most) [best, most] = [v, size];
    }
    return best;
  };
  const first = largest(null);
  return unit(cross(first, largest(first)));
}

/** `toward`: the driver's eyes, if the model has them. */
function surfaceOf(
  name: string,
  points: readonly Vec3[],
  faces: Vec3 | null,
  toward: Vec3 | null,
): Surface {
  if (points.length < 3) throw new Error(`“${name}” has no surface`);
  let normal = flatness(points);
  const first = points[0] ?? [0, 0, 0];
  if (toward !== null ? dot(sub(toward, first), normal) < 0 : dot(faces ?? normal, normal) < 0)
    normal = scaled(normal, -1);
  if (toward === null && faces === null) {
    throw new Error(
      `The model is compressed: add an empty node “${NODE_NAMES.driver}” where the eyes of the driver are`,
    );
  }
  if (Math.abs(normal[1]) > 0.98)
    throw new Error(`“${name}” lies flat: it has to stand up for the driver to see it`);
  const up = unit(sub([0, 1, 0], scaled(normal, normal[1])));
  const right = cross(up, normal);
  const along = (v: Vec3): [number, number] => {
    const all = points.map((p) => dot(p, v));
    return [Math.min(...all), Math.max(...all)];
  };
  const [r, u, d] = [along(right), along(up), along(normal)];
  const [width, height, depth] = [r[1] - r[0], u[1] - u[0], d[1] - d[0]];
  if (width > 1.2 || width < 0.03) {
    const large = width >= 10 ? `${width.toFixed(0)} m` : `${(width * 1000).toFixed(0)} mm`;
    throw new Error(
      `“${name}” is ${large} wide: the model has to be in meters, as glTF wants it, and the display between 30 and 1200 mm wide`,
    );
  }
  if (depth > 0.12 * Math.min(width, height)) {
    throw new Error(
      `“${name}” is ${(depth * 1000).toFixed(0)} mm deep: it has to be a flat surface of the size of the visible area`,
    );
  }
  const mid = (range: readonly [number, number]): number => (range[0] + range[1]) / 2;
  // The middle lies on the side that faces the driver.
  const parts = [scaled(right, mid(r)), scaled(up, mid(u)), scaled(normal, d[1])] as const;
  const center: Vec3 = [
    parts[0][0] + parts[1][0] + parts[2][0],
    parts[0][1] + parts[1][1] + parts[2][1],
    parts[0][2] + parts[1][2] + parts[2][2],
  ];
  return { center, right, up, normal, width, height };
}

/** Which quarter turn makes the driver look along -z: models stand along an axis. */
function yawOf(cluster: Surface): number {
  const [x, , z] = cluster.normal;
  if (Math.abs(z) >= Math.abs(x)) return z >= 0 ? 0 : 180;
  // The driver looks along +x when the display faces -x.
  return x < 0 ? 90 : -90;
}

const turned = (v: Vec3, yaw: number): Vec3 => {
  const [c, s] = [
    Math.round(Math.cos((yaw * Math.PI) / 180)),
    Math.round(Math.sin((yaw * Math.PI) / 180)),
  ];
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
};

/** Where the eyes are if the model does not say it: as in a sedan, m behind and above the cluster. */
const EYES_USUAL = { back: 0.69, up: 0.25 };
/** Dark glass as in the cabins of HmiCraft. */
const GLASS = {
  pbrMetallicRoughness: {
    baseColorFactor: [0.002, 0.002, 0.0022, 1],
    metallicFactor: 0,
    roughnessFactor: 0.1,
  },
  extensions: { KHR_materials_specular: { specularFactor: 0.48 } },
};
const SHORT = { up: -0.038, back: -0.035 };
const TALL = { up: 0.038, back: 0.085 };
const mm = (m: number): number => Math.round(m * 10000) / 10;

/** Reads a model. Throws with what is wrong with it, in words for the person who made it. */
export function readOwnModel(bytes: Uint8Array): OwnModel {
  const parsed = parseGltf(bytes);
  if (parsed.container !== 'glb') throw new Error('The model has to be a GLB file');
  const json = structuredClone(parsed.json);
  const { bin } = parsed;
  const nodes = new Nodes(json);
  const pointOf = (name: string): Vec3 | null => {
    const i = nodes.find(name);
    return i === null ? null : place(nodes.world(i), [0, 0, 0]);
  };
  const eyes = pointOf(NODE_NAMES.driver);
  const passenger = pointOf(NODE_NAMES.passenger);
  const surface = (role: 'cluster' | 'center'): Surface | null => {
    const name = NODE_NAMES[role];
    const node = nodes.find(name);
    if (node === null) return null;
    const mesh = nodes.meshNode(node);
    if (mesh === null) throw new Error(`“${name}” has no surface`);
    const { points, faces } = pointsOf(json, bin, nodes, mesh);
    const found = surfaceOf(name, points, faces, eyes);
    glaze(json, nodes, mesh, role === 'cluster' ? 'IcGlass' : 'IviGlass');
    return found;
  };
  const cluster = surface('cluster');
  if (cluster === null) {
    throw new Error(
      `The model has no node “${NODE_NAMES.cluster}”: give the surface of the instrument cluster this name`,
    );
  }
  const center = surface('center');
  const yaw = yawOf(cluster);
  const at = (v: Vec3): Vec3 => turned(v, yaw);
  const c = at(cluster.center);
  const eye: Vec3 = eyes === null ? [c[0], c[1] + EYES_USUAL.up, c[2] + EYES_USUAL.back] : at(eyes);
  const ahead = eye[2] - c[2];
  if (ahead < 0.15 || ahead > 2.5) {
    throw new Error(
      `“${NODE_NAMES.driver}” is ${Math.round(ahead * 1000)} mm in front of the cluster: it has to be where the eyes are, 150 to 2500 mm away`,
    );
  }
  const from = (p: Vec3, by: { up: number; back: number }): number[] => [
    p[0],
    p[1] + by.up,
    p[2] + by.back,
  ];
  const display = (s: Surface) => ({
    center: [...at(s.center)],
    right: [...at(s.right)],
    up: [...at(s.up)],
  });
  const size = (s: Surface): [number, number] => [mm(s.width), mm(s.height)];
  const fit = (s: Surface) => ({
    width: [mm(s.width), mm(s.width)],
    height: [mm(s.height), mm(s.height)],
  });
  const other = passenger === null ? null : at(passenger);
  const aim = center === null ? c : at(center.center);
  const info: CabinInfo = {
    seats: {
      driver: { eye: [...eye], short: from(eye, SHORT), tall: from(eye, TALL) },
      ...(other === null ? {} : { passenger: { eye: [...other] } }),
    },
    look: {
      driver: { to: [eye[0], eye[1] - 0.15, eye[2] - 0.6], fov: 52 },
      ...(other === null
        ? {}
        : {
            passenger: {
              to: [other[0] + (aim[0] - other[0]) * 0.5, other[1] - 0.25, other[2] - 0.6],
              fov: 56,
            },
          }),
    },
    fits: { cluster: fit(cluster), ...(center === null ? {} : { center: fit(center) }) },
    modeled: { cluster: size(cluster), ...(center === null ? {} : { center: size(center) }) },
    numbers: {
      cluster: {
        ahead: mm(ahead),
        below: mm(eye[1] - c[1]),
        tilt: Math.round((Math.atan2(-at(cluster.up)[2], cluster.up[1]) * 1800) / Math.PI) / 10 + 0,
      },
      reach: { ahead: [-400, 600], below: [-300, 300] },
    },
    nightEyes: {},
    duskEyes: 1,
    trims: {},
    displays: { Ic: display(cluster), ...(center === null ? {} : { Ivi: display(center) }) },
    marks: { left: [], right: [] },
    materials: [],
    light: {},
  };
  return {
    car: { label: 'Your own model', trims: [], info },
    glb: writeGlb(json, bin),
    yaw,
    hasEyes: eyes !== null,
  };
}

/** Gives a display a glass of its own: the opening for the running screen is cut into it. */
function glaze(json: GltfObject, nodes: Nodes, node: number, name: string): void {
  const materials = Array.isArray(json['materials']) ? (json['materials'] as unknown[]) : [];
  json['materials'] = materials;
  // Another node may show the same mesh: the display gets one of its own.
  const meshes = json['meshes'] as unknown[];
  const mesh = structuredClone(meshes[Number(nodes.nodes[node]?.['mesh'])]) as GltfObject;
  for (const p of listOf(mesh, 'primitives')) p['material'] = materials.length;
  meshes.push(mesh);
  const own = nodes.nodes[node];
  if (own !== undefined) own['mesh'] = meshes.length - 1;
  // A name that is taken already would be found first.
  for (const m of materials) if (isObject(m) && m['name'] === name) m['name'] = `${name}_`;
  materials.push({ name, ...structuredClone(GLASS) });
  const used = new Set([
    ...(Array.isArray(json['extensionsUsed']) ? (json['extensionsUsed'] as string[]) : []),
    'KHR_materials_specular',
  ]);
  json['extensionsUsed'] = [...used];
}
