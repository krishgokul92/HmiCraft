/**
 * Layout after a change (05 § 5.4): only what the change touches is laid out again. What comes out
 * must be what the changed document gives when it is loaded: some cases one by one, then random
 * screens that go through random changes, with every box compared with that of a new player.
 */
import { applyPatch, type DocPatchOp } from '@hmicraft/runtime-core';
import { describe, expect, it } from 'vitest';

import { bundle, component, loadPlayer, node, screen, type TestPlayer } from './test-utils';

interface TestNode {
  id: string;
  type: string;
  props?: Record<string, unknown>;
  children?: TestNode[];
  [field: string]: unknown;
}

/** Numbers from 0 to 1, always the same for a seed. */
function randomOf(seed: number): () => number {
  let a = seed * 0x9e3779b1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Maker {
  private count = 0;
  constructor(readonly rnd: () => number) {}

  int(from: number, to: number): number {
    return from + Math.floor(this.rnd() * (to - from + 1));
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.rnd() * list.length)] as T;
  }
  chance(p: number): boolean {
    return this.rnd() < p;
  }

  /** A value for a prop. Undefined: the prop goes. */
  value(type: string, prop: string): unknown {
    const box = type !== 'rect';
    switch (prop) {
      case 'width':
      case 'height':
        return this.pick([this.int(10, 300), this.int(10, 300), 'fill', box ? 'hug' : 'fill']);
      case 'x':
      case 'y':
        return this.int(-50, 300);
      case 'constraintH':
        return this.pick(['left', 'right', 'leftRight', 'center', 'scale']);
      case 'constraintV':
        return this.pick(['top', 'bottom', 'topBottom', 'center', 'scale']);
      case 'visible':
        return this.chance(0.5) ? false : undefined;
      case 'ignoreLayout':
        return this.chance(0.5) ? true : undefined;
      case 'grow':
      case 'shrink':
        return this.chance(0.5) ? 1 : undefined;
      case 'alignSelf':
        return this.pick([undefined, 'start', 'center', 'end', 'stretch']);
      case 'minWidth':
      case 'maxWidth':
      case 'minHeight':
      case 'maxHeight':
        return this.chance(0.5) ? this.int(20, 200) : undefined;
      case 'layout':
        return this.pick(['absolute', 'stack', 'stack', 'grid']);
      case 'direction':
        return this.pick(['row', 'column']);
      case 'gap':
        return this.pick([undefined, 0, 8, 12]);
      case 'padding':
        return this.pick([undefined, 5, [1, 2, 3, 4]]);
      case 'alignItems':
        return this.pick(['start', 'center', 'end', 'stretch']);
      case 'justifyContent':
        return this.pick(['start', 'center', 'end', 'spaceBetween']);
      case 'wrap':
        return this.chance(0.3) ? true : undefined;
      case 'gridColumns':
        return this.pick([['auto', 'auto'], ['1fr', '1fr'], ['80', '1fr'], undefined]);
      case 'text':
        return 'abcdefghij klmnopqrst uvw'.slice(0, this.int(1, 25));
      case 'items':
        return Array.from({ length: this.int(0, 4) }, () => this.value('text', 'text'));
      case 'virtualize':
        return this.chance(0.3) ? true : undefined;
      default:
        return undefined;
    }
  }

  static readonly any = [
    ...['x', 'y', 'width', 'height', 'constraintH', 'constraintV', 'visible', 'ignoreLayout'],
    ...['grow', 'shrink', 'alignSelf', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight'],
  ];
  static readonly group = [
    ...['layout', 'layout', 'direction', 'gap', 'padding', 'alignItems', 'justifyContent', 'wrap'],
    'gridColumns',
  ];

  static readonly list = ['items', 'items', 'items', 'virtualize'];

  propsOf(type: string): readonly string[] {
    if (type === 'group') return [...Maker.any, ...Maker.group, ...Maker.group];
    if (type === 'repeater') return [...Maker.any, ...Maker.group, ...Maker.list, ...Maker.list];
    return type === 'text' ? [...Maker.any, 'text', 'text', 'text'] : Maker.any;
  }

  node(depth: number): TestNode {
    const id = `n_${this.count++}`;
    const kinds = ['rect', 'rect', 'text', 'instance', 'repeater'];
    const type = depth < 3 && this.chance(0.5) ? 'group' : this.pick(kinds);
    const props: Record<string, unknown> = { x: this.int(0, 200), y: this.int(0, 200) };
    if (type === 'text') props['text'] = this.value(type, 'text');
    if (type === 'repeater') props['items'] = this.value(type, 'items');
    if (type === 'rect' || this.chance(0.3)) {
      props['width'] = this.value(type, 'width');
      props['height'] = this.value(type, 'height');
    }
    if (type === 'group') {
      props['layout'] = this.value(type, 'layout');
      if (this.chance(0.5)) props['direction'] = 'row';
    }
    for (const prop of this.propsOf(type)) {
      if (!this.chance(0.12)) continue;
      const v = this.value(type, prop);
      if (v !== undefined) props[prop] = v;
    }
    if (type === 'instance')
      return node(id, type, props, undefined, {
        component: this.pick(['cmp_row', 'cmp_free', 'cmp_fill']),
        params: { label: this.value('text', 'text') },
      }) as TestNode;
    if (type === 'repeater')
      return node(id, type, props, undefined, {
        template: this.pick(['cmp_row', 'cmp_free']),
        itemParams: { label: { $bind: 'item' } },
      }) as TestNode;
    if (type !== 'group') return node(id, type, props) as TestNode;
    const children = Array.from({ length: this.int(1, 4) }, () => this.node(depth + 1));
    return node(id, type, props, children) as TestNode;
  }
}

const label = { params: { label: { type: 'string', default: 'Label' } } };
const text = (id: string, props: Record<string, unknown> = {}) =>
  node(id, 'text', { text: { $bind: 'param.label' }, ...props });
const COMPONENTS = [
  component(
    'cmp_row',
    node('c_row', 'group', { layout: 'stack', direction: 'row', gap: 4, padding: 3 }, [
      node('c_dot', 'rect', { width: 10, height: 'fill' }),
      text('c_text'),
    ]),
    label,
  ),
  component(
    'cmp_free',
    node('c_free', 'group', {}, [
      text('c_a', { x: 5, y: 5 }),
      node('c_back', 'rect', { width: 'fill', height: 4 }),
    ]),
    label,
  ),
  component(
    'cmp_fill',
    node('c_fill', 'group', { width: 'fill', height: 40 }, [
      text('c_b', { x: 5, constraintH: 'right' }),
    ]),
    label,
  ),
];

interface Place {
  readonly node: TestNode;
  readonly path: string;
}

/** Every node of a screen below its root, with its path. */
function nodesOf(root: TestNode): Place[] {
  const out: Place[] = [];
  const visit = (n: TestNode, path: string): void => {
    n.children?.forEach((c, i) => {
      const at = `${path}/children/${i}`;
      out.push({ node: c, path: at });
      visit(c, at);
    });
  };
  visit(root, '/root');
  return out;
}

/** A random change of a screen, as a patch. */
function change(make: Maker, root: TestNode): DocPatchOp[] {
  const all = nodesOf(root);
  const { node: n, path } = make.pick(all);
  const kind = make.rnd();
  if (kind < 0.7) {
    if (n.type === 'instance' && make.chance(0.4))
      return [
        {
          op: 'replace',
          path: `${path}/params/label`,
          value: make.value('text', 'text') as string,
        },
      ];
    const prop = make.pick(make.propsOf(n.type));
    const value = make.value(n.type, prop);
    const has = n.props !== undefined && Object.hasOwn(n.props, prop);
    if (value === undefined) return has ? [{ op: 'remove', path: `${path}/props/${prop}` }] : [];
    return [{ op: has ? 'replace' : 'add', path: `${path}/props/${prop}`, value: value as never }];
  }
  if (kind < 0.8) return [{ op: 'remove', path }];
  const groups = all.filter((p) => p.node.type === 'group');
  const inside = (p: Place): boolean => `${p.path}/`.startsWith(`${path}/`);
  const targets = groups.filter((p) => !inside(p));
  if (kind < 0.9 || targets.length === 0) {
    const to = groups.length > 0 ? make.pick(groups) : undefined;
    const list = to ? `${to.path}/children` : '/root/children';
    const at = make.int(0, (to?.node ?? root).children?.length ?? 0);
    return [{ op: 'add', path: `${list}/${at}`, value: make.node(2) as never }];
  }
  // Into another group: first added there, at the end, so that the path to remove holds.
  const to = make.pick(targets);
  const at = to.node.children?.length ?? 0;
  return [
    { op: 'add', path: `${to.path}/children/${at}`, value: n as never },
    { op: 'remove', path },
  ];
}

/** What takes a change of one prop back: most layers that change do so to and fro. */
function backOf(op: DocPatchOp, doc: unknown): DocPatchOp[] {
  if (op.path.includes('/children/') && !/\/(props|params)\//.test(op.path)) return [];
  let old = doc as Record<string, unknown> | undefined;
  for (const key of op.path.split('/').slice(1)) old = old?.[key] as typeof old;
  if (op.op === 'add') return [{ op: 'remove', path: op.path }];
  return [{ op: op.op === 'remove' ? 'add' : 'replace', path: op.path, value: old as never }];
}

const S = 'root/scr_main@0';

type Box = ReturnType<TestPlayer['player']['getLayoutBox']>;

/** Stacks are calculated with 32-bit numbers: the last digits depend on the way there. */
const same = (a: Box, b: Box): boolean =>
  a === null || b === null
    ? a === b
    : (['x', 'y', 'width', 'height'] as const).every((k) => Math.abs(a[k] - b[k]) < 0.01);

const IN_COMPONENTS = ['c_row', 'c_dot', 'c_text', 'c_free', 'c_a', 'c_back', 'c_fill', 'c_b'];

/** All boxes, with those inside instances and lists. */
function boxesOf(t: TestPlayer, root: TestNode): Record<string, Box> {
  const out: Record<string, Box> = {};
  for (const { node: n } of nodesOf(root)) {
    const inside = n.type === 'repeater' ? [0, 1, 2, 3].map((i) => `${n.id}[${i}]`) : [];
    for (const path of [n.id, ...(n.type === 'instance' ? [n.id] : inside)]) {
      const parts = path === n.id && n.type !== 'instance' ? [''] : IN_COMPONENTS;
      for (const part of ['', ...parts]) {
        const at = part ? `${path}/${part}` : path;
        out[at] = t.player.getLayoutBox(`${S}/${at}`);
      }
    }
  }
  return out;
}

describe('05.4 layout after a change', () => {
  const box = (id: string, props: Record<string, unknown> = {}) =>
    node(id, 'rect', { width: 50, height: 20, ...props });
  const stack = (id: string, children: unknown[], props: Record<string, unknown> = {}) =>
    node(id, 'group', { layout: 'stack', ...props }, children as never);
  const open = (...children: unknown[]) => {
    const { player } = loadPlayer(
      bundle([...COMPONENTS, screen('scr_main', node('n_root', 'group', {}, children as never))]),
    );
    return {
      /** Sets a prop of the node at a path below the root; undefined removes it. */
      set: (path: string, prop: string, value: unknown, op: 'add' | 'replace' = 'add') =>
        player.applyDocChange({
          type: 'docPatch',
          docId: 'scr_main',
          ops: [
            value === undefined
              ? { op: 'remove', path: `/root/${path}/${prop}` }
              : { op, path: `/root/${path}/${prop}`, value: value as never },
          ],
        }),
      box: (id: string) => {
        const b = player.getLayoutBox(`${S}/${id}`);
        return b && [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 10) / 10);
      },
    };
  };

  it('05.4.2 the others close up when a child of a stack hides or leaves the flow', () => {
    const t = open(stack('n_s', [box('n_a'), box('n_b'), box('n_c')]));
    for (const [prop, value] of [
      ['visible', false],
      ['ignoreLayout', true],
    ] as const) {
      expect([t.box('n_c'), t.box('n_s')]).toEqual([
        [0, 40, 50, 20],
        [0, 0, 50, 60],
      ]);
      t.set('children/0/children/1/props', prop, value);
      expect([t.box('n_c'), t.box('n_s')]).toEqual([
        [0, 20, 50, 20],
        [0, 0, 50, 40],
      ]);
      t.set('children/0/children/1/props', prop, undefined);
    }
  });

  it('05.4.2 a stack that hides and shows again has all its children', () => {
    const t = open(stack('n_s', [box('n_a'), stack('n_row', [box('n_b'), box('n_c')])]));
    const all = () => ['n_s', 'n_a', 'n_row', 'n_b', 'n_c'].map(t.box);
    const before = all();
    expect(before).not.toContain(null);
    t.set('children/0/props', 'visible', false);
    expect(all()).toEqual([null, null, null, null, null]);
    t.set('children/0/props', 'visible', undefined);
    expect(all()).toEqual(before);
  });

  it('05.4.2 a component grows with a text in it, and its stack with the component', () => {
    const card = node('n_card', 'instance', {}, undefined, {
      component: 'cmp_free',
      params: { label: 'ab' },
    });
    const t = open(stack('n_s', [card, box('n_b')], { direction: 'row' }));
    const [, , narrow = 0] = t.box('n_card') ?? [];
    expect(t.box('n_b')?.[0]).toBe(narrow);
    t.set('children/0/children/0/params', 'label', 'abcdefghij', 'replace');
    const [, , wide = 0] = t.box('n_card') ?? [];
    expect(wide).toBeGreaterThan(narrow);
    expect(t.box('n_b')?.[0]).toBe(wide);
  });

  it('05.4.2 a stack outside the flow of its stack takes no room there', () => {
    const badge = stack('n_badge', [box('n_dot')], { ignoreLayout: true, x: 5, y: 6 });
    const t = open(stack('n_s', [box('n_a'), badge, box('n_b')]));
    expect([t.box('n_b'), t.box('n_badge')]).toEqual([
      [0, 20, 50, 20],
      [5, 6, 50, 20],
    ]);
    t.set('children/0/children/0/props', 'height', 30, 'replace');
    expect([t.box('n_b'), t.box('n_badge')]).toEqual([
      [0, 30, 50, 20],
      [5, 6, 50, 20],
    ]);
  });

  it('05.4.2 what fills a group follows the size that its stack gives the group', () => {
    const panel = node('n_panel', 'group', { width: 'fill' }, [
      node('n_line', 'rect', { width: 'fill', height: 2 }) as never,
      box('n_a'),
    ]);
    const t = open(stack('n_s', [panel, box('n_wide', { width: 200 })]));
    expect([t.box('n_panel'), t.box('n_line')]).toEqual([
      [0, 0, 200, 20],
      [0, 0, 200, 2],
    ]);
    t.set('children/0/children/0/children/1/props', 'height', 40, 'replace');
    expect([t.box('n_panel'), t.box('n_line')]).toEqual([
      [0, 0, 200, 40],
      [0, 0, 200, 2],
    ]);
    // The stack is as wide as the widest in it, also of what fills it.
    t.set('children/0/children/0/children/1/props', 'width', 300, 'replace');
    expect([t.box('n_s'), t.box('n_line')]).toEqual([
      [0, 0, 300, 60],
      [0, 0, 300, 2],
    ]);
  });

  it('05.4.2 a group that was a stack keeps nothing of it', () => {
    const inner = stack('n_in', [box('n_a')], { padding: 7 });
    const t = open(stack('n_s', [inner, box('n_b')]));
    expect(t.box('n_in')).toEqual([0, 0, 64, 34]);
    t.set('children/0/children/0/props', 'layout', 'absolute', 'replace');
    expect([t.box('n_in'), t.box('n_b')]).toEqual([
      [0, 0, 50, 20],
      [0, 20, 50, 20],
    ]);
  });
});

/** More of them: `LAYOUT_SEEDS=5000 LAYOUT_FIRST=1000`. `LAYOUT_SHOW=1` prints what is wrong. */
const COUNT = Number(process.env['LAYOUT_SEEDS'] ?? 150);
const FIRST = Number(process.env['LAYOUT_FIRST'] ?? 0);

describe('05.4 layout after a change is the layout of the changed document', () => {
  it.each(Array.from({ length: COUNT }, (_, i) => FIRST + i))('random screen %i', (seed) => {
    const make = new Maker(randomOf(seed));
    const children = Array.from({ length: make.int(1, 3) }, () => make.node(0));
    let doc = screen('scr_main', node('n_root', 'group', {}, children), {
      designSize: [800, 600],
    }) as unknown as Record<string, unknown>;
    const load = (d: unknown) => loadPlayer(bundle([...COMPONENTS, structuredClone(d) as never]));
    const live = load(doc);
    let back: DocPatchOp[] = [];
    for (let step = 0; step < 12; step++) {
      const root = doc['root'] as TestNode;
      if (nodesOf(root).length === 0) break;
      const ops = back.length > 0 && make.chance(0.5) ? back : change(make, root);
      if (ops.length === 0) continue;
      back = ops === back || ops.length > 1 ? [] : backOf(ops[0] as DocPatchOp, doc);
      const next = applyPatch(structuredClone(doc), ops) as Record<string, unknown>;
      const done = live.player.applyDocChange({
        type: 'docPatch',
        docId: 'scr_main',
        ops: structuredClone(ops),
      });
      expect(done.ok, JSON.stringify(ops)).toBe(true);
      const fresh = load(next);
      const now = boxesOf(live, next['root'] as TestNode);
      const want = boxesOf(fresh, next['root'] as TestNode);
      const wrong = Object.keys(want).filter((k) => !same(now[k] ?? null, want[k] ?? null));
      fresh.player.dispose();
      if (wrong.length > 0 && process.env['LAYOUT_SHOW']) {
        const show = (n: TestNode, d: number): string =>
          `${'  '.repeat(d)}${n.id} ${n.type} ${String(n['component'] ?? '')} ${JSON.stringify(n.props)} is ${JSON.stringify(now[n.id])} want ${JSON.stringify(want[n.id])}\n${(n.children ?? []).map((c) => show(c, d + 1)).join('')}`;
        console.log(
          `SEED ${seed} step ${step} ${JSON.stringify(ops)}\n${show(next['root'] as TestNode, 0)}`,
        );
      }
      expect(
        Object.fromEntries(wrong.map((k) => [k, now[k]])),
        `step ${step}: ${JSON.stringify(ops)}`,
      ).toEqual(Object.fromEntries(wrong.map((k) => [k, want[k]])));
      doc = next;
    }
    live.player.dispose();
  });
});
