/**
 * The scene editor's camera (07 § 7.14): orbit around a target, pan, dolly, frame bounds, snap to
 * an axis, and the view through a scene camera inside an aspect frame. All functions are pure:
 * they return a new camera.
 */
import {
  MathUtils,
  OrthographicCamera,
  PerspectiveCamera,
  Quaternion,
  Vector3,
  type Camera,
  type Matrix4,
} from 'three';

import type { Bounds3D, EditorCamera3D, Vec3, View3D } from './player3d';
import { decompose, vec3Of } from './transform3d';

export const DEFAULT_CAMERA: EditorCamera3D = { position: [4, 3, 6], target: [0, 0.5, 0], fov: 45 };

/** Orbit speed, degrees per pixel. */
export const ORBIT_DEG_PER_PX = 0.4;
const MIN_POLAR = 0.001;
const MIN_RADIUS = 0.01;
const MAX_RADIUS = 100000;

const v = (a: Vec3) => new Vector3(a[0], a[1], a[2]);
const tuple = (p: Vector3): Vec3 => [p.x, p.y, p.z];

export interface Spherical {
  radius: number;
  /** Azimuth around +Y, radians, 0 on +Z, increasing towards +X. */
  theta: number;
  /** Polar angle from +Y, radians. */
  phi: number;
}

export function toSpherical(cam: EditorCamera3D): Spherical {
  const d = v(cam.position).sub(v(cam.target));
  const radius = Math.max(MIN_RADIUS, d.length());
  return {
    radius,
    theta: Math.atan2(d.x, d.z),
    phi: Math.acos(MathUtils.clamp(d.y / radius, -1, 1)),
  };
}

export function fromSpherical(target: Vec3, s: Spherical): Vec3 {
  const sinPhi = Math.sin(s.phi);
  return [
    target[0] + s.radius * sinPhi * Math.sin(s.theta),
    target[1] + s.radius * Math.cos(s.phi),
    target[2] + s.radius * sinPhi * Math.cos(s.theta),
  ];
}

/** Orbits around the target: dragging right turns the scene right, dragging down tilts it down. */
export function orbit(
  cam: EditorCamera3D,
  dxPx: number,
  dyPx: number,
  degPerPx = ORBIT_DEG_PER_PX,
): EditorCamera3D {
  const s = toSpherical(cam);
  const k = MathUtils.degToRad(degPerPx);
  const next: Spherical = {
    radius: s.radius,
    theta: s.theta - dxPx * k,
    phi: MathUtils.clamp(s.phi - dyPx * k, MIN_POLAR, Math.PI - MIN_POLAR),
  };
  return { ...cam, position: fromSpherical(cam.target, next) };
}

/** World-space camera axes. */
export function cameraBasis(cam: EditorCamera3D): {
  forward: Vector3;
  right: Vector3;
  up: Vector3;
} {
  const forward = v(cam.target).sub(v(cam.position)).normalize();
  let right = new Vector3().crossVectors(forward, new Vector3(0, 1, 0));
  if (right.lengthSq() < 1e-12) right = new Vector3(1, 0, 0);
  right.normalize();
  const up = new Vector3().crossVectors(right, forward).normalize();
  return { forward, right, up };
}

/** World units per screen pixel at the target's distance (orthographic: everywhere). */
export function worldPerPixel(cam: EditorCamera3D, viewportHeightPx: number): number {
  if (isOrtho(cam)) return cam.orthoHeight / Math.max(1, viewportHeightPx);
  const dist = v(cam.position).distanceTo(v(cam.target));
  return (2 * dist * Math.tan(MathUtils.degToRad(cam.fov) / 2)) / Math.max(1, viewportHeightPx);
}

/** Pans so the point under the pointer follows it (at the target's depth). */
export function pan(
  cam: EditorCamera3D,
  dxPx: number,
  dyPx: number,
  viewportHeightPx: number,
): EditorCamera3D {
  const { right, up } = cameraBasis(cam);
  const k = worldPerPixel(cam, viewportHeightPx);
  const offset = right.multiplyScalar(-dxPx * k).add(up.multiplyScalar(dyPx * k));
  return {
    ...cam,
    position: tuple(v(cam.position).add(offset)),
    target: tuple(v(cam.target).add(offset)),
  };
}

/** Moves towards (wheel up, negative delta) or away from the target. */
export function dolly(cam: EditorCamera3D, wheelDeltaY: number): EditorCamera3D {
  const s = toSpherical(cam);
  const radius = MathUtils.clamp(s.radius * Math.exp(wheelDeltaY * 0.0015), MIN_RADIUS, MAX_RADIUS);
  return { ...cam, position: fromSpherical(cam.target, { ...s, radius }) };
}

/** Looks at the bounds from the current direction, at a distance where they fill the view. */
export function frameBounds(cam: EditorCamera3D, b: Bounds3D, aspect: number): EditorCamera3D {
  const center = v(b.min).add(v(b.max)).multiplyScalar(0.5);
  const radius = Math.max(0.05, v(b.max).sub(v(b.min)).length() / 2);
  const vfov = MathUtils.degToRad(cam.fov);
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * Math.max(0.01, aspect));
  const dist = (radius / Math.sin(Math.min(vfov, hfov) / 2)) * 1.05;
  const dir = v(cam.position).sub(v(cam.target));
  if (dir.lengthSq() < 1e-12) dir.set(0, 0, 1);
  dir.normalize().multiplyScalar(dist);
  return { ...cam, target: tuple(center), position: tuple(center.clone().add(dir)) };
}

/** Union of bounds, or null for none. */
export function unionBounds(list: readonly (Bounds3D | null)[]): Bounds3D | null {
  let out: Bounds3D | null = null;
  for (const b of list) {
    if (!b) continue;
    out = out
      ? {
          min: [
            Math.min(out.min[0], b.min[0]),
            Math.min(out.min[1], b.min[1]),
            Math.min(out.min[2], b.min[2]),
          ],
          max: [
            Math.max(out.max[0], b.max[0]),
            Math.max(out.max[1], b.max[1]),
            Math.max(out.max[2], b.max[2]),
          ],
        }
      : b;
  }
  return out;
}

export type AxisName = 'x' | 'y' | 'z';

/** Looks along an axis at the target (from the positive side unless `negative`). */
export function alignToAxis(cam: EditorCamera3D, axis: AxisName, negative = false): EditorCamera3D {
  const s = toSpherical(cam);
  const sign = negative ? -1 : 1;
  const next: Spherical =
    axis === 'y'
      ? { radius: s.radius, theta: s.theta, phi: negative ? Math.PI - MIN_POLAR : MIN_POLAR }
      : {
          radius: s.radius,
          theta: axis === 'x' ? (sign * Math.PI) / 2 : negative ? Math.PI : 0,
          phi: Math.PI / 2,
        };
  return { ...cam, position: fromSpherical(cam.target, next) };
}

/** True for an orthographic editor camera (`orthoHeight` set and positive). */
export function isOrtho(cam: EditorCamera3D): cam is EditorCamera3D & { orthoHeight: number } {
  return typeof cam.orthoHeight === 'number' && cam.orthoHeight > 0;
}

/** View matrices of a camera rendered into `viewport` (same conventions as `getView3d`). */
export function viewFromCamera(cam: EditorCamera3D, viewport: View3D['viewport']): View3D {
  const aspect = Math.max(1e-6, viewport.width) / Math.max(1e-6, viewport.height);
  const near = cam.near ?? 0.1;
  const far = cam.far ?? 1000;
  let c: Camera;
  if (isOrtho(cam)) {
    // three.js OrthographicCamera(-w/2, w/2, h/2, -h/2): the runtime's `orthographic()`.
    const half = cam.orthoHeight / 2;
    c = new OrthographicCamera(-half * aspect, half * aspect, half, -half, near, far);
  } else c = new PerspectiveCamera(cam.fov, aspect, near, far);
  c.position.set(...cam.position);
  c.lookAt(...cam.target);
  c.updateMatrixWorld(true);
  if (c instanceof OrthographicCamera || c instanceof PerspectiveCamera) c.updateProjectionMatrix();
  return {
    view: [...c.matrixWorldInverse.elements],
    projection: [...c.projectionMatrix.elements],
    viewport: { ...viewport },
  };
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The largest rectangle of `aspect` (width / height) centered in the area, inset by `margin`. */
export function aspectFrame(width: number, height: number, aspect: number, margin = 16): Rect {
  const w = Math.max(1, width - 2 * margin);
  const h = Math.max(1, height - 2 * margin);
  const a = aspect > 0 && Number.isFinite(aspect) ? aspect : 16 / 9;
  const fw = w / h > a ? h * a : w;
  const fh = fw / a;
  return { x: (width - fw) / 2, y: (height - fh) / 2, width: fw, height: fh };
}

/** A scene camera's props that the view-through needs (02 § 2.14.2 `camera`). */
export interface SceneCameraProps {
  fov: number;
  near: number;
  far: number;
  /** Look-at point in the camera's parent space, or null to use `rotation`. */
  target: Vec3 | null;
  /** Orthographic cameras: the view's height in meters (`orthoHeight`); else null or absent. */
  orthoHeight?: number | null;
}

/**
 * The editor camera that shows what a scene camera sees inside `frame` of an area of
 * `areaHeight` px: same position and direction, with the vertical field of view (orthographic:
 * the visible height) widened so the frame covers exactly the camera's view.
 */
export function cameraThroughFrame(
  world: Matrix4,
  parentWorld: Matrix4,
  props: SceneCameraProps,
  frameHeight: number,
  areaHeight: number,
): EditorCamera3D {
  const { position, quaternion } = decompose(world);
  let target: Vector3;
  if (props.target) target = v(props.target).applyMatrix4(parentWorld);
  else
    target = position
      .clone()
      .add(new Vector3(0, 0, -1).applyQuaternion(new Quaternion().copy(quaternion)));
  if (target.distanceToSquared(position) < 1e-12)
    target = position.clone().add(new Vector3(0, 0, -1));
  const half = MathUtils.degToRad(props.fov) / 2;
  const fov = MathUtils.radToDeg(
    2 * Math.atan(Math.tan(half) * (Math.max(1, areaHeight) / Math.max(1, frameHeight))),
  );
  const out: EditorCamera3D = {
    position: vec3Of(position),
    target: vec3Of(target),
    fov: Math.min(179, fov),
    near: props.near,
    far: props.far,
  };
  const ortho = props.orthoHeight;
  if (typeof ortho === 'number' && Number.isFinite(ortho) && ortho > 0)
    out.orthoHeight = (ortho * Math.max(1, areaHeight)) / Math.max(1, frameHeight);
  return out;
}

export function sameCamera(a: EditorCamera3D | null, b: EditorCamera3D | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.fov === b.fov &&
    a.orthoHeight === b.orthoHeight &&
    a.near === b.near &&
    a.far === b.far &&
    a.position.every((x, i) => x === b.position[i]) &&
    a.target.every((x, i) => x === b.target[i])
  );
}
