/**
 * Snapping (07 § 7.3): to sibling edges and centers, parent edges and centers, ruler guides and
 * the grid. All values are in one coordinate space (root design px).
 */
import type { Rect } from './geometry';

export type SnapKind = 'sibling' | 'parent' | 'guide' | 'grid';

export interface SnapLine {
  /** x for vertical lines, y for horizontal lines. */
  value: number;
  kind: SnapKind;
  /** Extent along the line of the box that produced it, for drawing the guide. */
  from?: number;
  to?: number;
}

export interface SnapTargets {
  xs: readonly SnapLine[];
  ys: readonly SnapLine[];
}

/** A guide line to draw after snapping. */
export interface SnapGuide {
  axis: 'x' | 'y';
  value: number;
  from: number;
  to: number;
  kind: SnapKind;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: SnapGuide[];
}

/** Builds snap targets from sibling boxes, the parent box and ruler guides. */
export function collectTargets(
  siblings: readonly Rect[],
  parent: Rect | null,
  guides: { x: readonly number[]; y: readonly number[] },
): SnapTargets {
  const xs: SnapLine[] = [];
  const ys: SnapLine[] = [];
  const addBox = (r: Rect, kind: SnapKind) => {
    for (const v of [r.x, r.x + r.width / 2, r.x + r.width])
      xs.push({ value: v, kind, from: r.y, to: r.y + r.height });
    for (const v of [r.y, r.y + r.height / 2, r.y + r.height])
      ys.push({ value: v, kind, from: r.x, to: r.x + r.width });
  };
  for (const s of siblings) addBox(s, 'sibling');
  if (parent) addBox(parent, 'parent');
  for (const g of guides.x) xs.push({ value: g, kind: 'guide' });
  for (const g of guides.y) ys.push({ value: g, kind: 'guide' });
  return { xs, ys };
}

interface AxisMatch {
  delta: number;
  line: SnapLine;
}

/**
 * Best snap of any candidate value to any target line within `threshold`. Ties prefer guides,
 * then parent, then siblings, then the grid.
 */
export function snapAxis(
  candidates: readonly number[],
  lines: readonly SnapLine[],
  threshold: number,
  grid: number | null,
): AxisMatch | null {
  const rank: Record<SnapKind, number> = { guide: 0, parent: 1, sibling: 2, grid: 3 };
  let best: AxisMatch | null = null;
  const consider = (delta: number, line: SnapLine) => {
    if (Math.abs(delta) > threshold) return;
    if (
      best === null ||
      Math.abs(delta) < Math.abs(best.delta) - 1e-9 ||
      (Math.abs(Math.abs(delta) - Math.abs(best.delta)) <= 1e-9 &&
        rank[line.kind] < rank[best.line.kind])
    ) {
      best = { delta, line };
    }
  };
  for (const c of candidates) {
    for (const l of lines) consider(l.value - c, l);
    if (grid !== null && grid > 0) {
      const g = Math.round(c / grid) * grid;
      consider(g - c, { value: g, kind: 'grid' });
    }
  }
  return best;
}

function guideFor(axis: 'x' | 'y', match: AxisMatch, moved: Rect): SnapGuide {
  const lo = axis === 'x' ? moved.y : moved.x;
  const hi = axis === 'x' ? moved.y + moved.height : moved.x + moved.width;
  const from = Math.min(lo, match.line.from ?? lo);
  const to = Math.max(hi, match.line.to ?? hi);
  return { axis, value: match.line.value, from, to, kind: match.line.kind };
}

/** Snaps a moving box: its left/center/right and top/middle/bottom edges. */
export function snapMove(
  box: Rect,
  targets: SnapTargets,
  threshold: number,
  grid: number | null,
): SnapResult {
  const mx = snapAxis(
    [box.x, box.x + box.width / 2, box.x + box.width],
    targets.xs,
    threshold,
    grid === null ? null : grid,
  );
  const my = snapAxis(
    [box.y, box.y + box.height / 2, box.y + box.height],
    targets.ys,
    threshold,
    grid === null ? null : grid,
  );
  const dx = mx?.delta ?? 0;
  const dy = my?.delta ?? 0;
  const moved = { ...box, x: box.x + dx, y: box.y + dy };
  const guides: SnapGuide[] = [];
  if (mx && mx.line.kind !== 'grid') guides.push(guideFor('x', mx, moved));
  if (my && my.line.kind !== 'grid') guides.push(guideFor('y', my, moved));
  return { dx, dy, guides };
}

/** Snaps the edges being dragged during a resize (`dirX`/`dirY`: -1 = left/top, 1 = right/bottom). */
export function snapResize(
  box: Rect,
  dirX: number,
  dirY: number,
  targets: SnapTargets,
  threshold: number,
  grid: number | null,
): SnapResult {
  const edgeX = dirX < 0 ? box.x : box.x + box.width;
  const edgeY = dirY < 0 ? box.y : box.y + box.height;
  const mx = dirX === 0 ? null : snapAxis([edgeX], targets.xs, threshold, grid);
  const my = dirY === 0 ? null : snapAxis([edgeY], targets.ys, threshold, grid);
  const guides: SnapGuide[] = [];
  if (mx && mx.line.kind !== 'grid') guides.push(guideFor('x', mx, box));
  if (my && my.line.kind !== 'grid') guides.push(guideFor('y', my, box));
  return { dx: mx?.delta ?? 0, dy: my?.delta ?? 0, guides };
}
