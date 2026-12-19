import { Euler, MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

import {
  GIZMO_PX,
  SNAP,
  applyLocalRotate,
  applyMove,
  applyRotate,
  applyScale,
  axisParam,
  boxPath,
  ellipsePoints,
  gizmoAxes,
  gizmoLayout,
  intersectPlane,
  localFrame,
  moveDelta,
  pixelsPerUnit,
  planeAngle,
  planeCoords,
  polylinePath,
  project,
  ringBasis,
  ringPoints,
  rotateAxis,
  rotateRawAngle,
  rotateRing,
  scaleFactors,
  screenRay,
  signedAngle,
  snapAngle,
  triad,
  unwrapAngle,
  viewBasis,
  worldAxes,
  type Axis,
  type DragStart,
  type GizmoHandle,
  type GizmoMode,
} from './gizmo-math';
import { viewFromCamera } from './orbit';
import {
  IDENTITY_TRS,
  eulerDegrees,
  eulerOf,
  nodeFrame,
  reparentNode,
  trsMatrix,
  type TRS,
} from './transform3d';
import type { NodeData } from '../project/nodes';

const VP = { x: 0, y: 0, width: 800, height: 600 };
/** Camera on +Z looking at the origin: screen right = +X, screen up = +Y. */
const VIEW = viewFromCamera({ position: [0, 0, 10], target: [0, 0, 0], fov: 45 }, VP);
const close = (a: ArrayLike<number>, b: ArrayLike<number>, digits = 6) =>
  Array.from(a).forEach((x, i) => expect(x).toBeCloseTo(b[i]!, digits));

function start(
  mode: GizmoMode,
  handle: GizmoHandle,
  at: [number, number],
  axes = gizmoAxes('world', new Quaternion()),
): DragStart {
  return {
    mode,
    handle,
    origin: new Vector3(0, 0, 0),
    axes,
    ray: screenRay(VIEW, at[0], at[1])!,
    screen: at,
    forward: viewBasis(VIEW).forward,
  };
}

const ray = (x: number, y: number) => screenRay(VIEW, x, y)!;
const screenOf = (p: [number, number, number]) => {
  const s = project(VIEW, p)!;
  return [s.x, s.y] as [number, number];
};

describe('07.14 gizmo projection', () => {
  it('projects the target to the viewport center and round-trips rays', () => {
    const c = project(VIEW, [0, 0, 0])!;
    expect(c.x).toBeCloseTo(400);
    expect(c.y).toBeCloseTo(300);
    expect(project(VIEW, [1, 0, 0])!.x).toBeGreaterThan(400);
    expect(project(VIEW, [0, 1, 0])!.y).toBeLessThan(300);
    expect(project(VIEW, [0, 0, 20])).toBeNull();
    const r = ray(400, 300);
    close(r.dir.toArray(), [0, 0, -1]);
    const hit = intersectPlane(r, new Vector3(), new Vector3(0, 0, 1))!;
    close(hit.toArray(), [0, 0, 0]);
    const r2 = ray(...screenOf([1.5, -0.5, 0]));
    close(intersectPlane(r2, new Vector3(), new Vector3(0, 0, 1))!.toArray(), [1.5, -0.5, 0], 5);
  });

  it('reads the camera basis from the view matrix', () => {
    const b = viewBasis(VIEW);
    close(b.right.toArray(), [1, 0, 0]);
    close(b.up.toArray(), [0, 1, 0]);
    close(b.forward.toArray(), [0, 0, -1]);
  });

  it('keeps the gizmo a constant size on screen', () => {
    const near = gizmoLayout(VIEW, new Vector3(0, 0, 0), gizmoAxes('world', new Quaternion()))!;
    const far = gizmoLayout(VIEW, new Vector3(0, 0, -20), gizmoAxes('world', new Quaternion()))!;
    const len = (l: typeof near) =>
      Math.hypot(l.tips.x![0] - l.origin[0], l.tips.x![1] - l.origin[1]);
    expect(len(near)).toBeCloseTo(GIZMO_PX, 3);
    expect(len(far)).toBeCloseTo(GIZMO_PX, 3);
    expect(far.length).toBeGreaterThan(near.length);
    expect(pixelsPerUnit(VIEW, new Vector3())).toBeGreaterThan(0);
  });

  it('rotates gizmo axes in local space only', () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.PI / 2);
    close(gizmoAxes('world', q).x.toArray(), [1, 0, 0]);
    close(gizmoAxes('local', q).x.toArray(), [0, 1, 0]);
  });

  it('draws rings, polylines with gaps, boxes and the axis triad', () => {
    const ring = ringPoints(VIEW, new Vector3(), new Vector3(0, 0, 1), 1, 8);
    expect(ring).toHaveLength(9);
    expect(polylinePath([[0, 0], [1, 1], null, [2, 2]])).toBe('M0.0,0.0L1.0,1.0M2.0,2.0');
    const box = boxPath(VIEW, [-1, -1, -1], [1, 1, 1]);
    expect(box.match(/M/g)).toHaveLength(12);
    const t = triad(VIEW, 20);
    const x = t.find((a) => a.axis === 'x')!;
    const y = t.find((a) => a.axis === 'y')!;
    expect(x.dx).toBeCloseTo(20);
    expect(y.dy).toBeCloseTo(-20);
    // Z points at the viewer: drawn last (front).
    expect(t[t.length - 1]!.axis).toBe('z');
  });
});

describe('07.14 gizmo math helpers', () => {
  it('finds the closest point on an axis to a ray', () => {
    const r = ray(...screenOf([2, 0, 0]));
    expect(axisParam(r, new Vector3(), new Vector3(1, 0, 0))).toBeCloseTo(2, 5);
    expect(
      axisParam(
        { origin: new Vector3(0, 0, 5), dir: new Vector3(1, 0, 0) },
        new Vector3(),
        new Vector3(1, 0, 0),
      ),
    ).toBeNull();
  });

  it('measures signed angles and unwraps them', () => {
    const n = new Vector3(0, 0, 1);
    expect(signedAngle(new Vector3(1, 0, 0), new Vector3(0, 1, 0), n)).toBeCloseTo(Math.PI / 2);
    expect(signedAngle(new Vector3(1, 0, 0), new Vector3(0, -1, 0), n)).toBeCloseTo(-Math.PI / 2);
    expect(unwrapAngle(3, -3)).toBeCloseTo(-3 + 2 * Math.PI);
    expect(unwrapAngle(0.1, 0.2)).toBeCloseTo(0.2);
  });
});

describe('07.14 move gizmo (W)', () => {
  it('moves along an axis by the pointer travel projected on the axis', () => {
    const s = start('move', { kind: 'axis', axis: 'x' }, screenOf([0.5, 0, 0]));
    close(moveDelta(s, ray(...screenOf([1.73, 0, 0])), false).toArray(), [1.23, 0, 0], 5);
    // Pointer travel across the axis hardly matters.
    const off = moveDelta(s, ray(...screenOf([1.73, 0.4, 0])), false);
    expect(off.x).toBeCloseTo(1.23, 1);
    expect(off.y).toBe(0);
  });

  it('snaps the distance to 0.1 m with Ctrl', () => {
    const s = start('move', { kind: 'axis', axis: 'x' }, screenOf([0, 0, 0]));
    const d = moveDelta(s, ray(...screenOf([1.234, 0, 0])), true);
    close(d.toArray(), [1.2, 0, 0], 6);
  });

  it('moves in a plane and in the view plane', () => {
    const s = start('move', { kind: 'plane', axis: 'z' }, screenOf([0, 0, 0]));
    close(moveDelta(s, ray(...screenOf([1, 2, 0])), false).toArray(), [1, 2, 0], 4);
    close(moveDelta(s, ray(...screenOf([1.04, 2.06, 0])), true).toArray(), [1, 2.1, 0], 6);
    const c = start('move', { kind: 'center' }, screenOf([0, 0, 0]));
    close(moveDelta(c, ray(...screenOf([-0.5, 0.25, 0])), false).toArray(), [-0.5, 0.25, 0], 4);
  });

  it('turns a world move into the local position of a node under a transformed parent', () => {
    const parent = trsMatrix({ position: [10, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] });
    const own: TRS = { ...IDENTITY_TRS, position: [1, 0, 0] };
    // World position of the node: parent · (1,0,0) = (10,0,-2).
    const next = applyMove(own, parent, new Vector3(0, 0, -2));
    // World (10,0,-4) back in parent space: x = 2.
    close(next, [2, 0, 0], 6);
  });
});

describe('07.14 rotate gizmo (E)', () => {
  it('rotates by the angle swept around the ring axis, snapped to 15° with Ctrl', () => {
    const s = start('rotate', { kind: 'axis', axis: 'z' }, screenOf([1, 0, 0]));
    const raw = rotateRawAngle(s, ray(...screenOf([0, 1, 0])), screenOf([0, 1, 0]));
    expect(raw).toBeCloseTo(Math.PI / 2, 4);
    close(rotateAxis(s).toArray(), [0, 0, 1]);
    expect(MathUtils.radToDeg(snapAngle(MathUtils.degToRad(37), true))).toBeCloseTo(30);
    expect(MathUtils.radToDeg(snapAngle(MathUtils.degToRad(37), false))).toBeCloseTo(37);
  });

  it('uses the pointer travel when the ring is seen edge-on', () => {
    const s = start('rotate', { kind: 'axis', axis: 'x' }, [400, 300]);
    expect(rotateRawAngle(s, ray(420, 300), [420, 300])).toBeCloseTo(MathUtils.degToRad(10));
  });

  it('rotates about the view axis with the outer ring', () => {
    const s = start('rotate', { kind: 'center' }, screenOf([1, 0, 0]));
    close(rotateAxis(s).toArray(), [0, 0, 1]);
  });

  it('applies a world rotation under a rotated parent and keeps Euler angles continuous', () => {
    const parent = trsMatrix({ position: [0, 0, 0], rotation: [0, 90, 0], scale: [1, 1, 1] });
    const own: TRS = { ...IDENTITY_TRS, rotation: [0, 10, 0] };
    const next = applyRotate(own, parent, new Vector3(0, 1, 0), MathUtils.degToRad(20));
    close(next, [0, 30, 0], 5);
    // Rotating about world X under a 90° yaw is rotating about local Z.
    const tilted = applyRotate(IDENTITY_TRS, parent, new Vector3(1, 0, 0), MathUtils.degToRad(30));
    close(tilted, [0, 0, 30], 5);
  });

  it('picks the Euler solution closest to the authored angles', () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), MathUtils.degToRad(370));
    close(eulerDegrees(q, [0, 0, 360]), [0, 0, 370], 5);
    const flip = new Quaternion().setFromEuler(new Euler(Math.PI, 0, Math.PI, 'XYZ'));
    // (180, 0, 180) and (0, 180, 0) are the same rotation: keep whichever is authored.
    close(eulerDegrees(flip, [180, 0, 180]), [180, 0, 180], 5);
    close(eulerDegrees(flip, [0, 180, 0]), [0, 180, 0], 5);
  });
});

describe('07.14 scale gizmo (R)', () => {
  it('scales along an axis by the distance ratio, snapped to 0.1× with Ctrl', () => {
    const s = start('scale', { kind: 'axis', axis: 'x' }, screenOf([1, 0, 0]));
    close(
      scaleFactors(s, ray(...screenOf([1.5, 0, 0])), screenOf([1.5, 0, 0]), false),
      [1.5, 1, 1],
      4,
    );
    close(
      scaleFactors(s, ray(...screenOf([1.537, 0, 0])), screenOf([1.537, 0, 0]), true),
      [1.5, 1, 1],
      6,
    );
    // Never collapses to zero.
    expect(scaleFactors(s, ray(...screenOf([-3, 0, 0])), [0, 0], false)[0]).toBeGreaterThan(0);
  });

  it('scales uniformly with the center handle', () => {
    const s = start('scale', { kind: 'center' }, [400, 300]);
    const f = scaleFactors(s, ray(450, 300), [450, 300], false);
    expect(f[0]).toBeCloseTo(Math.exp(0.5));
    expect(f[0]).toBe(f[1]);
    expect(f[1]).toBe(f[2]);
    expect(SNAP.scale).toBe(0.1);
  });

  it('multiplies the authored scale', () => {
    expect(applyScale({ ...IDENTITY_TRS, scale: [2, 1, 0.5] }, [1.5, 1, 2])).toEqual([3, 1, 1]);
  });
});

describe('07.14 node transforms', () => {
  const tree: NodeData = {
    id: 'n_scene',
    type: 'scene',
    name: 'scene',
    props: { envIntensity: 1 },
    children: [
      {
        id: 'n_rig',
        type: 'group3d',
        name: 'rig',
        props: { position: [0, 1, 0], rotation: [0, 90, 0] },
        children: [{ id: 'n_car', type: 'model', name: 'car', props: { position: [2, 0, 0] } }],
      },
    ],
  };

  it('composes the world matrix from the ancestors (the scene root has no transform)', () => {
    const f = nodeFrame(tree, 'n_car')!;
    const p = new Vector3().setFromMatrixPosition(f.world);
    close(p.toArray(), [0, 1, -2], 6);
    close(new Vector3().setFromMatrixPosition(f.parentWorld).toArray(), [0, 1, 0], 6);
    expect(nodeFrame(tree, 'n_missing')).toBeNull();
    expect(nodeFrame(tree, 'n_scene')!.world.equals(new Matrix4())).toBe(true);
  });

  it('reads displayed values through a reader and falls back to defaults', () => {
    const f = nodeFrame(tree, 'n_car', (n, prop) =>
      n.id === 'n_car' && prop === 'scale' ? { $bind: 'x' } : n.props?.[prop],
    )!;
    expect(f.own.scale).toEqual([1, 1, 1]);
  });
});

/** A node's world matrix after its own TRS is replaced. */
const worldOf = (parent: Matrix4, own: TRS) => parent.clone().multiply(trsMatrix(own));
const dirOf = (v: Vector3) => v.clone().normalize().toArray();

describe('07.14 gizmo under skewing parents', () => {
  // Rotated 30° about Z, then stretched 2× along X: a rotated child's world matrix has shear.
  const parent = new Matrix4()
    .makeScale(2, 1, 1)
    .multiply(new Matrix4().makeRotationZ(MathUtils.degToRad(30)));
  const child: NodeData = { id: 'n_c', type: 'model', name: 'c', props: { rotation: [0, 0, 20] } };

  it('shows the true directions of the local axes', () => {
    const own: TRS = { ...IDENTITY_TRS, rotation: [0, 0, 20], scale: [3, 1, 1] };
    const f = { node: child, own, parentWorld: parent, world: worldOf(parent, own) };
    const frame = localFrame(f);
    // Local X goes where the world matrix sends it, whatever the node's own scale.
    const x = new Vector3(1, 0, 0).transformDirection(f.world);
    close(frame.axes.x.toArray(), x.toArray(), 6);
    expect(frame.axes.x.length()).toBeCloseTo(1);
    // The axes are skewed: not perpendicular any more.
    expect(Math.abs(frame.axes.x.dot(frame.axes.y))).toBeGreaterThan(0.1);
    // The basis keeps lengths without the node's own scale.
    expect(frame.basis.x.length()).toBeLessThan(2.01);
    // Plain nodes keep orthonormal axes equal to the rotated world axes.
    const plain = localFrame({
      node: child,
      own: IDENTITY_TRS,
      parentWorld: new Matrix4(),
      world: new Matrix4(),
    });
    close(plain.axes.y.toArray(), worldAxes().y.toArray());
  });

  it('spans rings in cyclic order so u × w points along the axis', () => {
    const axes = worldAxes();
    for (const a of ['x', 'y', 'z'] as Axis[]) {
      const [u, w] = ringBasis(axes, a);
      close(new Vector3().crossVectors(u, w).toArray(), axes[a].toArray());
    }
  });

  it('measures coordinates and angles in a skewed plane basis', () => {
    const u = new Vector3(2, 0, 0);
    const w = new Vector3(0.5, 1, 0);
    const d = u.clone().multiplyScalar(0.3).add(w.clone().multiplyScalar(-0.7));
    close(planeCoords(d, u, w), [0.3, -0.7], 9);
    const t = MathUtils.degToRad(130);
    const p = u
      .clone()
      .multiplyScalar(Math.cos(t))
      .add(w.clone().multiplyScalar(Math.sin(t)));
    expect(planeAngle(p, u, w)).toBeCloseTo(t, 9);
  });

  it('draws circles for orthonormal axes and ellipses for skewed ones', () => {
    const circle = ellipsePoints(
      VIEW,
      new Vector3(),
      new Vector3(1, 0, 0),
      new Vector3(0, 1, 0),
      1,
      8,
    );
    const ring = ringPoints(VIEW, new Vector3(), new Vector3(0, 0, 1), 1, 8);
    const radius = (pts: typeof circle) =>
      pts.map((q) => Math.hypot(q![0] - 400, q![1] - 300)).map((r) => Math.round(r * 1000));
    expect(new Set(radius(circle)).size).toBe(1);
    expect(radius(circle)[0]).toBe(radius(ring)[0]);
    const ellipse = ellipsePoints(
      VIEW,
      new Vector3(),
      new Vector3(2, 0, 0),
      new Vector3(0, 1, 0),
      1,
      4,
    );
    // The longer vector gets the radius: 1 along X, 0.5 along Y.
    expect(ellipse[0]![0] - 400).toBeCloseTo(screenOf([1, 0, 0])[0] - 400, 6);
    expect(300 - ellipse[1]![1]).toBeCloseTo(300 - screenOf([0, 0.5, 0])[1], 6);
  });

  it('measures a local rotation exactly on its elliptical ring', () => {
    const basis = { x: new Vector3(2, 0, 0), y: new Vector3(0.5, 1, 0), z: new Vector3(0, 0, 1) };
    const axes = {
      x: basis.x.clone().normalize(),
      y: basis.y.clone().normalize(),
      z: basis.z.clone(),
    };
    const on = (deg: number): [number, number, number] => {
      const t = MathUtils.degToRad(deg);
      const p = basis.x
        .clone()
        .multiplyScalar(Math.cos(t))
        .add(basis.y.clone().multiplyScalar(Math.sin(t)));
      return [p.x, p.y, p.z];
    };
    const s: DragStart = {
      ...start('rotate', { kind: 'axis', axis: 'z' }, screenOf(on(0)), axes),
      basis,
    };
    const [u, w] = rotateRing(s);
    expect(u).toBe(basis.x);
    expect(w).toBe(basis.y);
    const raw = rotateRawAngle(s, ray(...screenOf(on(60))), screenOf(on(60)));
    expect(MathUtils.radToDeg(raw)).toBeCloseTo(60, 4);
    // Without the basis, the same drag measured in the unit axes would be off.
    const plain = rotateRawAngle({ ...s, basis: axes }, ray(...screenOf(on(60))), screenOf(on(60)));
    expect(Math.abs(MathUtils.radToDeg(plain) - 60)).toBeGreaterThan(1);
  });

  it("rotates about the node's own local axis", () => {
    const own: TRS = { ...IDENTITY_TRS, rotation: [0, 90, 0] };
    const next = applyLocalRotate(own, 'x', MathUtils.degToRad(90));
    const expected = new Quaternion()
      .setFromEuler(eulerOf([0, 90, 0]))
      .multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2));
    const got = new Quaternion().setFromEuler(eulerOf(next));
    expect(Math.abs(got.dot(expected))).toBeCloseTo(1, 6);
  });

  it('keeps the chosen world axis fixed under a non-uniformly scaled, rotated parent', () => {
    const axis = new Vector3(1, 1, 0).normalize();
    const own: TRS = { ...IDENTITY_TRS, rotation: [0, 0, 20] };
    const next = applyRotate(own, parent, axis, MathUtils.degToRad(50));
    const before = worldOf(parent, own);
    const after = worldOf(parent, { ...own, rotation: next });
    // The local direction that maps onto the axis maps onto it before and after.
    const local = axis.clone().transformDirection(before.clone().invert());
    close(dirOf(local.clone().transformDirection(before)), axis.toArray(), 5);
    close(dirOf(local.clone().transformDirection(after)), axis.toArray(), 5);
    // And it is a real rotation, not a no-op.
    expect(next[2]).not.toBeCloseTo(20, 1);
  });

  it('turns the right way under a mirroring parent', () => {
    const mirror = new Matrix4().makeScale(-1, 1, 1);
    const next = applyRotate(IDENTITY_TRS, mirror, new Vector3(0, 0, 1), Math.PI / 2);
    // Local +X shows at world −X; a +90° turn about world Z takes it to world −Y.
    const x = new Vector3(1, 0, 0).transformDirection(
      worldOf(mirror, { ...IDENTITY_TRS, rotation: next }),
    );
    close(x.toArray(), [0, -1, 0], 6);
  });

  it('moves in a skewed plane and snaps along its axes', () => {
    const axes = {
      x: new Vector3(1, 0, 0),
      y: new Vector3(1, 1, 0).normalize(),
      z: new Vector3(0, 0, 1),
    };
    const s = start('move', { kind: 'plane', axis: 'z' }, screenOf([0, 0, 0]), axes);
    close(moveDelta(s, ray(...screenOf([1, 2, 0])), false).toArray(), [1, 2, 0], 4);
    // (1, 2) = −1·x + 2√2·y: snapped to −1 and 2.8 along the axes.
    const snapped = moveDelta(s, ray(...screenOf([1, 2, 0])), true);
    const [a, b] = planeCoords(snapped, axes.x, axes.y);
    expect(a).toBeCloseTo(-1, 6);
    expect(b).toBeCloseTo(2.8, 6);
  });
});

describe('07.14 paste under another parent', () => {
  it('keeps a node in place in the world', () => {
    const from = trsMatrix({ position: [1, 2, 3], rotation: [0, 90, 0], scale: [2, 2, 2] });
    const node: NodeData = {
      id: 'n_a',
      type: 'model',
      name: 'a',
      props: { asset: 'ast_x', position: [1, 0, 0], rotation: [0, 0, 10] },
    };
    const moved = reparentNode(node, from, new Matrix4());
    const before = from
      .clone()
      .multiply(trsMatrix({ ...IDENTITY_TRS, position: [1, 0, 0], rotation: [0, 0, 10] }));
    const p = moved.props!;
    const after = trsMatrix({
      position: p.position as [number, number, number],
      rotation: p.rotation as [number, number, number],
      scale: p.scale as [number, number, number],
    });
    close(after.elements, before.elements, 5);
    expect(p.asset).toBe('ast_x');
  });

  it('leaves nodes alone when the parents coincide or the transform is bound', () => {
    const m = trsMatrix({ ...IDENTITY_TRS, position: [5, 0, 0] });
    const node: NodeData = { id: 'n_a', type: 'model', name: 'a' };
    expect(reparentNode(node, m, m)).toBe(node);
    const bound: NodeData = { ...node, props: { position: { $bind: 'param.p' } } };
    expect(reparentNode(bound, m, new Matrix4())).toBe(bound);
    // Identity components stay out of the props.
    const out = reparentNode(node, m, new Matrix4());
    expect(out.props).toEqual({ position: [5, 0, 0] });
  });
});
