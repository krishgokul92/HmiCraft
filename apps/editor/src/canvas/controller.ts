/**
 * Canvas interactions (07 § 7.3): selection, move, resize, rotate, marquee, drawing tools,
 * zoom and pan, nudging. Framework-free: the React view forwards pointer and key events here.
 */
import type { Boxes, GroupOptions, Position } from '@hmicraft/model';

import type { NodeData } from '../project/nodes';
import { ancestry, findNode, freeName, isContainer, topmost } from '../project/nodes';
import type { Tool } from '../state/editor-store';
import { useEditor } from '../state/editor-store';
import { pasteableNodes, setNodeClipboard } from '../state/node-clipboard';
import type { EditStarts } from '../state/recording';
import { kindOf } from '../ui/value-kind';
import type { CanvasEngine } from './engine';
import { GestureEdits, linkedNote, type NumberStart, type PropEdit } from './gesture-edits';
import { cellsOf } from './grid-lines';
import { PathEditing, type PathDraftView } from './path-editing';
import {
  add,
  apply,
  applyLinear,
  bounds,
  invert,
  rectFromPoints,
  rectsIntersect,
  round,
  sub,
  type Mat,
  type Rect,
  type Vec2,
} from './geometry';
import { collectTargets, snapMove, snapResize, type SnapGuide, type SnapTargets } from './snapping';
import {
  alignDeltas,
  distributeDeltas,
  equalSpacingHints,
  type AlignMode,
  type Box,
} from './align';
import {
  authoredDelta,
  handleDir,
  nodeMatrix,
  repivot,
  resizeBox,
  rotateBox,
  type BoxParams,
  type Handle,
} from './transform';
import {
  pan,
  screenToDesign,
  stepZoom,
  wheelZoom,
  fitView,
  centerView,
  type ViewState,
} from './viewport';

/** Edits the controller asks for. Implemented by the editor's actions facade. */
export interface CanvasActions {
  setProps(
    edits: readonly { nodeId: string; prop: string; value: unknown }[],
    label: string,
    coalesceKey?: string,
  ): void;
  insertNode(parentId: string, node: NodeData): void;
  /** Inserts copies of nodes (new ids) into `parentId`, moved by `offset`; returns the new ids. */
  pasteNodes(parentId: string, nodes: readonly NodeData[], offset?: Position): string[];
  removeNodes(ids: readonly string[]): void;
  duplicateNodes(ids: readonly string[]): string[];
  /** Wraps siblings in a new group where they are; returns its id. */
  groupNodes(ids: readonly string[], opts: GroupOptions): string;
  /**
   * Replaces groups by their children, which stay where they are. For that 2D groups need the
   * measured boxes of both, each in its parent.
   */
  ungroupNodes(ids: readonly string[], boxes?: Boxes): void;
  /** Moves nodes within their parent: +1/-1 one step, +Infinity/-Infinity to front/back. */
  reorderNodes(ids: readonly string[], step: number): void;
  /** Moves nodes into `parentId` before the child currently at `index` (paint order). */
  moveNodes(ids: readonly string[], parentId: string, index: number): void;
  /**
   * Create component from selection (07 § 7.13): sibling nodes with these measured boxes move into
   * a new component. Returns the new instance's id, or null if refused.
   */
  createComponent(ids: readonly string[], boxes: Boxes): string | null;
  setEditorFlags(ids: readonly string[], flags: { locked?: boolean; hidden?: boolean }): void;
  setGuides(guides: { x: number[]; y: number[] }): void;
  breakCoalescing(): void;
  newNodeId(): string;
}

export interface CanvasContext {
  engine: CanvasEngine;
  doc(): NodeData | null;
  /** The screen size that the numbers of the root's children are meant for (05 § 5.4.1). */
  designSize(): readonly [number, number] | null;
  guides(): { x: number[]; y: number[] };
  getView(): ViewState;
  setView(v: ViewState): void;
  selection(): readonly string[];
  setSelection(ids: readonly string[]): void;
  scope(): string | null;
  setScope(id: string | null): void;
  tool(): Tool;
  setTool(t: Tool): void;
  snapping(): boolean;
  grid(): number | null;
  /** The values edits start from: the design's, or what a pinned state or auto-key records. */
  starts(): EditStarts;
  actions: CanvasActions;
  /** Transient visuals (marquee, guides, previews) changed. */
  onTransient(t: Transient): void;
  /** Asks the UI to pick an image asset; resolves to an asset id or null. */
  pickImage(): Promise<string | null>;
  /**
   * An image asset's natural size (its meta stats), which a click with the Image tool stores
   * (02 § 2.6.8); null or absent = unknown (100 × 100).
   */
  imageSize?(assetId: string): { width: number; height: number } | null;
  /** Opens a document in a tab (double-clicking an instance opens its component). */
  openDoc(docId: string): void;
  /** Starts in-place text editing of a text node (07 § 7.3: double-click edits text). */
  editText(nodeId: string): void;
}

export interface Transient {
  marquee?: Rect | null;
  snapGuides?: readonly SnapGuide[];
  drawPreview?: Rect | null;
  hover?: string | null;
  guidePreview?: { axis: 'x' | 'y'; value: number } | null;
  /** Insertion line while reordering inside a stack (root design px). */
  stackInsert?: { from: Vec2; to: Vec2 } | null;
  /** Equal-spacing hints while moving (07 § 7.3): gap spans in root design px. */
  spacing?: readonly { axis: 'x' | 'y'; spans: readonly [number, number][]; at: number }[];
  /** The Path tool's draft (P1), in root design px. */
  pathDraft?: PathDraftView | null;
}

export type PointerTarget =
  | { kind: 'canvas' }
  | { kind: 'handle'; handle: Handle }
  | { kind: 'rotate' }
  | { kind: 'pivot' }
  | { kind: 'guide'; axis: 'x' | 'y'; index: number }
  | { kind: 'ruler'; axis: 'x' | 'y' }
  /** An anchor of the selected path node (point editing, P1). */
  | { kind: 'pathPoint'; index: number };

export interface PointerInfo {
  /** Position relative to the canvas element, CSS px. */
  screen: Vec2;
  button: number;
  shift: boolean;
  alt: boolean;
  /** Ctrl, or Cmd on macOS. */
  ctrl: boolean;
  target: PointerTarget;
}

const round4 = (v: number): number => Math.round(v * 10000) / 10000;

/** Snap distance in screen px. */
const SNAP_PX = 6;
const DRAG_THRESHOLD_PX = 3;
/** How far a drag goes along an axis, in screen px, before it says that a binding holds it. */
const LINKED_NOTE_PX = 12;

type Gesture =
  | { kind: 'pan'; last: Vec2 }
  | {
      kind: 'pending';
      start: Vec2;
      startDesign: Vec2;
      /** What a drag moves. */
      hitId: string | null;
      /** What a click (no drag) selects; differs from hitId for Ctrl on a selection. */
      clickId: string | null;
      additive: boolean;
    }
  | {
      kind: 'move';
      key: string;
      startDesign: Vec2;
      edits: GestureEdits;
      items: MoveItem[];
      /** False for an axis on which nothing that is dragged can move. */
      free: readonly [boolean, boolean];
      startBox: Rect;
      targets: SnapTargets;
      /** Siblings' root-space bounds, for equal-spacing hints. */
      siblingRects: Rect[];
    }
  | { kind: 'along'; key: string; edits: GestureEdits; items: AlongItem[] }
  | {
      kind: 'resize';
      key: string;
      /** The handle dragged. */
      handle: Handle;
      /** The part of it that can move; null when a binding holds it all. */
      free: Handle | null;
      item: TransformItem;
      targets: SnapTargets;
    }
  | { kind: 'rotate'; key: string; item: TransformItem; startParent: Vec2 }
  | { kind: 'pivot'; key: string; item: TransformItem }
  | { kind: 'marquee'; startDesign: Vec2; base: readonly string[] }
  | { kind: 'draw'; tool: Tool; startDesign: Vec2; parentId: string }
  | { kind: 'guide'; axis: 'x' | 'y'; index: number | null }
  | {
      kind: 'stackMove';
      ids: readonly string[];
      parentId: string;
      row: boolean;
      index: number | null;
    };

interface MoveItem {
  id: string;
  x: NumberStart;
  y: NumberStart;
  parentInv: Mat;
  scaleX: number;
  scaleY: number;
}

/** A node dragged along its motion guide (05 § 5.4.6). */
interface AlongItem {
  id: string;
  /** From the pointer to the node's pivot, root design px. */
  grab: Vec2;
  progress: NumberStart;
}

/** What moving, resizing, turning and re-pivoting a node changes. */
const BOX_PROPS = ['x', 'y', 'width', 'height', 'rotation', 'pivotX', 'pivotY'] as const;

/** Node types that can be a motion guide, the most likely one first. */
const GUIDE_TYPES = ['path', 'arc', 'ellipse', 'rect'];

interface TransformItem {
  id: string;
  /** P1: on a motion guide. Its x and y do nothing, and the guide adds `turn` degrees. */
  guide: { turn: number } | null;
  /** Its parent lays it out (a stack or a grid): its x and y do nothing. */
  flowed: boolean;
  /** Where it is on the canvas. */
  start: BoxParams;
  edits: GestureEdits;
  /** The recorded values that the gesture changes. */
  at: Record<(typeof BOX_PROPS)[number], NumberStart>;
  parentWorld: Mat;
  parentInv: Mat;
  scaleX: number;
  scaleY: number;
}

let gestureSeq = 0;

export class CanvasController {
  private gesture: Gesture | null = null;
  /** Path tool and point editing (07 § 7.3, P1). */
  private readonly paths: PathEditing;
  spaceDown = false;

  constructor(private readonly ctx: CanvasContext) {
    this.paths = new PathEditing(ctx, {
      drawParent: () => this.drawParent(),
      px: (v) => this.px(v),
    });
  }

  /** Path tool keys (Enter, Escape, Backspace) while a path is drawn; true if handled. */
  pathKey(key: string): boolean {
    return this.paths.key(key);
  }

  /** Canvas screen px to root design px (status-bar readout). */
  designPoint(p: Vec2): Vec2 {
    return this.design(p);
  }

  private design(p: Vec2): Vec2 {
    return screenToDesign(this.ctx.getView(), p);
  }

  /**
   * Rounds a geometry value written by a gesture: whole design px at normal zoom (like design
   * tools), 2 decimals (04 § 4.4 rule 4) when zoomed in far enough to place sub-pixels.
   */
  private px(v: number): number {
    return this.ctx.getView().scale > 2 ? round(v, 2) : Math.round(v);
  }

  /** The container new nodes and clicks are scoped to. */
  private scopeId(): string | null {
    return this.ctx.scope() ?? this.ctx.doc()?.id ?? null;
  }

  private node(id: string): NodeData | null {
    return findNode(this.ctx.doc(), id)?.node ?? null;
  }

  private isLocked(id: string): boolean {
    const chain = ancestry(this.ctx.doc(), id) ?? [];
    return chain.some((a) => this.node(a)?.editor?.locked === true);
  }

  /**
   * Maps a picked node to what a click selects: the top-most node whose parent is the current
   * scope (07 § 7.3 "Click selects the top-most node inside the current scope").
   */
  private resolveHit(ids: readonly string[], deep: boolean): string | null {
    const root = this.ctx.doc();
    const scope = this.scopeId();
    for (const id of ids) {
      if (root && id === root.id) continue;
      if (this.isLocked(id)) continue;
      if (deep) return id;
      const chain = ancestry(root, id);
      if (!chain) continue;
      const i = scope ? chain.indexOf(scope) : -1;
      if (i >= 0 && i + 1 < chain.length) return chain[i + 1]!;
    }
    return null;
  }

  private parentMatrix(id: string): Mat {
    const parent = findNode(this.ctx.doc(), id)?.parent;
    return (parent && this.ctx.engine.worldMatrix(parent.id)) ?? [1, 0, 0, 1, 0, 0];
  }

  private worldRect(id: string): Rect | null {
    const q = this.ctx.engine.worldQuad(id);
    return q ? bounds(q) : null;
  }

  /** Snap targets: siblings of the first node (excluding `exclude`), its parent and guides. */
  private snapTargets(firstId: string, exclude: readonly string[]): SnapTargets {
    const hit = findNode(this.ctx.doc(), firstId);
    const siblings: Rect[] = [];
    for (const s of hit?.parent?.children ?? []) {
      if (exclude.includes(s.id)) continue;
      const r = this.worldRect(s.id);
      if (r) siblings.push(r);
    }
    const parent = hit?.parent ? this.worldRect(hit.parent.id) : null;
    return collectTargets(siblings, parent, this.ctx.guides());
  }

  /** Constraint scale factors (authored units per layout unit) for a node, per axis. */
  private constraintScale(id: string): { sx: number; sy: number } {
    const hit = findNode(this.ctx.doc(), id);
    const parent = hit?.parent;
    if (!hit || !parent) return { sx: 1, sy: 1 };
    const box = this.ctx.engine.layoutBox(parent.id);
    const design = parent === this.ctx.doc() ? this.ctx.designSize() : null;
    const [w, h] = design ?? [this.shown(parent, 'width'), this.shown(parent, 'height')];
    const refW = typeof w === 'number' ? w : undefined;
    const refH = typeof h === 'number' ? h : undefined;
    const ch = String(this.shown(hit.node, 'constraintH') ?? 'left');
    const cv = String(this.shown(hit.node, 'constraintV') ?? 'top');
    return {
      sx: authoredDelta(1, ch, box?.width ?? 1, refW ?? box?.width ?? 1),
      sy: authoredDelta(1, cv, box?.height ?? 1, refH ?? box?.height ?? 1),
    };
  }

  private transformItem(id: string): TransformItem | null {
    const node = this.node(id);
    const box = this.ctx.engine.layoutBox(id);
    if (!node || !box) return null;
    const num = (p: string, d: number) => {
      const v = this.ctx.engine.displayed(id, p);
      return typeof v === 'number' ? v : d;
    };
    const parentWorld = this.parentMatrix(id);
    const parentInv = invert(parentWorld) ?? [1, 0, 0, 1, 0, 0];
    const { sx, sy } = this.constraintScale(id);
    const start: BoxParams = {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      rotation: num('rotation', 0),
      scaleX: num('scaleX', 1),
      scaleY: num('scaleY', 1),
      pivotX: num('pivotX', 0.5),
      pivotY: num('pivotY', 0.5),
    };
    // Where the edits start: `hug` and `fill` sizes at what they measure.
    const edits = new GestureEdits(this.ctx.starts());
    const fallback = { ...start, x: 0, y: 0 };
    const at = Object.fromEntries(
      BOX_PROPS.map((prop) => [prop, edits.number(node, prop, fallback[prop])]),
    ) as TransformItem['at'];
    let guide: TransformItem['guide'] = null;
    const world = this.ctx.engine.worldMatrix(id);
    if (world && this.ctx.engine.guideOf(id)) {
      // The gesture works on the place and direction the guide gives the node.
      const pivot = apply(
        parentInv,
        apply(world, [start.pivotX * box.width, start.pivotY * box.height]),
      );
      const ax = applyLinear(parentInv, applyLinear(world, [start.scaleX < 0 ? -1 : 1, 0]));
      const total = (Math.atan2(ax[1], ax[0]) * 180) / Math.PI;
      guide = { turn: total - start.rotation };
      start.x = pivot[0] - start.pivotX * box.width;
      start.y = pivot[1] - start.pivotY * box.height;
      start.rotation = total;
    }
    return {
      id,
      guide,
      flowed: this.flowOf(id) !== null,
      start,
      edits,
      at,
      parentWorld,
      parentInv,
      scaleX: sx,
      scaleY: sy,
    };
  }

  /**
   * The stack or grid that lays a node out, as the canvas shows it (a pinned state can change the
   * layout, and take the node out of it), else null. In one, the node's own x and y do nothing.
   */
  private flowOf(id: string): { parent: NodeData; layout: 'stack' | 'grid' } | null {
    const hit = findNode(this.ctx.doc(), id);
    const parent = hit?.parent;
    if (!hit || !parent) return null;
    const layout = this.shown(parent, 'layout');
    if (layout !== 'stack' && layout !== 'grid') return null;
    return this.shown(hit.node, 'ignoreLayout') === true ? null : { parent, layout };
  }

  /** A prop as the canvas shows it; before it has a picture, as it is stored. */
  private shown(node: NodeData, prop: string): unknown {
    const now = this.ctx.engine.displayed(node.id, prop);
    return now === undefined ? node.props?.[prop] : now;
  }

  /** Writes what a gesture has changed, and says which values it leaves alone. */
  private write(edits: GestureEdits, label: string, coalesceKey?: string): void {
    const list = edits.take();
    if (list.length > 0) this.ctx.actions.setProps(list, label, coalesceKey);
    const linked = edits.takeLinked();
    if (linked.length === 0) return;
    const note = linkedNote(linked, (id) => this.node(id)?.name ?? id);
    const st = useEditor.getState();
    // Said once while it can still be read: arrow keys come many times.
    if (!st.toasts.some((t) => t.text === note)) st.toast(note);
  }

  /**
   * The part of a resize handle that can move. An edge stays when a token or a binding gives the
   * size, or the place of a left or top edge.
   */
  private freeHandle(item: TransformItem, handle: Handle): Handle | null {
    const placed = item.guide === null && !item.flowed;
    const { x, y, width, height } = item.at;
    const [dx, dy] = handleDir(handle);
    const heldX = width.link !== null || (dx < 0 && placed && x.link !== null);
    const heldY = height.link !== null || (dy < 0 && placed && y.link !== null);
    const vertical = heldY || dy === 0 ? '' : dy < 0 ? 'n' : 's';
    const horizontal = heldX || dx === 0 ? '' : dx < 0 ? 'w' : 'e';
    const free = `${vertical}${horizontal}`;
    return free === '' ? null : (free as Handle);
  }

  // ---- pointer --------------------------------------------------------------------------------

  pointerDown(e: PointerInfo): void {
    const d = this.design(e.screen);
    if (e.button === 1 || (e.button === 0 && this.spaceDown)) {
      this.gesture = { kind: 'pan', last: e.screen };
      return;
    }
    if (e.button !== 0) return;
    const sel = this.ctx.selection();
    // P1: the Path tool, and dragging an anchor of the selected path.
    if (this.paths.pointerDown(e.target, d)) return;

    if (e.target.kind === 'ruler') {
      this.gesture = { kind: 'guide', axis: e.target.axis, index: null };
      return;
    }
    if (e.target.kind === 'guide') {
      this.gesture = { kind: 'guide', axis: e.target.axis, index: e.target.index };
      return;
    }
    if (e.target.kind === 'handle' && sel.length === 1) {
      const item = this.transformItem(sel[0]!);
      if (item) {
        this.gesture = {
          kind: 'resize',
          key: `resize:${++gestureSeq}`,
          handle: e.target.handle,
          free: this.freeHandle(item, e.target.handle),
          item,
          targets: this.snapTargets(item.id, sel),
        };
      }
      return;
    }
    if (e.target.kind === 'pivot' && sel.length === 1 && e.alt) {
      const item = this.transformItem(sel[0]!);
      if (item) this.gesture = { kind: 'pivot', key: `pivot:${++gestureSeq}`, item };
      return;
    }
    if (e.target.kind === 'rotate' && sel.length === 1) {
      const item = this.transformItem(sel[0]!);
      if (item)
        this.gesture = {
          kind: 'rotate',
          key: `rotate:${++gestureSeq}`,
          item,
          startParent: apply(item.parentInv, d),
        };
      return;
    }

    const tool = this.ctx.tool();
    if (tool !== 'select') {
      this.gesture = { kind: 'draw', tool, startDesign: d, parentId: this.drawParent() };
      return;
    }
    // Alt+click: the next node drawn below the selected one at this point (07 § 7.3), so that
    // what lies under others can be reached one click at a time.
    const clickId =
      e.alt && !e.shift
        ? this.nextBelow(d, sel)
        : this.resolveHit(this.ctx.engine.pick(d[0], d[1]), e.ctrl);
    let hitId = clickId;
    // Ctrl deep-selects, but Ctrl+drag on the current selection drags that selection (e.g. to
    // pull a stack child out of the flow), so keep a selected node that contains the point.
    if (e.ctrl && !e.shift && (hitId === null || !sel.includes(hitId))) {
      const chain = hitId !== null ? (ancestry(this.ctx.doc(), hitId) ?? []) : [];
      const selected =
        chain.find((id) => sel.includes(id)) ??
        sel.find((id) => {
          const r = this.worldRect(id);
          return (
            r !== null &&
            d[0] >= r.x &&
            d[0] <= r.x + r.width &&
            d[1] >= r.y &&
            d[1] <= r.y + r.height
          );
        });
      if (selected !== undefined) hitId = selected;
    }
    this.gesture = {
      kind: 'pending',
      start: e.screen,
      startDesign: d,
      hitId,
      clickId,
      additive: e.shift,
    };
    if (hitId !== null && !sel.includes(hitId) && !e.shift) this.ctx.setSelection([hitId]);
  }

  pointerMove(e: PointerInfo): void {
    const g = this.gesture;
    const d = this.design(e.screen);
    if (g === null && this.paths.pointerMove(d)) return;
    if (!g) {
      const hover =
        this.ctx.tool() === 'select'
          ? this.resolveHit(this.ctx.engine.pick(d[0], d[1]), e.ctrl)
          : null;
      this.ctx.onTransient({ hover });
      return;
    }
    switch (g.kind) {
      case 'pan': {
        this.ctx.setView(pan(this.ctx.getView(), e.screen[0] - g.last[0], e.screen[1] - g.last[1]));
        g.last = e.screen;
        return;
      }
      case 'pending': {
        if (Math.hypot(e.screen[0] - g.start[0], e.screen[1] - g.start[1]) < DRAG_THRESHOLD_PX)
          return;
        if (g.hitId === null) {
          this.gesture = {
            kind: 'marquee',
            startDesign: g.startDesign,
            base: g.additive ? this.ctx.selection() : [],
          };
        } else {
          const ids = topmost(
            this.ctx.doc(),
            this.ctx.selection().includes(g.hitId) ? this.ctx.selection() : [g.hitId],
          );
          this.gesture = this.startMove(ids, g.startDesign, e.ctrl);
        }
        this.pointerMove(e);
        return;
      }
      case 'move':
        return this.doMove(g, d, e.ctrl);
      case 'stackMove':
        return this.doStackMove(g, d);
      case 'along':
        return this.doAlong(g, d);
      case 'resize':
        return this.doResize(g, d, e);
      case 'pivot': {
        // New pivot in the node's own box space, clamped to the box.
        const { start, at, edits } = g.item;
        const inv = invert(nodeMatrix(start));
        if (!inv) return;
        const local = apply(inv, apply(g.item.parentInv, d));
        const within = (v: number, size: number) =>
          Math.round(Math.min(1, Math.max(0, v / (size || 1))) * 100) / 100;
        const px = at.pivotX.link === null ? within(local[0], start.width) : start.pivotX;
        const py = at.pivotY.link === null ? within(local[1], start.height) : start.pivotY;
        edits.wants(at.pivotX);
        edits.wants(at.pivotY);
        edits.set(at.pivotX, px);
        edits.set(at.pivotY, py);
        if (g.item.guide === null && !g.item.flowed) {
          const pos = repivot(start, px, py);
          edits.add(at.x, (pos.x - start.x) * g.item.scaleX, round);
          edits.add(at.y, (pos.y - start.y) * g.item.scaleY, round);
        }
        this.write(edits, 'Move pivot', g.key);
        return;
      }
      case 'rotate': {
        let rot = rotateBox(g.item.start, g.startParent, apply(g.item.parentInv, d), e.shift);
        if (g.item.guide) rot = round((((rot - g.item.guide.turn + 180) % 360) + 360) % 360) - 180;
        g.item.edits.wants(g.item.at.rotation);
        g.item.edits.set(g.item.at.rotation, rot);
        this.write(g.item.edits, 'Rotate', g.key);
        return;
      }
      case 'marquee': {
        const r = rectFromPoints(g.startDesign, d);
        const scope = this.scopeId();
        const scopeNode = scope ? this.node(scope) : this.ctx.doc();
        const hits: string[] = [];
        for (const c of scopeNode?.children ?? []) {
          if (this.isLocked(c.id)) continue;
          const wr = this.worldRect(c.id);
          if (wr && rectsIntersect(wr, r)) hits.push(c.id);
        }
        const merged = [
          ...g.base.filter((id) => !hits.includes(id)),
          ...hits.filter((id) => !g.base.includes(id)),
        ];
        this.ctx.setSelection(merged);
        this.ctx.onTransient({ marquee: r });
        return;
      }
      case 'draw': {
        let r = rectFromPoints(g.startDesign, d);
        if (e.shift) {
          const s = Math.max(r.width, r.height);
          r = {
            x: d[0] < g.startDesign[0] ? g.startDesign[0] - s : g.startDesign[0],
            y: d[1] < g.startDesign[1] ? g.startDesign[1] - s : g.startDesign[1],
            width: s,
            height: s,
          };
        }
        this.ctx.onTransient({ drawPreview: r });
        return;
      }
      case 'guide': {
        this.ctx.onTransient({
          guidePreview: { axis: g.axis, value: Math.round(g.axis === 'x' ? d[0] : d[1]) },
        });
        return;
      }
    }
  }

  pointerUp(e: PointerInfo): void {
    const g = this.gesture;
    this.gesture = null;
    if (!g) {
      this.paths.pointerUp();
      return;
    }
    const d = this.design(e.screen);
    switch (g.kind) {
      case 'pending': {
        const sel = this.ctx.selection();
        const hit = g.clickId;
        if (hit === null) {
          if (!g.additive) this.ctx.setSelection([]);
        } else if (g.additive) {
          this.ctx.setSelection(sel.includes(hit) ? sel.filter((x) => x !== hit) : [...sel, hit]);
        } else {
          this.ctx.setSelection([hit]);
        }
        break;
      }
      case 'move':
      case 'along':
      case 'resize':
      case 'rotate':
      case 'pivot':
        this.ctx.actions.breakCoalescing();
        break;
      case 'draw':
        void this.finishDraw(g, d, e.shift);
        break;
      case 'guide':
        this.finishGuide(g, d, e.target.kind === 'ruler');
        break;
      case 'stackMove':
        if (g.index !== null) this.ctx.actions.moveNodes(g.ids, g.parentId, g.index);
        break;
      default:
        break;
    }
    this.ctx.onTransient({
      marquee: null,
      snapGuides: [],
      drawPreview: null,
      guidePreview: null,
      stackInsert: null,
    });
  }

  /** A node's parent when it is a stack (and the node takes part in it), else null. */
  private stackParent(id: string): { parent: NodeData; row: boolean } | null {
    const flow = this.flowOf(id);
    return flow?.layout === 'stack'
      ? { parent: flow.parent, row: this.shown(flow.parent, 'direction') === 'row' }
      : null;
  }

  private startMove(ids: readonly string[], startDesign: Vec2, pullOut = false): Gesture {
    // Children of a stack are reordered instead of moved (07 § 7.3 "Layout feedback");
    // Ctrl+drag pulls them out of the flow (`ignoreLayout`) and moves them freely.
    const stacks = ids.map((id) => this.stackParent(id));
    const first = stacks[0];
    if (first && stacks.every((st) => st?.parent.id === first.parent.id)) {
      if (!pullOut) {
        return { kind: 'stackMove', ids, parentId: first.parent.id, row: first.row, index: null };
      }
      const starts = this.ctx.starts();
      const edits: PropEdit[] = [];
      for (const id of ids) {
        const node = this.node(id);
        const box = this.ctx.engine.layoutBox(id);
        edits.push({ nodeId: id, prop: 'ignoreLayout', value: true });
        if (!node || !box) continue;
        // It starts where the stack had it, unless a token or a binding gives its place.
        for (const prop of ['x', 'y'] as const)
          if (kindOf(starts.value(node, prop)) === 'literal')
            edits.push({ nodeId: id, prop, value: round(box[prop]) });
      }
      this.ctx.actions.setProps(edits, 'Pull out of stack');
      this.ctx.actions.breakCoalescing();
    }
    const edits = new GestureEdits(this.ctx.starts());
    // Nodes on a motion guide are dragged along it (07 § 7.3).
    const along = ids.flatMap((id): AlongItem[] => {
      const node = this.node(id);
      const pivot = this.pivotOf(id);
      return node && pivot && !this.isLocked(id) && this.ctx.engine.guideOf(id)
        ? [
            {
              id,
              grab: sub(pivot, startDesign),
              progress: edits.number(node, 'guideProgress', 0),
            },
          ]
        : [];
    });
    if (along.length > 0 && along.length === ids.length) {
      return { kind: 'along', key: `along:${++gestureSeq}`, edits, items: along };
    }
    const items: MoveItem[] = [];
    const rects: Rect[] = [];
    for (const id of ids) {
      const node = this.node(id);
      if (!node || this.isLocked(id) || along.some((a) => a.id === id)) continue;
      const { sx, sy } = this.constraintScale(id);
      items.push({
        id,
        x: edits.number(node, 'x', 0),
        y: edits.number(node, 'y', 0),
        parentInv: invert(this.parentMatrix(id)) ?? [1, 0, 0, 1, 0, 0],
        scaleX: sx,
        scaleY: sy,
      });
      const r = this.worldRect(id);
      if (r) rects.push(r);
    }
    const startBox = bounds(
      rects.flatMap((r) => [[r.x, r.y] as Vec2, [r.x + r.width, r.y + r.height] as Vec2]),
    );
    // Nothing moves (or snaps) along an axis that a token or a binding gives everywhere.
    const upright = items.every(
      (it) => Math.abs(it.parentInv[1]) < 1e-9 && Math.abs(it.parentInv[2]) < 1e-9,
    );
    const isFree = (axis: 'x' | 'y') => !upright || items.some((it) => it[axis].link === null);
    return {
      kind: 'move',
      key: `move:${++gestureSeq}`,
      startDesign,
      edits,
      items,
      free: [isFree('x'), isFree('y')],
      startBox,
      targets: items[0] ? this.snapTargets(items[0].id, ids) : { xs: [], ys: [] },
      siblingRects: items[0] ? this.siblingRects(items[0].id, ids) : [],
    };
  }

  /** A node's pivot in root design px. */
  private pivotOf(id: string): Vec2 | null {
    const world = this.ctx.engine.worldMatrix(id);
    const box = this.ctx.engine.layoutBox(id);
    if (!world || !box) return null;
    const at = (prop: string): number => {
      const v = this.ctx.engine.displayed(id, prop);
      return typeof v === 'number' ? v : 0.5;
    };
    return apply(world, [at('pivotX') * box.width, at('pivotY') * box.height]);
  }

  /** Moves nodes to the place on their guide nearest to the pointer. */
  private doAlong(g: Extract<Gesture, { kind: 'along' }>, d: Vec2): void {
    for (const it of g.items) {
      const guide = this.ctx.engine.guideOf(it.id);
      if (!guide) continue;
      const p = add(d, it.grab);
      g.edits.wants(it.progress);
      g.edits.set(it.progress, this.progressNear(it.id, guide.nearest(p[0], p[1]), guide.closed));
    }
    this.write(g.edits, 'Move along guide', g.key);
  }

  /**
   * A place on a guide as a progress value. On a closed guide the turn nearest to the current
   * value is kept, so dragging past the start goes on to 1.1 instead of jumping back to 0.1.
   */
  private progressNear(id: string, progress: number, closed: boolean): number {
    const now = this.ctx.engine.displayed(id, 'guideProgress');
    const turns = closed && typeof now === 'number' ? Math.round(now - progress) : 0;
    return round4(progress + turns);
  }

  private siblingRects(firstId: string, exclude: readonly string[]): Rect[] {
    const parent = findNode(this.ctx.doc(), firstId)?.parent;
    return (parent?.children ?? [])
      .filter((c) => !exclude.includes(c.id))
      .map((c) => this.worldRect(c.id))
      .filter((r): r is Rect => r !== null);
  }

  /** Finds the insertion index among the stack's other children along its main axis. */
  private doStackMove(g: Extract<Gesture, { kind: 'stackMove' }>, d: Vec2): void {
    const parent = this.node(g.parentId);
    const kids = parent?.children ?? [];
    const axis = g.row ? 0 : 1;
    let index = kids.length;
    let line: { from: Vec2; to: Vec2 } | null = null;
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i]!;
      if (g.ids.includes(k.id) || this.shown(k, 'ignoreLayout') === true) continue;
      const r = this.worldRect(k.id);
      if (!r) continue;
      const mid = axis === 0 ? r.x + r.width / 2 : r.y + r.height / 2;
      if (d[axis] < mid) {
        index = i;
        line = g.row
          ? { from: [r.x - 2, r.y], to: [r.x - 2, r.y + r.height] }
          : { from: [r.x, r.y - 2], to: [r.x + r.width, r.y - 2] };
        break;
      }
      line = g.row
        ? { from: [r.x + r.width + 2, r.y], to: [r.x + r.width + 2, r.y + r.height] }
        : { from: [r.x, r.y + r.height + 2], to: [r.x + r.width, r.y + r.height + 2] };
    }
    g.index = index;
    this.ctx.onTransient({ stackInsert: line });
  }

  private doMove(g: Extract<Gesture, { kind: 'move' }>, d: Vec2, noSnap: boolean): void {
    const view = this.ctx.getView();
    const pointer = sub(d, g.startDesign);
    const onFree = (v: Vec2): Vec2 => [g.free[0] ? v[0] : 0, g.free[1] ? v[1] : 0];
    let delta = onFree(pointer);
    let guides: SnapGuide[] = [];
    if (this.ctx.snapping() && !noSnap) {
      const threshold = SNAP_PX / view.scale;
      const moved = { ...g.startBox, x: g.startBox.x + delta[0], y: g.startBox.y + delta[1] };
      const s = snapMove(moved, g.targets, threshold, this.ctx.grid());
      delta = add(delta, onFree([s.dx, s.dy]));
      guides = s.guides.filter((x) => g.free[x.axis === 'x' ? 0 : 1]);
    }
    const moved = { ...g.startBox, x: g.startBox.x + delta[0], y: g.startBox.y + delta[1] };
    const hints = equalSpacingHints(moved, g.siblingRects, 0.5 / view.scale).map((h) => ({
      axis: h.axis,
      spans: h.spans,
      at: h.axis === 'x' ? moved.y + moved.height / 2 : moved.x + moved.width / 2,
    }));
    const px = (v: number) => this.px(v);
    for (const it of g.items) {
      const local = applyLinear(it.parentInv, delta);
      g.edits.add(it.x, local[0] * it.scaleX, px);
      g.edits.add(it.y, local[1] * it.scaleY, px);
      // A hand is never quite straight: only a clear pull along a held axis is worth a word.
      const pulled = applyLinear(it.parentInv, pointer);
      const unit = Math.hypot(it.parentInv[0], it.parentInv[1]) || 1;
      if ((Math.abs(pulled[0]) / unit) * view.scale > LINKED_NOTE_PX) g.edits.wants(it.x);
      if ((Math.abs(pulled[1]) / unit) * view.scale > LINKED_NOTE_PX) g.edits.wants(it.y);
    }
    this.write(g.edits, g.items.length === 1 ? 'Move' : `Move ${g.items.length} nodes`, g.key);
    this.ctx.onTransient({ snapGuides: guides, spacing: hints });
  }

  private doResize(g: Extract<Gesture, { kind: 'resize' }>, d: Vec2, e: PointerInfo): void {
    const it = g.item;
    const { x, y, width, height } = it.at;
    const placed = it.guide === null && !it.flowed;
    const [hx, hy] = handleDir(g.handle);
    // What a token or a binding gives stays: the handle moves the rest, if there is any.
    if (hx !== 0) it.edits.wants(width);
    if (hy !== 0) it.edits.wants(height);
    if (placed && hx < 0) it.edits.wants(x);
    if (placed && hy < 0) it.edits.wants(y);
    if (g.free === null) {
      this.write(it.edits, 'Resize', g.key);
      return;
    }
    const handle = g.free;
    const keepAspect = e.shift && width.link === null && height.link === null;
    const fromCenter =
      e.alt && (!placed || ((hx === 0 || x.link === null) && (hy === 0 || y.link === null)));
    let next = resizeBox(it.start, handle, apply(it.parentInv, d), { keepAspect, fromCenter });
    let guides: SnapGuide[] = [];
    const axisAligned =
      Math.abs(it.start.rotation % 90) < 1e-9 &&
      Math.abs(it.parentWorld[1]) < 1e-9 &&
      Math.abs(it.parentWorld[2]) < 1e-9;
    if (this.ctx.snapping() && !e.ctrl && axisAligned && it.start.rotation === 0 && !e.shift) {
      // Snap the dragged edges in root space, then redo the resize with the snapped pointer.
      const tl = apply(it.parentWorld, [next.x, next.y]);
      const br = apply(it.parentWorld, [
        next.x + next.width * next.scaleX,
        next.y + next.height * next.scaleY,
      ]);
      const box = rectFromPoints(tl, br);
      const [dirX, dirY] = handleDir(handle);
      const s = snapResize(
        box,
        dirX,
        dirY,
        g.targets,
        SNAP_PX / this.ctx.getView().scale,
        this.ctx.grid(),
      );
      if (s.dx !== 0 || s.dy !== 0) {
        next = resizeBox(it.start, handle, apply(it.parentInv, add(d, [s.dx, s.dy])), {
          keepAspect: false,
          fromCenter,
        });
      }
      guides = s.guides;
    }
    const px = (v: number) => this.px(v);
    const size = (v: number) => this.px(Math.max(1, v));
    if (placed) {
      it.edits.add(x, (next.x - it.start.x) * it.scaleX, px);
      it.edits.add(y, (next.y - it.start.y) * it.scaleY, px);
    }
    it.edits.add(width, (next.width - it.start.width) * it.scaleX, size);
    it.edits.add(height, (next.height - it.start.height) * it.scaleY, size);
    this.write(it.edits, 'Resize', g.key);
    this.ctx.onTransient({ snapGuides: guides });
  }

  /** New nodes go into the scope container, or the selected container, or the root. */
  private drawParent(): string {
    const root = this.ctx.doc();
    const sel = this.ctx.selection();
    if (sel.length === 1) {
      const n = this.node(sel[0]!);
      if (n && isContainer(n.type) && !this.isLocked(n.id)) return n.id;
    }
    return this.ctx.scope() ?? root?.id ?? '';
  }

  private async finishDraw(
    g: Extract<Gesture, { kind: 'draw' }>,
    d: Vec2,
    square: boolean,
  ): Promise<void> {
    const parentInv = invert(this.ctx.engine.worldMatrix(g.parentId) ?? [1, 0, 0, 1, 0, 0]) ?? [
      1, 0, 0, 1, 0, 0,
    ];
    let r = rectFromPoints(g.startDesign, d);
    if (square) {
      const s = Math.max(r.width, r.height);
      r = { ...r, width: s, height: s };
    }
    const clicked = r.width < 2 && r.height < 2;
    const tl = apply(parentInv, [r.x, r.y]);
    const br = apply(parentInv, [r.x + r.width, r.y + r.height]);
    const box = rectFromPoints(tl, br);
    const root = this.ctx.doc();
    const id = this.ctx.actions.newNodeId();
    const sized = (w: number, h: number) => ({
      x: this.px(box.x),
      y: this.px(box.y),
      width: this.px(clicked ? w : Math.max(1, box.width)),
      height: this.px(clicked ? h : Math.max(1, box.height)),
    });
    let node: NodeData;
    switch (g.tool) {
      case 'rect':
        node = { id, type: 'rect', name: freeName(root, 'rect'), props: sized(100, 100) };
        break;
      case 'ellipse':
        node = { id, type: 'ellipse', name: freeName(root, 'ellipse'), props: sized(100, 100) };
        break;
      case 'arc':
        node = { id, type: 'arc', name: freeName(root, 'arc'), props: sized(200, 200) };
        break;
      case 'frame':
        node = {
          id,
          type: 'group',
          name: freeName(root, 'frame'),
          props: { ...sized(200, 200), clip: true },
          children: [],
        };
        break;
      case 'text': {
        const props: Record<string, unknown> = {
          x: this.px(box.x),
          y: this.px(box.y),
          text: 'Text',
        };
        if (!clicked) Object.assign(props, { width: this.px(Math.max(1, box.width)) });
        node = { id, type: 'text', name: freeName(root, 'text'), props };
        break;
      }
      case 'image': {
        const asset = await this.ctx.pickImage();
        if (asset === null) return;
        // A click stores the image's natural size (02 § 2.6.8); a drag, the dragged box.
        const natural = this.ctx.imageSize?.(asset) ?? null;
        node = {
          id,
          type: 'image',
          name: freeName(root, 'image'),
          props: { ...sized(natural?.width ?? 100, natural?.height ?? 100), source: asset },
        };
        break;
      }
      default:
        return;
    }
    if (node.children && node.children.length === 0) delete node.children;
    this.ctx.actions.insertNode(g.parentId, node);
    this.ctx.setSelection([id]);
    this.ctx.setTool('select');
  }

  private finishGuide(
    g: Extract<Gesture, { kind: 'guide' }>,
    d: Vec2,
    droppedOnRuler: boolean,
  ): void {
    const guides = this.ctx.guides();
    const list = [...guides[g.axis]];
    const value = Math.round(g.axis === 'x' ? d[0] : d[1]);
    if (g.index === null) {
      if (droppedOnRuler) return;
      list.push(value);
    } else if (droppedOnRuler) {
      list.splice(g.index, 1);
    } else {
      list[g.index] = value;
    }
    this.ctx.actions.setGuides({ ...guides, [g.axis]: list.sort((a, b) => a - b) });
  }

  /**
   * The nodes drawn at a design point, every level, top-most first, each followed by the groups
   * around it (they need not draw there themselves); not the root or locked nodes.
   */
  private layersHere(d: Vec2): string[] {
    const root = this.ctx.doc();
    const out: string[] = [];
    for (const id of this.ctx.engine.pick(d[0], d[1])) {
      const chain = ancestry(root, id) ?? [id];
      for (let i = chain.length - 1; i >= 0; i--) {
        const at = chain[i]!;
        if (at !== root?.id && !out.includes(at) && !this.isLocked(at)) out.push(at);
      }
    }
    return out;
  }

  /** The node after the selected one in `layersHere` (Alt+click), wrapping round; else the first. */
  private nextBelow(d: Vec2, sel: readonly string[]): string | null {
    const here = this.layersHere(d);
    if (here.length === 0) return null;
    const at = here.findIndex((id) => sel.includes(id));
    return here[(at + 1) % here.length]!;
  }

  /**
   * The nodes drawn under a canvas point, top-most first, for the context menu's "Select layer"
   * (07 § 7.3): also inside groups, each with how deep it lies.
   */
  layersAt(screen: Vec2): { id: string; label: string; depth: number }[] {
    const root = this.ctx.doc();
    const d = this.design(screen);
    const drawn = this.layersHere(d);
    // Then what only has its box here (a clear press area, an empty frame), to reach it too.
    const boxes = (this.ctx.engine.pickBoxes?.(d[0], d[1]) ?? []).filter(
      (id) => id !== root?.id && !drawn.includes(id) && !this.isLocked(id),
    );
    const entry = (id: string, note: string) => {
      const n = this.node(id);
      const chain = ancestry(root, id) ?? [];
      const name = typeof n?.name === 'string' && n.name !== '' ? n.name : id;
      return {
        id,
        label: n ? `${name} (${n.type}${note})` : id,
        depth: Math.max(0, chain.length - 2),
      };
    };
    return [
      ...drawn.map((id) => entry(id, '')),
      ...boxes.map((id) => entry(id, ', not drawn here')),
    ];
  }

  /** Selects a node chosen from `layersAt` (context menu). */
  selectLayer(id: string): void {
    if (this.node(id)) this.ctx.setSelection([id]);
  }

  // ---- wheel, keys, view -----------------------------------------------------------------------

  /**
   * The wheel (07 § 7.3): with Ctrl (and a touchpad's pinch) it zooms at the pointer. Otherwise,
   * when `wheelZooms` (the default), it zooms too, Shift+wheel scrolls sideways and Alt+wheel up
   * and down; else it scrolls, sideways with Shift.
   */
  wheel(
    screen: Vec2,
    dx: number,
    dy: number,
    keys: { ctrl: boolean; shift?: boolean; alt?: boolean },
    wheelZooms = false,
  ): void {
    const v = this.ctx.getView();
    // A mouse gives Shift+wheel as up and down; it means sideways.
    const side = keys.shift === true && dx === 0 ? dy : dx;
    const down = keys.shift === true && dx === 0 ? 0 : dy;
    if (keys.ctrl || (wheelZooms && keys.shift !== true && keys.alt !== true)) {
      this.ctx.setView(wheelZoom(v, dy, screen));
    } else {
      this.ctx.setView(pan(v, -side, -down));
    }
  }

  /** Shift+2: the selection fills the view (07 § 7.3), also when it was moved off the screen. */
  zoomToSelection(): void {
    const box = this.unionOf(this.ctx.selection());
    if (box) this.ctx.setView(fitView(box, this.ctx.engine.viewportSize(), 60));
  }

  /** Shift+1: the screen and everything in the document, also what lies outside the screen. */
  showAll(): void {
    const all = this.contentBounds();
    if (all) this.ctx.setView(fitView(all, this.ctx.engine.viewportSize()));
  }

  /** The box around the screen and every layer of the document, also those outside the screen. */
  contentBounds(): Rect | null {
    const root = this.ctx.doc();
    const ids: string[] = [];
    const walk = (n: NodeData) => {
      ids.push(n.id);
      for (const c of n.children ?? []) walk(c);
    };
    if (root) walk(root);
    return this.unionOf(ids, this.ctx.engine.frameRect());
  }

  /** The boxes of the top layers that lie wholly outside the screen, parked on the canvas. */
  parkedBoxes(): Rect[] {
    const frame = this.ctx.engine.frameRect();
    if (!frame) return [];
    return (this.ctx.doc()?.children ?? [])
      .map((c) => this.worldRect(c.id))
      .filter(
        (r): r is Rect =>
          r !== null && Number.isFinite(r.x) && Number.isFinite(r.y) && !rectsIntersect(r, frame),
      );
  }

  /** The box around the nodes' boxes on the canvas (and `also`), or null. */
  private unionOf(ids: readonly string[], also: Rect | null = null): Rect | null {
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    const add = (r: Rect) => {
      x0 = Math.min(x0, r.x);
      y0 = Math.min(y0, r.y);
      x1 = Math.max(x1, r.x + r.width);
      y1 = Math.max(y1, r.y + r.height);
    };
    if (also) add(also);
    for (const id of ids) {
      const r = this.worldRect(id);
      if (r && Number.isFinite(r.x) && Number.isFinite(r.y)) add(r);
    }
    return x0 <= x1 && y0 <= y1 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
  }

  fit(): void {
    const frame = this.ctx.engine.frameRect();
    if (frame) this.ctx.setView(fitView(frame, this.ctx.engine.viewportSize()));
  }

  zoom100(): void {
    const frame = this.ctx.engine.frameRect();
    if (frame) this.ctx.setView(centerView(frame, this.ctx.engine.viewportSize(), 1));
  }

  zoomStep(dir: 1 | -1): void {
    const s = this.ctx.engine.viewportSize();
    this.ctx.setView(stepZoom(this.ctx.getView(), dir, [s.width / 2, s.height / 2]));
  }

  /** Arrow-key nudge (1 px, 10 px with Shift) in each node's parent space. */
  nudge(dx: number, dy: number): void {
    const ids = topmost(this.ctx.doc(), this.ctx.selection()).filter((id) => !this.isLocked(id));
    const edits = new GestureEdits(this.ctx.starts());
    for (const id of ids) {
      const n = this.node(id);
      if (!n) continue;
      const guide = this.ctx.engine.guideOf(id);
      if (guide) {
        // Right and down go on along the guide, left and up go back.
        const at = edits.number(n, 'guideProgress', 0);
        const next = at.start + (dx + dy) / guide.length;
        edits.wants(at);
        edits.set(at, round4(guide.closed ? next : Math.min(1, Math.max(0, next))));
        continue;
      }
      for (const [prop, by] of [
        ['x', dx],
        ['y', dy],
      ] as const) {
        if (by === 0) continue;
        const at = edits.number(n, prop, 0);
        edits.wants(at);
        edits.add(at, by, round);
      }
    }
    this.write(edits, 'Nudge', 'nudge');
  }

  /** Double-click: enter a group (07 § 7.3); finishes a path being drawn (P1). */
  doubleClick(screen: Vec2): void {
    if (this.paths.doubleClick()) return;
    const d = this.design(screen);
    const picked = this.ctx.engine.pick(d[0], d[1]);
    const hit = this.resolveHit(picked, false);
    if (hit === null) return;
    const n = this.node(hit);
    if (n && n.type === 'text' && !this.isLocked(n.id)) {
      this.ctx.setSelection([n.id]);
      this.ctx.editText(n.id);
      return;
    }
    if (n && (n.type === 'instance' || n.type === 'repeater')) {
      const target = n.type === 'instance' ? n.component : n.template;
      if (typeof target === 'string') this.ctx.openDoc(target);
      return;
    }
    if (n && isContainer(n.type)) {
      this.ctx.setScope(n.id);
      const inner = this.resolveHit(picked, false);
      this.ctx.setSelection(inner && inner !== n.id ? [inner] : []);
    }
  }

  /** Esc: select the parent, or leave the current scope. False when there is nothing to leave. */
  escape(): boolean {
    const sel = this.ctx.selection();
    const root = this.ctx.doc();
    if (sel.length > 0) {
      const parent = findNode(root, sel[0]!)?.parent;
      if (parent && root && parent.id !== root.id && parent.id !== this.ctx.scope())
        this.ctx.setSelection([parent.id]);
      else this.ctx.setSelection([]);
      return true;
    }
    const scope = this.ctx.scope();
    if (scope === null) return false;
    const parent = findNode(root, scope)?.parent;
    this.ctx.setScope(parent && root && parent.id !== root.id ? parent.id : null);
    this.ctx.setSelection([scope]);
    return true;
  }

  selectAll(): void {
    const scope = this.scopeId();
    const n = scope ? this.node(scope) : this.ctx.doc();
    this.ctx.setSelection((n?.children ?? []).filter((c) => !this.isLocked(c.id)).map((c) => c.id));
  }

  deleteSelection(): void {
    const ids = topmost(this.ctx.doc(), this.ctx.selection()).filter(
      (id) => id !== this.ctx.doc()?.id,
    );
    if (ids.length === 0) return;
    this.ctx.actions.removeNodes(ids);
    this.ctx.setSelection([]);
  }

  duplicateSelection(): void {
    const ids = topmost(this.ctx.doc(), this.ctx.selection()).filter(
      (id) => id !== this.ctx.doc()?.id,
    );
    if (ids.length === 0) return;
    this.ctx.setSelection(this.ctx.actions.duplicateNodes(ids));
  }

  isGesturing(): boolean {
    return this.gesture !== null;
  }

  // ---- clipboard, grouping, order, flags (07 § 7.3 context menu, § 7.18) -------------------

  /** Copies to the clipboard shared with 3D scene tabs (2D and 3D nodes never mix). */
  copy(): void {
    const root = this.ctx.doc();
    const nodes = topmost(root, this.ctx.selection())
      .filter((id) => id !== root?.id)
      .map((id) => this.node(id))
      .filter((n): n is NodeData => n !== null)
      .map((n) => JSON.parse(JSON.stringify(n)) as NodeData);
    if (nodes.length > 0) setNodeClipboard({ nodes, dimension: '2d' });
  }

  cut(): void {
    this.copy();
    this.deleteSelection();
  }

  /** Pastes into the scope (or root). Without `inPlace`, offsets by 10 px so copies are visible. */
  paste(inPlace: boolean): void {
    const clip = pasteableNodes('2d');
    if (!clip) return;
    if (!clip.ok) {
      useEditor.getState().toast(clip.message, 'error');
      return;
    }
    const parent = this.ctx.scope() ?? this.ctx.doc()?.id;
    if (!parent) return;
    const offset = inPlace ? undefined : { x: 10, y: 10 };
    this.ctx.setSelection(this.ctx.actions.pasteNodes(parent, clip.entry.nodes, offset));
  }

  /** The selected layers for a container of their own. They must have one parent. */
  private siblings(what: string): string[] | null {
    const root = this.ctx.doc();
    const ids = topmost(root, this.ctx.selection()).filter(
      (id) => id !== root?.id && !this.isLocked(id),
    );
    if (ids.length === 0) return null;
    if (new Set(ids.map((id) => findNode(root, id)?.parent?.id)).size === 1) return ids;
    useEditor.getState().toast(`Only layers with the same parent can ${what}.`);
    return null;
  }

  /**
   * Where layers are in their parents, at rest: without what the pinned state or the animation
   * on show does to their `x` and `y`. Hidden layers have no box.
   */
  private boxes(ids: readonly string[]): Boxes {
    const out: Record<string, Boxes[string]> = {};
    for (const id of ids) {
      const box = this.ctx.engine.layoutBox(id);
      const n = this.node(id);
      if (!box || !n) continue;
      const { sx, sy } = this.constraintScale(id);
      const rest = (prop: 'x' | 'y', scale: number): number => {
        const [own, shown] = [n.props?.[prop] ?? 0, this.ctx.engine.displayed(id, prop)];
        return typeof own === 'number' && typeof shown === 'number' ? (own - shown) / scale : 0;
      };
      const flow = this.flowOf(id);
      const tracks = flow?.layout === 'grid' ? this.ctx.engine.gridTracks(flow.parent.id) : null;
      if (flow === null) out[id] = { ...box, x: box.x + rest('x', sx), y: box.y + rest('y', sy) };
      else if (tracks === null) out[id] = box;
      else out[id] = { ...box, cells: cellsOf(tracks, box, (prop) => this.shown(n, prop)) };
    }
    return out;
  }

  /** Ctrl+G: wraps selected siblings in a group around them. */
  group(): void {
    const ids = this.siblings('be grouped');
    if (!ids) return;
    const name = freeName(this.ctx.doc(), 'group');
    this.ctx.setSelection([this.ctx.actions.groupNodes(ids, { name, boxes: this.boxes(ids) })]);
  }

  /** Ctrl+Shift+G: dissolves selected groups, keeping their children where they are. */
  ungroup(): void {
    const groups = this.ctx.selection().filter((id) => {
      return this.node(id)?.type === 'group' && id !== this.ctx.doc()?.id && !this.isLocked(id);
    });
    if (groups.length === 0) return;
    const freed = groups.flatMap((id) => (this.node(id)?.children ?? []).map((c) => c.id));
    this.ctx.actions.ungroupNodes(groups, this.boxes([...groups, ...freed]));
    this.ctx.setSelection(freed.filter((id) => !groups.includes(id)));
  }

  reorder(step: number): void {
    const ids = topmost(this.ctx.doc(), this.ctx.selection()).filter(
      (id) => id !== this.ctx.doc()?.id,
    );
    if (ids.length > 0) this.ctx.actions.reorderNodes(ids, step);
  }

  /**
   * Places a document on the canvas (07 § 7.3 "Instances", 02 § 2.6.10–2.6.12): a component as an
   * `instance` or a `repeater` (list), a screen as a `navigator`. `at` is in canvas screen px, or
   * null for the center of the view. The node goes into the scope or selected container.
   */
  insertDocument(
    kind: 'instance' | 'repeater' | 'navigator' | 'viewport3d',
    docId: string,
    docName: string,
    at: Vec2 | null,
    /** Params and more props of a 3D view. */
    viewport: { params?: object; props?: object } = {},
  ): void {
    const root = this.ctx.doc();
    if (!root) return;
    const view = this.ctx.getView();
    const size = this.ctx.engine.viewportSize();
    const design = at ? this.design(at) : screenToDesign(view, [size.width / 2, size.height / 2]);
    const parentId = this.drawParent();
    const parentInv = invert(this.ctx.engine.worldMatrix(parentId) ?? [1, 0, 0, 1, 0, 0]) ?? [
      1, 0, 0, 1, 0, 0,
    ];
    const [x, y] = apply(parentInv, design);
    const id = this.ctx.actions.newNodeId();
    const base =
      docName
        .replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ''))
        .replace(/^./, (c) => c.toLowerCase()) || 'item';
    let node: NodeData;
    if (kind === 'instance') {
      node = {
        id,
        type: 'instance',
        name: freeName(root, base),
        component: docId,
        props: { x: this.px(x), y: this.px(y) },
      };
    } else if (kind === 'repeater') {
      node = {
        id,
        type: 'repeater',
        name: freeName(root, `${base}List`),
        template: docId,
        props: { x: this.px(x), y: this.px(y), items: [] },
      };
    } else if (kind === 'viewport3d') {
      // 02 § 2.6.13: default size 640 × 360; the first camera of the scene.
      node = {
        id,
        type: 'viewport3d',
        name: freeName(root, `${base}View`),
        scene: docId,
        ...(viewport.params === undefined ? {} : { params: viewport.params }),
        props: { x: this.px(x), y: this.px(y), width: 640, height: 360, ...viewport.props },
      };
    } else {
      node = {
        id,
        type: 'navigator',
        name: freeName(root, 'host'),
        props: { x: this.px(x), y: this.px(y), width: 960, height: 540, initialScreen: docId },
      };
    }
    this.ctx.actions.insertNode(parentId, node);
    this.ctx.setSelection([id]);
  }

  newNodeId(): string {
    return this.ctx.actions.newNodeId();
  }

  /**
   * Import SVG as layers (P1, 07 § 7.11): puts a group of `width` × `height` in the middle of the
   * view, or over the whole screen when it has the screen's size, and selects it.
   */
  insertDrawing(node: NodeData): string | null {
    const root = this.ctx.doc();
    if (!root) return null;
    const width = Number(node.props?.['width']);
    const height = Number(node.props?.['height']);
    const frame = this.ctx.engine.layoutBox(root.id);
    const whole =
      frame !== null && Math.abs(frame.width - width) < 1 && Math.abs(frame.height - height) < 1;
    const parentId = whole ? root.id : this.drawParent();
    let at: Vec2 = [0, 0];
    if (!whole) {
      const size = this.ctx.engine.viewportSize();
      const center = screenToDesign(this.ctx.getView(), [size.width / 2, size.height / 2]);
      const inv = invert(this.ctx.engine.worldMatrix(parentId) ?? [1, 0, 0, 1, 0, 0]);
      const [cx, cy] = inv ? apply(inv, center) : center;
      at = [this.px(cx - width / 2), this.px(cy - height / 2)];
    }
    this.ctx.actions.insertNode(parentId, {
      ...node,
      props: { x: at[0], y: at[1], ...node.props },
    });
    this.ctx.setSelection([node.id]);
    return node.id;
  }

  /**
   * Where a drop at `at` (screen px) lands: the container new nodes go into (07 § 7.3) and the
   * point in that container's space.
   */
  dropTarget(at: Vec2 | null): { parentId: string; x: number; y: number } | null {
    if (!this.ctx.doc()) return null;
    const size = this.ctx.engine.viewportSize();
    const design = at
      ? this.design(at)
      : screenToDesign(this.ctx.getView(), [size.width / 2, size.height / 2]);
    const parentId = this.drawParent();
    const parentInv = invert(this.ctx.engine.worldMatrix(parentId) ?? [1, 0, 0, 1, 0, 0]) ?? [
      1, 0, 0, 1, 0, 0,
    ];
    const [x, y] = apply(parentInv, design);
    return { parentId, x: this.px(x), y: this.px(y) };
  }

  /**
   * An image dropped on the canvas (07 § 7.11): an `image` node with its top-left at the drop
   * point, at the asset's natural size (02 § 2.6.8; 100 × 100 when unknown). Returns its id.
   */
  insertImage(
    assetId: string,
    fileName: string,
    size: { width: number; height: number } | null,
    at: Vec2 | null,
  ): string | null {
    const root = this.ctx.doc();
    const target = this.dropTarget(at);
    if (!root || !target) return null;
    const id = this.ctx.actions.newNodeId();
    const base =
      fileName
        .replace(/\.[^.]+$/, '')
        .replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ''))
        .replace(/^[^A-Za-z_]+/, '')
        .replace(/^./, (c) => c.toLowerCase()) || 'image';
    this.ctx.actions.insertNode(target.parentId, {
      id,
      type: 'image',
      name: freeName(root, base),
      props: {
        x: target.x,
        y: target.y,
        width: size?.width ?? 100,
        height: size?.height ?? 100,
        source: assetId,
      },
    });
    this.ctx.setSelection([id]);
    return id;
  }

  // ---- alignment bar and other selection commands (07 § 7.3) ------------------------------

  /** Selected nodes that may move: top-most, unlocked, not the root. */
  private movable(): string[] {
    const root = this.ctx.doc();
    return topmost(root, this.ctx.selection()).filter(
      (id) => id !== root?.id && !this.isLocked(id),
    );
  }

  /** Applies root-space position deltas, converting each to its node's parent space. */
  private applyDeltas(deltas: Map<string, [number, number]>, label: string): void {
    const edits = new GestureEdits(this.ctx.starts());
    const px = (v: number) => this.px(v);
    for (const [id, [dx, dy]] of deltas) {
      const n = this.node(id);
      if (!n) continue;
      const local = applyLinear(invert(this.parentMatrix(id)) ?? [1, 0, 0, 1, 0, 0], [dx, dy]);
      const { sx, sy } = this.constraintScale(id);
      for (const [prop, by] of [
        ['x', local[0] * sx],
        ['y', local[1] * sy],
      ] as const) {
        if (Math.abs(by) < 1e-6) continue;
        const at = edits.number(n, prop, 0);
        edits.wants(at);
        edits.add(at, by, px);
      }
    }
    this.write(edits, label);
    this.ctx.actions.breakCoalescing();
  }

  private selectedBoxes(): Box[] {
    return this.movable()
      .map((id) => ({ id, r: this.worldRect(id) }))
      .filter((b): b is { id: string; r: Rect } => b.r !== null)
      .map(({ id, r }) => ({ id, ...r }));
  }

  align(mode: AlignMode): void {
    this.applyDeltas(alignDeltas(this.selectedBoxes(), mode), `Align ${mode}`);
  }

  distribute(axis: 'x' | 'y'): void {
    this.applyDeltas(
      distributeDeltas(this.selectedBoxes(), axis),
      axis === 'x' ? 'Distribute horizontally' : 'Distribute vertically',
    );
  }

  /** Matches the first selected node's width or height (in its parent space). */
  matchSize(axis: 'width' | 'height'): void {
    const ids = this.movable();
    const key = ids[0] ? this.ctx.engine.layoutBox(ids[0]) : null;
    if (!key) return;
    const edits = new GestureEdits(this.ctx.starts());
    for (const id of ids.slice(1)) {
      const n = this.node(id);
      if (!n) continue;
      // A `hug` or `fill` size becomes a fixed one, also when it measures the same.
      const at = edits.number(n, axis, NaN);
      edits.wants(at);
      edits.set(at, round(key[axis]));
    }
    this.write(edits, axis === 'width' ? 'Match width' : 'Match height');
    this.ctx.actions.breakCoalescing();
  }

  /** Wrap in stack (07 § 7.3 context menu): a stack around the selection, in the order seen. */
  wrapInStack(): void {
    const ids = this.siblings('be wrapped in a stack');
    if (!ids) return;
    const boxes = this.boxes(ids);
    const middles = (at: 'x' | 'y', size: 'width' | 'height'): number[] =>
      Object.values(boxes).map((b) => b[at] + b[size] / 2);
    const spread = (v: number[]): number => Math.max(...v) - Math.min(...v);
    const row = spread(middles('x', 'width')) > spread(middles('y', 'height'));
    const start = (id: string): number => boxes[id]?.[row ? 'x' : 'y'] ?? Infinity;
    const stack = this.ctx.actions.groupNodes(ids, {
      name: freeName(this.ctx.doc(), 'stack'),
      boxes,
      props: { layout: 'stack', direction: row ? 'row' : 'column', gap: 8 },
      order: [...ids].sort((a, b) => start(a) - start(b)),
      label: 'Wrap in stack',
    });
    this.ctx.setSelection([stack]);
  }

  /**
   * The guide and its followers in the selection (07 § 7.3): the guide is the only path in it,
   * else the last selected arc, ellipse or rectangle.
   */
  private guideSelection(): { guide: string; followers: string[] } | null {
    const root = this.ctx.doc();
    const ids = topmost(root, this.ctx.selection()).filter((id) => id !== root?.id);
    if (ids.length < 2) return null;
    const ofType = (t: string): string[] => ids.filter((id) => this.node(id)?.type === t);
    const paths = ofType('path');
    const guide =
      paths.length === 1
        ? paths[0]
        : [...ids].reverse().find((id) => GUIDE_TYPES.includes(this.node(id)?.type ?? ''));
    if (guide === undefined) return null;
    return { guide, followers: ids.filter((id) => id !== guide && !this.isLocked(id)) };
  }

  canFollowGuide(): boolean {
    return (this.guideSelection()?.followers.length ?? 0) > 0;
  }

  /** *Follow guide*: the other selected nodes follow the guide, from its place nearest to them. */
  followGuide(): void {
    const sel = this.guideSelection();
    if (!sel || sel.followers.length === 0) return;
    const { actions, engine } = this.ctx;
    const pivots = new Map(sel.followers.map((id) => [id, this.pivotOf(id)]));
    const key = `follow:${++gestureSeq}`;
    actions.setProps(
      sel.followers.map((id) => ({ nodeId: id, prop: 'guide', value: sel.guide })),
      'Follow guide',
      key,
    );
    // The guide is known to the runtime now: start where the node was.
    const places = sel.followers.flatMap((id) => {
      const guide = engine.guideOf(id);
      const p = pivots.get(id);
      return guide && p
        ? [{ nodeId: id, prop: 'guideProgress', value: round4(guide.nearest(p[0], p[1])) }]
        : [];
    });
    if (places.length > 0) actions.setProps(places, 'Follow guide', key);
    actions.breakCoalescing();
    this.ctx.setSelection(sel.followers);
  }

  canLeaveGuide(): boolean {
    return this.guided().length > 0;
  }

  /** The selected nodes that follow a guide, in the design or in the state that is recorded. */
  private guided(): string[] {
    const starts = this.ctx.starts();
    return this.ctx.selection().filter((id) => {
      const node = this.node(id);
      return node !== null && typeof starts.value(node, 'guide') === 'string';
    });
  }

  /** *Leave guide*: the selected nodes stay where they are, with their own x and y again. */
  leaveGuide(): void {
    const edits: PropEdit[] = [];
    const { inDesign } = this.ctx.starts();
    for (const id of this.guided()) {
      if (this.isLocked(id)) continue;
      const it = this.transformItem(id);
      if (it?.guide) {
        for (const prop of ['x', 'y', 'rotation'] as const)
          // A place or a turn that a token or a binding gives applies again.
          if (it.at[prop].link === null && (prop !== 'rotation' || Math.abs(it.guide.turn) > 1e-6))
            edits.push({ nodeId: id, prop, value: round(it.start[prop]) });
      }
      // A state or a key stores that there is none.
      if (!inDesign) edits.push({ nodeId: id, prop: 'guide', value: null });
      else
        for (const prop of ['guide', 'guideProgress', 'guideRotate', 'guideOffset'])
          edits.push({ nodeId: id, prop, value: undefined });
    }
    if (edits.length === 0) return;
    this.ctx.actions.setProps(edits, 'Leave guide');
    this.ctx.actions.breakCoalescing();
  }

  /** Global path of the first selected node (05 § 5.17), for Copy path. */
  selectionPath(): string | null {
    const id = this.ctx.selection()[0];
    return id ? this.ctx.engine.nodePath(id) : null;
  }

  /** JSON of the selected nodes, for Copy as JSON. */
  selectionJson(): string {
    const nodes = topmost(this.ctx.doc(), this.ctx.selection())
      .map((id) => this.node(id))
      .filter((n): n is NodeData => n !== null);
    return JSON.stringify(nodes.length === 1 ? nodes[0] : nodes, null, 2);
  }

  /** Selects the top-most node under a canvas point unless it is already selected (context menu). */
  selectAt(screen: Vec2): void {
    const d = this.design(screen);
    const hit = this.resolveHit(this.ctx.engine.pick(d[0], d[1]), false);
    if (hit !== null && !this.ctx.selection().includes(hit)) this.ctx.setSelection([hit]);
  }

  /** Ctrl+Alt+K: create a component from the selected siblings (07 § 7.13). */
  createComponentFromSelection(): void {
    const ids = this.siblings('become a component');
    const instance = ids && this.ctx.actions.createComponent(ids, this.boxes(ids));
    if (instance) this.ctx.setSelection([instance]);
  }

  toggleFlag(flag: 'locked' | 'hidden'): void {
    const ids = this.ctx.selection().filter((id) => id !== this.ctx.doc()?.id);
    if (ids.length === 0) return;
    const allOn = ids.every((id) => this.node(id)?.editor?.[flag] === true);
    this.ctx.actions.setEditorFlags(ids, { [flag]: !allOn });
    if (flag === 'locked' && !allOn) this.ctx.setSelection([]);
  }
}
