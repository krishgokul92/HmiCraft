import { describe, expect, it } from 'vitest';

import { evalArithmetic } from '../ui/arith';
import {
  apply,
  invert,
  matrixFromQuad,
  multiply,
  quadOfRect,
  type Mat,
  type Vec2,
} from './geometry';
import { collectTargets, snapMove, snapResize } from './snapping';
import { authoredDelta, nodeMatrix, resizeBox, rotateBox, type BoxParams } from './transform';
import {
  fitView,
  rulerStep,
  screenToDesign,
  designToScreen,
  stepZoom,
  zoomAt,
  MAX_SCALE,
} from './viewport';

const close = (a: Vec2, b: Vec2, eps = 1e-6) => {
  expect(a[0]).toBeCloseTo(b[0], 6);
  expect(a[1]).toBeCloseTo(b[1], 6);
  return Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;
};

const box = (over: Partial<BoxParams> = {}): BoxParams => ({
  x: 100,
  y: 50,
  width: 200,
  height: 100,
  rotation: 0,
  scaleX: 1,
  scaleY: 1,
  pivotX: 0.5,
  pivotY: 0.5,
  ...over,
});

describe('geometry', () => {
  it('inverts and reconstructs matrices from quads', () => {
    const m: Mat = multiply([0.8, 0.6, -0.6, 0.8, 0, 0], [2, 0, 0, 2, 10, 20]);
    const inv = invert(m)!;
    close(apply(inv, apply(m, [3, 4])), [3, 4]);
    const q = quadOfRect(m, { x: 0, y: 0, width: 50, height: 30 });
    const r = matrixFromQuad(q, 50, 30);
    for (let i = 0; i < 6; i++) expect(r[i]).toBeCloseTo(m[i]!, 9);
  });
});

describe('07.3 zoom and pan', () => {
  it('keeps the point under the cursor fixed and clamps 10 %–3,200 %', () => {
    const v = { scale: 1, x: 0, y: 0 };
    const z = zoomAt(v, 2, [100, 100]);
    close(screenToDesign(z, [100, 100]), [100, 100]);
    expect(zoomAt(v, 1000, [0, 0]).scale).toBe(MAX_SCALE);
    expect(stepZoom({ scale: 1, x: 0, y: 0 }, 1, [0, 0]).scale).toBe(1.5);
    expect(stepZoom({ scale: 1, x: 0, y: 0 }, -1, [0, 0]).scale).toBe(0.75);
  });

  it('fits content into the viewport', () => {
    const v = fitView({ x: 0, y: 0, width: 1920, height: 1080 }, { width: 1000, height: 600 }, 20);
    const tl = designToScreen(v, [0, 0]);
    const br = designToScreen(v, [1920, 1080]);
    expect(tl[0]).toBeGreaterThanOrEqual(20 - 1e-9);
    expect(br[0]).toBeLessThanOrEqual(980 + 1e-9);
    expect((tl[0] + br[0]) / 2).toBeCloseTo(500);
  });

  it('picks nice ruler steps', () => {
    expect(rulerStep(1)).toBe(100);
    expect(rulerStep(0.25)).toBe(500);
    expect(rulerStep(4)).toBe(20);
  });
});

describe('07.3 resize handles', () => {
  it('east handle grows the width and keeps the left edge', () => {
    const r = resizeBox(box(), 'e', [350, 100], { keepAspect: false, fromCenter: false });
    expect(r.width).toBeCloseTo(250);
    expect(r.height).toBe(100);
    expect(r.x).toBeCloseTo(100);
  });

  it('north-west handle keeps the bottom-right corner fixed, also when rotated', () => {
    for (const rot of [0, 30, -110]) {
      const start = box({ rotation: rot });
      const brBefore = apply(nodeMatrix(start), [200, 100]);
      const pointer = apply(nodeMatrix(start), [-20, -10]);
      const r = resizeBox(start, 'nw', pointer, { keepAspect: false, fromCenter: false });
      expect(r.width).toBeCloseTo(220);
      expect(r.height).toBeCloseTo(110);
      close(apply(nodeMatrix(r), [r.width, r.height]), brBefore);
    }
  });

  it('Shift keeps the aspect ratio and Alt resizes from the center', () => {
    const start = box();
    const aspect = resizeBox(start, 'se', [400, 160], { keepAspect: true, fromCenter: false });
    expect(aspect.width / aspect.height).toBeCloseTo(2);
    const centered = resizeBox(start, 'e', [320, 100], { keepAspect: false, fromCenter: true });
    expect(centered.width).toBeCloseTo(240);
    close(
      apply(nodeMatrix(centered), [centered.width / 2, 50]),
      apply(nodeMatrix(start), [100, 50]),
    );
  });

  it('never goes below the minimum size', () => {
    const r = resizeBox(box(), 'e', [0, 100], { keepAspect: false, fromCenter: false, minSize: 1 });
    expect(r.width).toBe(1);
  });
});

describe('07.3 rotation handle', () => {
  it('rotates around the pivot and snaps to 15° with Shift', () => {
    const start = box();
    const c: Vec2 = [200, 100];
    expect(rotateBox(start, [c[0], c[1] - 50], [c[0] + 50, c[1]], false)).toBeCloseTo(90);
    expect(rotateBox(start, [c[0], c[1] - 50], [c[0] + 50, c[1] - 48], true)).toBe(45);
  });
});

describe('05.4.1 authored deltas', () => {
  it('scale constraints convert layout deltas back to authored units', () => {
    expect(authoredDelta(10, 'scale', 2000, 1000)).toBe(5);
    expect(authoredDelta(10, 'leftRight', 2000, 1000)).toBe(10);
  });
});

describe('07.3 snapping', () => {
  const targets = collectTargets(
    [{ x: 300, y: 0, width: 100, height: 50 }],
    { x: 0, y: 0, width: 1000, height: 800 },
    { x: [555], y: [] },
  );

  it('snaps edges and centers to siblings, parent and guides within the threshold', () => {
    const r = snapMove({ x: 403, y: 200, width: 50, height: 50 }, targets, 5, null);
    expect(r.dx).toBe(-3);
    expect(r.guides[0]).toMatchObject({ axis: 'x', value: 400, kind: 'sibling' });
    const centered = snapMove({ x: 474, y: 376, width: 50, height: 50 }, targets, 5, null);
    expect(centered.dx).toBe(1);
    expect(centered.dy).toBe(-1);
    expect(snapMove({ x: 553, y: 100, width: 10, height: 10 }, targets, 5, null).dx).toBe(2);
  });

  it('falls back to the grid and ignores far targets', () => {
    const r = snapMove({ x: 703, y: 605, width: 10, height: 10 }, { xs: [], ys: [] }, 5, 8);
    expect((703 + r.dx) % 8 === 0 || (713 + r.dx) % 8 === 0 || (708 + r.dx) % 8 === 0).toBe(true);
    expect(snapMove({ x: 700, y: 600, width: 10, height: 10 }, targets, 2, null)).toMatchObject({
      dx: 0,
      dy: 0,
    });
  });

  it('snaps only the dragged edge while resizing', () => {
    const r = snapResize({ x: 100, y: 100, width: 198, height: 50 }, 1, 0, targets, 5, null);
    expect(r.dx).toBe(2);
    expect(r.dy).toBe(0);
  });
});

describe('07.6 arithmetic in number fields', () => {
  it.each([
    ['120/2', 60],
    ['10 + 2*3', 16],
    ['(1+2)*3', 9],
    ['-4 + 1', -3],
    ['.5', 0.5],
    ['1e3', 1000],
  ])('%s = %d', (input, expected) => {
    expect(evalArithmetic(input)).toBe(expected);
  });

  it.each(['', 'abc', '1/0', '2*', '(1', 'alert(1)'])('rejects %s', (input) => {
    expect(evalArithmetic(input)).toBeNull();
  });
});

describe('05.17 picked paths map to nodes of the open document', () => {
  it('takes the first segment after the root instance path', async () => {
    const { CanvasEngine } = await import('./engine');
    const root = 'root/scr_home@0';
    expect(CanvasEngine.nodeIdOf('root/scr_home@0/n_rect', root)).toBe('n_rect');
    expect(CanvasEngine.nodeIdOf('root/scr_home@0/n_btn/n_label', root)).toBe('n_btn');
    expect(CanvasEngine.nodeIdOf('root/scr_home@0/n_list[3]/n_title', root)).toBe('n_list');
    expect(CanvasEngine.nodeIdOf('root/scr_home@0/n_host/scr_x@0/n_y', root)).toBe('n_host');
    expect(CanvasEngine.nodeIdOf('root/scr_other@0/n_a', root)).toBeNull();
  });
});

describe('07.3 pivot drag keeps the node in place', () => {
  it('compensates x/y for rotation and scale', async () => {
    const { repivot, nodeMatrix } = await import('./transform');
    const b = {
      x: 100,
      y: 50,
      width: 200,
      height: 100,
      rotation: 30,
      scaleX: 1.5,
      scaleY: 0.5,
      pivotX: 0.5,
      pivotY: 0.5,
    };
    const p = repivot(b, 0, 1);
    const m0 = nodeMatrix(b);
    const m1 = nodeMatrix({ ...b, ...p, pivotX: 0, pivotY: 1 });
    for (let i = 0; i < 6; i++) expect(m1[i]).toBeCloseTo(m0[i]!, 9);
  });
});
