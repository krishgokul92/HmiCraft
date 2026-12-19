/**
 * 3D node transforms (02 § 2.14.2): right-handed, +Y up, meters; `rotation` is Euler XYZ in
 * degrees. Composes a node's world matrix from its ancestors' props, and converts rotations back
 * to Euler angles close to the authored ones so edits do not jump between equivalent angles.
 */
import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

import { findNode, type NodeData } from '../project/nodes';
import { asVec3, type Vec3 } from './player3d';

export interface TRS {
  position: Vec3;
  /** Euler XYZ, degrees. */
  rotation: Vec3;
  scale: Vec3;
}

export const IDENTITY_TRS: TRS = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

/** Node types with transform props (the `common3d` group). The scene root has none. */
export function hasTransform(type: string): boolean {
  return type === 'group3d' || type === 'model' || type === 'camera' || type === 'light';
}

/** Reads a node prop: the displayed value where the editor has one, else the authored literal. */
export type PropReader = (node: NodeData, prop: string) => unknown;

export const authoredReader: PropReader = (node, prop) => node.props?.[prop];

export function trsOf(node: NodeData, read: PropReader = authoredReader): TRS {
  if (!hasTransform(node.type)) return IDENTITY_TRS;
  return {
    position: asVec3(read(node, 'position')) ?? IDENTITY_TRS.position,
    rotation: asVec3(read(node, 'rotation')) ?? IDENTITY_TRS.rotation,
    scale: asVec3(read(node, 'scale')) ?? IDENTITY_TRS.scale,
  };
}

export function eulerOf(rotationDeg: Vec3): Euler {
  return new Euler(
    MathUtils.degToRad(rotationDeg[0]),
    MathUtils.degToRad(rotationDeg[1]),
    MathUtils.degToRad(rotationDeg[2]),
    'XYZ',
  );
}

export function trsMatrix(t: TRS): Matrix4 {
  return new Matrix4().compose(
    new Vector3(...t.position),
    new Quaternion().setFromEuler(eulerOf(t.rotation)),
    new Vector3(...t.scale),
  );
}

/** Product of the matrices, root first. */
export function chainMatrix(chain: readonly TRS[]): Matrix4 {
  const m = new Matrix4();
  for (const t of chain) m.multiply(trsMatrix(t));
  return m;
}

export interface NodeFrame {
  node: NodeData;
  /** The node's own transform (parent space). */
  own: TRS;
  /** Parent space → world. */
  parentWorld: Matrix4;
  /** Node space → world. */
  world: Matrix4;
}

/** A node's own transform and its parent's world matrix, or null if it is not in the tree. */
export function nodeFrame(
  root: NodeData | null,
  nodeId: string,
  read: PropReader = authoredReader,
): NodeFrame | null {
  const chain: NodeData[] = [];
  let hit = findNode(root, nodeId);
  if (!hit) return null;
  const node = hit.node;
  while (hit?.parent) {
    chain.unshift(hit.parent);
    hit = findNode(root, hit.parent.id);
  }
  const parentWorld = chainMatrix(chain.map((n) => trsOf(n, read)));
  const own = trsOf(node, read);
  return { node, own, parentWorld, world: parentWorld.clone().multiply(trsMatrix(own)) };
}

export function decompose(m: Matrix4): {
  position: Vector3;
  quaternion: Quaternion;
  scale: Vector3;
} {
  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3();
  m.decompose(position, quaternion, scale);
  return { position, quaternion, scale };
}

const wrapNear = (a: number, ref: number) => a + 360 * Math.round((ref - a) / 360);

/**
 * Euler XYZ degrees of a rotation, as the equivalent triple closest to `reference` (each Euler
 * rotation has two solutions, and each angle can shift by 360°), rounded to 1e-6°.
 */
export function eulerDegrees(q: Quaternion, reference: Vec3 = [0, 0, 0]): Vec3 {
  const e = new Euler().setFromQuaternion(q.clone().normalize(), 'XYZ');
  const a: Vec3 = [MathUtils.radToDeg(e.x), MathUtils.radToDeg(e.y), MathUtils.radToDeg(e.z)];
  const b: Vec3 = [a[0] + 180, 180 - a[1], a[2] + 180];
  const near = (v: Vec3): Vec3 => [
    wrapNear(v[0], reference[0]),
    wrapNear(v[1], reference[1]),
    wrapNear(v[2], reference[2]),
  ];
  const dist = (v: Vec3) =>
    Math.abs(v[0] - reference[0]) + Math.abs(v[1] - reference[1]) + Math.abs(v[2] - reference[2]);
  const na = near(a);
  const nb = near(b);
  const best = dist(nb) + 1e-9 < dist(na) ? nb : na;
  return [round6(best[0]), round6(best[1]), round6(best[2])];
}

export function round6(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
}

export function vec3Of(v: Vector3): Vec3 {
  return [round6(v.x), round6(v.y), round6(v.z)];
}

const IDENTITY_EPS = 1e-9;

/**
 * A 3D node moved from under a parent with world matrix `from` to one with `to`, with its literal
 * transform changed so it stays where it was in the world (a paste into another parent). Nodes
 * without transforms, with a non-literal position, rotation or scale, or whose parents coincide
 * come back unchanged. Identity components are left out.
 */
export function reparentNode(node: NodeData, from: Matrix4, to: Matrix4): NodeData {
  if (!hasTransform(node.type)) return node;
  const props = node.props ?? {};
  const keys = ['position', 'rotation', 'scale'] as const;
  if (keys.some((k) => props[k] !== undefined && asVec3(props[k]) === null)) return node;
  const toInv = to.clone().invert();
  const rel = toInv.multiply(from);
  const id = new Matrix4();
  if (rel.elements.every((v, i) => Math.abs(v - id.elements[i]!) < IDENTITY_EPS)) return node;
  const own = trsOf(node);
  const { position, quaternion, scale } = decompose(rel.multiply(trsMatrix(own)));
  const next: Record<string, unknown> = { ...props };
  const values: Record<(typeof keys)[number], Vec3> = {
    position: vec3Of(position),
    rotation: eulerDegrees(quaternion, own.rotation),
    scale: vec3Of(scale),
  };
  for (const k of keys) {
    const v = values[k];
    if (v.every((x, i) => Math.abs(x - IDENTITY_TRS[k][i]!) < 1e-6)) delete next[k];
    else next[k] = v;
  }
  const out: NodeData = { ...node };
  if (Object.keys(next).length > 0) out.props = next;
  else delete out.props;
  return out;
}
