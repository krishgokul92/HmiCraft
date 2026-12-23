/**
 * Pointer and key handling of the Path tool (07 § 7.3, `P`, P1) and of point editing on a
 * selected `path` node (02 § 2.6.7). The canvas controller hands events here first; the
 * geometry lives in `path-tool.ts`, the overlay in `PathOverlay.tsx`.
 */
import type { PathCommand } from '@hmicraft/schema';

import { findNode, freeName } from '../project/nodes';
import type { CanvasContext } from './controller';
import { applyLinear, invert, sub, type Mat, type Vec2 } from './geometry';
import { inHandle, moveAnchor, penCommands, penNodeProps, type PenPoint } from './path-tool';

/** Screen px within which a click on the first anchor closes the path. */
const CLOSE_PX = 8;
/** Screen px of pointer travel before a click becomes a handle drag. */
const HANDLE_PX = 2;

/** What the overlay draws for a pen draft, in root design px. */
export interface PathDraftView {
  /** The path so far plus the rubber-band segment to the pointer. */
  commands: readonly PathCommand[];
  anchors: readonly Vec2[];
  /** Handle lines: [anchor, handle end]. */
  handles: readonly (readonly [Vec2, Vec2])[];
  /** The pointer is over the first anchor: a click closes the path. */
  closing: boolean;
}

/** A pointer target on a selected path's anchor (`PathOverlay` sets `data-target="pathPoint"`). */
export interface PathPointTarget {
  kind: 'pathPoint';
  index: number;
}

interface PointDrag {
  nodeId: string;
  index: number;
  start: Vec2;
  inv: Mat;
  d: string;
  viewBox: unknown;
  width: number;
  height: number;
  key: string;
}

let seq = 0;

export class PathEditing {
  private draft: { parentId: string; points: PenPoint[] } | null = null;
  private dragIndex: number | null = null;
  private dragStart: Vec2 | null = null;
  private cursor: Vec2 | null = null;
  private point: PointDrag | null = null;

  constructor(
    private readonly ctx: CanvasContext,
    private readonly hooks: {
      /** Container new nodes go into (the selected container, scope or root). */
      drawParent(): string;
      /** Rounds a written geometry value for the current zoom. */
      px(v: number): number;
    },
  ) {}

  /** True while a pen path is being drawn. */
  get drawing(): boolean {
    return this.draft !== null;
  }

  private screenDist(a: Vec2, b: Vec2): number {
    const s = this.ctx.getView().scale;
    return Math.hypot(a[0] - b[0], a[1] - b[1]) * s;
  }

  /** Handles a pointer down; true if it was the path tool's or a path point's. */
  pointerDown(target: { kind: string; index?: number }, d: Vec2): boolean {
    if (target.kind === 'pathPoint' && typeof target.index === 'number') {
      return this.startPointDrag(target.index, d);
    }
    if (this.ctx.tool() !== 'path') {
      if (this.draft !== null) this.finish(false);
      return false;
    }
    const draft = this.draft;
    if (draft === null) {
      this.draft = { parentId: this.hooks.drawParent(), points: [{ at: d, out: null }] };
      this.dragIndex = 0;
    } else {
      const first = draft.points[0];
      if (
        first !== undefined &&
        draft.points.length >= 2 &&
        this.screenDist(first.at, d) <= CLOSE_PX
      ) {
        this.finish(true);
        return true;
      }
      draft.points.push({ at: d, out: null });
      this.dragIndex = draft.points.length - 1;
    }
    this.dragStart = d;
    this.cursor = d;
    this.emit();
    return true;
  }

  /** Handles a pointer move; true if consumed. */
  pointerMove(d: Vec2): boolean {
    if (this.point !== null) {
      this.dragPoint(d);
      return true;
    }
    if (this.draft === null) return false;
    this.cursor = d;
    if (this.dragIndex !== null && this.dragStart !== null) {
      const p = this.draft.points[this.dragIndex];
      if (p) p.out = this.screenDist(this.dragStart, d) > HANDLE_PX ? d : null;
    }
    this.emit();
    return true;
  }

  /** Handles a pointer up; true if consumed. */
  pointerUp(): boolean {
    if (this.point !== null) {
      this.point = null;
      this.ctx.actions.breakCoalescing();
      return true;
    }
    if (this.draft === null) return false;
    this.dragIndex = null;
    this.dragStart = null;
    this.emit();
    return true;
  }

  /** Double-click finishes an open path (the second click's anchor is dropped). */
  doubleClick(): boolean {
    const draft = this.draft;
    if (draft === null) return false;
    const n = draft.points.length;
    const a = draft.points[n - 1];
    const b = draft.points[n - 2];
    if (a && b && this.screenDist(a.at, b.at) <= CLOSE_PX) draft.points.pop();
    this.finish(false);
    return true;
  }

  /** Enter finishes, Escape finishes (or cancels one anchor), Backspace removes an anchor. */
  key(key: string): boolean {
    const draft = this.draft;
    if (draft === null) return false;
    if (key === 'Enter' || key === 'Escape') {
      this.finish(false);
      return true;
    }
    if (key === 'Backspace' || key === 'Delete') {
      draft.points.pop();
      if (draft.points.length === 0) this.cancel();
      else this.emit();
      return true;
    }
    return false;
  }

  /** Drops the draft without creating a node. */
  cancel(): void {
    this.draft = null;
    this.dragIndex = null;
    this.dragStart = null;
    this.ctx.onTransient({ pathDraft: null });
  }

  private emit(): void {
    const draft = this.draft;
    if (draft === null) return;
    const pts = draft.points;
    const commands = penCommands(pts, false);
    const last = pts[pts.length - 1];
    const cursor = this.cursor;
    const first = pts[0];
    const closing =
      first !== undefined &&
      cursor !== null &&
      pts.length >= 2 &&
      this.dragIndex === null &&
      this.screenDist(first.at, cursor) <= CLOSE_PX;
    if (last && cursor && this.dragIndex === null) {
      // Rubber band from the last anchor to the pointer.
      const [x, y] = closing && first ? first.at : cursor;
      commands.push(
        last.out === null
          ? { op: 'L', x, y }
          : { op: 'C', x1: last.out[0], y1: last.out[1], x2: x, y2: y, x, y },
      );
    }
    const handles: (readonly [Vec2, Vec2])[] = [];
    for (const p of pts) {
      const h = inHandle(p);
      if (p.out !== null && h !== null) handles.push([p.at, p.out], [p.at, h]);
    }
    this.ctx.onTransient({
      pathDraft: { commands, anchors: pts.map((p) => p.at), handles, closing },
    });
  }

  private finish(closed: boolean): void {
    const draft = this.draft;
    this.cancel();
    if (draft === null) return;
    const root = this.ctx.doc();
    const world = this.ctx.engine.worldMatrix(draft.parentId) ?? [1, 0, 0, 1, 0, 0];
    const toParent = invert(world) ?? [1, 0, 0, 1, 0, 0];
    const props = penNodeProps(draft.points, closed, toParent, (v) => this.hooks.px(v));
    if (props === null) return;
    const id = this.ctx.actions.newNodeId();
    this.ctx.actions.insertNode(draft.parentId, {
      id,
      type: 'path',
      name: freeName(root, 'path'),
      props,
    });
    this.ctx.setSelection([id]);
    this.ctx.setTool('select');
  }

  private startPointDrag(index: number, d: Vec2): boolean {
    const sel = this.ctx.selection();
    if (sel.length !== 1) return false;
    const node = findNode(this.ctx.doc(), sel[0] as string)?.node;
    if (!node || node.type !== 'path' || node.editor?.locked === true) return false;
    const starts = this.ctx.starts();
    const dProp = starts.value(node, 'd');
    const box = this.ctx.engine.layoutBox(node.id);
    const world = this.ctx.engine.worldMatrix(node.id);
    const inv = world ? invert(world) : null;
    if (typeof dProp !== 'string' || !box || !inv) return false;
    this.point = {
      nodeId: node.id,
      index,
      start: d,
      inv,
      d: dProp,
      viewBox: starts.value(node, 'viewBox') ?? null,
      width: box.width,
      height: box.height,
      key: `path-point:${++seq}`,
    };
    return true;
  }

  private dragPoint(d: Vec2): void {
    const p = this.point;
    if (p === null) return;
    const delta = applyLinear(p.inv, sub(d, p.start));
    const next = moveAnchor(p.d, p.viewBox, p.width, p.height, p.index, delta);
    if (next === null) return;
    this.ctx.actions.setProps(
      [{ nodeId: p.nodeId, prop: 'd', value: next }],
      'Move path point',
      p.key,
    );
  }
}
