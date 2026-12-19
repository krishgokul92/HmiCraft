/**
 * Transform gizmos of the scene editor (07 § 7.14): `W` move, `E` rotate, `R` scale, `Q`
 * local/world, `Ctrl` snaps (0.1 m, 15°, 0.1×). Projection and picking rays use the rendered
 * view's matrices (`getView3d`); a drag is solved from the ray under the pointer and turned into
 * new local props for each node, so a gesture can be replayed from its start on every move.
 *
 * Under a non-uniformly scaled, rotated parent a node's local axes are skewed in world space (the
 * world matrix has shear). The gizmo then shows the true directions of the local axes, so moving
 * and scaling along them are exact; a local rotation is measured in the skewed ring (an ellipse)
 * and applied about the node's own axis, so it is exact too. A world-space rotation is applied in
 * the parent's space about the axis that maps to the chosen world axis: that axis stays fixed,
 * but the motion around it cannot be rigid through a non-uniform scale (inherent to the
 * hierarchy), so the swept angle on screen differs from the pointer's.
 */
import { MathUtils, Matrix3, Matrix4, Quaternion, Vector3, Vector4 } from 'three';

import type { Vec3, View3D } from './player3d';
import { eulerDegrees, eulerOf, round6, type NodeFrame, type TRS, vec3Of } from './transform3d';

export type GizmoMode = 'move' | 'rotate' | 'scale';
export type GizmoSpace = 'world' | 'local';
export type Axis = 'x' | 'y' | 'z';
export const AXES: readonly Axis[] = ['x', 'y', 'z'];
const AXIS_INDEX: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

/** A gizmo part under the pointer. `plane` moves in the plane normal to that axis. */
export type GizmoHandle =
  { kind: 'axis'; axis: Axis } | { kind: 'plane'; axis: Axis } | { kind: 'center' };

export const SNAP = { move: 0.1, rotateDeg: 15, scale: 0.1 } as const;

/** Gizmo size on screen, px. */
export const GIZMO_PX = 90;

// ---- projection --------------------------------------------------------------------------------

export interface Ray {
  origin: Vector3;
  dir: Vector3;
}

function viewProjection(view: View3D): Matrix4 {
  const p = new Matrix4().fromArray([...view.projection]);
  const v = new Matrix4().fromArray([...view.view]);
  return p.multiply(v);
}

/** Root-design-px position and NDC depth of a world point, or null behind the camera. */
export function project(
  view: View3D,
  p: Vec3 | Vector3,
): { x: number; y: number; depth: number } | null {
  const pt = p instanceof Vector3 ? p : new Vector3(p[0], p[1], p[2]);
  const c = new Vector4(pt.x, pt.y, pt.z, 1).applyMatrix4(viewProjection(view));
  if (c.w <= 1e-9) return null;
  const vp = view.viewport;
  return {
    x: vp.x + ((c.x / c.w + 1) / 2) * vp.width,
    y: vp.y + ((1 - c.y / c.w) / 2) * vp.height,
    depth: c.z / c.w,
  };
}

/** The world ray under a root-design-px point. */
export function screenRay(view: View3D, x: number, y: number): Ray | null {
  const vp = view.viewport;
  if (!(vp.width > 0) || !(vp.height > 0)) return null;
  const nx = ((x - vp.x) / vp.width) * 2 - 1;
  const ny = 1 - ((y - vp.y) / vp.height) * 2;
  const inv = viewProjection(view).invert();
  const unproject = (z: number) => {
    const c = new Vector4(nx, ny, z, 1).applyMatrix4(inv);
    return Math.abs(c.w) < 1e-12 ? null : new Vector3(c.x / c.w, c.y / c.w, c.z / c.w);
  };
  const near = unproject(-1);
  const far = unproject(1);
  if (!near || !far) return null;
  const dir = far.sub(near);
  if (dir.lengthSq() < 1e-18) return null;
  return { origin: near, dir: dir.normalize() };
}

/** Camera axes in world space, read from the view matrix. */
export function viewBasis(view: View3D): { right: Vector3; up: Vector3; forward: Vector3 } {
  const m = view.view;
  return {
    right: new Vector3(m[0] ?? 1, m[4] ?? 0, m[8] ?? 0).normalize(),
    up: new Vector3(m[1] ?? 0, m[5] ?? 1, m[9] ?? 0).normalize(),
    forward: new Vector3(-(m[2] ?? 0), -(m[6] ?? 0), -(m[10] ?? -1)).normalize(),
  };
}

/** Screen pixels per world unit at a point (measured along the camera's right axis). */
export function pixelsPerUnit(view: View3D, at: Vector3): number {
  const a = project(view, at);
  const b = project(view, at.clone().add(viewBasis(view).right));
  if (!a || !b) return 0;
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** World length that shows as `px` pixels at a point (1 if it cannot be measured). */
export function worldLengthForPixels(view: View3D, at: Vector3, px: number): number {
  const ppu = pixelsPerUnit(view, at);
  return ppu > 1e-9 ? px / ppu : 1;
}

// ---- intersections -----------------------------------------------------------------------------

/** Parameter along the line `origin + t·dir` (dir unit) closest to the ray, or null if parallel. */
export function axisParam(ray: Ray, origin: Vector3, dir: Vector3): number | null {
  const w0 = origin.clone().sub(ray.origin);
  const a = dir.dot(dir);
  const b = dir.dot(ray.dir);
  const c = ray.dir.dot(ray.dir);
  const d = dir.dot(w0);
  const e = ray.dir.dot(w0);
  const denom = a * c - b * b;
  if (Math.abs(denom) < 1e-9) return null;
  return (b * e - c * d) / denom;
}

/** Where the ray hits the plane through `point` with `normal`, or null (parallel or behind). */
export function intersectPlane(ray: Ray, point: Vector3, normal: Vector3): Vector3 | null {
  const denom = normal.dot(ray.dir);
  if (Math.abs(denom) < 1e-9) return null;
  const t = point.clone().sub(ray.origin).dot(normal) / denom;
  if (t < 0) return null;
  return ray.origin.clone().add(ray.dir.clone().multiplyScalar(t));
}

/** Signed angle from `a` to `b` around `normal` (radians, in (-π, π]). */
export function signedAngle(a: Vector3, b: Vector3, normal: Vector3): number {
  const n = normal.clone().normalize();
  const pa = a.clone().sub(n.clone().multiplyScalar(a.dot(n)));
  const pb = b.clone().sub(n.clone().multiplyScalar(b.dot(n)));
  if (pa.lengthSq() < 1e-18 || pb.lengthSq() < 1e-18) return 0;
  return Math.atan2(new Vector3().crossVectors(pa, pb).dot(n), pa.dot(pb));
}

/** `raw` plus the multiple of 2π that brings it closest to `previous` (continuous rotation). */
export function unwrapAngle(previous: number, raw: number): number {
  return raw + 2 * Math.PI * Math.round((previous - raw) / (2 * Math.PI));
}

export function snapTo(value: number, step: number): number {
  return step > 0 ? Math.round(value / step) * step : value;
}

// ---- gizmo layout ------------------------------------------------------------------------------

/** Unit axes of the gizmo in world space: world axes, or the node's rotated axes. */
export function gizmoAxes(space: GizmoSpace, worldQuaternion: Quaternion): Record<Axis, Vector3> {
  const q = space === 'local' ? worldQuaternion : new Quaternion();
  return {
    x: new Vector3(1, 0, 0).applyQuaternion(q).normalize(),
    y: new Vector3(0, 1, 0).applyQuaternion(q).normalize(),
    z: new Vector3(0, 0, 1).applyQuaternion(q).normalize(),
  };
}

/** Fresh unit world axes. */
export function worldAxes(): Record<Axis, Vector3> {
  return gizmoAxes('world', new Quaternion());
}

/**
 * A node's rotation frame in world space: where its local X, Y and Z point before its own scale
 * (parent world × own translation and rotation). Under a non-uniformly scaled, rotated parent the
 * vectors are skewed and of different lengths; `axes` are their unit directions (the gizmo's
 * local axes), `basis` keeps the lengths (a local rotation moves points on ellipses spanned by
 * two of them).
 */
export function localFrame(f: NodeFrame): {
  origin: Vector3;
  axes: Record<Axis, Vector3>;
  basis: Record<Axis, Vector3>;
} {
  const m = f.parentWorld
    .clone()
    .multiply(
      new Matrix4().compose(
        new Vector3(...f.own.position),
        new Quaternion().setFromEuler(eulerOf(f.own.rotation)),
        new Vector3(1, 1, 1),
      ),
    );
  const x = new Vector3();
  const y = new Vector3();
  const z = new Vector3();
  m.extractBasis(x, y, z);
  const basis: Record<Axis, Vector3> = { x, y, z };
  const unit = (a: Axis) =>
    basis[a].lengthSq() > 1e-18 ? basis[a].clone().normalize() : worldAxes()[a];
  return {
    origin: new Vector3().setFromMatrixPosition(f.world),
    axes: { x: unit('x'), y: unit('y'), z: unit('z') },
    basis,
  };
}

/**
 * The two axes spanning the ring of `axis`, in cyclic order (x → y, z; y → z, x; z → x, y), so
 * that for right-handed axes `u × w` points along `axis` and angles grow counter-clockwise.
 */
export function ringBasis(axes: Readonly<Record<Axis, Vector3>>, axis: Axis): [Vector3, Vector3] {
  return axis === 'x' ? [axes.y, axes.z] : axis === 'y' ? [axes.z, axes.x] : [axes.x, axes.y];
}

/** Coordinates of `d` in the (possibly skewed) basis `u`, `w` of its plane. */
export function planeCoords(d: Vector3, u: Vector3, w: Vector3): [number, number] {
  const uu = u.dot(u);
  const uw = u.dot(w);
  const ww = w.dot(w);
  const det = uu * ww - uw * uw;
  if (Math.abs(det) < 1e-18) return [0, 0];
  const du = d.dot(u);
  const dw = d.dot(w);
  return [(du * ww - dw * uw) / det, (dw * uu - du * uw) / det];
}

/** Angle of `d` in the plane with basis `u`, `w` (0 along `u`, π/2 along `w`). */
export function planeAngle(d: Vector3, u: Vector3, w: Vector3): number {
  const [a, b] = planeCoords(d, u, w);
  return Math.atan2(b, a);
}

export type ScreenPoint = readonly [number, number];

export interface GizmoLayout {
  origin: ScreenPoint;
  /** Screen tips of the axis handles (null when behind the camera). */
  tips: Record<Axis, ScreenPoint | null>;
  /** World length of an axis handle. */
  length: number;
}

export function gizmoLayout(
  view: View3D,
  origin: Vector3,
  axes: Record<Axis, Vector3>,
  sizePx = GIZMO_PX,
): GizmoLayout | null {
  const o = project(view, origin);
  if (!o) return null;
  const length = worldLengthForPixels(view, origin, sizePx);
  const tip = (a: Axis): ScreenPoint | null => {
    const p = project(view, origin.clone().add(axes[a].clone().multiplyScalar(length)));
    return p ? [p.x, p.y] : null;
  };
  return { origin: [o.x, o.y], tips: { x: tip('x'), y: tip('y'), z: tip('z') }, length };
}

/** A world-space circle around `origin` in the plane normal to `normal`, projected. */
export function ringPoints(
  view: View3D,
  origin: Vector3,
  normal: Vector3,
  radius: number,
  segments = 64,
): (ScreenPoint | null)[] {
  const n = normal.clone().normalize();
  const helper = Math.abs(n.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const u = new Vector3().crossVectors(n, helper).normalize();
  const w = new Vector3().crossVectors(n, u).normalize();
  const out: (ScreenPoint | null)[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const p = origin
      .clone()
      .add(u.clone().multiplyScalar(Math.cos(a) * radius))
      .add(w.clone().multiplyScalar(Math.sin(a) * radius));
    const s = project(view, p);
    out.push(s ? [s.x, s.y] : null);
  }
  return out;
}

/**
 * The ring `origin + k·(cos t·u + sin t·w)` projected, where `k` makes the longer of `u`, `w`
 * `radius` long: a circle for orthonormal axes, the ellipse a local rotation moves points on
 * under a skewing parent.
 */
export function ellipsePoints(
  view: View3D,
  origin: Vector3,
  u: Vector3,
  w: Vector3,
  radius: number,
  segments = 64,
): (ScreenPoint | null)[] {
  const k = radius / Math.max(1e-12, u.length(), w.length());
  const out: (ScreenPoint | null)[] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const p = origin
      .clone()
      .add(u.clone().multiplyScalar(Math.cos(a) * k))
      .add(w.clone().multiplyScalar(Math.sin(a) * k));
    const s = project(view, p);
    out.push(s ? [s.x, s.y] : null);
  }
  return out;
}

/** SVG path data for a polyline with gaps where points are null. */
export function polylinePath(points: readonly (ScreenPoint | null)[]): string {
  let d = '';
  let pen = false;
  for (const p of points) {
    if (!p) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    pen = true;
  }
  return d;
}

/** SVG path data of a world-space box's 12 edges, projected (edges behind the camera are skipped). */
export function boxPath(view: View3D, min: Vec3, max: Vec3): string {
  const corner = (i: number): Vec3 => [
    i & 1 ? max[0] : min[0],
    i & 2 ? max[1] : min[1],
    i & 4 ? max[2] : min[2],
  ];
  const pts = Array.from({ length: 8 }, (_, i) => project(view, corner(i)));
  let d = '';
  for (let i = 0; i < 8; i++)
    for (const bit of [1, 2, 4]) {
      const j = i | bit;
      if (j === i) continue;
      const a = pts[i];
      const b = pts[j];
      if (a && b) d += `M${a.x.toFixed(1)},${a.y.toFixed(1)}L${b.x.toFixed(1)},${b.y.toFixed(1)}`;
    }
  return d;
}

/**
 * Screen directions of the world axes for an orientation triad (07 § 7.14 axis gizmo), `size` px
 * long, with each axis's depth (positive = pointing away from the viewer) for draw order.
 */
export function triad(
  view: View3D,
  size: number,
): { axis: Axis; dx: number; dy: number; depth: number }[] {
  const { right, up, forward } = viewBasis(view);
  return AXES.map((axis) => {
    const a = new Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
    return { axis, dx: a.dot(right) * size, dy: -a.dot(up) * size, depth: a.dot(forward) };
  }).sort((p, q) => q.depth - p.depth);
}

/** The two axes spanning the plane normal to `axis`. */
export function planeAxes(axis: Axis): [Axis, Axis] {
  return axis === 'x' ? ['y', 'z'] : axis === 'y' ? ['x', 'z'] : ['x', 'y'];
}

// ---- drags -------------------------------------------------------------------------------------

export interface DragStart {
  mode: GizmoMode;
  handle: GizmoHandle;
  /** Gizmo origin, world. */
  origin: Vector3;
  /** Gizmo axes, world, unit. */
  axes: Record<Axis, Vector3>;
  /**
   * Rotation frame the rings are drawn in (`localFrame().basis` in local space); absent = `axes`.
   * Rotate drags measure their angle in it.
   */
  basis?: Record<Axis, Vector3>;
  /** Ray under the pointer at pointer-down. */
  ray: Ray;
  /** Pointer at pointer-down, root design px. */
  screen: ScreenPoint;
  /** Camera forward, world (for view-plane moves and edge-on rotation rings). */
  forward: Vector3;
}

/** World translation of a move drag (Ctrl snaps the distance along each gizmo axis to 0.1 m). */
export function moveDelta(start: DragStart, ray: Ray, snap: boolean): Vector3 {
  const h = start.handle;
  if (h.kind === 'axis') {
    const dir = start.axes[h.axis];
    const t0 = axisParam(start.ray, start.origin, dir);
    const t1 = axisParam(ray, start.origin, dir);
    if (t0 === null || t1 === null) return new Vector3();
    const d = snap ? snapTo(t1 - t0, SNAP.move) : t1 - t0;
    return dir.clone().multiplyScalar(d);
  }
  const [a, b] = h.kind === 'plane' ? planeAxes(h.axis) : (['x', 'y'] as const);
  // The plane the two other axes span (skewed axes: not normal to the handle's axis).
  const normal =
    h.kind === 'plane'
      ? new Vector3().crossVectors(start.axes[a], start.axes[b]).normalize()
      : start.forward;
  const p0 = intersectPlane(start.ray, start.origin, normal);
  const p1 = intersectPlane(ray, start.origin, normal);
  if (!p0 || !p1) return new Vector3();
  const delta = p1.sub(p0);
  if (!snap) return delta;
  if (h.kind === 'center')
    return new Vector3(
      snapTo(delta.x, SNAP.move),
      snapTo(delta.y, SNAP.move),
      snapTo(delta.z, SNAP.move),
    );
  const [da, db] = planeCoords(delta, start.axes[a], start.axes[b]);
  return start.axes[a]
    .clone()
    .multiplyScalar(snapTo(da, SNAP.move))
    .add(start.axes[b].clone().multiplyScalar(snapTo(db, SNAP.move)));
}

/** Rotation axis (world) of a rotate drag: the ring's axis, or the view axis for the outer ring. */
export function rotateAxis(start: DragStart): Vector3 {
  return start.handle.kind === 'axis'
    ? start.axes[start.handle.axis].clone()
    : start.forward.clone().negate();
}

/** The ring a rotate drag turns on: two vectors spanning it, with `u × w` along the axis. */
export function rotateRing(start: DragStart): [Vector3, Vector3] {
  if (start.handle.kind === 'axis') return ringBasis(start.basis ?? start.axes, start.handle.axis);
  const n = rotateAxis(start).normalize();
  const helper = Math.abs(n.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
  const u = new Vector3().crossVectors(n, helper).normalize();
  return [u, new Vector3().crossVectors(n, u).normalize()];
}

/**
 * Raw rotation angle (radians, in (-π, π]) of a rotate drag, from where the rays hit the ring's
 * plane, measured in the ring's own (possibly skewed) basis. When the ring is seen edge-on, the
 * pointer's screen travel is used instead.
 */
export function rotateRawAngle(start: DragStart, ray: Ray, screen: ScreenPoint): number {
  const [u, w] = rotateRing(start);
  const normal = new Vector3().crossVectors(u, w).normalize();
  const edgeOn = Math.abs(normal.dot(start.forward)) < 0.15;
  const p0 = edgeOn ? null : intersectPlane(start.ray, start.origin, normal);
  const p1 = edgeOn ? null : intersectPlane(ray, start.origin, normal);
  if (p0 && p1) {
    const a0 = planeAngle(p0.sub(start.origin), u, w);
    const a1 = planeAngle(p1.sub(start.origin), u, w);
    const d = a1 - a0;
    return d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
  }
  const travel = screen[0] - start.screen[0] - (screen[1] - start.screen[1]);
  return MathUtils.degToRad(travel * 0.5);
}

/** Total angle of a rotate drag, with Ctrl snapping to 15°. */
export function snapAngle(angle: number, snap: boolean): number {
  return snap ? MathUtils.degToRad(snapTo(MathUtils.radToDeg(angle), SNAP.rotateDeg)) : angle;
}

/**
 * Scale factors along the node's local axes. An axis handle scales by the ratio of the pointer's
 * distance from the origin along the axis; the center handle scales uniformly with the pointer's
 * screen travel (right/up grows). Ctrl snaps factors to 0.1×.
 */
export function scaleFactors(start: DragStart, ray: Ray, screen: ScreenPoint, snap: boolean): Vec3 {
  const h = start.handle;
  let f: number;
  if (h.kind === 'axis') {
    const dir = start.axes[h.axis];
    const t0 = axisParam(start.ray, start.origin, dir);
    const t1 = axisParam(ray, start.origin, dir);
    f = t0 === null || t1 === null || Math.abs(t0) < 1e-9 ? 1 : t1 / t0;
  } else {
    const travel = screen[0] - start.screen[0] - (screen[1] - start.screen[1]);
    f = Math.exp(travel * 0.01);
  }
  if (snap) f = snapTo(f, SNAP.scale);
  f = Math.max(f, snap ? SNAP.scale : 0.001);
  if (h.kind === 'axis') {
    const out: [number, number, number] = [1, 1, 1];
    out[AXIS_INDEX[h.axis]] = f;
    return out;
  }
  return [f, f, f];
}

// ---- applying to nodes -------------------------------------------------------------------------

/** New local position after moving a node by a world translation. */
export function applyMove(own: TRS, parentWorld: Matrix4, worldDelta: Vector3): Vec3 {
  const inv = parentWorld.clone().invert();
  const worldPos = new Vector3(...own.position).applyMatrix4(parentWorld).add(worldDelta);
  return vec3Of(worldPos.applyMatrix4(inv));
}

/**
 * New local Euler rotation (degrees) after rotating a node about a world axis through itself.
 * The rotation happens in the parent's space, about the axis the parent maps onto `axisWorld`
 * (the inverse of the parent's linear part applied to it), so that axis stays put on screen even
 * under a non-uniformly scaled parent; a mirroring parent reverses the sense.
 */
export function applyRotate(
  own: TRS,
  parentWorld: Matrix4,
  axisWorld: Vector3,
  angle: number,
): Vec3 {
  const linear = new Matrix3().setFromMatrix4(parentWorld);
  const det = linear.determinant();
  const axis =
    Math.abs(det) > 1e-12 ? axisWorld.clone().applyMatrix3(linear.invert()) : axisWorld.clone();
  if (axis.lengthSq() < 1e-18) return own.rotation;
  const delta = new Quaternion().setFromAxisAngle(axis.normalize(), det < 0 ? -angle : angle);
  const local = new Quaternion().setFromEuler(eulerOf(own.rotation));
  return eulerDegrees(delta.multiply(local), own.rotation);
}

/** New local Euler rotation (degrees) after rotating a node about its own local axis. */
export function applyLocalRotate(own: TRS, axis: Axis, angle: number): Vec3 {
  const local = new Quaternion().setFromEuler(eulerOf(own.rotation));
  const e = new Vector3(axis === 'x' ? 1 : 0, axis === 'y' ? 1 : 0, axis === 'z' ? 1 : 0);
  return eulerDegrees(local.multiply(new Quaternion().setFromAxisAngle(e, angle)), own.rotation);
}

/** New scale after multiplying by per-axis factors. */
export function applyScale(own: TRS, factors: Vec3): Vec3 {
  return [
    round6(own.scale[0] * factors[0]),
    round6(own.scale[1] * factors[1]),
    round6(own.scale[2] * factors[2]),
  ];
}
