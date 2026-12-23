/**
 * Canvas gestures (07 § 7.3) through the canvas controller, on a fake engine that lays out an
 * absolute tree: click selection in the current scope, Shift toggling, moving (one coalesced
 * undo step), snapping to siblings, marquee (with Shift adding), resizing by the handles (Shift
 * keeps the aspect, Alt from the center, snapping, zoomed), rotating (Shift: 15° steps), zoom
 * (Ctrl+wheel about the pointer, steps, fit, 100 %, limits) and pan (wheel, middle button,
 * Space+drag), ruler guides (create, move, delete by dropping on a ruler), the draw tools (rect,
 * ellipse, arc, text, image, group frame) and image drops (07 § 7.11).
 */
import { describe, expect, it, vi } from 'vitest';

import type { NodeData } from '../project/nodes';
import { findNode } from '../project/nodes';
import type { Tool } from '../state/editor-store';
import { editStarts } from '../state/recording';
import {
  CanvasController,
  type CanvasContext,
  type PointerTarget,
  type Transient,
} from './controller';
import type { CanvasEngine } from './engine';
import type { Mat } from './geometry';
import { MAX_SCALE, MIN_SCALE, screenToDesign, type ViewState } from './viewport';

type Rect = { x: number; y: number; width: number; height: number };

/** World rects of an absolute-layout tree (no rotation or scale). */
function layout(root: NodeData): Map<string, Rect> {
  const out = new Map<string, Rect>();
  const visit = (n: NodeData, ox: number, oy: number) => {
    const p = n.props ?? {};
    const r = {
      x: ox + (typeof p.x === 'number' ? p.x : 0),
      y: oy + (typeof p.y === 'number' ? p.y : 0),
      width: typeof p.width === 'number' ? p.width : 100,
      height: typeof p.height === 'number' ? p.height : 100,
    };
    out.set(n.id, r);
    for (const c of n.children ?? []) visit(c, r.x, r.y);
  };
  visit(root, 0, 0);
  return out;
}

function fakeEngine(doc: () => NodeData): CanvasEngine {
  const rect = (id: string) => layout(doc()).get(id) ?? null;
  const paintOrder = (): string[] => {
    const ids: string[] = [];
    const visit = (n: NodeData) => {
      ids.push(n.id);
      for (const c of n.children ?? []) visit(c);
    };
    visit(doc());
    return ids;
  };
  return {
    pick: (x: number, y: number) =>
      paintOrder()
        .reverse()
        .filter((id) => {
          const r = rect(id)!;
          return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
        }),
    worldQuad: (id: string) => {
      const r = rect(id);
      return r
        ? [
            [r.x, r.y],
            [r.x + r.width, r.y],
            [r.x + r.width, r.y + r.height],
            [r.x, r.y + r.height],
          ]
        : null;
    },
    worldMatrix: (id: string): Mat | null => {
      const r = rect(id);
      return r ? [1, 0, 0, 1, r.x, r.y] : null;
    },
    layoutBox: (id: string) => {
      const n = findNode(doc(), id)?.node;
      const r = rect(id);
      if (!n || !r) return null;
      return {
        x: typeof n.props?.x === 'number' ? n.props.x : 0,
        y: typeof n.props?.y === 'number' ? n.props.y : 0,
        width: r.width,
        height: r.height,
      };
    },
    displayed: () => undefined,
    guideOf: () => null,
    frameRect: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    viewportSize: () => ({ width: 800, height: 600 }),
  } as unknown as CanvasEngine;
}

const tree = (): NodeData => ({
  id: 'n_root',
  type: 'group',
  name: 'root',
  props: { width: 800, height: 600 },
  children: [
    { id: 'n_a', type: 'rect', name: 'a', props: { x: 10, y: 10, width: 100, height: 50 } },
    { id: 'n_b', type: 'rect', name: 'b', props: { x: 200, y: 10, width: 100, height: 50 } },
    {
      id: 'n_g',
      type: 'group',
      name: 'g',
      props: { x: 400, y: 300, width: 200, height: 200 },
      children: [
        { id: 'n_c', type: 'ellipse', name: 'c', props: { x: 20, y: 20, width: 40, height: 40 } },
      ],
    },
  ],
});

function harness(opts: { doc?: NodeData; tool?: Tool; snapping?: boolean; view?: ViewState } = {}) {
  let doc = opts.doc ?? tree();
  let view: ViewState = opts.view ?? { scale: 1, x: 0, y: 0 };
  let tool: Tool = opts.tool ?? 'select';
  let selection: readonly string[] = [];
  let scope: string | null = null;
  let guides = { x: [] as number[], y: [] as number[] };
  const transients: Transient[] = [];
  let nextId = 0;
  const actions = {
    setProps: vi.fn(
      (
        edits: readonly { nodeId: string; prop: string; value: unknown }[],
        _label?: string,
        _coalesceKey?: string,
      ) => {
        for (const e of edits) {
          const n = findNode(doc, e.nodeId)?.node;
          if (n) n.props = { ...n.props, [e.prop]: e.value };
        }
      },
    ),
    insertNode: vi.fn((parentId: string, node: NodeData) => {
      const parent = findNode(doc, parentId)?.node;
      if (parent) parent.children = [...(parent.children ?? []), node];
    }),
    setGuides: vi.fn((g: { x: number[]; y: number[] }) => {
      guides = g;
    }),
    breakCoalescing: vi.fn(),
    moveNodes: vi.fn(),
    newNodeId: () => `n_new${++nextId}`,
  };
  const pickImage = vi.fn(async () => 'ast_logo');
  const ctx = {
    engine: fakeEngine(() => doc),
    doc: () => doc,
    designSize: () => null,
    guides: () => guides,
    getView: () => view,
    setView: vi.fn((v: ViewState) => {
      view = v;
    }),
    selection: () => selection,
    setSelection: (ids: readonly string[]) => {
      selection = [...ids];
    },
    scope: () => scope,
    setScope: (id: string | null) => {
      scope = id;
    },
    tool: () => tool,
    setTool: (t: Tool) => {
      tool = t;
    },
    snapping: () => opts.snapping ?? false,
    grid: () => null,
    starts: () => editStarts(undefined, { key: null, state: null }, () => undefined),
    actions,
    onTransient: (t: Transient) => transients.push(t),
    pickImage,
    imageSize: (id: string) => (id === 'ast_logo' ? { width: 64, height: 32 } : null),
    openDoc: vi.fn(),
    editText: vi.fn(),
  } as unknown as CanvasContext;
  return {
    c: new CanvasController(ctx),
    actions,
    transients,
    pickImage,
    doc: () => doc,
    setDoc: (d: NodeData) => {
      doc = d;
    },
    sel: () => selection,
    select: (ids: string[]) => {
      selection = ids;
    },
    setScope: (id: string | null) => {
      scope = id;
    },
    tool: () => tool,
    guides: () => guides,
    node: (id: string) => findNode(doc, id)?.node,
    view: () => view,
  };
}

const at = (
  x: number,
  y: number,
  mods: { shift?: boolean; ctrl?: boolean; alt?: boolean } = {},
  target: PointerTarget = { kind: 'canvas' },
) => ({
  screen: [x, y] as const,
  button: 0,
  shift: mods.shift ?? false,
  alt: mods.alt ?? false,
  ctrl: mods.ctrl ?? false,
  target,
});

/** A press, moves and a release. */
function drag(
  h: ReturnType<typeof harness>,
  points: readonly (readonly [number, number])[],
  mods: { shift?: boolean; ctrl?: boolean } = {},
  target: PointerTarget = { kind: 'canvas' },
  upTarget: PointerTarget = { kind: 'canvas' },
) {
  const [first, ...rest] = points;
  h.c.pointerDown(at(first![0], first![1], mods, target));
  for (const p of rest) h.c.pointerMove(at(p[0], p[1], mods));
  const last = points[points.length - 1]!;
  h.c.pointerUp(at(last[0], last[1], mods, upTarget));
}

describe('07.3 canvas: reaching what lies below', () => {
  it('Alt+click selects what lies below, one at a time, and wraps round', () => {
    const h = harness();
    h.doc().children!.push({
      id: 'n_b2',
      type: 'rect',
      name: 'b2',
      props: { x: 220, y: 20, width: 40, height: 20 },
    });
    const altClick = (x: number, y: number) => {
      h.c.pointerDown(at(x, y, { alt: true }));
      h.c.pointerUp(at(x, y, { alt: true }));
    };
    drag(h, [[230, 30]]);
    expect(h.sel()).toEqual(['n_b2']);
    altClick(230, 30);
    expect(h.sel()).toEqual(['n_b']);
    altClick(230, 30);
    expect(h.sel()).toEqual(['n_b2']);
  });

  it('lists everything drawn under the pointer for the context menu, inside groups too', () => {
    const h = harness();
    expect(h.c.layersAt([430, 330])).toEqual([
      { id: 'n_c', label: 'c (ellipse)', depth: 1 },
      { id: 'n_g', label: 'g (group)', depth: 0 },
    ]);
    h.c.selectLayer('n_c');
    expect(h.sel()).toEqual(['n_c']);
  });
});

describe('07.3 canvas: selection', () => {
  it('a click selects the top-most node in the scope; empty canvas clears', () => {
    const h = harness();
    drag(h, [[50, 30]]);
    expect(h.sel()).toEqual(['n_a']);
    // Inside a group: the group (the child of the root scope), not its child.
    drag(h, [[430, 330]]);
    expect(h.sel()).toEqual(['n_g']);
    drag(h, [[700, 100]]);
    expect(h.sel()).toEqual([]);
  });

  it('Ctrl+click deep-selects; after entering a group, clicks select its children', () => {
    const h = harness();
    drag(h, [[430, 330]], { ctrl: true });
    expect(h.sel()).toEqual(['n_c']);
    h.setScope('n_g');
    drag(h, [[430, 330]]);
    expect(h.sel()).toEqual(['n_c']);
  });

  it('Shift+click adds to and removes from the selection', () => {
    const h = harness();
    drag(h, [[50, 30]]);
    drag(h, [[250, 30]], { shift: true });
    expect(h.sel()).toEqual(['n_a', 'n_b']);
    drag(h, [[50, 30]], { shift: true });
    expect(h.sel()).toEqual(['n_b']);
  });

  it('skips locked nodes', () => {
    const doc = tree();
    doc.children![0]!.editor = { locked: true };
    const h = harness({ doc });
    drag(h, [[50, 30]]);
    expect(h.sel()).toEqual([]);
  });
});

describe('07.3 canvas: move', () => {
  it('dragging a node moves it; the gesture is one coalesced edit', () => {
    const h = harness();
    drag(h, [
      [50, 30],
      [60, 40],
      [80, 70],
    ]);
    expect(h.sel()).toEqual(['n_a']);
    expect(h.node('n_a')!.props).toMatchObject({ x: 40, y: 50 });
    const keys = new Set(h.actions.setProps.mock.calls.map((c) => c[2]));
    expect(keys.size).toBe(1);
    expect(h.actions.setProps.mock.calls[0]![1]).toBe('Move');
    expect(h.actions.breakCoalescing).toHaveBeenCalledTimes(1);
  });

  it('a press without a 3 px move does not move the node', () => {
    const h = harness();
    drag(h, [
      [50, 30],
      [51, 31],
    ]);
    expect(h.actions.setProps).not.toHaveBeenCalled();
    expect(h.sel()).toEqual(['n_a']);
  });

  it('moves every selected node together, in its parent space', () => {
    const h = harness();
    h.select(['n_a', 'n_b']);
    drag(h, [
      [50, 30],
      [70, 50],
    ]);
    expect(h.node('n_a')!.props).toMatchObject({ x: 30, y: 30 });
    expect(h.node('n_b')!.props).toMatchObject({ x: 220, y: 30 });
    expect(h.actions.setProps.mock.calls.at(-1)![1]).toBe('Move 2 nodes');
  });

  it('snaps to a sibling edge and shows the guide; Ctrl turns snapping off', () => {
    const h = harness({ snapping: true });
    // a's right edge (110) moves to 198: within 6 px of b's left edge (200).
    drag(h, [
      [50, 30],
      [138, 30],
    ]);
    expect(h.node('n_a')!.props!.x).toBe(100);
    const guides = h.transients.map((t) => t.snapGuides).filter((g) => g && g.length > 0);
    expect(guides.length).toBeGreaterThan(0);
    const h2 = harness({ snapping: true });
    drag(
      h2,
      [
        [50, 30],
        [138, 30],
      ],
      { ctrl: true },
    );
    expect(h2.node('n_a')!.props!.x).toBe(98);
  });
});

describe('07.3 canvas: marquee', () => {
  it('selects the scope children the box touches; Shift adds to the selection', () => {
    const h = harness();
    drag(h, [
      [5, 5],
      [150, 200],
    ]);
    expect(h.sel()).toEqual(['n_a']);
    expect(h.transients.some((t) => t.marquee && t.marquee.width === 145)).toBe(true);
    expect(h.transients.at(-1)!.marquee).toBeNull();
    drag(
      h,
      [
        [190, 0],
        [450, 350],
      ],
      { shift: true },
    );
    expect(h.sel()).toEqual(['n_a', 'n_b', 'n_g']);
    expect(h.actions.setProps).not.toHaveBeenCalled();
  });

  it('a Shift marquee over a selected node deselects it', () => {
    const h = harness();
    h.select(['n_a', 'n_b']);
    drag(
      h,
      [
        [5, 5],
        [150, 100],
      ],
      { shift: true },
    );
    expect(h.sel()).toEqual(['n_b']);
  });
});

describe('07.3 canvas: resize', () => {
  /** Drags a resize handle of the (single) selected node. */
  const resize = (
    h: ReturnType<typeof harness>,
    handle: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w',
    points: readonly (readonly [number, number])[],
    mods: { shift?: boolean; ctrl?: boolean; alt?: boolean } = {},
  ) => {
    const [first, ...rest] = points;
    h.c.pointerDown(at(first![0], first![1], mods, { kind: 'handle', handle }));
    for (const p of rest) h.c.pointerMove(at(p[0], p[1], mods));
    const last = points[points.length - 1]!;
    h.c.pointerUp(at(last[0], last[1], mods));
  };

  it('dragging a corner handle resizes the node; the gesture is one coalesced edit', () => {
    const h = harness();
    h.select(['n_a']);
    resize(h, 'se', [
      [110, 60],
      [130, 70],
      [150, 90],
    ]);
    expect(h.node('n_a')!.props).toEqual({ x: 10, y: 10, width: 140, height: 80 });
    expect(new Set(h.actions.setProps.mock.calls.map((c) => c[2])).size).toBe(1);
    expect(h.actions.setProps.mock.calls[0]![1]).toBe('Resize');
    expect(h.actions.breakCoalescing).toHaveBeenCalledTimes(1);
    // The selection is kept, and a second gesture is a new undo step.
    expect(h.sel()).toEqual(['n_a']);
    resize(h, 's', [
      [80, 90],
      [80, 100],
    ]);
    expect(h.node('n_a')!.props).toMatchObject({ width: 140, height: 90 });
    expect(new Set(h.actions.setProps.mock.calls.map((c) => c[2])).size).toBe(2);
  });

  it('the top-left handle keeps the opposite corner; Shift keeps the aspect; Alt from the center', () => {
    const h = harness();
    h.select(['n_a']);
    resize(h, 'nw', [
      [10, 10],
      [0, 0],
    ]);
    expect(h.node('n_a')!.props).toEqual({ x: 0, y: 0, width: 110, height: 60 });
    const shift = harness();
    shift.select(['n_a']);
    resize(
      shift,
      'se',
      [
        [110, 60],
        [210, 70],
      ],
      { shift: true },
    );
    // 2:1 kept, following the axis that moved more.
    expect(shift.node('n_a')!.props).toEqual({ x: 10, y: 10, width: 200, height: 100 });
    const alt = harness();
    alt.select(['n_a']);
    resize(
      alt,
      'e',
      [
        [110, 35],
        [130, 35],
      ],
      { alt: true },
    );
    expect(alt.node('n_a')!.props).toEqual({ x: -10, y: 10, width: 140, height: 50 });
  });

  it('snaps the dragged edge to a sibling; Ctrl turns snapping off', () => {
    const h = harness({ snapping: true });
    h.select(['n_a']);
    // a's right edge goes to 197: within 6 px of b's left edge (200).
    resize(h, 'e', [
      [110, 35],
      [197, 35],
    ]);
    expect(h.node('n_a')!.props!.width).toBe(190);
    expect(h.transients.some((t) => (t.snapGuides ?? []).length > 0)).toBe(true);
    const off = harness({ snapping: true });
    off.select(['n_a']);
    resize(
      off,
      'e',
      [
        [110, 35],
        [197, 35],
      ],
      { ctrl: true },
    );
    expect(off.node('n_a')!.props!.width).toBe(187);
  });

  it('works in screen px through the view: whole px at 100 %, sub-pixels zoomed in', () => {
    const zoomed = harness({ view: { scale: 2, x: 100, y: 50 } });
    zoomed.select(['n_a']);
    // a's bottom-right corner (110, 60) is at screen (320, 170); 40 screen px = 20 design px.
    resize(zoomed, 'se', [
      [320, 170],
      [360, 210],
    ]);
    expect(zoomed.node('n_a')!.props).toEqual({ x: 10, y: 10, width: 120, height: 70 });
    const far = harness({ view: { scale: 4, x: 0, y: 0 } });
    far.select(['n_a']);
    resize(far, 'se', [
      [440, 240],
      [602, 361],
    ]);
    expect(far.node('n_a')!.props).toEqual({ x: 10, y: 10, width: 140.5, height: 80.25 });
  });

  it('resizes a single selection only: a multi-selection is moved, not resized', () => {
    const h = harness();
    h.select(['n_a', 'n_b']);
    resize(h, 'se', [
      [110, 60],
      [150, 90],
    ]);
    expect(h.actions.setProps.mock.calls.map((c) => c[1])).not.toContain('Resize');
    expect(h.node('n_a')!.props).toMatchObject({ width: 100, height: 50 });
    expect(h.node('n_b')!.props).toMatchObject({ width: 100, height: 50 });
  });
});

describe('07.3 canvas: rotate', () => {
  /** Drags the rotation handle of the selected node from `from` to `to`. */
  const rotate = (
    h: ReturnType<typeof harness>,
    from: readonly [number, number],
    to: readonly [number, number],
    mods: { shift?: boolean } = {},
  ) => {
    h.c.pointerDown(at(from[0], from[1], mods, { kind: 'rotate' }));
    h.c.pointerMove(at((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, mods));
    h.c.pointerMove(at(to[0], to[1], mods));
    h.c.pointerUp(at(to[0], to[1], mods));
  };
  // a's pivot (the box center) is at (60, 35).
  const towards = (deg: number, r = 50): [number, number] => [
    60 + r * Math.cos((deg * Math.PI) / 180),
    35 + r * Math.sin((deg * Math.PI) / 180),
  ];

  it('rotates around the pivot as one coalesced edit', () => {
    const h = harness();
    h.select(['n_a']);
    // From straight above the pivot to its right: a quarter turn clockwise.
    rotate(h, [60, 0], [110, 35]);
    expect(h.node('n_a')!.props!.rotation).toBe(90);
    expect(new Set(h.actions.setProps.mock.calls.map((c) => c[2])).size).toBe(1);
    expect(h.actions.setProps.mock.calls[0]![1]).toBe('Rotate');
    expect(h.actions.breakCoalescing).toHaveBeenCalledTimes(1);
    // Position and size are not touched.
    expect(h.node('n_a')!.props).toMatchObject({ x: 10, y: 10, width: 100, height: 50 });
  });

  it('Shift snaps to 15° steps; the angle stays within (-180°, 180°]', () => {
    const free = harness();
    free.select(['n_a']);
    rotate(free, towards(-90), towards(-40));
    expect(free.node('n_a')!.props!.rotation).toBeCloseTo(50, 1);
    const snapped = harness();
    snapped.select(['n_a']);
    rotate(snapped, towards(-90), towards(-40), { shift: true });
    expect(snapped.node('n_a')!.props!.rotation).toBe(45);
    const left = harness();
    left.select(['n_a']);
    rotate(left, towards(-90), towards(180));
    expect(left.node('n_a')!.props!.rotation).toBe(-90);
  });
});

describe('07.3 canvas: zoom and pan', () => {
  const near = (a: readonly number[], b: readonly number[]) =>
    a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

  it('Ctrl+wheel zooms about the pointer; with scrolling chosen, the wheel alone pans', () => {
    const h = harness();
    const under = screenToDesign(h.view(), [300, 200]);
    h.c.wheel([300, 200], 0, -100, { ctrl: true });
    // One notch is about 10 %, and the design point under the pointer stays put.
    expect(h.view().scale).toBeCloseTo(Math.exp(0.1), 6);
    near(screenToDesign(h.view(), [300, 200]), under);
    h.c.wheel([300, 200], 0, 100, { ctrl: true });
    expect(h.view().scale).toBeCloseTo(1, 6);
    const before = h.view();
    h.c.wheel([300, 200], 10, 20, { ctrl: false });
    expect(h.view()).toEqual({ scale: before.scale, x: before.x - 10, y: before.y - 20 });
  });

  it('when the wheel zooms, it zooms at the pointer; Shift scrolls sideways, Alt up and down', () => {
    const h = harness();
    const under = screenToDesign(h.view(), [300, 200]);
    h.c.wheel([300, 200], 0, -100, { ctrl: false }, true);
    expect(h.view().scale).toBeCloseTo(Math.exp(0.1), 6);
    near(screenToDesign(h.view(), [300, 200]), under);
    const before = h.view();
    // A mouse wheel with Shift gives up and down; it scrolls sideways.
    h.c.wheel([300, 200], 0, 30, { ctrl: false, shift: true }, true);
    expect(h.view()).toEqual({ scale: before.scale, x: before.x - 30, y: before.y });
    h.c.wheel([300, 200], 0, 25, { ctrl: false, alt: true }, true);
    expect(h.view()).toEqual({ scale: before.scale, x: before.x - 30, y: before.y - 25 });
  });

  it('zoom steps go through the presets around the viewport center, within the limits', () => {
    const h = harness();
    h.c.zoomStep(1);
    expect(h.view().scale).toBe(1.5);
    // The viewport center (400, 300) stays on the same design point.
    near(screenToDesign(h.view(), [400, 300]), [400, 300]);
    h.c.zoomStep(-1);
    h.c.zoomStep(-1);
    expect(h.view().scale).toBe(0.75);
    for (let i = 0; i < 30; i++) h.c.zoomStep(1);
    expect(h.view().scale).toBe(MAX_SCALE);
    for (let i = 0; i < 40; i++) h.c.zoomStep(-1);
    expect(h.view().scale).toBe(MIN_SCALE);
    // Ctrl+wheel cannot pass the limits either.
    for (let i = 0; i < 50; i++) h.c.wheel([0, 0], 0, 500, { ctrl: true });
    expect(h.view().scale).toBe(MIN_SCALE);
  });

  it('Shift+2 zooms to the selection, also off the screen; Shift+1 shows everything', () => {
    const h = harness();
    h.doc().children!.push({
      id: 'n_far',
      type: 'rect',
      name: 'far',
      props: { x: 1500, y: 900, width: 100, height: 100 },
    });
    h.select(['n_far']);
    h.c.zoomToSelection();
    // 100 × 100 in the 800 × 600 view less 60 px around it.
    expect(h.view().scale).toBeCloseTo(4.8, 6);
    near(screenToDesign(h.view(), [400, 300]), [1550, 950]);
    h.c.showAll();
    // The frame and the far rect: 1600 × 1000 in 720 × 520.
    expect(h.view().scale).toBeCloseTo(0.45, 6);
    near(screenToDesign(h.view(), [400, 300]), [800, 500]);
  });

  it('fit shows the whole frame; 100 % centers it at scale 1', () => {
    const h = harness({ view: { scale: 3, x: -500, y: 40 } });
    h.c.fit();
    // The 800 × 600 frame in an 800 × 600 viewport with 40 px padding.
    expect(h.view().scale).toBeCloseTo(520 / 600, 6);
    near(screenToDesign(h.view(), [400, 300]), [400, 300]);
    h.c.zoom100();
    expect(h.view()).toEqual({ scale: 1, x: 0, y: 0 });
  });

  it('the middle button and Space+drag pan without selecting or moving', () => {
    const h = harness();
    h.c.pointerDown({ ...at(50, 30), button: 1 });
    h.c.pointerMove(at(70, 10));
    h.c.pointerMove(at(80, 0));
    h.c.pointerUp(at(80, 0));
    expect(h.view()).toEqual({ scale: 1, x: 30, y: -30 });
    expect(h.sel()).toEqual([]);
    h.c.spaceDown = true;
    drag(h, [
      [80, 0],
      [40, 10],
    ]);
    expect(h.view()).toEqual({ scale: 1, x: -10, y: -20 });
    expect(h.sel()).toEqual([]);
    expect(h.actions.setProps).not.toHaveBeenCalled();
    expect(h.transients.some((t) => t.marquee)).toBe(false);
  });

  it('clicks and moves map through the zoomed and panned view', () => {
    const h = harness({ view: { scale: 2, x: 100, y: 50 } });
    // Design (50, 30) inside a is at screen (200, 110).
    drag(h, [[200, 110]]);
    expect(h.sel()).toEqual(['n_a']);
    // 40 screen px at 200 % move the node by 20 design px.
    drag(h, [
      [200, 110],
      [240, 150],
    ]);
    expect(h.node('n_a')!.props).toMatchObject({ x: 30, y: 30 });
  });
});

describe('07.3 canvas: ruler guides', () => {
  it('dragging from a ruler creates a guide; dropping back on the ruler cancels', () => {
    const h = harness();
    // From the top ruler: a horizontal guide, i.e. a y value.
    drag(
      h,
      [
        [100, 0],
        [100, 120.4],
      ],
      {},
      { kind: 'ruler', axis: 'y' },
    );
    expect(h.actions.setGuides).toHaveBeenLastCalledWith({ x: [], y: [120] });
    expect(h.transients.some((t) => t.guidePreview?.value === 120)).toBe(true);
    drag(
      h,
      [
        [0, 50],
        [3, 50],
      ],
      {},
      { kind: 'ruler', axis: 'x' },
      { kind: 'ruler', axis: 'x' },
    );
    expect(h.actions.setGuides).toHaveBeenCalledTimes(1);
  });

  it('moves a guide, keeps guides sorted, and deletes one dropped on a ruler', () => {
    const h = harness();
    h.actions.setGuides({ x: [100, 300], y: [] });
    h.actions.setGuides.mockClear();
    drag(
      h,
      [
        [100, 50],
        [400, 50],
      ],
      {},
      { kind: 'guide', axis: 'x', index: 0 },
    );
    expect(h.guides()).toEqual({ x: [300, 400], y: [] });
    drag(
      h,
      [
        [300, 50],
        [0, 50],
      ],
      {},
      { kind: 'guide', axis: 'x', index: 0 },
      { kind: 'ruler', axis: 'x' },
    );
    expect(h.guides()).toEqual({ x: [400], y: [] });
    expect(h.actions.setGuides).toHaveBeenCalledTimes(2);
  });
});

describe('07.3 canvas: draw tools', () => {
  const drawn = (h: ReturnType<typeof harness>) => h.actions.insertNode.mock.calls.at(-1)!;

  it.each([
    ['rect', 'rect', 'rect'],
    ['ellipse', 'ellipse', 'ellipse'],
    ['arc', 'arc', 'arc'],
  ] as const)('the %s tool draws a %s by dragging, then returns to Select', (tool, type, name) => {
    const h = harness({ tool });
    drag(h, [
      [100, 100],
      [140, 120],
      [180, 160],
    ]);
    const [parentId, node] = drawn(h);
    expect(parentId).toBe('n_root');
    expect(node).toMatchObject({
      type,
      name,
      props: { x: 100, y: 100, width: 80, height: 60 },
    });
    expect(h.sel()).toEqual([node.id]);
    expect(h.tool()).toBe('select');
    expect(h.transients.some((t) => t.drawPreview?.width === 80)).toBe(true);
  });

  it('a click draws the default size (rect 100, arc 200); Shift draws a square', () => {
    const rect = harness({ tool: 'rect' });
    drag(rect, [[30, 40]]);
    expect(drawn(rect)[1].props).toEqual({ x: 30, y: 40, width: 100, height: 100 });
    const arc = harness({ tool: 'arc' });
    drag(arc, [[30, 40]]);
    expect(drawn(arc)[1].props).toMatchObject({ width: 200, height: 200 });
    const sq = harness({ tool: 'ellipse' });
    drag(
      sq,
      [
        [10, 10],
        [50, 90],
      ],
      { shift: true },
    );
    expect(drawn(sq)[1].props).toMatchObject({ width: 80, height: 80 });
  });

  it('the text tool makes auto-width text on a click and fixed-width text on a drag', () => {
    const click = harness({ tool: 'text' });
    drag(click, [[20, 30]]);
    expect(drawn(click)[1]).toMatchObject({
      type: 'text',
      name: 'text',
      props: { x: 20, y: 30, text: 'Text' },
    });
    expect(drawn(click)[1].props).not.toHaveProperty('width');
    const box = harness({ tool: 'text' });
    drag(box, [
      [20, 30],
      [220, 60],
    ]);
    expect(drawn(box)[1].props).toMatchObject({ width: 200, text: 'Text' });
  });

  it('the frame tool draws a clipping group; new nodes go into a selected container', () => {
    const h = harness({ tool: 'frame' });
    drag(h, [
      [10, 300],
      [110, 400],
    ]);
    const [, frame] = drawn(h);
    expect(frame).toMatchObject({
      type: 'group',
      name: 'frame',
      props: { x: 10, y: 300, width: 100, height: 100, clip: true },
    });
    expect(frame).not.toHaveProperty('children');
    // With the group g selected, a rect is drawn inside it, in its own coordinates.
    const g = harness({ tool: 'rect' });
    g.select(['n_g']);
    drag(g, [
      [420, 320],
      [470, 350],
    ]);
    expect(drawn(g)[0]).toBe('n_g');
    expect(drawn(g)[1].props).toEqual({ x: 20, y: 20, width: 50, height: 30 });
  });

  it('names new nodes uniquely', () => {
    const h = harness({ tool: 'rect' });
    drag(h, [[10, 10]]);
    // The tool went back to Select: draw a second rect in the same document.
    const h2 = harness({ tool: 'rect', doc: h.doc() });
    drag(h2, [[300, 300]]);
    expect(drawn(h2)[1].name).toBe('rect2');
  });

  it('the image tool picks an asset; a click stores its natural size (02 § 2.6.8)', async () => {
    const h = harness({ tool: 'image' });
    drag(h, [[40, 50]]);
    await vi.waitFor(() => expect(h.actions.insertNode).toHaveBeenCalled());
    expect(h.pickImage).toHaveBeenCalledTimes(1);
    expect(drawn(h)[1]).toMatchObject({
      type: 'image',
      name: 'image',
      props: { x: 40, y: 50, width: 64, height: 32, source: 'ast_logo' },
    });
    const dragged = harness({ tool: 'image' });
    drag(dragged, [
      [0, 0],
      [100, 50],
    ]);
    await vi.waitFor(() => expect(dragged.actions.insertNode).toHaveBeenCalled());
    expect(drawn(dragged)[1].props).toMatchObject({ width: 100, height: 50 });
    // Cancelling the picker creates nothing.
    const cancel = harness({ tool: 'image' });
    cancel.pickImage.mockResolvedValueOnce(null as unknown as string);
    drag(cancel, [[5, 5]]);
    await new Promise((r) => setTimeout(r, 0));
    expect(cancel.actions.insertNode).not.toHaveBeenCalled();
  });
});

describe('07.11 drops on the canvas', () => {
  it('inserts a dropped image at the drop point with its natural size', () => {
    const h = harness();
    const id = h.c.insertImage(
      'ast_logo',
      'Brand Logo@2x.png',
      { width: 64, height: 32 },
      [120, 80],
    );
    const [parentId, node] = h.actions.insertNode.mock.calls[0]!;
    expect(parentId).toBe('n_root');
    expect(node).toEqual({
      id,
      type: 'image',
      name: 'brandLogo2x',
      props: { x: 120, y: 80, width: 64, height: 32, source: 'ast_logo' },
    });
    expect(h.sel()).toEqual([id]);
  });

  it('drops into the scope container, in its coordinates', () => {
    const h = harness();
    h.setScope('n_g');
    expect(h.c.dropTarget([450, 350])).toEqual({ parentId: 'n_g', x: 50, y: 50 });
    h.c.insertImage('ast_x', 'x.png', null, [450, 350]);
    expect(h.actions.insertNode.mock.calls[0]![1].props).toMatchObject({
      x: 50,
      y: 50,
      width: 100,
      height: 100,
    });
  });
});
