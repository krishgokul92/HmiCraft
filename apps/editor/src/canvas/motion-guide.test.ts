/**
 * Motion guides on the canvas (07 § 7.3, 05 § 5.4.6, P1) through the canvas controller, on the
 * real runtime: dragging along the guide, arrow keys, rotating, resizing, *Follow guide* and
 * *Leave guide*.
 */
import { NullRenderBackend, type Quad } from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import { describe, expect, it, vi } from 'vitest';

import { findNode, type NodeData } from '../project/nodes';
import { editStarts } from '../state/recording';
import { CanvasController, type CanvasContext, type PointerTarget } from './controller';
import type { CanvasEngine } from './engine';
import { matrixFromQuad } from './geometry';

const DEVICE = { id: 'dev', name: 'Dev', width: 800, height: 600, class: 'desktop' } as const;

function harness(children: NodeData[]) {
  const root: NodeData = {
    id: 'n_root',
    type: 'group',
    name: 'root',
    props: { width: 800, height: 600 },
    children,
  };
  const player = createPlayer();
  const load = () =>
    player.load(
      {
        format: 'hmicraft.bundle',
        formatVersion: 1,
        project: {
          format: 'hmicraft.project',
          formatVersion: 1,
          id: 'prj_a',
          startScreen: 'scr_a',
          locales: ['en-US'],
          defaultLocale: 'en-US',
          themes: ['day'],
          defaultTheme: 'day',
          deviceProfiles: [DEVICE],
        },
        documents: [{ format: 'hmicraft.screen', formatVersion: 1, id: 'scr_a', name: 'a', root }],
        assets: [],
      } as never,
      {
        mode: 'design',
        deviceProfile: DEVICE,
        locale: 'en-US',
        theme: 'day',
        seed: 0,
        backend: new NullRenderBackend(),
        rootDocId: 'scr_a',
      } as never,
    );
  load();
  const path = (id: string) => `root/scr_a@0/${id}`;
  const quad = (id: string) => player.getWorldBox(path(id)) as Quad | null;
  const engine = {
    worldQuad: quad,
    layoutBox: (id: string) => player.getLayoutBox(path(id)),
    worldMatrix: (id: string) => {
      const q = quad(id);
      const b = player.getLayoutBox(path(id));
      return q && b ? matrixFromQuad(q as never, b.width, b.height) : null;
    },
    displayed: (id: string, prop: string) => player.getDisplayedValue(path(id), prop)?.value,
    guideOf: (id: string) => player.getGuide(path(id)),
    pick: (x: number, y: number) => player.pick(x, y).map((p) => p.split('/').pop()!),
  } as unknown as CanvasEngine;
  let selection: readonly string[] = [];
  const setProps = vi.fn(
    (
      edits: readonly { nodeId: string; prop: string; value: unknown }[],
      _l?: string,
      _k?: string,
    ) => {
      for (const e of edits) {
        const n = findNode(root, e.nodeId)!.node as { props?: Record<string, unknown> };
        n.props = { ...n.props, [e.prop]: e.value };
        if (e.value === undefined) delete n.props[e.prop];
      }
      load();
    },
  );
  const c = new CanvasController({
    engine,
    doc: () => root,
    designSize: () => null,
    guides: () => ({ x: [], y: [] }),
    getView: () => ({ scale: 1, x: 0, y: 0 }),
    setView: vi.fn(),
    selection: () => selection,
    setSelection: (ids: readonly string[]) => {
      selection = ids;
    },
    scope: () => null,
    setScope: vi.fn(),
    tool: () => 'select',
    setTool: vi.fn(),
    snapping: () => true,
    grid: () => null,
    starts: () => editStarts(undefined, { key: null, state: null }, () => undefined),
    actions: { setProps, breakCoalescing: vi.fn() },
    onTransient: vi.fn(),
  } as unknown as CanvasContext);
  const at = (x: number, y: number, target: PointerTarget = { kind: 'canvas' }, shift = false) => ({
    screen: [x, y] as const,
    button: 0,
    shift,
    alt: false,
    ctrl: false,
    target,
  });
  return {
    c,
    setProps,
    quad,
    sel: () => selection,
    select: (ids: string[]) => {
      selection = ids;
    },
    props: (id: string) => findNode(root, id)!.node.props ?? {},
    drag: (points: [number, number][], target?: PointerTarget, shift = false) => {
      c.pointerDown(at(...points[0]!, target, shift));
      for (const p of points.slice(1)) c.pointerMove(at(...p, undefined, shift));
      c.pointerUp(at(...points[points.length - 1]!, undefined, shift));
    },
  };
}

const center = (q: Quad | null): [number, number] => [
  (q![0][0] + q![2][0]) / 2,
  (q![0][1] + q![2][1]) / 2,
];

/** 200 px to the right, then 100 px down, from (100, 100). */
const line = (): NodeData => ({
  id: 'n_line',
  type: 'path',
  name: 'line',
  props: { x: 100, y: 100, width: 200, height: 100, d: 'M0 0 H200 V100', fill: null },
});
const dot = (props: Record<string, unknown> = {}): NodeData => ({
  id: 'n_dot',
  type: 'rect',
  name: 'dot',
  props: { width: 20, height: 20, guide: 'n_line', ...props },
});

describe('07.3 canvas: motion guides', () => {
  it('a drag moves the node along its guide in one undo step, never off it', () => {
    const h = harness([line(), dot({ guideProgress: 0.1 })]);
    h.select(['n_dot']);
    // Grabbed 5 px right of its center at (130, 100).
    h.drag([
      [135, 100],
      [185, 40],
      [235, 30],
    ]);
    expect(h.props('n_dot')).toMatchObject({ guideProgress: 0.4333 });
    expect(h.props('n_dot')).not.toHaveProperty('x');
    expect(new Set(h.setProps.mock.calls.map((c) => c[2])).size).toBe(1);
    expect(h.setProps.mock.calls[0]?.[1]).toBe('Move along guide');
    expect(center(h.quad('n_dot'))[1]).toBe(100);
  });

  it('on a closed guide a drag goes on past the start instead of jumping back', () => {
    const h = harness([
      {
        id: 'n_line',
        type: 'rect',
        name: 'line',
        props: { x: 100, y: 100, width: 100, height: 100 },
      },
      dot({ guideProgress: 0.95, guideRotate: false }),
    ]);
    h.select(['n_dot']);
    h.drag([
      [100, 120],
      [104, 104],
      [140, 100],
    ]);
    expect(h.props('n_dot')['guideProgress']).toBeCloseTo(1.1, 2);
  });

  it('arrow keys move along the guide by pixels and stop at its ends', () => {
    const h = harness([line(), dot({ guideProgress: 0.5 })]);
    h.select(['n_dot']);
    h.c.nudge(3, 0);
    expect(h.props('n_dot')['guideProgress']).toBe(0.51);
    h.c.nudge(0, 900);
    expect(h.props('n_dot')['guideProgress']).toBe(1);
    expect(h.props('n_dot')).not.toHaveProperty('y');
  });

  it('rotating turns the node on top of the direction of the guide', () => {
    // At 0.75 the guide runs down: the node is turned by 90° at (300, 150)... its handle is right.
    const h = harness([line(), dot({ guideProgress: 0.75 })]);
    h.select(['n_dot']);
    const [cx, cy] = center(h.quad('n_dot'));
    h.drag(
      [
        [cx + 30, cy],
        [cx, cy + 30],
      ],
      { kind: 'rotate' },
    );
    expect(h.props('n_dot')['rotation']).toBeCloseTo(90, 5);
  });

  it('resizing changes the size only: the place comes from the guide', () => {
    const h = harness([line(), dot({ guideProgress: 0 })]);
    h.select(['n_dot']);
    h.drag(
      [
        [110, 110],
        [120, 130],
      ],
      { kind: 'handle', handle: 'se' },
    );
    const p = h.props('n_dot');
    expect(p['width']).not.toBe(20);
    expect(p).not.toHaveProperty('x');
    expect(p).not.toHaveProperty('y');
  });

  it('Follow guide: the others follow the path from the place nearest to them', () => {
    const h = harness([
      line(),
      { id: 'n_a', type: 'rect', name: 'a', props: { x: 190, y: 60, width: 20, height: 20 } },
      { id: 'n_b', type: 'ellipse', name: 'b', props: { x: 320, y: 140, width: 20, height: 20 } },
    ]);
    h.select(['n_b', 'n_line', 'n_a']);
    expect(h.c.canFollowGuide()).toBe(true);
    h.c.followGuide();
    expect(h.props('n_a')).toMatchObject({ guide: 'n_line', guideProgress: 0.3333 });
    expect(h.props('n_b')).toMatchObject({ guide: 'n_line', guideProgress: 0.8333 });
    expect(h.sel()).toEqual(['n_b', 'n_a']);
    expect(new Set(h.setProps.mock.calls.map((c) => c[2])).size).toBe(1);
    h.select(['n_a']);
    expect(h.c.canFollowGuide()).toBe(false);
  });

  it('Leave guide keeps the node where it is, also turned', () => {
    const h = harness([line(), dot({ guideProgress: 0.75, rotation: 10, guideOffset: 8 })]);
    h.select(['n_dot']);
    expect(h.c.canLeaveGuide()).toBe(true);
    const before = h.quad('n_dot')!;
    h.c.leaveGuide();
    const after = h.quad('n_dot')!;
    before.forEach((p, i) => {
      expect(after[i]![0]).toBeCloseTo(p[0], 1);
      expect(after[i]![1]).toBeCloseTo(p[1], 1);
    });
    expect(Object.keys(h.props('n_dot')).sort()).toEqual(['height', 'rotation', 'width', 'x', 'y']);
    expect(h.c.canLeaveGuide()).toBe(false);
  });
});
