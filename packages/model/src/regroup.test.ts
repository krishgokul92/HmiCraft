/** Grouping, ungrouping and component creation keep what they move in its place (regroup.ts). */
import { describe, expect, it } from 'vitest';
import {
  duplicateNodes,
  groupNodes,
  pasteNodes,
  ungroupNodes,
  type GroupOptions,
} from './commands';
import { createComponentFromSelection } from './component-commands';
import { createSeededRng } from './ids';
import type { Bounds, Boxes } from './regroup';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, baseProjectFiles, screenFile } from './test-utils';
import { findNode } from './tree';
import type { JsonObject, JsonValue } from './types';

type Props = Record<string, JsonValue>;

const node = (name: string, props: Props = {}, extra: JsonObject = {}): JsonObject => ({
  id: `n_${name}`,
  type: 'rect',
  name,
  props,
  ...extra,
});
const group = (name: string, props: Props, children: JsonObject[]): JsonObject =>
  node(name, props, { type: 'group', children });
const box = (x: number, y: number, width = 100, height = 50): Bounds => ({ x, y, width, height });

/** A 1280 × 720 screen with these layers, and what its states, animations and triggers write. */
function screen(children: JsonObject[], extra: JsonObject = {}, root: Props = {}): Store {
  return loadProject(
    baseProjectFiles([
      screenFile({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: 'scr_home',
        name: 'Home',
        designSize: [1280, 720],
        ...extra,
        root: { id: 'n_root', type: 'group', name: 'root', props: root, children },
      }),
    ]),
  ).store;
}

const data = (s: Store, id = 'scr_home'): JsonObject => s.getDoc(id)?.data ?? {};
const props = (s: Store, id: string, doc?: string): unknown =>
  findNode(data(s, doc), id)?.node['props'] ?? {};
const children = (s: Store, id: string): unknown[] =>
  ((findNode(data(s), id)?.node['children'] ?? []) as JsonObject[]).map((n) => n['id']);
const errors = (s: Store): string[] => s.validate(['scr_home']).map((p) => `${p.code} ${p.path}`);

function grouped(s: Store, ids: string[], opts: GroupOptions = {}): void {
  applyWithUndoCheck(s, groupNodes('scr_home', ids, { id: 'n_new', ...opts }));
}
const ungrouped = (s: Store, ids: string[], boxes?: Boxes): void => {
  applyWithUndoCheck(s, ungroupNodes('scr_home', ids, boxes));
};

/** A state, an animation and a trigger that place layer `a`. */
const records = (value: JsonValue): JsonObject => ({
  stateGroups: [
    {
      id: 'sg_s',
      name: 's',
      initial: 'closed',
      states: [
        { name: 'closed', overrides: [] },
        {
          name: 'open',
          overrides: [
            { target: 'n_a', prop: 'x', value },
            { target: 'n_a', prop: 'opacity', value: 0.5 },
          ],
        },
      ],
    },
  ],
  animations: [
    {
      name: 'in',
      durationMs: 500,
      tracks: [
        {
          target: 'n_a',
          prop: 'x',
          keys: [
            { t: 0, v: 200 },
            { t: 500, v: 800 },
          ],
        },
        { target: 'n_a', prop: 'opacity', keys: [{ t: 0, v: 0 }] },
      ],
    },
  ],
  triggers: [
    { on: 'created', do: [{ action: 'setProperty', target: 'n_a', prop: 'x', value: 250 }] },
  ],
});
/** The places that `records` holds now: state, keys, trigger. */
function recorded(s: Store): unknown[] {
  const d = data(s) as {
    stateGroups: { states: { overrides: { prop: string; value: unknown }[] }[] }[];
    animations: { tracks: { prop: string; keys: { v: unknown }[] }[] }[];
    triggers: { do: { value: unknown }[] }[];
  };
  return [
    ...d.stateGroups[0]!.states[1]!.overrides.filter((o) => o.prop === 'x').map((o) => o.value),
    ...d.animations[0]!.tracks.filter((t) => t.prop === 'x').flatMap((t) => t.keys.map((k) => k.v)),
    d.triggers[0]!.do[0]!.value,
  ];
}

describe('07.3 grouping keeps every layer in its place', () => {
  it('moves what states, animations and actions write along, and back when ungrouped', () => {
    const s = screen([node('a', { x: 200, y: 100 }), node('b', { x: 300, y: 80 })], records(600));
    const before = s.serialize('scr_home');
    grouped(s, ['n_a', 'n_b']);
    expect(props(s, 'n_new')).toEqual({ x: 200, y: 80 });
    expect(props(s, 'n_a')).toEqual({ y: 20 });
    expect(props(s, 'n_b')).toEqual({ x: 100 });
    expect(recorded(s)).toEqual([400, 0, 600, 50]);
    expect(errors(s)).toEqual([]);

    ungrouped(s, ['n_new']);
    expect(s.serialize('scr_home')).toBe(before);
  });

  it('moves an action inside a layer that moves itself', () => {
    const tap = (value: number): JsonObject[] => [
      { on: 'click', do: [{ action: 'setProperty', target: 'n_a', prop: 'x', value }] },
    ];
    const s = screen([group('p', { x: 40 }, [node('a', { x: 200 }, { triggers: tap(260) })])]);
    grouped(s, ['n_a']);
    expect(findNode(data(s), 'n_a')?.node['triggers']).toEqual(tap(60));
    ungrouped(s, ['n_p', 'n_new']);
    expect(findNode(data(s), 'n_a')?.node['triggers']).toEqual(tap(300));
    expect(props(s, 'n_a')).toEqual({ x: 240 });
    expect(children(s, 'n_root')).toEqual(['n_a']);
  });

  it('keeps a binding whole: the group then starts at the edge of the parent', () => {
    const x = { $bind: 'data.vehicle.speed * 4', fallback: 0, smoothMs: 150 };
    const s = screen([node('a', { x, y: 40 }), node('b', { x: 300, y: 80 })]);
    grouped(s, ['n_a', 'n_b']);
    expect(props(s, 'n_new')).toEqual({ y: 40 });
    expect(props(s, 'n_a')).toEqual({ x });
    expect(props(s, 'n_b')).toEqual({ x: 300, y: 40 });

    // What a state writes can be bound, too.
    const t = screen([node('a', { x: 200 }), node('b', { x: 300 })], records(x));
    grouped(t, ['n_a', 'n_b']);
    expect(props(t, 'n_new')).toEqual({});
    expect(recorded(t)).toEqual([x, 200, 800, 250]);
  });

  it.each<[string, JsonValue, JsonValue, JsonValue]>([
    ['a name', { $bind: 'param.left' }, 40, { $bind: 'param.left + 40' }],
    [
      'a sum',
      { $bind: 'a + b', fallback: 5, smoothMs: 80 },
      -40,
      { $bind: '(a + b) - 40', fallback: -35, smoothMs: 80 },
    ],
    [
      'two bindings',
      { $bind: 'min(a, 3)', fallback: 1 },
      { $bind: 'a ? 1 : 2', fallback: 2 },
      { $bind: 'min(a, 3) + (a ? 1 : 2)', fallback: 3 },
    ],
    ['one fallback', { $bind: 'a', fallback: 1 }, { $bind: 'b' }, { $bind: 'a + b' }],
    ['nothing to add', { $token: 'space.left' }, 0, { $token: 'space.left' }],
    ['a token, which is measured', { $token: 'space.left' }, 40, 72],
  ])('ungroups %s', (_, child, outer, expected) => {
    const s = screen([group('g', { x: outer }, [node('a', { x: child })])]);
    ungrouped(s, ['n_g'], { n_g: box(40, 0), n_a: box(32, 0) });
    expect(props(s, 'n_a')).toEqual({ x: expected });
  });
});

describe('07.3 grouping in a stack or grid', () => {
  const three = (layout: Props, each: Props[] = [{}, {}, {}]): Store =>
    screen(
      [
        group(
          's',
          layout,
          ['a', 'b', 'c'].map((n, i) => node(n, { width: 100, height: 50, ...each[i] })),
        ),
      ],
      records(600),
    );
  const row = { n_a: box(10, 10), n_b: box(120, 10), n_c: box(230, 10) };

  it('gives the layers the places that the stack gave them', () => {
    const s = three({ layout: 'stack', direction: 'row', gap: 10, padding: 10 });
    grouped(s, ['n_b', 'n_c'], { boxes: row });
    expect(children(s, 'n_s')).toEqual(['n_a', 'n_new']);
    expect(props(s, 'n_new')).toEqual({});
    expect(props(s, 'n_b')).toEqual({ width: 100, height: 50 });
    expect(props(s, 'n_c')).toEqual({ x: 110, width: 100, height: 50 });
  });

  it('drops recorded places, which did nothing there', () => {
    const s = three({ layout: 'stack', direction: 'row' }, [{ x: 7, y: 9 }, {}, {}]);
    grouped(s, ['n_a', 'n_b'], { boxes: row });
    expect(props(s, 'n_a')).toEqual({ width: 100, height: 50 });
    expect(recorded(s)).toEqual([250]);
    expect(errors(s)).toEqual([]);
  });

  it('needs the boxes', () => {
    const s = three({ layout: 'stack' });
    expect(() => s.apply(groupNodes('scr_home', ['n_a']))).toThrow(/pass boxes/);
    expect(() => s.apply(ungroupNodes('scr_home', ['n_s']))).toThrow(/pass boxes/);
  });

  it('sizes that the stack gave become numbers, but across the stack the group fills', () => {
    const fill = { width: 'fill', height: 'fill' };
    const s = three({ layout: 'stack', width: 400, height: 300 }, [{}, fill, { height: 'hug' }]);
    grouped(s, ['n_b', 'n_c'], { boxes: { n_b: box(0, 50, 400, 200), n_c: box(0, 250, 100, 0) } });
    expect(props(s, 'n_new')).toEqual({ width: 'fill' });
    expect(props(s, 'n_b')).toEqual({ width: 'fill', height: 200 });
    expect(props(s, 'n_c')).toEqual({ y: 200, width: 100, height: 'hug' });
    // And back.
    ungrouped(s, ['n_new'], {
      n_new: box(0, 50, 400, 200),
      n_b: box(0, 0, 400, 200),
      n_c: box(0, 200, 100, 0),
    });
    expect(children(s, 'n_s')).toEqual(['n_a', 'n_b', 'n_c']);
    expect(props(s, 'n_b')).toEqual({ width: 'fill', height: 200 });
  });

  it('takes over their alignment', () => {
    const end = { alignSelf: 'end' };
    const s = three({ layout: 'stack' }, [{}, end, end]);
    grouped(s, ['n_b', 'n_c'], { boxes: { n_b: box(300, 50), n_c: box(300, 100) } });
    expect(props(s, 'n_new')).toEqual(end);
  });

  it('in layers that are aligned differently, starts or ends where they do', () => {
    const row = { layout: 'stack', direction: 'row', alignItems: 'center', height: 200 };
    const [start, end] = [{ alignSelf: 'start' }, { alignSelf: 'end' }];
    const made = (layout: Props, b: Props, c: Props, y: [number, number]): unknown => {
      const s = three(layout, [{}, b, c]);
      grouped(s, ['n_b', 'n_c'], { boxes: { n_b: box(100, y[0]), n_c: box(200, y[1]) } });
      return props(s, 'n_new');
    };
    expect(made(row, start, {}, [0, 75])).toEqual(start);
    expect(made(row, {}, end, [75, 150])).toEqual(end);
    expect(made(row, start, end, [0, 150])).toEqual(start);
    // One says itself what the other has from the stack.
    expect(made(row, {}, { alignSelf: 'center' }, [75, 75])).toEqual({ alignSelf: 'center' });
    expect(made({ ...row, alignItems: 'stretch' }, {}, end, [0, 150])).toEqual(start);
  });

  /** A box in the cells of a grid from this line on, with 100 × 50 px each. */
  const inCells = (column: number, row: number, more: Partial<Bounds> = {}, columnSpan = 1) => {
    const [x, y] = [(column - 1) * 100, (row - 1) * 50];
    return { ...box(x, y), ...more, cells: { column, columnSpan, row, rowSpan: 1, x, y } };
  };

  it('takes over their cells of a grid', () => {
    const grid = { layout: 'grid', gridColumns: ['100', '100'] };
    const cells = { n_a: inCells(1, 1), n_b: inCells(2, 1), n_c: inCells(1, 2) };
    const s = three(grid);
    grouped(s, ['n_a', 'n_b'], { boxes: cells });
    expect(props(s, 'n_new')).toEqual({ gridColumnSpan: 2 });
    const t = three(grid);
    grouped(t, ['n_a', 'n_b', 'n_c'], { boxes: cells });
    expect(props(t, 'n_new')).toEqual({ gridColumnSpan: 2, gridRowSpan: 2 });
    const at = (gridColumn: number, more: Props = {}): Props => ({ gridColumn, ...more });
    const u = three(grid, [{}, at(2, { gridColumnSpan: 2 }), at(5)]);
    grouped(u, ['n_b', 'n_c'], { boxes: { n_b: inCells(2, 1, {}, 2), n_c: inCells(5, 2) } });
    expect(props(u, 'n_new')).toEqual({ gridColumn: 2, gridColumnSpan: 4, gridRowSpan: 2 });
  });

  it('fills the cells when each layer is aligned in one of its own', () => {
    const grid = { layout: 'grid', gridColumns: ['100', '100'] };
    const middle = { alignSelf: 'center', width: 40 };
    const s = three(grid, [middle, { ...middle, width: 60 }]);
    const boxes = {
      n_a: inCells(1, 1, { x: 30, width: 40 }),
      n_b: inCells(2, 1, { x: 120, width: 60 }),
    };
    grouped(s, ['n_a', 'n_b'], { boxes });
    expect(props(s, 'n_new')).toEqual({ gridColumnSpan: 2 });
    expect(props(s, 'n_a')).toEqual({ ...middle, x: 30, height: 50 });
    expect(props(s, 'n_b')).toEqual({ alignSelf: 'center', x: 120, width: 60, height: 50 });
    // In the cell of one of them it goes on being in the middle.
    const t = three(grid, [middle]);
    grouped(t, ['n_a'], { boxes });
    expect(props(t, 'n_new')).toEqual({ alignSelf: 'center' });
    expect(props(t, 'n_a')).toEqual({ ...middle, height: 50 });
  });

  it('a layer that a grid stretches keeps the size of its cell', () => {
    const text = node('t', { alignH: 'center' }, { type: 'text' });
    const grid = group('s', { layout: 'grid', gridColumns: ['300'] }, [text]);
    const boxes = { n_t: { ...box(0, 0, 300, 200), cells: inCells(1, 1).cells } };
    const s = screen([grid]);
    grouped(s, ['n_t'], { boxes });
    expect(props(s, 'n_t')).toEqual({ alignH: 'center', width: 300, height: 200 });
    const t = screen([grid]);
    ungrouped(t, ['n_s'], { ...boxes, n_s: box(0, 0, 300, 200) });
    expect(props(t, 'n_t')).toEqual({ alignH: 'center', width: 300, height: 200 });
  });

  it('a hidden layer has no place there, and goes to the corner', () => {
    const s = three({ layout: 'stack' }, [{}, {}, { visible: false, x: 5, height: 'fill' }]);
    grouped(s, ['n_b', 'n_c'], { boxes: { n_b: box(0, 50) } });
    expect(props(s, 'n_c')).toEqual({ visible: false, width: 100, height: 'fill' });
  });

  it('in a stack that is as large as its content the group fills only around shapes', () => {
    const line = { width: 'fill', height: 2 };
    const s = three({ layout: 'stack' }, [{}, line, { width: 80 }]);
    const boxes = { n_a: box(0, 0), n_b: box(0, 50, 100, 2), n_c: box(0, 52, 80) };
    grouped(s, ['n_b', 'n_c'], { boxes });
    expect(props(s, 'n_new')).toEqual({ width: 'fill' });
    // What such a stack measures in a group would not count any more in the new one.
    const panel = group('b', { width: 'fill' }, [node('d', { width: 90 })]);
    const t = screen([group('s', { layout: 'stack' }, [node('a', { width: 40 }), panel])]);
    grouped(t, ['n_b'], { boxes: { n_b: box(0, 50, 90) } });
    expect(props(t, 'n_new')).toEqual({});
    expect(props(t, 'n_b')).toEqual({ width: 90 });
  });

  it('what hangs over the stack comes along without a part in its size', () => {
    const badge = { ignoreLayout: true, x: 90, y: 70, width: 300, constraintH: 'right' };
    const s = three({ layout: 'stack' }, [{}, { width: 'fill' }, badge]);
    const boxes = { n_a: box(0, 0), n_b: box(0, 50), n_c: box(90, 70, 300) };
    grouped(s, ['n_b', 'n_c'], { boxes });
    expect(props(s, 'n_new')).toEqual({ width: 100, height: 50 });
    expect(props(s, 'n_b')).toEqual({ height: 50 });
    const { constraintH: _, ...rest } = badge;
    expect(props(s, 'n_c')).toEqual({ ...rest, y: 20, height: 50 });
    ungrouped(s, ['n_new'], { ...boxes, n_new: box(0, 50), n_c: box(90, 20, 300) });
    expect(props(s, 'n_c')).toEqual({ ...rest, height: 50 });
  });

  it('constraints inside a layer that has grown have placed its content', () => {
    const pill = group('pill', { x: 20, width: 60, constraintH: 'leftRight' }, [
      node('dot', { x: { $bind: 'data.vehicle.speed' }, width: 8, constraintH: 'right' }),
    ]);
    const card = group('b', { width: 100, height: 50, grow: 1 }, [
      node('a', { x: 80, constraintH: 'right' }),
      node('mid', { x: 40, constraintH: 'center' }),
      node('left', { x: 5 }),
      pill,
    ]);
    const s = screen(
      [group('s', { layout: 'stack', direction: 'row', width: 400 }, [card, node('c')])],
      records(70),
    );
    const before = s.serialize('scr_home');
    grouped(s, ['n_b', 'n_c'], { boxes: { n_b: box(0, 0, 300), n_c: box(300, 0) } });
    expect(props(s, 'n_b')).toEqual({ width: 300, height: 50 });
    expect(props(s, 'n_a')).toEqual({ x: 280, constraintH: 'right' });
    expect(props(s, 'n_mid')).toEqual({ x: 140, constraintH: 'center' });
    expect(props(s, 'n_left')).toEqual({ x: 5 });
    expect(props(s, 'n_pill')).toEqual({ x: 20, width: 260, constraintH: 'leftRight' });
    const x = { $bind: 'data.vehicle.speed + 200' };
    expect(props(s, 'n_dot')).toEqual({ x, width: 8, constraintH: 'right' });
    // Also where a state, an animation or a trigger puts them.
    expect(recorded(s)).toEqual([270, 400, 1000, 450]);
    s.undo();
    expect(s.serialize('scr_home')).toBe(before);
    // The same when the stack around it is dissolved.
    ungrouped(s, ['n_s'], { n_s: box(0, 0, 400), n_b: box(0, 0, 300), n_c: box(300, 0) });
    expect(props(s, 'n_a')).toEqual({ x: 280, constraintH: 'right' });
    expect(recorded(s)).toEqual([270, 400, 1000, 450]);
  });

  it('layers that the stack does not place stay out of it', () => {
    const free = { ignoreLayout: true, x: 40, y: 60 };
    const s = three({ layout: 'stack' }, [{}, free, { ...free, x: 90 }]);
    grouped(s, ['n_b', 'n_c']);
    expect(props(s, 'n_new')).toEqual(free);
    ungrouped(s, ['n_new']);
    expect(props(s, 'n_c')).toEqual({ ...free, x: 90, width: 100, height: 50 });
  });

  it('ungrouping a stack leaves its layers where it had put them', () => {
    const s = screen(
      [group('s', { layout: 'stack', x: 50, y: 60, gap: 10 }, [node('a'), node('b', { x: 7 })])],
      records(600),
    );
    ungrouped(s, ['n_s'], { n_s: box(50, 60, 100, 110), n_a: box(0, 0), n_b: box(0, 60) });
    expect(props(s, 'n_a')).toEqual({ x: 50, y: 60, height: 50 });
    expect(props(s, 'n_b')).toEqual({ x: 50, y: 120, height: 50 });
    expect(recorded(s)).toEqual([250]);
  });

  it('ungrouping in a stack hands the layers to it', () => {
    const inner = group('g', { x: 9 }, [node('a', { x: 5 }), node('b', { width: 'fill' })]);
    const s = screen([group('s', { layout: 'stack' }, [inner])]);
    ungrouped(s, ['n_g'], { n_g: box(0, 0, 200, 50), n_a: box(5, 0), n_b: box(0, 0, 200) });
    expect(children(s, 'n_s')).toEqual(['n_a', 'n_b']);
    expect(props(s, 'n_b')).toEqual({ width: 200 });
  });

  it('wraps layers in a stack: in the given order, at the place of the first', () => {
    const x = { $bind: 'data.vehicle.speed' };
    const s = screen([node('a', { x, y: 40 }), node('b', { x: 20, y: 80 })]);
    grouped(s, ['n_a', 'n_b'], {
      boxes: { n_a: box(60, 40), n_b: box(20, 80) },
      props: { layout: 'stack', direction: 'row', gap: 8 },
      order: ['n_b', 'n_a'],
      label: 'Wrap in stack',
    });
    expect(props(s, 'n_new')).toEqual({ layout: 'stack', direction: 'row', gap: 8, x: 20, y: 40 });
    expect(children(s, 'n_new')).toEqual(['n_b', 'n_a']);
    expect(s.history().entries.at(-1)?.label).toBe('Wrap in stack');
  });
});

describe('05.4.1 on other screen sizes grouped layers move as before', () => {
  const pair = (a: Props, b: Props): Store =>
    screen([node('a', { x: 1000, ...a }), node('b', { x: 1120, ...b })]);

  it('a constraint that all share goes over to the group, and back', () => {
    const right = { constraintH: 'right' };
    const s = pair(right, right);
    // On a larger screen they are further right than they say.
    grouped(s, ['n_a', 'n_b'], { boxes: { n_a: box(1640, 0), n_b: box(1760, 0) } });
    expect(props(s, 'n_new')).toEqual({ x: 1000, constraintH: 'right' });
    expect(props(s, 'n_b')).toEqual({ x: 120, constraintH: 'right' });
    ungrouped(s, ['n_new']);
    expect(props(s, 'n_b')).toEqual({ x: 1120, constraintH: 'right' });
  });

  it('a group that grows with the screen needs a size of its own', () => {
    const grow = { constraintH: 'leftRight', constraintV: 'scale', y: 10, height: 30 };
    const s = pair(grow, grow);
    grouped(s, ['n_a', 'n_b']);
    expect(props(s, 'n_new')).toEqual({
      x: 1000,
      y: 10,
      width: 220,
      height: 30,
      constraintH: 'leftRight',
      constraintV: 'scale',
    });
    ungrouped(s, ['n_new']);
    expect(props(s, 'n_a')).toEqual({ x: 1000, ...grow });
  });

  it('different constraints leave the places on the shown screen', () => {
    const s = pair({}, { constraintH: 'leftRight' });
    grouped(s, ['n_a', 'n_b'], { boxes: { n_a: box(1000, 0), n_b: box(1120, 0, 740) } });
    expect(props(s, 'n_new')).toEqual({ x: 1000 });
    expect(props(s, 'n_b')).toEqual({ x: 120, width: 740, constraintH: 'leftRight' });
  });

  it('a group around a layer that fills the screen fills it too', () => {
    const s = pair({ width: 'fill' }, { constraintH: 'right', y: 30 });
    grouped(s, ['n_a', 'n_b']);
    expect(props(s, 'n_new')).toEqual({ width: 'fill' });
    expect(props(s, 'n_a')).toEqual({ x: 1000, width: 'fill' });
    expect(props(s, 'n_b')).toEqual({ x: 1120, y: 30, constraintH: 'right' });
    ungrouped(s, ['n_new']);
    expect(props(s, 'n_a')).toEqual({ x: 1000, width: 'fill' });
    expect(props(s, 'n_b')).toEqual({ x: 1120, y: 30, constraintH: 'right' });
  });

  it('a layer that fills a group which hugs keeps its size', () => {
    const s = screen([group('g', {}, [node('a', { width: 'fill' }), node('b', { width: 300 })])]);
    grouped(s, ['n_a', 'n_b'], { boxes: { n_a: box(0, 0, 300), n_b: box(0, 0, 300) } });
    expect(props(s, 'n_a')).toEqual({ width: 300 });
    ungrouped(s, ['n_new', 'n_g']);
    expect(children(s, 'n_root')).toEqual(['n_a', 'n_b']);
    // Alone it did not count for the size of the group, and still does not.
    const t = screen([group('g', {}, [node('a', { width: 'fill' }), node('b', { width: 300 })])]);
    grouped(t, ['n_a']);
    expect(props(t, 'n_new')).toEqual({ width: 'fill' });
    expect(props(t, 'n_a')).toEqual({ width: 'fill' });
  });

  it('a layer that fills a group follows the screen as the group did', () => {
    const outer = { x: 40, width: 300, height: 200, constraintH: 'leftRight' };
    const s = screen([
      group('g', outer, [
        node('a', { width: 'fill' }),
        node('b', { x: 200, constraintH: 'right' }),
        node('c'),
      ]),
    ]);
    ungrouped(s, ['n_g']);
    expect(props(s, 'n_a')).toEqual({ x: 40, width: 300, constraintH: 'leftRight' });
    expect(props(s, 'n_b')).toEqual({ x: 240, constraintH: 'right' });
    expect(props(s, 'n_c')).toEqual({ x: 40 });
  });

  it('a constraint that did nothing in the group does nothing after it', () => {
    const s = screen([group('g', { x: 40 }, [node('a', { x: 5, constraintH: 'right' })])]);
    ungrouped(s, ['n_g']);
    expect(props(s, 'n_a')).toEqual({ x: 45 });
  });
});

describe('07.13 a component made of layers', () => {
  const make = (s: Store, ids: string[], boxes?: Boxes): void => {
    const cmd = createComponentFromSelection('scr_home', ids, {
      name: 'Card',
      id: 'cmp_card',
      rng: createSeededRng(1),
      ...(boxes && { boxes }),
    });
    applyWithUndoCheck(s, cmd);
  };
  const instance = (s: Store): JsonObject | undefined => {
    const found = JSON.stringify(data(s)).match(/"id":"(n_\w+)","type":"instance"/)?.[1];
    return found === undefined ? undefined : findNode(data(s), found)?.node;
  };

  it('from a stack: the layers keep their places, and the instance takes their slot', () => {
    const s = screen([
      group('s', { layout: 'stack', direction: 'row' }, [node('a'), node('b'), node('c')]),
    ]);
    make(s, ['n_b', 'n_c'], { n_b: box(100, 0), n_c: box(200, 0) });
    expect(props(s, 'n_root', 'cmp_card')).toEqual({ width: 200, height: 50 });
    expect(props(s, 'n_c', 'cmp_card')).toEqual({ x: 100, height: 50 });
    expect(instance(s)?.['props'] ?? {}).toEqual({});
  });

  it('follows the screen size as its layers did', () => {
    const right = { constraintH: 'right', width: 100, height: 50 };
    const s = screen([node('a', { x: 1000, ...right }), node('b', { x: 1120, ...right })]);
    make(s, ['n_a', 'n_b']);
    expect(instance(s)?.['props']).toEqual({ x: 1000, constraintH: 'right' });
    expect(props(s, 'n_root', 'cmp_card')).toEqual({ width: 220, height: 50 });

    const t = screen([node('a', { width: 'fill', height: 'fill' }), node('b', { x: 40, y: 30 })]);
    make(t, ['n_a', 'n_b']);
    expect(instance(t)?.['props']).toEqual({ width: 'fill', height: 'fill' });
    expect(props(t, 'n_root', 'cmp_card')).toEqual({ width: 1280, height: 720 });
  });
});

describe('04.2 copies refer to each other', () => {
  const button = (target: string): JsonObject =>
    node(
      'btn',
      { x: 5 },
      {
        triggers: [
          { on: 'click', do: [{ action: 'setProperty', target, prop: 'visible', value: true }] },
        ],
      },
    );
  const label = node(
    'label',
    { width: { $bind: "self.width + nodes.lamp.width + nodes['btn'].x + nodes.other.x" } },
    { type: 'text' },
  );
  const panel = (): JsonObject[] => [button('n_lamp/n_part'), node('lamp'), label];
  /** Target of the button and binding of the label among `nodes`. */
  const refs = (nodes: JsonObject[]): unknown[] => {
    const [btn, , text] = nodes as [JsonObject, JsonObject, JsonObject];
    const [trigger] = btn['triggers'] as { do: { target: string }[] }[];
    return [trigger!.do[0]!.target, (text['props'] as { width: { $bind: string } }).width.$bind];
  };

  it('pasted layers in one step, on top, with free names', () => {
    const s = screen([group('g', {}, panel()), node('other')]);
    const cmd = pasteNodes('scr_home', 'n_root', panel(), { offset: { x: 10, y: 10 } });
    applyWithUndoCheck(s, cmd);
    expect(cmd.label).toBe('Paste 3 nodes');
    expect(s.history().applied).toBe(1);
    const [btn, lamp, text] = cmd.result.newIds as [string, string, string];
    expect(children(s, 'n_root')).toEqual(['n_g', 'n_other', btn, lamp, text]);
    const pasted = [btn, lamp, text].map((id) => findNode(data(s), id)!.node);
    expect(pasted.map((n) => n['name'])).toEqual(['btn_2', 'lamp_2', 'label_2']);
    expect(pasted.map((n) => (n['props'] as JsonObject)['x'])).toEqual([15, 10, 10]);
    expect(refs(pasted)).toEqual([
      `${lamp}/n_part`,
      "self.width + nodes.lamp_2.width + nodes['btn_2'].x + nodes.other.x",
    ]);
    // The originals still work on each other.
    expect(refs(findNode(data(s), 'n_g')!.node['children'] as JsonObject[])).toEqual([
      'n_lamp/n_part',
      "self.width + nodes.lamp.width + nodes['btn'].x + nodes.other.x",
    ]);
  });

  it('duplicated layers, also when they are not in one group', () => {
    const s = screen([...panel(), node('other')]);
    const cmd = duplicateNodes('scr_home', ['n_btn', 'n_lamp', 'n_label']);
    applyWithUndoCheck(s, cmd);
    const copies = cmd.result.newIds.map((id) => findNode(data(s), id)!.node);
    expect(refs(copies)).toEqual([
      `${cmd.result.newIds[1]}/n_part`,
      "self.width + nodes.lamp_2.width + nodes['btn_2'].x + nodes.other.x",
    ]);
    // A button copied alone goes on working on the lamp that is there.
    const alone = duplicateNodes('scr_home', ['n_btn']);
    s.apply(alone);
    const copy = findNode(data(s), alone.result.newIds[0]!)!.node;
    expect(JSON.stringify(copy)).toContain('"target":"n_lamp/n_part"');
  });

  it('names that swap are not renamed twice', () => {
    const swap = (name: string, other: string): JsonObject =>
      node(name, { x: { $bind: `nodes.${name}.width + nodes.${other}.width` } });
    const s = screen([node('a'), node('a_2')]);
    const cmd = pasteNodes('scr_home', 'n_root', [swap('a', 'a_2'), swap('a_2', 'a')]);
    applyWithUndoCheck(s, cmd);
    const binds = cmd.result.newIds.map((id) => findNode(data(s), id)!.node);
    const names = binds.map((n) => String(n['name']));
    expect(binds.map((n) => (n['props'] as { x: { $bind: string } }).x.$bind)).toEqual([
      `nodes.${names[0]}.width + nodes.${names[1]}.width`,
      `nodes.${names[1]}.width + nodes.${names[0]}.width`,
    ]);
  });

  it('an offset moves only what is not placed by a binding, token or stack', () => {
    const x = { $bind: 'data.vehicle.speed' };
    const s = screen([group('s', { layout: 'stack' }, [node('a')]), node('b', { x, y: 3 })]);
    const cmd = duplicateNodes('scr_home', ['n_a', 'n_b'], { offset: { x: 10, y: 10 } });
    applyWithUndoCheck(s, cmd);
    expect(cmd.result.newIds.map((id) => props(s, id))).toEqual([{}, { x, y: 13 }]);
  });

  it('refuses what cannot go there, without a change', () => {
    const s = screen([node('a')]);
    const before = s.serialize('scr_home');
    const scene = { id: 'n_x', type: 'model', name: 'x' };
    expect(() => s.apply(pasteNodes('scr_home', 'n_root', [node('b'), scene]))).toThrow(
      /cannot go/,
    );
    expect(() => s.apply(pasteNodes('scr_home', 'n_a', [node('b')]))).toThrow(/cannot have/);
    expect(s.serialize('scr_home')).toBe(before);
    expect(s.canUndo()).toBe(false);
  });
});
