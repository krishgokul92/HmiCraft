import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CanvasActions } from '../canvas/controller';
import type { NodeData } from '../project/nodes';
import { Quaternion } from 'three';

import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { clearNodeClipboard, nodeClipboard, setNodeClipboard } from '../state/node-clipboard';
import { project, type GizmoHandle } from './gizmo-math';
import { DEFAULT_CAMERA, viewFromCamera } from './orbit';
import type { Bounds3D, Vec3 } from './player3d';
import {
  SceneController,
  type SceneEngineLike,
  type ScenePointer,
  type SceneTransient,
} from './scene-controller';
import { useScene3d } from './scene-store';
import { eulerOf } from './transform3d';

const DOC = 's3d_car';
const SIZE = { width: 800, height: 600 };
const VIEW = viewFromCamera(
  { position: [0, 0, 10], target: [0, 0, 0], fov: 45 },
  { x: 0, y: 0, ...SIZE },
);

let root: NodeData;
let readOnly = false;

function makeRoot(): NodeData {
  return {
    id: 'n_scene',
    type: 'scene',
    name: 'scene',
    children: [
      {
        id: 'n_rig',
        type: 'group3d',
        name: 'rig',
        props: {},
        children: [
          { id: 'n_car', type: 'model', name: 'car', props: { asset: 'ast_car' } },
          { id: 'n_wheel', type: 'model', name: 'wheel', props: { position: [0, 0, 1] } },
        ],
      },
      {
        id: 'n_cam',
        type: 'camera',
        name: 'main',
        props: { position: [0, 1, 6], target: [0, 1, 0], fov: 40 },
      },
      { id: 'n_box', type: 'model', name: 'box', props: { position: [3, 0, 0] } },
      { id: 'n_lock', type: 'model', name: 'locked', editor: { locked: true } },
    ],
  };
}

function setup(selection: string[] = []) {
  root = makeRoot();
  readOnly = false;
  const docs = [
    { id: DOC, kind: 'scene3d', path: 'scenes/car.scene3d.json', data: { name: 'Car', root } },
    {
      id: 'scr_vehicle',
      kind: 'screen',
      path: 'screens/vehicle.screen.json',
      data: {
        name: 'Vehicle',
        root: {
          id: 'n_root',
          type: 'group',
          name: 'root',
          children: [
            {
              id: 'n_vp',
              type: 'viewport3d',
              name: 'view',
              scene: DOC,
              props: { width: 1000, height: 500 },
            },
          ],
        },
      },
    },
  ];
  const session = {
    store: {
      get readOnly() {
        return readOnly;
      },
      getDoc: (id: string) => docs.find((d) => d.id === id),
      listDocs: (kind?: string) => (kind ? docs.filter((d) => d.kind === kind) : docs),
    },
  } as unknown as ProjectSession;
  const toast = vi.fn();
  useEditor.setState({
    session,
    activeDocId: DOC,
    docViews: { [DOC]: { view: null, selection, scope: null } },
    pinned: {},
    toast,
  });
  useScene3d.getState().reset();
  const engine: SceneEngineLike & {
    pick: ReturnType<typeof vi.fn>;
    bounds: ReturnType<typeof vi.fn>;
  } = {
    pick: vi.fn(() => []),
    bounds: vi.fn((): Bounds3D | null => null),
    view: () => VIEW,
    displayed: () => undefined,
  };
  let seq = 0;
  const actions = {
    setProps: vi.fn((...args: unknown[]) => {
      for (const e of args[0] as { nodeId: string; prop: string; value: unknown }[]) {
        const find = (n: NodeData): NodeData | null =>
          n.id === e.nodeId ? n : ((n.children ?? []).map(find).find((x) => x) ?? null);
        const node = find(root);
        if (node) node.props = { ...node.props, [e.prop]: e.value };
      }
    }),
    breakCoalescing: vi.fn(),
    removeNodes: vi.fn(),
    duplicateNodes: vi.fn(() => ['n_copy']),
    insertNode: vi.fn(),
    pasteNodes: vi.fn((_parent: string, nodes: NodeData[]) => nodes.map((_n, i) => `n_paste${i}`)),
    groupNodes: vi.fn(() => 'n_group'),
    ungroupNodes: vi.fn(),
    newNodeId: vi.fn(() => `n_new${++seq}`),
  };
  const transient: SceneTransient[] = [];
  const c = new SceneController(
    DOC,
    engine,
    actions as unknown as CanvasActions,
    () => SIZE,
    (t) => transient.push(t),
  );
  return { c, engine, actions, toast, transient };
}

const ptr = (
  x: number,
  y: number,
  o: Partial<Omit<ScenePointer, 'x' | 'y'>> = {},
): ScenePointer => ({
  x,
  y,
  button: 0,
  shift: false,
  alt: false,
  ctrl: false,
  handle: null,
  ...o,
});
const at = (p: Vec3) => {
  const s = project(VIEW, p)!;
  return [s.x, s.y] as const;
};
const selection = () => useEditor.getState().docViews[DOC]?.selection ?? [];
const camera = () => useScene3d.getState().camera[DOC] ?? DEFAULT_CAMERA;
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function click(c: SceneController, x: number, y: number, o: Partial<ScenePointer> = {}) {
  c.pointerDown(ptr(x, y, o));
  c.pointerUp(ptr(x, y, o));
}

function drag(
  c: SceneController,
  from: readonly [number, number],
  to: readonly [number, number],
  o: Partial<ScenePointer> = {},
  steps = 2,
) {
  c.pointerDown(ptr(from[0], from[1], o));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    c.pointerMove(
      ptr(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, { ...o, handle: null }),
    );
  }
  c.pointerUp(ptr(to[0], to[1], { ...o, handle: null }));
}

beforeEach(() => {
  vi.useRealTimers();
});

afterEach(() => {
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, pinned: {} });
  useScene3d.getState().reset();
  clearNodeClipboard();
});

const node = (id: string): NodeData => {
  const find = (n: NodeData): NodeData | null =>
    n.id === id ? n : ((n.children ?? []).map(find).find((x) => x) ?? null);
  return find(root)!;
};

describe('07.14 selection in the scene view', () => {
  it('selects the nearest picked node; Shift adds and removes; empty space clears', () => {
    const { c, engine } = setup();
    engine.pick.mockReturnValue([
      { nodeId: 'n_car', part: 'DoorFL' },
      { nodeId: 'n_box', part: null },
    ]);
    click(c, 100, 100);
    expect(selection()).toEqual(['n_car']);
    engine.pick.mockReturnValue([{ nodeId: 'n_box', part: null }]);
    click(c, 100, 100, { shift: true });
    expect(selection()).toEqual(['n_car', 'n_box']);
    click(c, 100, 100, { shift: true });
    expect(selection()).toEqual(['n_car']);
    engine.pick.mockReturnValue([]);
    click(c, 5, 5);
    expect(selection()).toEqual([]);
  });

  it('selects a glTF part with Ctrl+click (for part overrides)', () => {
    const { c, engine } = setup();
    engine.pick.mockReturnValue([{ nodeId: 'n_car', part: 'DoorFL' }]);
    click(c, 100, 100, { ctrl: true });
    expect(selection()).toEqual(['n_car']);
    expect(c.part()).toEqual({ nodeId: 'n_car', name: 'DoorFL' });
    // A plain click on the model selects the model again.
    click(c, 100, 100);
    expect(c.part()).toBeNull();
  });

  it('skips locked nodes, and a drag is a marquee, not a click', () => {
    const { c, engine } = setup();
    engine.pick.mockReturnValue([
      { nodeId: 'n_lock', part: null },
      { nodeId: 'n_box', part: null },
    ]);
    click(c, 100, 100);
    expect(selection()).toEqual(['n_box']);
    useEditor.getState().setSelection(DOC, []);
    // Over empty screen space: nothing selected, and the click did not pick.
    drag(c, [100, 100], [160, 100]);
    expect(selection()).toEqual([]);
  });

  it('selects the nodes a marquee covers, from projected bounds or positions', () => {
    const { c, engine, transient } = setup(['n_cam']);
    engine.bounds.mockImplementation((id: string) =>
      id === 'n_box'
        ? { min: [2.5, -0.5, -0.5], max: [3.5, 0.5, 0.5] }
        : id === 'n_lock'
          ? { min: [-1, -1, -1], max: [1, 1, 1] }
          : null,
    );
    // Around the box (x 2.5…3.5) and the rig's origin, but not the camera at z = 6.
    const a = at([-0.3, 1, 0]);
    const b = at([2.7, -1, 0]);
    drag(c, a, b);
    // The rig has no bounds: its position counts. The locked node is skipped.
    expect(selection()).toEqual(['n_rig', 'n_box']);
    expect(transient.at(-1)).toEqual({ marquee: null });
    const shown = transient.filter((t) => t.marquee !== null).at(-1)!.marquee!;
    expect(shown.x).toBeCloseTo(a[0]);
    expect(shown.width).toBeCloseTo(b[0] - a[0]);
    expect(engine.pick).not.toHaveBeenCalled();
  });

  it('toggles marquee hits in the selection with Shift', () => {
    const { c, engine } = setup(['n_box', 'n_cam']);
    engine.bounds.mockImplementation((id: string) =>
      id === 'n_box' ? { min: [2.5, -0.5, -0.5], max: [3.5, 0.5, 0.5] } : null,
    );
    drag(c, at([2, 1, 0]), at([4, -1, 0]), { shift: true });
    expect(selection()).toEqual(['n_cam']);
    drag(c, at([2, 1, 0]), at([4, -1, 0]), { shift: true });
    expect(selection()).toEqual(['n_cam', 'n_box']);
  });

  it('selects the node under a right-click unless it is already selected', () => {
    const { c, engine } = setup(['n_box', 'n_cam']);
    engine.pick.mockReturnValue([{ nodeId: 'n_box', part: null }]);
    c.selectAt(10, 10);
    expect(selection()).toEqual(['n_box', 'n_cam']);
    engine.pick.mockReturnValue([{ nodeId: 'n_car', part: 'DoorFL' }]);
    c.selectAt(10, 10);
    expect(selection()).toEqual(['n_car']);
    engine.pick.mockReturnValue([]);
    c.selectAt(10, 10);
    expect(selection()).toEqual(['n_car']);
  });
});

describe('07.14 navigation', () => {
  it('orbits with the middle mouse or Alt+left, keeping the distance to the target', () => {
    const { c } = setup();
    const before = camera();
    drag(c, [400, 300], [450, 300], { button: 1 });
    const after = camera();
    expect(after.position).not.toEqual(before.position);
    expect(dist(after.position, after.target)).toBeCloseTo(dist(before.position, before.target));
    drag(c, [400, 300], [400, 260], { alt: true });
    expect(camera().position[1]).not.toBeCloseTo(after.position[1]);
  });

  it('pans with Shift+middle and dollies with the wheel', () => {
    const { c } = setup();
    const before = camera();
    drag(c, [400, 300], [500, 300], { button: 1, shift: true });
    const panned = camera();
    expect(panned.target).not.toEqual(before.target);
    expect(dist(panned.position, panned.target)).toBeCloseTo(dist(before.position, before.target));
    c.wheel(-200);
    expect(dist(camera().position, camera().target)).toBeLessThan(
      dist(panned.position, panned.target),
    );
  });

  it('frames the selection (F), else the whole scene', () => {
    const { c, engine } = setup(['n_box']);
    engine.bounds.mockImplementation((id: string) =>
      id === 'n_box'
        ? { min: [2, -1, -1], max: [4, 1, 1] }
        : id === 'n_scene'
          ? { min: [-5, 0, -5], max: [5, 2, 5] }
          : null,
    );
    c.frameSelection();
    expect(camera().target).toEqual([3, 0, 0]);
    useEditor.getState().setSelection(DOC, []);
    c.frameSelection();
    expect(camera().target).toEqual([0, 1, 0]);
  });

  it('frames nodes without geometry as a 1 m box at their position', () => {
    const { c } = setup(['n_cam']);
    c.frameSelection();
    expect(camera().target).toEqual([0, 1, 6]);
    expect(dist(camera().position, camera().target)).toBeLessThan(5);
  });

  it('frames loaded models once when the scene opens', () => {
    const { c, engine } = setup();
    expect(c.frameModels()).toBe(false);
    engine.bounds.mockImplementation((id: string) =>
      id === 'n_car' ? { min: [-1, 0, -2], max: [1, 1.5, 2] } : null,
    );
    expect(c.frameModels()).toBe(true);
    expect(camera().target).toEqual([0, 0.75, 0]);
  });

  it('snaps the view to an axis', () => {
    const { c } = setup();
    c.alignView('x');
    const cam = camera();
    expect(cam.position[0] - cam.target[0]).toBeCloseTo(dist(cam.position, cam.target));
  });
});

describe('07.14 view through camera (Ctrl+Alt+C)', () => {
  it('views through the selected camera inside a frame of the viewport aspect', () => {
    const { c } = setup(['n_cam']);
    c.toggleViewThrough();
    expect(useScene3d.getState().viewThrough[DOC]).toBe('n_cam');
    const frame = c.frame()!;
    expect(frame.width / frame.height).toBeCloseTo(2);
    const cam = c.effectiveCamera();
    expect(cam.position).toEqual([0, 1, 6]);
    expect(cam.target).toEqual([0, 1, 0]);
    // The frame is shorter than the tab, so the field of view widens to fit it.
    expect(cam.fov).toBeGreaterThan(40);
    expect(c.aspects()).toEqual([{ label: 'Vehicle › view', aspect: 2 }]);
  });

  it('leaves without a jump, and orbiting leaves too', () => {
    const { c } = setup();
    c.toggleViewThrough();
    expect(useScene3d.getState().viewThrough[DOC]).toBe('n_cam');
    c.toggleViewThrough();
    expect(useScene3d.getState().viewThrough[DOC]).toBeNull();
    expect(camera().position).toEqual([0, 1, 6]);
    c.viewThrough('n_cam');
    drag(c, [400, 300], [420, 300], { button: 1 });
    expect(useScene3d.getState().viewThrough[DOC]).toBeNull();
    expect(dist(camera().position, [0, 1, 0])).toBeCloseTo(6);
  });

  it('views through an orthographic camera with its height over the aspect frame', () => {
    const { c } = setup(['n_cam']);
    Object.assign(node('n_cam').props!, { projection: 'orthographic', orthoHeight: 4 });
    c.viewThroughSelected();
    expect(useScene3d.getState().viewThrough[DOC]).toBe('n_cam');
    const frame = c.frame()!;
    const cam = c.effectiveCamera();
    // The frame shows exactly 4 m; the whole tab shows proportionally more.
    expect(cam.orthoHeight).toBeCloseTo((4 * SIZE.height) / frame.height, 6);
    // The fallback view is orthographic too: parallel rays.
    const view = viewFromCamera(cam, { x: 0, y: 0, ...SIZE });
    expect(view.projection[15]).toBe(1);
    // A perspective camera has no orthoHeight.
    node('n_cam').props!.projection = 'perspective';
    expect(c.effectiveCamera().orthoHeight).toBeUndefined();
  });

  it('explains when the scene has no camera', () => {
    const { c, toast } = setup();
    root.children = root.children!.filter((n) => n.type !== 'camera');
    c.toggleViewThrough();
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/no camera/));
    expect(useScene3d.getState().viewThrough[DOC] ?? null).toBeNull();
  });
});

describe('07.14 gizmos', () => {
  const axisX: GizmoHandle = { kind: 'axis', axis: 'x' };

  it('moves along an axis (W) as one undo entry per drag', () => {
    const { c, actions } = setup(['n_box']);
    root.children!.find((n) => n.id === 'n_box')!.props = { position: [0, 0, 0] };
    drag(c, at([0.5, 0, 0]), at([1.5, 0, 0]), { handle: axisX }, 3);
    expect(actions.setProps).toHaveBeenCalledTimes(3);
    const keys = new Set(actions.setProps.mock.calls.map((call) => call[2]));
    expect(keys.size).toBe(1);
    expect(actions.setProps.mock.calls[0]![1]).toBe('Move');
    const last = actions.setProps.mock.calls.at(-1)![0] as { prop: string; value: number[] }[];
    expect(last[0]!.prop).toBe('position');
    last[0]!.value.forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0][i]!, 4));
    expect(actions.breakCoalescing).toHaveBeenCalledTimes(1);
    // The next drag is a new entry.
    drag(c, at([1, 0, 0]), at([2, 0, 0]), { handle: axisX });
    expect(new Set(actions.setProps.mock.calls.map((call) => call[2])).size).toBe(2);
  });

  it('goes on from the design while an animation on show has the node elsewhere', () => {
    const { c, engine, actions } = setup(['n_box']);
    node('n_box').props = { position: [0, 0, 0] };
    engine.displayed = (id, prop) =>
      id === 'n_box' && prop === 'position' ? [2, 0, 0] : undefined;
    // The arrows are where the canvas shows the node.
    expect(c.gizmoFrame()!.position.x).toBeCloseTo(2, 6);
    drag(c, at([2.5, 0, 0]), at([3.5, 0, 0]), { handle: axisX });
    const last = actions.setProps.mock.calls.at(-1)![0] as { value: number[] }[];
    last[0]!.value.forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0][i]!, 4));
  });

  it('snaps with Ctrl (0.1 m)', () => {
    const { c, actions } = setup(['n_box']);
    root.children!.find((n) => n.id === 'n_box')!.props = { position: [0, 0, 0] };
    drag(c, at([0, 0, 0]), at([1.234, 0, 0]), { handle: axisX, ctrl: true });
    const last = actions.setProps.mock.calls.at(-1)![0] as { value: number[] }[];
    expect(last[0]!.value).toEqual([1.2, 0, 0]);
  });

  it('rotates (E) the selected nodes, each about its own origin', () => {
    const { c, actions } = setup(['n_box', 'n_car']);
    root.children!.find((n) => n.id === 'n_box')!.props = { position: [0, 0, 0] };
    c.setGizmo('rotate');
    drag(c, at([1, 0, 0]), at([0, 1, 0]), { handle: { kind: 'axis', axis: 'z' } }, 4);
    const rot = actions.setProps.mock.calls.at(-1)!;
    expect(rot[1]).toBe('Rotate 2 nodes');
    const edits = rot[0] as { nodeId: string; prop: string; value: number[] }[];
    expect(edits.map((e) => e.nodeId)).toEqual(['n_box', 'n_car']);
    expect(edits[0]!.prop).toBe('rotation');
    expect(edits[0]!.value[2]).toBeCloseTo(90, 3);
    expect(edits[1]!.value[2]).toBeCloseTo(90, 3);
  });

  it('rotates several nodes in local space each about its own local axis', () => {
    const { c, actions } = setup(['n_box', 'n_cam']);
    node('n_box').props = { position: [0, 0, 0] };
    node('n_cam').props = { position: [0, 0, 0], rotation: [0, 90, 0] };
    c.setGizmo('rotate');
    c.toggleSpace();
    // The box is unrotated: its local Z ring is the world Z ring.
    drag(c, at([1, 0, 0]), at([0, 1, 0]), { handle: { kind: 'axis', axis: 'z' } }, 4);
    const edits = actions.setProps.mock.calls.at(-1)![0] as { nodeId: string; value: Vec3 }[];
    edits[0]!.value.forEach((v, i) => expect(v).toBeCloseTo([0, 0, 90][i]!, 3));
    // The camera turned about its own Z (world X), not the box's.
    const got = new Quaternion().setFromEuler(eulerOf(edits[1]!.value));
    const want = new Quaternion()
      .setFromEuler(eulerOf([0, 90, 0]))
      .multiply(new Quaternion().setFromEuler(eulerOf([0, 0, 90])));
    expect(Math.abs(got.dot(want))).toBeCloseTo(1, 5);
    // In world space both turn about world Z.
    c.toggleSpace();
    const before = node('n_cam').props!.rotation as Vec3;
    drag(c, at([1, 0, 0]), at([0, 1, 0]), { handle: { kind: 'axis', axis: 'z' } }, 4);
    const world = actions.setProps.mock.calls.at(-1)![0] as { nodeId: string; value: Vec3 }[];
    const camWorld = new Quaternion().setFromEuler(eulerOf(world[1]!.value));
    const turned = new Quaternion()
      .setFromEuler(eulerOf([0, 0, 90]))
      .multiply(new Quaternion().setFromEuler(eulerOf(before)));
    expect(Math.abs(camWorld.dot(turned))).toBeCloseTo(1, 5);
  });

  it('scales (R) along the node axes', () => {
    const { c, actions } = setup(['n_box']);
    root.children!.find((n) => n.id === 'n_box')!.props = { position: [0, 0, 0] };
    c.setGizmo('scale');
    drag(c, at([1, 0, 0]), at([2, 0, 0]), { handle: axisX });
    const sc = actions.setProps.mock.calls.at(-1)!;
    expect(sc[1]).toBe('Scale');
    const value = (sc[0] as { prop: string; value: number[] }[])[0]!;
    expect(value.prop).toBe('scale');
    expect(value.value[0]).toBeCloseTo(2, 4);
    expect(value.value[1]).toBe(1);
  });

  it('transforms a group, not its selected descendants, and ignores the scene root', () => {
    const { c } = setup(['n_car', 'n_rig', 'n_scene']);
    expect(c.gizmoTargets()).toEqual(['n_rig']);
    expect(c.gizmoFrame()).not.toBeNull();
  });

  it('refuses to drag bound values and does nothing when read-only', () => {
    const { c, actions, toast } = setup(['n_box']);
    root.children!.find((n) => n.id === 'n_box')!.props = { position: { $bind: 'param.p' } };
    drag(c, at([0, 0, 0]), at([1, 0, 0]), { handle: axisX });
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/box\.position is not a literal/));
    expect(actions.setProps).not.toHaveBeenCalled();
    root.children!.find((n) => n.id === 'n_box')!.props = { position: [0, 0, 0] };
    readOnly = true;
    drag(c, at([0, 0, 0]), at([1, 0, 0]), { handle: axisX });
    expect(actions.setProps).not.toHaveBeenCalled();
  });

  it('has no gizmo while a part is selected', () => {
    const { c } = setup();
    useScene3d.getState().setPart(DOC, { nodeId: 'n_car', name: 'DoorFL' });
    useEditor.getState().setSelection(DOC, ['n_car']);
    expect(c.gizmoTargets()).toEqual([]);
  });

  it('toggles the gizmo space (Q)', () => {
    const { c } = setup();
    c.toggleSpace();
    expect(useScene3d.getState().space).toBe('local');
    c.toggleSpace();
    expect(useScene3d.getState().space).toBe('world');
  });
});

describe('07.14 commands', () => {
  it('Esc deselects the part, leaves the camera view, clears the selection, then unpins', () => {
    const { c } = setup(['n_car']);
    useScene3d.getState().setPart(DOC, { nodeId: 'n_car', name: 'DoorFL' });
    useScene3d.getState().setViewThrough(DOC, 'n_cam');
    useEditor.getState().setPinned(DOC, { group: 'g', state: 's' });
    c.escape();
    expect(c.part()).toBeNull();
    expect(selection()).toEqual(['n_car']);
    c.escape();
    expect(useScene3d.getState().viewThrough[DOC]).toBeNull();
    c.escape();
    expect(selection()).toEqual([]);
    c.escape();
    expect(useEditor.getState().pinned[DOC]).toBeUndefined();
  });

  it('deletes, duplicates and selects all (never the scene root)', () => {
    const { c, actions } = setup(['n_scene', 'n_box']);
    c.deleteSelection();
    expect(actions.removeNodes).toHaveBeenCalledWith(['n_box']);
    expect(selection()).toEqual([]);
    useEditor.getState().setSelection(DOC, ['n_box']);
    c.duplicateSelection();
    expect(actions.duplicateNodes).toHaveBeenCalledWith(['n_box']);
    expect(selection()).toEqual(['n_copy']);
    c.selectAll();
    expect(selection()).toEqual(['n_rig', 'n_cam', 'n_box', 'n_lock']);
  });

  it('copies and pastes 3D nodes under their own parent, as one paste', () => {
    const { c, actions } = setup(['n_car', 'n_wheel', 'n_rig']);
    c.copy();
    const clip = nodeClipboard()!;
    expect(clip.dimension).toBe('3d');
    // Top-most only: the rig carries its children.
    expect(clip.nodes.map((n) => n.id)).toEqual(['n_rig']);
    useEditor.getState().setSelection(DOC, ['n_car', 'n_wheel']);
    c.copy();
    c.paste(false);
    expect(actions.pasteNodes).toHaveBeenCalledTimes(1);
    const [parent, nodes] = actions.pasteNodes.mock.calls[0]! as [string, NodeData[]];
    expect(parent).toBe('n_rig');
    expect(nodes.map((n) => n.props)).toEqual([{ asset: 'ast_car' }, { position: [0, 0, 1] }]);
    expect(selection()).toEqual(['n_paste0', 'n_paste1']);
  });

  it('pastes under the scene root elsewhere, keeping the nodes in place', () => {
    const { c, actions } = setup(['n_wheel']);
    node('n_rig').props = { position: [5, 0, 0], rotation: [0, 90, 0] };
    c.copy();
    // From another scene: no shared parent.
    setNodeClipboard({ ...nodeClipboard()!, docId: 's3d_other' });
    c.paste(true);
    const [parent, nodes] = actions.pasteNodes.mock.calls[0]! as [string, NodeData[]];
    expect(parent).toBe('n_scene');
    const p = nodes[0]!.props!;
    // Local (0,0,1) under a 90° yaw at x = 5 is world (6, 0, 0).
    (p.position as number[]).forEach((v, i) => expect(v).toBeCloseTo([6, 0, 0][i]!, 6));
    (p.rotation as number[]).forEach((v, i) => expect(v).toBeCloseTo([0, 90, 0][i]!, 6));
  });

  it('refuses to paste 2D nodes into a scene, and cuts', () => {
    const { c, actions, toast } = setup(['n_box']);
    setNodeClipboard({
      nodes: [{ id: 'n_r', type: 'rect', name: 'r' }],
      dimension: '2d',
      docId: 'scr_vehicle',
    });
    c.paste(false);
    expect(actions.pasteNodes).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/2D nodes/), 'error');
    c.cut();
    expect(nodeClipboard()!.nodes.map((n) => n.id)).toEqual(['n_box']);
    expect(actions.removeNodes).toHaveBeenCalledWith(['n_box']);
    readOnly = true;
    c.paste(false);
    expect(actions.pasteNodes).not.toHaveBeenCalled();
  });

  it('groups siblings into a group3d and ungroups it again', () => {
    const { c, actions, toast } = setup(['n_box', 'n_cam']);
    c.group();
    expect(actions.groupNodes).toHaveBeenCalledWith(['n_box', 'n_cam'], { name: 'group' });
    expect(selection()).toEqual(['n_group']);
    // Not siblings: refused.
    useEditor.getState().setSelection(DOC, ['n_box', 'n_car']);
    c.group();
    expect(actions.groupNodes).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.stringMatching(/same parent/));
    useEditor.getState().setSelection(DOC, ['n_rig', 'n_box']);
    c.ungroup();
    expect(actions.ungroupNodes).toHaveBeenCalledWith(['n_rig']);
    expect(selection()).toEqual(['n_car', 'n_wheel']);
  });

  it('knows the selected camera for the context menu', () => {
    const { c } = setup(['n_cam']);
    expect(c.selectedCamera()).toBe('n_cam');
    useEditor.getState().setSelection(DOC, ['n_cam', 'n_box']);
    expect(c.selectedCamera()).toBeNull();
    c.viewThroughSelected();
    expect(useScene3d.getState().viewThrough[DOC] ?? null).toBeNull();
  });

  it('adds nodes to the selected group or the scene root and selects them', () => {
    const { c, actions } = setup(['n_rig']);
    c.addNode('model', 'ast_car');
    expect(actions.insertNode).toHaveBeenCalledWith('n_rig', {
      id: 'n_new1',
      type: 'model',
      name: 'model',
      props: { asset: 'ast_car' },
    });
    expect(selection()).toEqual(['n_new1']);
    c.addNode('camera');
    const [parent, node] = actions.insertNode.mock.calls.at(-1)! as [string, NodeData];
    expect(parent).toBe('n_scene');
    expect(node.type).toBe('camera');
    expect(node.props?.position).toEqual([...DEFAULT_CAMERA.position]);
    readOnly = true;
    c.addNode('group3d');
    expect(actions.insertNode).toHaveBeenCalledTimes(2);
  });
});
