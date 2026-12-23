/**
 * `nodes.<name>` in expressions (06 § 6.4) after a change of the document: what reads a layer by its
 * name must show what the changed document shows when it is loaded.
 */
import { describe, expect, it } from 'vitest';

import { bundle, component, loadPlayer, node, screen, type TestPlayer } from './test-utils';

type Json = Record<string, unknown>;

interface TestNode {
  id: string;
  type: string;
  name?: string;
  props?: Json;
  children?: TestNode[];
  component?: string;
}

const S = 'root/scr_main@0';
const NAMES = ['a', 'b', 'c'];

const layer = (id: string, name: string, x: number, more: Partial<TestNode> = {}): TestNode => ({
  id,
  type: 'rect',
  name,
  props: { x, width: 10, height: 10 },
  ...more,
});

/** One text per name, which shows where the layer of that name is. */
const readers = NAMES.map((name): TestNode => ({
  id: `n_read_${name}`,
  type: 'text',
  name: `read_${name}`,
  props: { text: { $bind: `nodes.${name}.x ?? '--'` } },
}));

const part = (id: string) => component(id, node('n_part', 'group', { width: 20, height: 20 }, []));

const main = (children: TestNode[]) =>
  screen('scr_main', node('n_root', 'group', {}, [...readers, ...children] as never));

function load(mode: string, children: TestNode[]): TestPlayer {
  const t = loadPlayer(
    bundle([main(children), part('cmp_one'), part('cmp_two')]),
    mode === 'play' ? { mode, rootDocId: 'scr_main' } : {},
  );
  t.player.step(16);
  t.player.step(16);
  return t;
}

const shown = ({ player }: TestPlayer) =>
  NAMES.map((name) => player.getDisplayedValue(`${S}/n_read_${name}`, 'text')?.value);

/** What the texts show after `next` takes the place of `first`: as when `next` is loaded. */
function after(mode: string, first: TestNode[], next: TestNode[]): unknown[] {
  const t = load(mode, first);
  t.player.applyDocChange({ type: 'docSet', doc: main(next) });
  t.player.step(16);
  t.player.step(16);
  expect(shown(t)).toEqual(shown(load(mode, next)));
  return shown(t);
}

for (const mode of ['design', 'play']) {
  describe(`06.4 layers by name after an edit (${mode} mode)`, () => {
    const a = layer('n_1', 'a', 5);
    const b = layer('n_2', 'b', 7);

    it('a layer that goes into a group, and out of it', () => {
      const group: TestNode = { id: 'n_g', type: 'group', name: 'group', children: [a] };
      expect(after(mode, [a, b], [group, b])).toEqual(['5', '7', '--']);
      expect(after(mode, [group, b], [a, b])).toEqual(['5', '7', '--']);
    });

    it('an instance that shows another component', () => {
      const instance = layer('n_1', 'a', 5, { type: 'instance', component: 'cmp_one' });
      const next = { ...instance, component: 'cmp_two' };
      expect(after(mode, [instance], [next])).toEqual(['5', '--', '--']);
    });

    it('a layer that is renamed to the name that is read, and one that loses it', () => {
      expect(after(mode, [layer('n_1', 'other', 5)], [a])).toEqual(['5', '--', '--']);
      expect(after(mode, [a], [layer('n_1', 'other', 5)])).toEqual(['--', '--', '--']);
      expect(after(mode, [a, b], [layer('n_1', 'b', 5), layer('n_2', 'a', 7)])).toEqual([
        '7',
        '5',
        '--',
      ]);
    });

    it('a layer that is deleted', () => {
      expect(after(mode, [a, b], [b])).toEqual(['--', '7', '--']);
    });

    it('of two layers with one name, the first in the tree counts', () => {
      const twin = layer('n_3', 'a', 9);
      expect(after(mode, [a], [twin, a])).toEqual(['9', '--', '--']);
      expect(after(mode, [a, twin], [twin, a])).toEqual(['9', '--', '--']);
      expect(after(mode, [a, twin], [twin])).toEqual(['9', '--', '--']);
    });

    it('random edits', () => {
      // Always the same numbers.
      let state = 7;
      const below = (n: number): number => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return Math.floor((state / 4294967296) * n);
      };
      let ids = 0;
      const make = (depth: number): TestNode => {
        const name = [...NAMES, 'd'][below(4)]!;
        const kind = below(depth > 1 ? 2 : 3);
        const id = `n_${++ids}`;
        if (kind === 0) return layer(id, name, below(100));
        if (kind === 1)
          return layer(id, name, below(100), { type: 'instance', component: 'cmp_one' });
        const children = Array.from({ length: below(4) }, () => make(depth + 1));
        return layer(id, name, below(100), { type: 'group', children });
      };
      const listOf = (n: TestNode[]): TestNode[][] => [
        n,
        ...n.flatMap((c) => (c.children ? listOf(c.children) : [])),
      ];
      for (let round = 0; round < 12; round++) {
        let tree = Array.from({ length: 5 }, () => make(0));
        const t = load(mode, tree);
        for (let step = 0; step < 12; step++) {
          tree = structuredClone(tree);
          const lists = listOf(tree);
          const list = lists[below(lists.length)]!;
          const at = below(list.length);
          const one = list[at];
          const what = below(6);
          if (one === undefined || what === 0) list.splice(at, 0, make(1));
          else if (what === 1) list.splice(at, 1);
          else if (what === 2) one.name = NAMES[below(3)]!;
          else if (what === 3) list.push(...list.splice(at, 1));
          else if (what === 4)
            list[at] = { id: `n_${++ids}`, type: 'group', name: 'd', children: [one] };
          else if (one.children) list.splice(at, 1, ...one.children);
          else if (one.component) one.component = 'cmp_two';
          t.player.applyDocChange({ type: 'docSet', doc: main(tree) });
          t.player.step(16);
          t.player.step(16);
          expect([round, step, what, ...shown(t)]).toEqual([
            round,
            step,
            what,
            ...shown(load(mode, tree)),
          ]);
        }
      }
    });
  });
}
