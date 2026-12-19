/**
 * Marquee selection in the scene tab (07 § 7.3 "Marquee drag; Shift adds or removes", applied to
 * 3D in § 7.14): world-space boxes from `getBounds3d` are projected through the rendered view
 * (`getView3d`) to screen rectangles, which the drag rectangle is tested against.
 */
import { Matrix4, Vector4 } from 'three';

import type { ScreenPoint } from './gizmo-math';
import type { Rect } from './orbit';
import type { Bounds3D, Vec3, View3D } from './player3d';

/** The rectangle spanned by two points. */
export function rectFromPoints(a: ScreenPoint, b: ScreenPoint): Rect {
  const x = Math.min(a[0], b[0]);
  const y = Math.min(a[1], b[1]);
  return { x, y, width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]) };
}

/** True if the rectangles overlap or touch (a point counts as a zero-size rectangle). */
export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  );
}

function clipMatrix(view: View3D): Matrix4 {
  return new Matrix4()
    .fromArray([...view.projection])
    .multiply(new Matrix4().fromArray([...view.view]));
}

/**
 * Screen rectangle (root design px) of a world-space box as drawn, or null if it is entirely
 * behind the near plane. A box crossing the near plane is clipped against it (WebGL clip space,
 * `z ≥ −w`), so the part in front of the camera still counts.
 */
export function boxScreenRect(view: View3D, b: Bounds3D): Rect | null {
  const m = clipMatrix(view);
  const corners: Vector4[] = [];
  for (let i = 0; i < 8; i++)
    corners.push(
      new Vector4(
        i & 1 ? b.max[0] : b.min[0],
        i & 2 ? b.max[1] : b.min[1],
        i & 4 ? b.max[2] : b.min[2],
        1,
      ).applyMatrix4(m),
    );
  // Signed distance to the near plane in clip space: inside when ≥ 0.
  const side = (c: Vector4) => c.z + c.w;
  const pts: Vector4[] = corners.filter((c) => side(c) >= 0 && c.w > 1e-9);
  for (let i = 0; i < 8; i++)
    for (const bit of [1, 2, 4]) {
      const j = i | bit;
      if (j === i) continue;
      const p = corners[i]!;
      const q = corners[j]!;
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0 === sq >= 0) continue;
      const t = sp / (sp - sq);
      const c = p.clone().lerp(q, t);
      if (c.w > 1e-9) pts.push(c);
    }
  if (pts.length === 0) return null;
  const vp = view.viewport;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of pts) {
    const x = vp.x + ((c.x / c.w + 1) / 2) * vp.width;
    const y = vp.y + ((1 - c.y / c.w) / 2) * vp.height;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** Screen position of a world point as a zero-size rectangle, or null behind the camera. */
export function pointScreenRect(view: View3D, p: Vec3): Rect | null {
  return boxScreenRect(view, { min: p, max: p });
}

/**
 * The selection while a marquee drag covers `hits`: the hits alone, or with Shift the starting
 * selection with the hits toggled (as on the 2D canvas).
 */
export function marqueeSelection(base: readonly string[], hits: readonly string[]): string[] {
  return [...base.filter((id) => !hits.includes(id)), ...hits.filter((id) => !base.includes(id))];
}
