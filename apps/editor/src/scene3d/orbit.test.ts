import { Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';

import { project } from './gizmo-math';
import {
  DEFAULT_CAMERA,
  alignToAxis,
  aspectFrame,
  cameraBasis,
  cameraThroughFrame,
  dolly,
  frameBounds,
  fromSpherical,
  isOrtho,
  orbit,
  pan,
  sameCamera,
  toSpherical,
  unionBounds,
  viewFromCamera,
  worldPerPixel,
} from './orbit';
import type { EditorCamera3D, Vec3 } from './player3d';

const close = (a: readonly number[], b: readonly number[], digits = 6) =>
  a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, digits));
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const VP = { x: 0, y: 0, width: 800, height: 600 };

describe('07.14 editor camera: orbit, pan, dolly', () => {
  const cam: EditorCamera3D = { position: [0, 0, 10], target: [0, 0, 0], fov: 45 };

  it('round-trips spherical coordinates', () => {
    const s = toSpherical(DEFAULT_CAMERA);
    close(fromSpherical(DEFAULT_CAMERA.target, s), DEFAULT_CAMERA.position);
  });

  it('orbits around the target at a constant distance; dragging right moves the camera left', () => {
    const next = orbit(cam, 100, 0);
    expect(dist(next.position, cam.target)).toBeCloseTo(10);
    expect(next.target).toEqual(cam.target);
    expect(next.position[0]).toBeLessThan(0);
    // Dragging down raises the camera (looks down more).
    expect(orbit(cam, 0, 50).position[1]).toBeGreaterThan(0);
  });

  it('never flips over the poles', () => {
    const top = orbit(cam, 0, 100000);
    expect(top.position[1]).toBeLessThan(10);
    expect(top.position[1]).toBeGreaterThan(9.99);
    const { right } = cameraBasis(top);
    expect(Number.isFinite(right.x)).toBe(true);
  });

  it('pans the camera and its target together, following the pointer', () => {
    const next = pan(cam, 100, 0, 600);
    const k = worldPerPixel(cam, 600);
    close(next.position, [-100 * k, 0, 10]);
    close(next.target, [-100 * k, 0, 0]);
    // A point at the target depth moves with the pointer: it projects 100 px further right.
    const before = project(viewFromCamera(cam, VP), [0, 0, 0])!;
    const after = project(viewFromCamera(next, VP), [0, 0, 0])!;
    expect(after.x - before.x).toBeCloseTo(100, 1);
  });

  it('dollies towards the target on wheel up and away on wheel down', () => {
    expect(dist(dolly(cam, -100).position, cam.target)).toBeLessThan(10);
    expect(dist(dolly(cam, 100).position, cam.target)).toBeGreaterThan(10);
    expect(dist(dolly(cam, -1e9).position, cam.target)).toBeGreaterThan(0);
  });

  it('frames bounds so the bounding sphere fits the narrower field of view', () => {
    const b = { min: [-1, -1, -1] as Vec3, max: [3, 1, 1] as Vec3 };
    const next = frameBounds(cam, b, 4 / 3);
    close(next.target, [1, 0, 0]);
    const view = viewFromCamera(next, VP);
    for (const corner of [b.min, b.max, [3, -1, -1] as Vec3, [-1, 1, 1] as Vec3]) {
      const p = project(view, corner)!;
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(800);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(600);
    }
  });

  it('snaps the view to an axis, keeping the distance', () => {
    const fromX = alignToAxis(cam, 'x');
    close(fromX.position, [10, 0, 0], 5);
    const fromMinusZ = alignToAxis(cam, 'z', true);
    close(fromMinusZ.position, [0, 0, -10], 5);
    const top = alignToAxis(cam, 'y');
    expect(top.position[1]).toBeCloseTo(10, 3);
  });

  it('unions bounds and ignores missing ones', () => {
    expect(unionBounds([null])).toBeNull();
    expect(
      unionBounds([{ min: [0, 0, 0], max: [1, 1, 1] }, null, { min: [-1, 2, 0], max: [0, 3, 5] }]),
    ).toEqual({ min: [-1, 0, 0], max: [1, 3, 5] });
  });

  it('compares cameras by value', () => {
    expect(sameCamera(cam, { ...cam, position: [0, 0, 10] })).toBe(true);
    expect(sameCamera(cam, { ...cam, fov: 50 })).toBe(false);
    expect(sameCamera(null, cam)).toBe(false);
  });
});

describe('07.14 view through camera', () => {
  it('fits a frame of the viewport aspect in the area', () => {
    const wide = aspectFrame(1000, 500, 16 / 9, 0);
    expect(wide.height).toBe(500);
    expect(wide.width).toBeCloseTo(888.9, 1);
    expect(wide.x).toBeCloseTo((1000 - wide.width) / 2);
    const tall = aspectFrame(400, 800, 2, 0);
    expect(tall).toEqual({ x: 0, y: 300, width: 400, height: 200 });
    const inset = aspectFrame(1000, 500, 2, 16);
    expect(inset.height).toBe(468);
  });

  it('widens the field of view so the frame shows exactly what the camera sees', () => {
    const world = new Matrix4().makeTranslation(0, 1, 5);
    const cam = cameraThroughFrame(
      world,
      new Matrix4(),
      { fov: 40, near: 0.2, far: 50, target: [0, 1, 0] },
      300,
      600,
    );
    close(cam.position, [0, 1, 5]);
    close(cam.target, [0, 1, 0]);
    expect(cam.near).toBe(0.2);
    expect(cam.far).toBe(50);
    // tan(fov/2) doubles when the frame is half the area's height.
    const half = (d: number) => Math.tan(((d / 180) * Math.PI) / 2);
    expect(half(cam.fov)).toBeCloseTo(2 * half(40), 6);
  });

  it('looks along the camera rotation (−Z forward) without a target', () => {
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
    const world = new Matrix4().compose(new Vector3(2, 0, 0), q, new Vector3(1, 1, 1));
    const cam = cameraThroughFrame(
      world,
      new Matrix4(),
      { fov: 45, near: 0.1, far: 100, target: null },
      100,
      100,
    );
    // Yaw +90° turns −Z into −X.
    close(cam.target, [1, 0, 0]);
    expect(cam.fov).toBeCloseTo(45);
  });

  it('maps a target in the parent space to the world', () => {
    const parent = new Matrix4().makeTranslation(10, 0, 0);
    const world = parent.clone().multiply(new Matrix4().makeTranslation(0, 0, 5));
    const cam = cameraThroughFrame(
      world,
      parent,
      { fov: 45, near: 0.1, far: 100, target: [0, 0, 0] },
      1,
      1,
    );
    close(cam.position, [10, 0, 5]);
    close(cam.target, [10, 0, 0]);
  });
});

describe('07.14 view through an orthographic camera', () => {
  it('shows orthoHeight inside the frame, so the whole area shows proportionally more', () => {
    const cam = cameraThroughFrame(
      new Matrix4().makeTranslation(0, 0, 10),
      new Matrix4(),
      { fov: 45, near: 0.1, far: 100, target: [0, 0, 0], orthoHeight: 4 },
      300,
      600,
    );
    expect(cam.orthoHeight).toBeCloseTo(8, 9);
    expect(isOrtho(cam)).toBe(true);
    // Perspective cameras stay perspective.
    const persp = cameraThroughFrame(
      new Matrix4(),
      new Matrix4(),
      { fov: 45, near: 0.1, far: 100, target: null, orthoHeight: null },
      300,
      600,
    );
    expect(persp.orthoHeight).toBeUndefined();
    expect(isOrtho(persp)).toBe(false);
  });

  it('projects orthographically, as the runtime draws it', () => {
    const cam: EditorCamera3D = {
      position: [0, 0, 10],
      target: [0, 0, 0],
      fov: 45,
      orthoHeight: 6,
    };
    const view = viewFromCamera(cam, VP);
    // 6 m fill the 600 px height wherever the point is: no perspective shrink.
    const top = project(view, [0, 3, 0])!;
    const farTop = project(view, [0, 3, -50])!;
    expect(top.y).toBeCloseTo(0, 6);
    expect(farTop.y).toBeCloseTo(0, 6);
    expect(project(view, [4, 0, 0])!.x).toBeCloseTo(400 + 4 * 100, 6);
    expect(worldPerPixel(cam, 600)).toBeCloseTo(0.01, 9);
    expect(sameCamera(cam, { ...cam, orthoHeight: 7 })).toBe(false);
  });
});
