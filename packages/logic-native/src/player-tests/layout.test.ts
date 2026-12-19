import { describe, expect, it } from 'vitest';

import type { Player } from '@hmicraft/runtime-core';
import { bundle, loadPlayer, node, screen } from './test-utils';

describe('05.4.1 reference size of fill groups', () => {
  const S = 'root/scr_main@0';
  const x = (player: Player, id: string): number | undefined =>
    player.getLayoutBox(`${S}/${id}`)?.x;
  const y = (player: Player, id: string): number | undefined =>
    player.getLayoutBox(`${S}/${id}`)?.y;
  const patch = (player: Player, path: string, value: unknown, op: 'add' | 'replace' = 'replace') =>
    expect(
      player.applyDocChange({ type: 'docPatch', docId: 'scr_main', ops: [{ op, path, value }] }),
    ).toEqual({ ok: true, rebuilt: false });
  const right = (id: string, px: number): Record<string, unknown> =>
    node(id, 'rect', { x: px, width: 50, height: 20, constraintH: 'right' });

  it('05.4.1 a fill group follows its parent reference size and its own min/max when they change', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_panel', 'group', { width: 'fill', height: 'fill' }, [right('n_r', 700)]),
        ]),
        { designSize: [800, 600] },
      ),
    ]);
    const { player } = loadPlayer(b);
    // device 1000, reference 800: Δ = 200
    expect(x(player, 'n_r')).toBe(900);
    patch(player, '/designSize', [900, 600]);
    expect(x(player, 'n_r')).toBe(800);
    // actual min(1000, 950) = 950, reference min(900, 950) = 900: Δ = 50
    patch(player, '/root/children/0/props/maxWidth', 950, 'add');
    expect(player.getLayoutBox(`${S}/n_panel`)?.width).toBe(950);
    expect(x(player, 'n_r')).toBe(750);
    // a hug group has no reference size
    patch(player, '/root/children/0/props/width', 'hug');
    expect(x(player, 'n_r')).toBe(700);
  });

  it('05.4.1 a fill child on a stack cross axis follows the stack reference even when Yoga’s layout does not change', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node(
            'n_list',
            'group',
            { width: 'fill', height: 200, layout: 'stack', direction: 'column', padding: 10 },
            [
              node('n_card', 'group', { width: 'fill', height: 50 }, [right('n_r', 700)]),
              node(
                'n_inner',
                'group',
                { width: 'fill', height: 60, layout: 'stack', direction: 'column', padding: 5 },
                [node('n_leaf', 'group', { width: 'fill', height: 30 }, [right('n_r2', 700)])],
              ),
            ],
          ),
        ]),
        { designSize: [800, 600] },
      ),
    ]);
    const { player } = loadPlayer(b);
    player.step(16);
    expect(player.getLayoutBox(`${S}/n_card`)).toEqual({ x: 10, y: 10, width: 980, height: 50 });
    // card: actual 1000 − 20 = 980, reference 800 − 20 = 780
    expect(x(player, 'n_r')).toBe(900);
    // leaf: actual 980 − 10 = 970, reference 780 − 10 = 770
    expect(player.getLayoutBox(`${S}/n_leaf`)).toEqual({ x: 5, y: 5, width: 970, height: 30 });
    expect(x(player, 'n_r2')).toBe(900);
    // the stack keeps its actual size; only the references change (Δ = 100)
    patch(player, '/designSize', [900, 600]);
    expect(player.getLayoutBox(`${S}/n_card`)?.width).toBe(980);
    expect(x(player, 'n_r')).toBe(800);
    expect(x(player, 'n_r2')).toBe(800);
  });

  it('05.4.2 fill on a stack main axis, or in a wrapping stack, is not adjusted (no reference)', () => {
    const bottom = node('n_b', 'rect', { y: 400, width: 20, height: 20, constraintV: 'bottom' });
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_col', 'group', { width: 300, height: 'fill', layout: 'stack' }, [
            node('n_panel', 'group', { width: 100, height: 'fill' }, [bottom]),
          ]),
          node(
            'n_wrap',
            'group',
            { x: 400, width: 300, height: 'fill', layout: 'stack', direction: 'row', wrap: true },
            [
              node('n_cell', 'group', { width: 100, height: 'fill' }, [
                node('n_c', 'rect', { y: 50, width: 20, height: 20, constraintV: 'bottom' }),
              ]),
            ],
          ),
        ]),
        { designSize: [1000, 500] },
      ),
    ]);
    const { player } = loadPlayer(b);
    // main axis: Yoga's size (600), adjusted against nothing
    expect(player.getLayoutBox(`${S}/n_panel`)?.height).toBe(600);
    expect(y(player, 'n_b')).toBe(400);
    expect(y(player, 'n_c')).toBe(50);
  });
});
