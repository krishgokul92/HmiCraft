/**
 * Group, ungroup, wrap in a stack, create a component, copy and paste (07 § 7.3): on the screen
 * nothing moves, in no state and at no time of an animation, and copies refer to each other. On
 * the real engine, which draws a 1920 × 1080 screen.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createSeededRng } from '@hmicraft/model';

import type { NodeData } from '../project/nodes';
import { useEditor } from '../state/editor-store';
import {
  closeCanvas,
  layer,
  MODE,
  openCanvas,
  vehicleWith,
  type CanvasBench,
} from './canvas-fixture';

afterEach(closeCanvas);

type Props = Record<string, unknown>;
const box = (name: string, props: Props = {}, extra: Props = {}) =>
  layer('rect', name, { width: 100, height: 50, ...props }, extra);
const group = (name: string, props: Props, ...children: unknown[]) =>
  layer('group', name, props, { children });

/** Left, top, width and height of nodes on the screen, in px. `n_inst/n_a` reaches into one. */
const places = (b: CanvasBench, ...ids: string[]) =>
  ids.map((id) => {
    const q = b.engine.worldQuad(id);
    const at = (v: number) => Math.round(v * 10) / 10 + 0;
    return q && [at(q[0][0]), at(q[0][1]), at(q[2][0] - q[0][0]), at(q[2][1] - q[0][1])];
  });

describe('07.3 a group in a stack or grid', () => {
  const layouts: [string, Props, number[][]][] = [
    [
      'a row',
      { layout: 'stack', direction: 'row', gap: 10 },
      [
        [50, 60, 100, 50],
        [160, 60, 100, 50],
        [270, 60, 100, 50],
      ],
    ],
    [
      'a column',
      { layout: 'stack', gap: 10, padding: 5 },
      [
        [55, 65, 100, 50],
        [55, 125, 100, 50],
        [55, 185, 100, 50],
      ],
    ],
    [
      'a centered row',
      {
        layout: 'stack',
        direction: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        width: 500,
        height: 90,
      },
      [
        [150, 80, 100, 50],
        [250, 80, 100, 50],
        [350, 80, 100, 50],
      ],
    ],
    [
      'a grid',
      { layout: 'grid', gridColumns: ['120', '120', '120'], gap: 10, width: 400, height: 300 },
      [
        [50, 60, 100, 50],
        [180, 60, 100, 50],
        [310, 60, 100, 50],
      ],
    ],
  ];
  it.each(layouts)('two of three boxes in %s stay where they are', async (_, layout, at) => {
    const inner = group('s', { x: 50, y: 60, ...layout }, box('a'), box('b'), box('c'));
    const b = await openCanvas(vehicleWith([inner]));
    const all = ['n_a', 'n_b', 'n_c'];
    expect(places(b, ...all)).toEqual(at);

    for (const pair of [
      ['n_b', 'n_c'],
      ['n_a', 'n_b'],
    ]) {
      b.select(...pair);
      b.canvas.group();
      const [made] = b.selection();
      expect(b.node(made!).type).toBe('group');
      expect(places(b, ...all)).toEqual(at);
      b.canvas.ungroup();
      expect(b.selection()).toEqual(pair);
      expect(places(b, ...all)).toEqual(at);

      b.canvas.createComponentFromSelection();
      const [inst] = b.selection();
      expect(b.node(inst!).type).toBe('instance');
      const now = all.map((id) => (pair.includes(id) ? `${inst}/${id}` : id));
      expect(places(b, ...now)).toEqual(at);
      b.c.undo();
    }
  });

  it('whatever is in it, and however it is aligned', async () => {
    const rng = createSeededRng(7);
    const pick = <T>(...values: T[]): T => values[Math.floor(rng() * values.length)]!;
    const size = () => 30 + Math.floor(rng() * 110);
    const aligned = ['start', 'center', 'end', 'stretch'];
    for (let round = 0; round < 40; round++) {
      const grid = round % 2 === 0;
      const layout: Props = grid
        ? { layout: 'grid', gridColumns: pick(['200', '300', '200'], ['1fr', '2fr', '1fr']) }
        : {
            layout: 'stack',
            direction: pick('row', 'column'),
            alignItems: pick(...aligned),
            justifyContent: pick('start', 'center', 'end'),
          };
      Object.assign(layout, { width: 900, height: 600, gap: pick(0, 12), padding: pick(0, 9) });
      const own = pick(aligned, ['auto'], [...aligned, 'auto']);
      const inside = ['a', 'b', 'c'].map((name) => {
        const props = { alignSelf: pick(...own) };
        const [width, height] = [pick<unknown>(size(), 'fill'), pick<unknown>(size(), 'fill')];
        return pick(
          () => box(name, { ...props, width, height }),
          () => layer('text', name, { ...props, text: pick('Range', 'Battery and range') }),
          () => group(name, props, box(`${name}_in`, { width: size(), height: size() })),
        )();
      });
      const what = JSON.stringify([layout, inside]);
      const b = await openCanvas(vehicleWith([group('s', { x: 50, y: 60, ...layout }, ...inside)]));
      const all = ['n_a', 'n_b', 'n_c'];
      const at = places(b, ...all);
      /** By how much a side has moved at most: sizes that become numbers are rounded. */
      const moved = (ids: string[]) =>
        Math.max(
          ...places(b, ...ids)
            .flat()
            .map((v, i) => Math.abs(v! - at.flat()[i]!)),
        );
      for (const pair of [all.slice(0, 2), all.slice(1), all.slice(1, 2), ['n_s']]) {
        b.select(...pair);
        b.canvas.group();
        expect(moved(all), `${what}: group ${pair}`).toBeLessThan(0.15);
        b.c.undo();
        b.select(...pair);
        b.canvas.createComponentFromSelection();
        const [inst] = b.selection();
        const now = all.map((id) =>
          pair.includes(id) || pair[0] === 'n_s' ? `${inst}/${id}` : id,
        );
        expect(moved(now), `${what}: component of ${pair}`).toBeLessThan(0.15);
        b.c.undo();
      }
      b.select('n_s');
      b.canvas.ungroup();
      expect(moved(all), `${what}: ungroup`).toBeLessThan(0.15);
      closeCanvas();
    }
  });

  it('a whole stack taken apart stays where it was', async () => {
    const b = await openCanvas(
      vehicleWith([
        group(
          's',
          { x: 50, y: 60, layout: 'stack', gap: 10, width: 300, height: 400 },
          box('a', { width: 'fill' }),
          box('b', { x: 77, height: 'fill' }),
          box('c', { visible: false }),
        ),
      ]),
    );
    const at = places(b, 'n_a', 'n_b');
    expect(at).toEqual([
      [50, 60, 300, 50],
      [50, 120, 100, 340],
    ]);
    b.select('n_s');
    b.canvas.ungroup();
    expect(places(b, 'n_a', 'n_b')).toEqual(at);
    expect(b.selection()).toEqual(['n_a', 'n_b', 'n_c']);
  });
});

describe('07.3 groups and what states and animations record', () => {
  const records = {
    stateGroups: [
      {
        ...MODE,
        states: [
          { name: 'off' },
          {
            name: 'on',
            overrides: [
              { target: 'n_a', prop: 'x', value: 600 },
              { target: 'n_b', prop: 'y', value: 20 },
            ],
          },
        ],
      },
    ],
    animations: [
      {
        name: 'intro',
        durationMs: 400,
        tracks: [
          {
            target: 'n_a',
            prop: 'x',
            keys: [
              { t: 0, v: 200 },
              { t: 400, v: 800 },
            ],
          },
        ],
      },
    ],
  };
  const open = () =>
    openCanvas(
      vehicleWith([box('a', { x: 200, y: 100 }), box('b', { x: 320, y: 130 }), box('c')], records),
    );
  /** The places at rest, in the state `on` and at half of the animation. */
  const everywhere = (b: CanvasBench, ...ids: string[]) => {
    const rest = places(b, ...ids);
    b.engine.pinState('mode', 'on');
    const on = places(b, ...ids);
    b.engine.pinState('mode', null);
    b.engine.scrub('intro', 200);
    const half = places(b, ...ids);
    b.engine.scrub(null);
    return { rest, on, half };
  };

  it('grouped, ungrouped and grouped again, in every state and at every time', async () => {
    const b = await open();
    const before = everywhere(b, 'n_a', 'n_b');
    expect(before.on).toEqual([
      [600, 100, 100, 50],
      [320, 20, 100, 50],
    ]);
    b.select('n_a', 'n_b');
    b.canvas.group();
    const [made] = b.selection();
    expect(b.props(made!)).toEqual({ x: 200, y: 100 });
    expect(everywhere(b, 'n_a', 'n_b')).toEqual(before);
    b.canvas.ungroup();
    expect(everywhere(b, 'n_a', 'n_b')).toEqual(before);
    expect(b.props('n_a')).toEqual({ x: 200, y: 100, width: 100, height: 50 });
  });

  it('grouped while a state is pinned or an animation is on show', async () => {
    const b = await open();
    const before = everywhere(b, 'n_a', 'n_b');
    b.pin('on');
    b.select('n_a', 'n_b');
    b.canvas.group();
    b.pin(null);
    expect(everywhere(b, 'n_a', 'n_b')).toEqual(before);
    b.c.undo();
    b.autoKey('intro', 300);
    b.select('n_a', 'n_b');
    b.canvas.wrapInStack();
    b.engine.scrub(null);
    // A stack decides where its layers are, but it starts where they were.
    expect(places(b, 'n_a', 'n_b')).toEqual([
      [200, 100, 100, 50],
      [308, 100, 100, 50],
    ]);
  });

  it('is one step to undo, for several groups too', async () => {
    const b = await openCanvas(
      vehicleWith([group('g', { x: 10 }, box('a')), group('h', { y: 20 }, box('b'))]),
    );
    const steps = () => b.c.session.store.history().applied;
    b.select('n_g', 'n_h');
    b.canvas.ungroup();
    expect(steps()).toBe(1);
    expect(b.selection()).toEqual(['n_a', 'n_b']);
    b.canvas.wrapInStack();
    expect(steps()).toBe(2);
    b.c.undo();
    b.c.undo();
    expect(b.node('n_h').children).toHaveLength(1);
  });
});

describe('07.3 wrap in a stack', () => {
  const wrapped = async (...children: unknown[]) => {
    const b = await openCanvas(vehicleWith(children));
    b.canvas.selectAll();
    b.canvas.wrapInStack();
    const stack = b.node(b.selection()[0]!);
    return { b, stack, order: stack.children?.map((c) => c.name) };
  };

  it('takes the direction and the order in which the layers are seen', async () => {
    const row = await wrapped(
      box('b', { x: 300 }),
      box('a', { x: 40, y: 7 }),
      box('c', { x: 500 }),
    );
    expect(row.order).toEqual(['a', 'b', 'c']);
    expect(row.stack.name).toBe('stack');
    expect(row.stack.props).toEqual({ x: 40, layout: 'stack', direction: 'row', gap: 8 });
    closeCanvas();
    // Wide rows below each other are a column.
    const wide = { width: 900, height: 40 };
    const column = await wrapped(box('b', { ...wide, y: 60 }), box('a', { ...wide, y: 10 }));
    expect(column.order).toEqual(['a', 'b']);
    expect(column.stack.props).toEqual({ y: 10, layout: 'stack', gap: 8 });
  });

  it('works on layers that a signal moves', async () => {
    const { b, stack } = await wrapped(
      box('a', { x: { $bind: '100 + 20' }, y: 30 }),
      box('b', { x: 300, y: 30 }),
    );
    expect(stack.props).toMatchObject({ x: 120, y: 30, direction: 'row' });
    expect(places(b, 'n_a', 'n_b')).toEqual([
      [120, 30, 100, 50],
      [228, 30, 100, 50],
    ]);
  });
});

describe('07.3 copies of layers that work on each other', () => {
  it('a copied button works on the lamp that came with it', async () => {
    const set = { action: 'setProperty', target: 'n_lamp', prop: 'opacity', value: 0.2 };
    const b = await openCanvas(
      vehicleWith([
        group(
          'panel',
          { x: 40, y: 50 },
          box('button', {}, { triggers: [{ on: 'click', do: [set] }] }),
          box('lamp', { x: 120 }),
          box('bar', { y: 60, width: { $bind: 'nodes.lamp.width * 2' } }),
        ),
      ]),
    );
    /** What the button of a panel works on, what its bar follows, and where the bar is. */
    const panel = (id: string) => {
      const [button, lamp, bar] = b.node(id).children!;
      const [on] = (button!.triggers as { do: { target: string }[] }[])[0]!.do;
      const { $bind } = bar!.props!.width as { $bind: string };
      return [on!.target === lamp!.id, $bind, lamp!.name, places(b, bar!.id)[0]];
    };
    const first = [true, 'nodes.lamp.width * 2', 'lamp', [40, 110, 200, 50]];
    expect(panel('n_panel')).toEqual(first);

    b.select('n_panel');
    b.canvas.copy();
    b.canvas.paste(false);
    const [pasted] = b.selection();
    const second = [true, 'nodes.lamp_2.width * 2', 'lamp_2', [50, 120, 200, 50]];
    expect(panel(pasted!)).toEqual(second);
    b.canvas.duplicateSelection();
    const [doubled] = b.selection();
    expect(panel(doubled!)).toEqual([true, 'nodes.lamp_3.width * 2', 'lamp_3', [60, 130, 200, 50]]);
    expect(new Set(['n_panel', pasted, doubled]).size).toBe(3);

    // Cut and pasted it comes back as it was, and the others are left alone.
    b.select('n_panel');
    b.canvas.cut();
    b.canvas.paste(true);
    expect(panel(b.selection()[0]!)).toEqual(first);
    expect(panel(pasted!)).toEqual(second);
  });
});

describe('07.3 what cannot be grouped', () => {
  it('says so for layers with different parents, and leaves them', async () => {
    const b = await openCanvas(vehicleWith([group('g', {}, box('a')), box('b')]));
    b.select('n_a', 'n_b');
    b.canvas.group();
    b.canvas.wrapInStack();
    b.canvas.createComponentFromSelection();
    expect(b.toasts()).toEqual([
      'Only layers with the same parent can be grouped.',
      'Only layers with the same parent can be wrapped in a stack.',
      'Only layers with the same parent can become a component.',
    ]);
    expect(b.selection()).toEqual(['n_a', 'n_b']);
    expect(b.c.session.store.canUndo()).toBe(false);
  });

  it('a group that an undo takes away is left', async () => {
    const b = await openCanvas(vehicleWith([box('a')], { stateGroups: [MODE] }));
    b.select('n_a');
    b.canvas.group();
    const [made] = b.selection();
    useEditor.getState().setScope('scr_vehicle', made!);
    b.select('n_a');
    b.canvas.copy();
    b.c.undo();
    b.canvas.paste(false);
    expect(b.selection()).toHaveLength(1);
    expect(b.node('n_root').children).toHaveLength(2);
    b.select();
    // Nothing is left to leave: Escape then unpins the state.
    expect(b.canvas.escape()).toBe(false);
  });
});

describe('05.4.1 on a screen of another size than it is made for', () => {
  const small = { designSize: [1280, 720] };

  it('layers held on the right stay there, also in a group and in a component', async () => {
    const right = { constraintH: 'right', y: 100 };
    const files = vehicleWith([box('a', { x: 1000, ...right }), box('b', { x: 1120, ...right })]);
    Object.assign(files['screens/vehicle.screen.json'] as object, small);
    const b = await openCanvas(files);
    const at = [
      [1640, 100, 100, 50],
      [1760, 100, 100, 50],
    ];
    expect(places(b, 'n_a', 'n_b')).toEqual(at);
    b.select('n_a', 'n_b');
    b.canvas.group();
    expect(b.props(b.selection()[0]!)).toEqual({ x: 1000, y: 100, constraintH: 'right' });
    expect(places(b, 'n_a', 'n_b')).toEqual(at);
    b.canvas.ungroup();
    expect(b.props('n_a')).toMatchObject({ x: 1000, ...right });
    b.canvas.createComponentFromSelection();
    const [inst] = b.selection();
    expect(places(b, `${inst}/n_a`, `${inst}/n_b`)).toEqual(at);
  });

  it('a layer that scales with the screen follows the pointer', async () => {
    const files = vehicleWith([box('a', { x: 200, y: 100, constraintH: 'scale' })]);
    Object.assign(files['screens/vehicle.screen.json'] as object, small);
    const b = await openCanvas(files);
    expect(places(b, 'n_a')).toEqual([[300, 100, 150, 50]]);
    b.drag([350, 120], [500, 120]);
    expect(places(b, 'n_a')).toEqual([[450, 100, 150, 50]]);
    expect(b.props('n_a')).toMatchObject({ x: 300 });
  });
});

describe('07.3 random screens', () => {
  /** A small generator of repeatable numbers in [0, 1). */
  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /** Layers in groups and stacks, some moved by a state or an animation. */
  function randomScreen(rng: () => number) {
    const pick = <T>(...of: T[]): T => of[Math.floor(rng() * of.length)]!;
    const int = (from: number, to: number) => from + Math.floor(rng() * (to - from));
    const leaves: string[] = [];
    const groups: string[] = [];
    const overrides: unknown[] = [];
    const tracks: unknown[] = [];
    const place = (flow: boolean): Props => ({
      ...(rng() < 0.85 && { x: int(-50, 600) }),
      ...(rng() < 0.85 && { y: int(-50, 400) }),
      ...(rng() < 0.15 && { x: { $bind: `${int(10, 90)} * 2` } }),
      ...(rng() < 0.3 && { constraintH: pick('right', 'center', 'leftRight') }),
      ...(rng() < 0.3 && { constraintV: pick('bottom', 'center', 'topBottom') }),
      ...(flow && rng() < 0.2 && { ignoreLayout: true }),
      ...(flow && rng() < 0.2 && { grow: 1 }),
      ...(rng() < 0.1 && { visible: false }),
    });
    const make = (depth: number, parent: Props): unknown => {
      const flow = parent.layout === 'stack';
      const inner = depth > 0 && rng() < 0.45;
      const name = `${inner ? 'g' : 'l'}${groups.length + leaves.length}`;
      const props = place(flow);
      const id = `n_${name}`;
      if (rng() < 0.25) overrides.push({ target: id, prop: pick('x', 'y'), value: int(0, 700) });
      if (rng() < 0.2)
        tracks.push({
          target: id,
          prop: pick('x', 'y'),
          keys: [
            { t: 0, v: int(0, 300) },
            { t: 400, v: int(300, 900) },
          ],
        });
      if (!inner) {
        leaves.push(id);
        const size = () => (rng() < 0.15 ? 'fill' : int(20, 200));
        return box(name, { ...props, width: size(), height: size() });
      }
      groups.push(id);
      const layout = pick('absolute', 'absolute', 'stack');
      Object.assign(props, {
        layout,
        ...(rng() < 0.4 && { width: int(200, 900) }),
        ...(rng() < 0.4 && { height: int(200, 700) }),
        ...(rng() < 0.1 && { width: 'fill' }),
      });
      // Without a size of its own a group is as large as what is in it: room that it gets on top
      // of that, or that it takes from there, is not the same around a new group.
      const wide = typeof props.width === 'number';
      if (!wide && props.constraintH === 'leftRight') delete props.constraintH;
      if (!props.height && props.constraintV === 'topBottom') delete props.constraintV;
      if (!wide || !props.height) delete props.grow;
      if (!wide && flow && parent.direction === 'row' && typeof parent.width !== 'number')
        delete props.width;
      if (layout === 'stack')
        Object.assign(props, {
          direction: pick('row', 'column'),
          gap: pick(0, 12),
          padding: pick(0, 9),
          alignItems: pick('start', 'center', 'end', 'stretch'),
          justifyContent: pick('start', 'center', 'end'),
        });
      const count = int(1, 5);
      const children = Array.from({ length: count }, () => make(depth - 1, props));
      return group(name, props, ...children);
    };
    const children = Array.from({ length: int(2, 5) }, () => make(3, {}));
    const extra = {
      designSize: rng() < 0.5 ? [1920, 1080] : [1280, 720],
      stateGroups: [{ ...MODE, states: [{ name: 'off' }, { name: 'on', overrides }] }],
      animations: [{ name: 'intro', durationMs: 400, tracks }],
    };
    return { files: vehicleWith(children, extra), leaves, groups };
  }

  it.each(Array.from({ length: 80 }, (_, i) => i))('number %i stays as it is', async (seed) => {
    const rng = random(seed * 7919 + 13);
    const { files, leaves, groups } = randomScreen(rng);
    const b = await openCanvas(files);
    const text = () => b.c.session.store.serialize('scr_vehicle');
    const start = text();
    const isFlow = (n: NodeData) => n.props?.layout === 'stack';
    for (const id of ['n_root', ...groups]) {
      const parent = b.node(id);
      const kids = parent.children ?? [];
      // In a stack only neighbors: around others the rest has to move.
      const first = Math.floor(rng() * kids.length);
      const some = isFlow(parent)
        ? kids.slice(first, first + 2)
        : kids.filter((_, i) => i === first || rng() < 0.5);
      // An empty place in a stack takes a gap, unlike the hidden layer in it.
      if (some.every((n) => n.props?.visible === false)) continue;
      const before = places(b, ...leaves);
      const what = [parent, ...some].map((n) => `\n${n.id} ${JSON.stringify(n.props)}`).join('');
      b.select(...some.map((n) => n.id));
      b.canvas.group();
      expect(places(b, ...leaves), `group in ${what}`).toEqual(before);
      b.canvas.ungroup();
      expect(places(b, ...leaves), `ungroup in ${what}`).toEqual(before);
      b.c.undo();
      b.c.undo();
      expect(text()).toBe(start);
    }
  });
});
