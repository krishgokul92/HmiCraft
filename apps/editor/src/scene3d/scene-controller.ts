/**
 * Interaction logic of a scene tab (07 § 7.14), independent of React and the DOM:
 *
 * - navigation: middle mouse or Alt+left orbits, Shift+middle pans, wheel dollies, `F` frames
 *   the selection, the axis triad snaps the view to an axis;
 * - View through camera (`Ctrl+Alt+C`) inside a frame of the viewport's aspect ratio, in
 *   perspective or, for an orthographic camera, through its `orthoHeight`;
 * - click selects (Shift adds/removes, Ctrl+click on a model selects the glTF part under the
 *   pointer, for part overrides); a left drag off the gizmo draws a marquee (07 § 7.3: Shift adds
 *   or removes);
 * - gizmos `W` move, `E` rotate, `R` scale, `Q` local/world, `Ctrl` snaps; a drag is one undo
 *   entry (one coalesce key, broken on release). Rotating several nodes in local space turns each
 *   about its own local axis;
 * - Delete, Ctrl+D, Ctrl+A, Esc, the Add menu, and the context menu's commands (07 § 7.3): cut,
 *   copy and paste through the node clipboard (3D nodes only), group and ungroup.
 */
import { Matrix4, type Vector3 } from 'three';

import type { CanvasActions } from '../canvas/controller';
import { findNode, freeName, topmost, type NodeData } from '../project/nodes';
import { docView, useEditor } from '../state/editor-store';
import { pasteableNodes, setNodeClipboard, type NodePlacement } from '../state/node-clipboard';
import { editStartsNow } from '../state/recording';
import {
  applyLocalRotate,
  applyMove,
  applyRotate,
  applyScale,
  localFrame,
  moveDelta,
  rotateAxis,
  rotateRawAngle,
  scaleFactors,
  screenRay,
  snapAngle,
  unwrapAngle,
  viewBasis,
  worldAxes,
  type Axis,
  type DragStart,
  type GizmoHandle,
  type GizmoMode,
  type GizmoSpace,
  type ScreenPoint,
} from './gizmo-math';
import {
  boxScreenRect,
  marqueeSelection,
  pointScreenRect,
  rectFromPoints,
  rectsIntersect,
} from './marquee';
import {
  DEFAULT_CAMERA,
  alignToAxis,
  aspectFrame,
  cameraThroughFrame,
  dolly,
  frameBounds,
  orbit,
  pan,
  unionBounds,
  viewFromCamera,
  type AxisName,
  type Rect,
} from './orbit';
import { asVec3, type Bounds3D, type EditorCamera3D, type Vec3, type View3D } from './player3d';
import type { PickTarget } from './scene-engine';
import {
  cameraNodes,
  newNode3d,
  baseName,
  transformable,
  viewportAspects,
  type NewNodeKind,
  type ViewportAspect,
} from './scene-nodes';
import {
  selectNodes,
  selectPart,
  selectedPart,
  useScene3d,
  type PartSelection,
} from './scene-store';
import {
  decompose,
  hasTransform,
  nodeFrame,
  reparentNode,
  trsOf,
  type NodeFrame,
  type PropReader,
} from './transform3d';

/** What the controller needs from the scene engine. */
export interface SceneEngineLike {
  pick(x: number, y: number): PickTarget[];
  bounds(nodeId: string, part?: string | null): Bounds3D | null;
  view(): View3D | null;
  displayed(nodeId: string, prop: string): unknown;
}

export interface ScenePointer {
  /** Root design px (= tab px). */
  x: number;
  y: number;
  button: number;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  /** Gizmo part under the pointer, if any. */
  handle: GizmoHandle | null;
}

interface GizmoItem {
  nodeId: string;
  frame: NodeFrame;
}

/** Transient overlay state the view draws (not part of the document). */
export interface SceneTransient {
  /** The marquee being dragged, tab px. */
  marquee: Rect | null;
}

/** Where the gizmo sits: its origin, the target's local axes (unit) and its rotation frame. */
export interface GizmoFrame {
  position: Vector3;
  axes: Record<Axis, Vector3>;
  basis: Record<Axis, Vector3>;
}

type Gesture =
  | { kind: 'orbit'; last: ScreenPoint }
  | { kind: 'pan'; last: ScreenPoint }
  | { kind: 'pending'; start: ScreenPoint; shift: boolean; ctrl: boolean }
  | { kind: 'marquee'; start: ScreenPoint; base: readonly string[] }
  | {
      kind: 'gizmo';
      mode: GizmoMode;
      space: GizmoSpace;
      start: DragStart;
      view: View3D;
      items: GizmoItem[];
      key: string;
      label: string;
      /** Unwrapped rotation so far, radians. */
      angle: number;
      moved: boolean;
    };

/** Pixels the pointer may travel and still count as a click. */
const CLICK_SLOP = 4;
const PROP_OF: Record<GizmoMode, 'position' | 'rotation' | 'scale'> = {
  move: 'position',
  rotate: 'rotation',
  scale: 'scale',
};
const LABEL_OF: Record<GizmoMode, string> = { move: 'Move', rotate: 'Rotate', scale: 'Scale' };

let gestureSeq = 0;

const vecOf = (v: Vector3): Vec3 => [v.x, v.y, v.z];

/** True for a box without extent (a node without geometry). */
function isPoint(b: Bounds3D): boolean {
  return (
    Math.abs(b.max[0] - b.min[0]) < 1e-6 &&
    Math.abs(b.max[1] - b.min[1]) < 1e-6 &&
    Math.abs(b.max[2] - b.min[2]) < 1e-6
  );
}

export class SceneController {
  private gesture: Gesture | null = null;

  constructor(
    readonly docId: string,
    private readonly engine: SceneEngineLike,
    private readonly actions: CanvasActions,
    private readonly size: () => { width: number; height: number },
    private readonly onTransient: (t: SceneTransient) => void = () => {},
  ) {}

  // ---- state access ------------------------------------------------------------------------

  root(): NodeData | null {
    const doc = useEditor.getState().session?.store.getDoc(this.docId);
    const root = (doc?.data as { root?: NodeData } | undefined)?.root;
    return root && typeof root === 'object' ? root : null;
  }

  selection(): readonly string[] {
    return docView(useEditor.getState(), this.docId).selection;
  }

  part(): PartSelection | null {
    return selectedPart(useScene3d.getState().part[this.docId], this.selection());
  }

  readOnly(): boolean {
    return useEditor.getState().session?.store.readOnly ?? true;
  }

  editorCamera(): EditorCamera3D {
    return useScene3d.getState().camera[this.docId] ?? DEFAULT_CAMERA;
  }

  /** Sets the editor camera and leaves View through camera. */
  setCamera(camera: EditorCamera3D): void {
    const s = useScene3d.getState();
    if (s.viewThrough[this.docId]) s.setViewThrough(this.docId, null);
    s.setCamera(this.docId, camera);
  }

  /** Displayed values where the player has them, else authored literals. */
  readonly read: PropReader = (node, prop) => {
    const shown = this.engine.displayed(node.id, prop);
    return shown !== undefined ? shown : node.props?.[prop];
  };

  // ---- view through camera ------------------------------------------------------------------

  /** The camera node shown by View through camera, if any. */
  throughCamera(): NodeData | null {
    const id = useScene3d.getState().viewThrough[this.docId];
    if (!id) return null;
    return cameraNodes(this.root()).find((c) => c.id === id) ?? null;
  }

  aspects(): ViewportAspect[] {
    const docs = useEditor.getState().session?.store.listDocs() ?? [];
    return viewportAspects(docs, this.docId);
  }

  /** The aspect frame drawn while viewing through a camera, in tab px. */
  frame(): Rect | null {
    if (!this.throughCamera()) return null;
    const { width, height } = this.size();
    const list = this.aspects();
    const pick = useScene3d.getState().frameSource[this.docId] ?? 0;
    const aspect = (list[pick] ?? list[0])?.aspect ?? 16 / 9;
    return aspectFrame(width, height, aspect);
  }

  /** The camera the tab renders through: the scene camera being viewed through, or the editor's. */
  effectiveCamera(): EditorCamera3D {
    const node = this.throughCamera();
    const frame = this.frame();
    const f = node ? nodeFrame(this.root(), node.id, this.read) : null;
    if (!node || !frame || !f) return this.editorCamera();
    const num = (prop: string, fallback: number) => {
      const v = this.read(node, prop);
      return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    };
    const ortho = this.read(node, 'projection') === 'orthographic';
    return cameraThroughFrame(
      f.world,
      f.parentWorld,
      {
        fov: num('fov', 45),
        near: num('near', 0.1),
        far: num('far', 1000),
        target: asVec3(this.read(node, 'target')),
        ...(ortho ? { orthoHeight: num('orthoHeight', 10) } : {}),
      },
      frame.height,
      this.size().height,
    );
  }

  /** The rendered view (from the player), else computed from the effective camera. */
  view(): View3D {
    const { width, height } = this.size();
    return (
      this.engine.view() ??
      viewFromCamera(this.effectiveCamera(), {
        x: 0,
        y: 0,
        width: Math.max(1, width),
        height: Math.max(1, height),
      })
    );
  }

  /** Ctrl+Alt+C: views through the selected camera, else the first; again to leave. */
  toggleViewThrough(): void {
    const s = useScene3d.getState();
    if (s.viewThrough[this.docId]) {
      // Leave where the camera was, so the view does not jump.
      const cam = this.effectiveCamera();
      s.setViewThrough(this.docId, null);
      s.setCamera(this.docId, {
        ...this.editorCamera(),
        position: cam.position,
        target: cam.target,
      });
      return;
    }
    const cams = cameraNodes(this.root());
    const sel = this.selection();
    const chosen = cams.find((c) => sel.length === 1 && c.id === sel[0]) ?? cams[0];
    if (!chosen) {
      useEditor.getState().toast('This scene has no camera. Add one with Add › Camera.');
      return;
    }
    s.setViewThrough(this.docId, chosen.id);
  }

  viewThrough(cameraNodeId: string | null): void {
    if (cameraNodeId === null) {
      if (useScene3d.getState().viewThrough[this.docId]) this.toggleViewThrough();
      return;
    }
    useScene3d.getState().setViewThrough(this.docId, cameraNodeId);
  }

  // ---- navigation ---------------------------------------------------------------------------

  /** Starts navigation from what is on screen (leaving View through camera without a jump). */
  private navCamera(): EditorCamera3D {
    if (!this.throughCamera()) return this.editorCamera();
    const cam = this.effectiveCamera();
    return { ...this.editorCamera(), position: cam.position, target: cam.target };
  }

  wheel(deltaY: number): void {
    this.setCamera(dolly(this.navCamera(), deltaY));
  }

  alignView(axis: AxisName, negative = false): void {
    this.setCamera(alignToAxis(this.navCamera(), axis, negative));
  }

  /** Bounds of nodes; cameras, lights and empty groups count as a 1 m box at their position. */
  private boundsOf(ids: readonly string[]): Bounds3D | null {
    const root = this.root();
    const box = (c: readonly [number, number, number]): Bounds3D => ({
      min: [c[0] - 0.5, c[1] - 0.5, c[2] - 0.5],
      max: [c[0] + 0.5, c[1] + 0.5, c[2] + 0.5],
    });
    return unionBounds(
      ids.map((id) => {
        const b = this.engine.bounds(id);
        if (b && !isPoint(b)) return b;
        if (b) return box(b.min);
        const f = nodeFrame(root, id, this.read);
        if (!f || !hasTransform(f.node.type)) return null;
        const p = decompose(f.world).position;
        return box([p.x, p.y, p.z]);
      }),
    );
  }

  /**
   * Frames the scene's models if any has loaded (bounds known); used once when a scene opens
   * without a remembered camera. Returns false while there is nothing to frame yet.
   */
  frameModels(): boolean {
    const root = this.root();
    if (!root) return false;
    const models: string[] = [];
    const visit = (n: NodeData) => {
      if (n.type === 'model') models.push(n.id);
      for (const c of n.children ?? []) visit(c);
    };
    visit(root);
    const b = unionBounds(
      models.map((id) => {
        const x = this.engine.bounds(id);
        return x && !isPoint(x) ? x : null;
      }),
    );
    if (!b) return false;
    const { width, height } = this.size();
    useScene3d
      .getState()
      .setCamera(this.docId, frameBounds(this.editorCamera(), b, width / Math.max(1, height)));
    return true;
  }

  /** F: frames the selected part or nodes, else the whole scene. */
  frameSelection(): void {
    const root = this.root();
    if (!root) return;
    const part = this.part();
    const sel = this.selection().filter((id) => id !== root.id);
    let b = part ? this.engine.bounds(part.nodeId, part.name) : null;
    if (!b && sel.length > 0) b = this.boundsOf(sel);
    if (!b)
      b = this.engine.bounds(root.id) ?? this.boundsOf((root.children ?? []).map((c) => c.id));
    if (!b) return;
    const { width, height } = this.size();
    this.setCamera(frameBounds(this.navCamera(), b, width / Math.max(1, height)));
  }

  // ---- pointer ------------------------------------------------------------------------------

  pointerDown(p: ScenePointer): void {
    const at: ScreenPoint = [p.x, p.y];
    if (p.button === 1) {
      this.gesture = p.shift ? { kind: 'pan', last: at } : { kind: 'orbit', last: at };
      return;
    }
    if (p.button !== 0) return;
    if (p.alt) {
      this.gesture = { kind: 'orbit', last: at };
      return;
    }
    if (p.handle && !this.readOnly()) {
      const g = this.startGizmo(p.handle, at);
      if (g) {
        this.gesture = g;
        return;
      }
    }
    this.gesture = { kind: 'pending', start: at, shift: p.shift, ctrl: p.ctrl };
  }

  pointerMove(p: ScenePointer): void {
    const g = this.gesture;
    if (!g) return;
    const at: ScreenPoint = [p.x, p.y];
    switch (g.kind) {
      case 'orbit':
        this.setCamera(orbit(this.navCamera(), at[0] - g.last[0], at[1] - g.last[1]));
        g.last = at;
        break;
      case 'pan':
        this.setCamera(
          pan(this.navCamera(), at[0] - g.last[0], at[1] - g.last[1], this.size().height),
        );
        g.last = at;
        break;
      case 'gizmo':
        this.dragGizmo(g, at, p.ctrl);
        break;
      case 'pending':
        if (Math.hypot(at[0] - g.start[0], at[1] - g.start[1]) <= CLICK_SLOP) break;
        this.gesture = { kind: 'marquee', start: g.start, base: g.shift ? this.selection() : [] };
        this.pointerMove(p);
        break;
      case 'marquee':
        this.dragMarquee(g, at);
        break;
    }
  }

  pointerUp(p: ScenePointer): void {
    const g = this.gesture;
    this.gesture = null;
    if (!g) return;
    if (g.kind === 'gizmo') {
      if (g.moved) this.actions.breakCoalescing();
      return;
    }
    if (g.kind === 'marquee') {
      this.onTransient({ marquee: null });
      return;
    }
    if (g.kind !== 'pending') return;
    if (Math.hypot(p.x - g.start[0], p.y - g.start[1]) > CLICK_SLOP) return;
    this.clickSelect(g.start, g.shift, g.ctrl);
  }

  /** True while a drag is in progress. */
  busy(): boolean {
    return this.gesture !== null && this.gesture.kind !== 'pending';
  }

  /** Ends a gesture without applying it further (pointer capture lost). */
  cancelGesture(): void {
    const g = this.gesture;
    this.gesture = null;
    if (g?.kind === 'gizmo' && g.moved) this.actions.breakCoalescing();
    if (g?.kind === 'marquee') this.onTransient({ marquee: null });
  }

  // ---- marquee (07 § 7.3) -------------------------------------------------------------------

  private dragMarquee(g: Extract<Gesture, { kind: 'marquee' }>, at: ScreenPoint): void {
    const rect = rectFromPoints(g.start, at);
    const next = marqueeSelection(g.base, this.marqueeHits(rect));
    const sel = this.selection();
    if (next.length !== sel.length || next.some((id, i) => sel[i] !== id))
      selectNodes(this.docId, next);
    this.onTransient({ marquee: rect });
  }

  /**
   * The scene root's children whose screen footprint meets `rect`: the projected bounds of what
   * they draw, else (cameras, lights, empty groups, models still loading) their position.
   * Locked and editor-hidden nodes are skipped.
   */
  marqueeHits(rect: Rect): string[] {
    const root = this.root();
    if (!root) return [];
    const view = this.view();
    const hits: string[] = [];
    for (const c of root.children ?? []) {
      if (c.editor?.locked === true || c.editor?.hidden === true) continue;
      const b = this.engine.bounds(c.id);
      let r: Rect | null = null;
      if (b && !isPoint(b)) r = boxScreenRect(view, b);
      else if (b) r = pointScreenRect(view, b.min);
      else {
        const f = hasTransform(c.type) ? nodeFrame(root, c.id, this.read) : null;
        if (f) r = pointScreenRect(view, vecOf(decompose(f.world).position));
      }
      if (r && rectsIntersect(r, rect)) hits.push(c.id);
    }
    return hits;
  }

  /** Right-click: selects the node under the pointer unless it is already selected. */
  selectAt(x: number, y: number): void {
    const root = this.root();
    const hit = this.engine
      .pick(x, y)
      .find((h) => findNode(root, h.nodeId)?.node.editor?.locked !== true);
    if (hit && !this.selection().includes(hit.nodeId)) selectNodes(this.docId, [hit.nodeId]);
  }

  private clickSelect(at: ScreenPoint, shift: boolean, ctrl: boolean): void {
    const root = this.root();
    const hit = this.engine
      .pick(at[0], at[1])
      .find((h) => findNode(root, h.nodeId)?.node.editor?.locked !== true);
    if (!hit) {
      if (!shift) selectNodes(this.docId, []);
      return;
    }
    if (ctrl && hit.part !== null) {
      selectPart(this.docId, hit.nodeId, hit.part);
      return;
    }
    const sel = this.selection();
    if (shift)
      selectNodes(
        this.docId,
        sel.includes(hit.nodeId) ? sel.filter((x) => x !== hit.nodeId) : [...sel, hit.nodeId],
      );
    else selectNodes(this.docId, [hit.nodeId]);
  }

  // ---- gizmo --------------------------------------------------------------------------------

  /** Nodes the gizmo transforms: selected nodes with transforms, ancestors first wins. */
  gizmoTargets(): string[] {
    if (this.part()) return [];
    return transformable(this.root(), this.selection());
  }

  /** Where the gizmo sits and how it is oriented, or null when nothing can be transformed. */
  gizmoFrame(): GizmoFrame | null {
    const ids = this.gizmoTargets();
    const f = ids[0] ? nodeFrame(this.root(), ids[0], this.read) : null;
    if (!f) return null;
    const { origin, axes, basis } = localFrame(f);
    return { position: origin, axes, basis };
  }

  private startGizmo(handle: GizmoHandle, at: ScreenPoint): Gesture | null {
    const s = useScene3d.getState();
    const mode = s.gizmo;
    const ids = this.gizmoTargets();
    const root = this.root();
    if (ids.length === 0 || !root) return null;
    const prop = PROP_OF[mode];
    const frames = ids
      .map((id) => nodeFrame(root, id, this.read))
      .filter((f): f is NodeFrame => f !== null);
    const starts = editStartsNow(this.docId, (id, name) => this.engine.displayed(id, name));
    const bound = frames.find((f) => {
      const v = starts.value(f.node, prop);
      return v !== undefined && asVec3(v) === null;
    });
    if (bound) {
      useEditor
        .getState()
        .toast(`${bound.node.name}.${prop} is not a literal value: edit it in the Inspector.`);
      return null;
    }
    const view = this.view();
    const ray = screenRay(view, at[0], at[1]);
    const primary = frames[0];
    if (!ray || !primary) return null;
    const local = localFrame(primary);
    const space: GizmoSpace = mode === 'scale' ? 'local' : s.space;
    const label = frames.length === 1 ? LABEL_OF[mode] : `${LABEL_OF[mode]} ${frames.length} nodes`;
    return {
      kind: 'gizmo',
      mode,
      space,
      view,
      // From what is stored where the edits go: an animation on show can have the node elsewhere.
      items: frames.map((frame) => ({
        nodeId: frame.node.id,
        frame: { ...frame, own: trsOf(frame.node, (n, p) => starts.value(n, p)) },
      })),
      key: `scene-gizmo:${this.docId}:${++gestureSeq}`,
      label,
      angle: 0,
      moved: false,
      start: {
        mode,
        handle,
        origin: local.origin,
        axes: space === 'local' ? local.axes : worldAxes(),
        ...(space === 'local' ? { basis: local.basis } : {}),
        ray,
        screen: at,
        forward: viewBasis(view).forward,
      },
    };
  }

  private dragGizmo(g: Extract<Gesture, { kind: 'gizmo' }>, at: ScreenPoint, snap: boolean): void {
    const ray = screenRay(g.view, at[0], at[1]);
    if (!ray) return;
    const prop = PROP_OF[g.mode];
    let values: unknown[];
    if (g.mode === 'move') {
      const delta = moveDelta(g.start, ray, snap);
      values = g.items.map((i) => applyMove(i.frame.own, i.frame.parentWorld, delta));
    } else if (g.mode === 'rotate') {
      g.angle = unwrapAngle(g.angle, rotateRawAngle(g.start, ray, at));
      const angle = snapAngle(g.angle, snap);
      const h = g.start.handle;
      if (g.space === 'local' && h.kind === 'axis') {
        // Each node turns about its own local axis (they differ when the nodes do).
        values = g.items.map((i) => applyLocalRotate(i.frame.own, h.axis, angle));
      } else {
        const axis = rotateAxis(g.start);
        values = g.items.map((i) => applyRotate(i.frame.own, i.frame.parentWorld, axis, angle));
      }
    } else {
      const f = scaleFactors(g.start, ray, at, snap);
      values = g.items.map((i) => applyScale(i.frame.own, f));
    }
    g.moved = true;
    this.actions.setProps(
      g.items.map((i, k) => ({ nodeId: i.nodeId, prop, value: values[k] })),
      g.label,
      g.key,
    );
  }

  // ---- commands -----------------------------------------------------------------------------

  setGizmo(mode: GizmoMode): void {
    useScene3d.getState().setGizmo(mode);
  }

  toggleSpace(): void {
    const s = useScene3d.getState();
    s.setSpace(s.space === 'world' ? 'local' : 'world');
  }

  /** Esc: deselects the part, leaves View through camera, clears the selection, then unpins. */
  escape(): void {
    const st = useEditor.getState();
    if (this.part()) {
      useScene3d.getState().setPart(this.docId, null);
      return;
    }
    if (useScene3d.getState().viewThrough[this.docId]) {
      this.toggleViewThrough();
      return;
    }
    if (this.selection().length > 0) {
      selectNodes(this.docId, []);
      return;
    }
    if (st.pinned[this.docId]) st.setPinned(this.docId, null);
  }

  deleteSelection(): void {
    const root = this.root();
    if (!root || this.readOnly()) return;
    const ids = this.selection().filter((id) => id !== root.id && findNode(root, id));
    if (ids.length === 0) return;
    this.actions.removeNodes(ids);
    selectNodes(this.docId, []);
  }

  // ---- clipboard and grouping (07 § 7.3 context menu) ----------------------------------------

  /**
   * Copies the selected nodes (top-most only, never the scene root) to the node clipboard, with
   * their parents' world matrices so a paste under another parent keeps them in place.
   */
  copy(): boolean {
    const root = this.root();
    if (!root) return false;
    const nodes: NodeData[] = [];
    const placements: NodePlacement[] = [];
    for (const id of topmost(root, this.selection())) {
      const hit = findNode(root, id);
      if (!hit?.parent) continue;
      nodes.push(hit.node);
      placements.push({
        parentId: hit.parent.id,
        parentWorld: [...(nodeFrame(root, id)?.parentWorld ?? new Matrix4()).elements],
      });
    }
    if (nodes.length === 0) return false;
    setNodeClipboard({ nodes, dimension: '3d', docId: this.docId, placements });
    return true;
  }

  cut(): void {
    if (this.readOnly()) return;
    if (this.copy()) this.deleteSelection();
  }

  /**
   * Pastes the node clipboard's 3D nodes: under their own parent when they were copied from one
   * parent of this scene and it still exists, else under the scene root, keeping their place in
   * the world (literal transforms). Copies keep the originals' transforms, so they sit on them
   * until moved: a scene has no paste offset (`inPlace` is accepted for the 2D signature). 2D
   * nodes are refused with a toast.
   */
  paste(_inPlace = false): void {
    const root = this.root();
    if (!root || this.readOnly()) return;
    const clip = pasteableNodes('3d');
    if (!clip) return;
    if (!clip.ok) {
      useEditor.getState().toast(clip.message, 'error');
      return;
    }
    const { entry } = clip;
    const parents = new Set((entry.placements ?? []).map((p) => p.parentId));
    const own = entry.docId === this.docId && parents.size === 1 ? [...parents][0]! : null;
    const target = (own !== null ? findNode(root, own)?.node : null) ?? root;
    const to = nodeFrame(root, target.id)?.world ?? new Matrix4();
    const nodes = entry.nodes.map((n, i) => {
      const p = entry.placements?.[i];
      return p && p.parentId !== target.id
        ? reparentNode(n, new Matrix4().fromArray([...p.parentWorld]), to)
        : n;
    });
    const ids = this.actions.pasteNodes(target.id, nodes);
    if (ids.length > 0) selectNodes(this.docId, ids);
  }

  /** Ctrl+G: wraps the selected siblings in a new `group3d` (no transform: nothing moves). */
  group(): void {
    const root = this.root();
    if (!root || this.readOnly()) return;
    const ids = topmost(root, this.selection()).filter(
      (id) => id !== root.id && findNode(root, id)?.node.editor?.locked !== true,
    );
    if (ids.length === 0) return;
    const parentId = findNode(root, ids[0]!)?.parent?.id;
    if (!parentId || ids.some((id) => findNode(root, id)?.parent?.id !== parentId)) {
      useEditor.getState().toast('Only nodes with the same parent can be grouped.');
      return;
    }
    selectNodes(this.docId, [this.actions.groupNodes(ids, { name: freeName(root, 'group') })]);
  }

  /** Ctrl+Shift+G: dissolves the selected groups; their children keep their place in the world. */
  ungroup(): void {
    const root = this.root();
    if (!root || this.readOnly()) return;
    const groups = this.selection().filter((id) => {
      const n = findNode(root, id)?.node;
      return n?.type === 'group3d' && id !== root.id && n.editor?.locked !== true;
    });
    if (groups.length === 0) return;
    const freed = groups.flatMap((g) => (findNode(root, g)?.node.children ?? []).map((c) => c.id));
    this.actions.ungroupNodes(groups);
    const after = this.root();
    selectNodes(
      this.docId,
      freed.filter((id) => !groups.includes(id) && findNode(after, id)),
    );
  }

  /** The selected camera when it is the only selected node. */
  selectedCamera(): string | null {
    const sel = this.selection();
    if (sel.length !== 1) return null;
    return findNode(this.root(), sel[0]!)?.node.type === 'camera' ? sel[0]! : null;
  }

  viewThroughSelected(): void {
    const id = this.selectedCamera();
    if (id) this.viewThrough(id);
  }

  duplicateSelection(): void {
    const root = this.root();
    if (!root || this.readOnly()) return;
    const ids = this.selection().filter((id) => id !== root.id);
    if (ids.length === 0) return;
    const copies = this.actions.duplicateNodes(ids);
    if (copies.length > 0) selectNodes(this.docId, copies);
  }

  selectAll(): void {
    const root = this.root();
    if (root)
      selectNodes(
        this.docId,
        (root.children ?? []).map((c) => c.id),
      );
  }

  /** Where Add puts new nodes: the selected group, else the scene root. */
  private addParent(): NodeData | null {
    const root = this.root();
    const sel = this.selection();
    const one = sel.length === 1 ? findNode(root, sel[0]!)?.node : null;
    return one && (one.type === 'group3d' || one.type === 'scene') ? one : root;
  }

  addNode(kind: NewNodeKind, asset?: string): void {
    const root = this.root();
    const parent = this.addParent();
    if (!root || !parent || this.readOnly()) return;
    const id = this.actions.newNodeId();
    const opts: { asset?: string; view?: EditorCamera3D } = { view: this.effectiveCamera() };
    if (asset !== undefined) opts.asset = asset;
    this.actions.insertNode(parent.id, newNode3d(kind, id, freeName(root, baseName(kind)), opts));
    selectNodes(this.docId, [id]);
  }
}
