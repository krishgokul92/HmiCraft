/**
 * The Path tool (07 § 7.3, `P`, P1) and point editing of `path` nodes (02 § 2.6.7). Pure:
 * geometry only, no DOM and no store.
 *
 * Pen: each click adds an anchor; dragging while the button is down pulls out the anchor's
 * handles (the outgoing one follows the pointer, the incoming one mirrors it), which makes the
 * segments around it curves. Clicking the first anchor closes the path; Enter or a double-click
 * finishes an open path; Backspace removes the last anchor; Escape finishes (or cancels a path
 * of one anchor).
 *
 * Point editing: a selected path node shows its anchors (the on-curve points of `d`); dragging
 * one moves it together with its handles. Edits keep the node box and `viewBox`, so the rest of
 * the path stays where it is.
 */
import {
  formatPathData,
  parsePathData,
  pathBounds,
  transformPath,
  type PathCommand,
} from '@hmicraft/schema';
import { viewBoxMap } from '@hmicraft/vector';

import type { Mat, Vec2 } from './geometry';
import { apply } from './geometry';

/** An anchor of the pen draft, in root design px. */
export interface PenPoint {
  at: Vec2;
  /** Outgoing handle (null: a corner). The incoming handle mirrors it. */
  out: Vec2 | null;
}

/** Incoming handle of an anchor (the outgoing one mirrored through the anchor). */
export function inHandle(p: PenPoint): Vec2 | null {
  return p.out === null ? null : [2 * p.at[0] - p.out[0], 2 * p.at[1] - p.out[1]];
}

/** The draft as path commands (in the coordinates of its points, mapped by `m`). */
export function penCommands(points: readonly PenPoint[], closed: boolean, m?: Mat): PathCommand[] {
  const map = (v: Vec2): Vec2 => (m ? apply(m, v) : v);
  const out: PathCommand[] = [];
  const first = points[0];
  if (first === undefined) return out;
  const p0 = map(first.at);
  out.push({ op: 'M', x: p0[0], y: p0[1] });
  const seg = (a: PenPoint, b: PenPoint): PathCommand => {
    const end = map(b.at);
    const c1 = a.out;
    const c2 = inHandle(b);
    if (c1 === null && c2 === null) return { op: 'L', x: end[0], y: end[1] };
    const [x1, y1] = map(c1 ?? a.at);
    const [x2, y2] = map(c2 ?? b.at);
    return { op: 'C', x1, y1, x2, y2, x: end[0], y: end[1] };
  };
  for (let i = 1; i < points.length; i++)
    out.push(seg(points[i - 1] as PenPoint, points[i] as PenPoint));
  if (closed && points.length > 2) {
    const last = points[points.length - 1] as PenPoint;
    if (last.out !== null || first.out !== null) out.push(seg(last, first));
    out.push({ op: 'Z' });
  }
  return out;
}

/**
 * Props of the `path` node for a finished draft: `toParent` maps root design px into the parent's
 * space; `round` rounds positions and sizes (whole px at normal zoom). The node's box is the
 * path's bounds, `d` is relative to it, and `viewBox` is set when the path has area, so later
 * point edits do not re-fit it. Open paths get a stroke and no fill, closed ones both.
 */
export function penNodeProps(
  points: readonly PenPoint[],
  closed: boolean,
  toParent: Mat,
  round: (v: number) => number,
): Record<string, unknown> | null {
  const cmds = penCommands(points, closed, toParent);
  const b = pathBounds(cmds);
  if (b === null || points.length < 2) return null;
  const x = round(b.x);
  const y = round(b.y);
  const local = transformPath(cmds, [1, 0, 0, 1, -x, -y]);
  const lb = pathBounds(local);
  const w = Math.max(1, round(lb === null ? 0 : lb.x + lb.width));
  const h = Math.max(1, round(lb === null ? 0 : lb.y + lb.height));
  const props: Record<string, unknown> = {
    x,
    y,
    width: w,
    height: h,
    d: formatPathData(local, 2),
    stroke: '#000000FF',
    strokeWidth: 2,
  };
  if ((lb?.width ?? 0) > 0 && (lb?.height ?? 0) > 0) props['viewBox'] = [0, 0, w, h];
  props['fill'] = closed ? '#D9D9D9FF' : null;
  return props;
}

/** An anchor of a path node: the on-curve point that ends command `index` of `d`. */
export interface PathAnchor {
  index: number;
  /** Position in the node's box space. */
  at: Vec2;
}

/** The anchors of a path node in its box space (viewBox or bounds stretched onto the box). */
export function pathAnchors(
  d: string,
  viewBox: unknown,
  width: number,
  height: number,
): PathAnchor[] {
  const cmds = parsePathData(d).commands;
  const map = viewBoxMap(cmds, viewBox, width, height);
  if (map === null) return [];
  const out: PathAnchor[] = [];
  cmds.forEach((c, index) => {
    if (c.op === 'Z') return;
    out.push({ index, at: [c.x * map.sx + map.tx, c.y * map.sy + map.ty] });
  });
  return out;
}

/**
 * Moves the anchor ending command `index` by a delta in box px, with its handles (the incoming
 * control point of that command and the outgoing one of the next). Returns the new `d`, or null
 * if nothing moved. With `viewBox: null` the path is re-fitted to its new bounds by the runtime.
 */
export function moveAnchor(
  d: string,
  viewBox: unknown,
  width: number,
  height: number,
  index: number,
  delta: Vec2,
): string | null {
  const cmds = parsePathData(d).commands;
  const map = viewBoxMap(cmds, viewBox, width, height);
  const c = cmds[index];
  if (map === null || c === undefined || c.op === 'Z') return null;
  const dx = delta[0] / map.sx;
  const dy = delta[1] / map.sy;
  if (dx === 0 && dy === 0) return null;
  const next = cmds.map((k): PathCommand => ({ ...k }));
  const shift = (k: PathCommand, end: boolean, first: boolean): PathCommand => {
    switch (k.op) {
      case 'M':
      case 'L':
        return end ? { ...k, x: k.x + dx, y: k.y + dy } : k;
      case 'C':
        return {
          ...k,
          ...(first ? { x1: k.x1 + dx, y1: k.y1 + dy } : {}),
          ...(end ? { x2: k.x2 + dx, y2: k.y2 + dy, x: k.x + dx, y: k.y + dy } : {}),
        };
      case 'Q':
        return end ? { ...k, x: k.x + dx, y: k.y + dy } : k;
      case 'Z':
        return k;
    }
  };
  next[index] = shift(c, true, false);
  const after = next[index + 1];
  if (after !== undefined && after.op === 'C') next[index + 1] = shift(after, false, true);
  // Moving the start of a closed subpath also moves the closing segment's end (it is the same
  // point when the path returns to it explicitly before `Z`).
  if (c.op === 'M') {
    let j = index + 1;
    while (
      j < next.length &&
      (next[j] as PathCommand).op !== 'M' &&
      (next[j] as PathCommand).op !== 'Z'
    )
      j++;
    const end = next[j - 1];
    if (
      next[j]?.op === 'Z' &&
      end !== undefined &&
      end.op !== 'M' &&
      end.op !== 'Z' &&
      end.x === c.x &&
      end.y === c.y
    ) {
      next[j - 1] = shift(end, true, false);
    }
  }
  return formatPathData(next, 3);
}
