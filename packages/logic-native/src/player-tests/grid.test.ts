/**
 * Grid layout (05 § 5.4.3, P1): track parsing, placement and sizing (`grid.ts`), and the grid as
 * the player lays it out (`layout.ts`): hug sizing, scrolling, hot reload, `getGridTracks`.
 */
import { describe, expect, it } from 'vitest';

import { bundle, loadPlayer, node, screen } from './test-utils';

const P = (id: string): string => `root/scr_main@0/${id}`;

describe('05.4.3 grid in the player', () => {
  const grid = (props: Record<string, unknown>, children: Record<string, unknown>[]) =>
    bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_grid', 'group', { layout: 'grid', ...props }, children),
        ]),
      ),
    ]);

  it('getGridTracks reports the tracks with the padding; null for other nodes', () => {
    const { player } = loadPlayer(
      grid(
        {
          width: 220,
          height: 100,
          padding: 10,
          gap: 20,
          gridColumns: ['1fr', '1fr'],
          gridRows: ['30'],
        },
        [node('n_a', 'rect', { width: 'fill', height: 'fill' })],
      ),
    );
    player.step(16);
    expect(player.getGridTracks(P('n_grid'))).toEqual({
      columns: [
        { start: 10, size: 90 },
        { start: 120, size: 90 },
      ],
      rows: [{ start: 10, size: 30 }],
    });
    expect(player.getGridTracks(P('n_a'))).toBeNull();
    expect(player.getGridTracks(P('n_missing'))).toBeNull();
  });

  it('a text in an auto column wraps nothing: its natural width sizes the column', () => {
    const { player } = loadPlayer(
      grid({ gridColumns: ['auto', '50'] }, [
        node('n_t', 'text', { text: 'abcd', fontSize: 20 }),
        node('n_r', 'rect', { width: 'fill', height: 10 }),
      ]),
    );
    player.step(16);
    expect(player.getLayoutBox(P('n_t'))).toEqual({ x: 0, y: 0, width: 44, height: 24 });
    expect(player.getLayoutBox(P('n_r'))).toEqual({ x: 44, y: 0, width: 50, height: 10 });
    expect(player.getLayoutBox(P('n_grid'))).toEqual({ x: 0, y: 0, width: 94, height: 24 });
  });

  it('a state or binding change of a child placement lays the grid out again', () => {
    const { player } = loadPlayer(
      grid({ gridColumns: ['50', '50'] }, [
        node('n_a', 'rect', { width: 'fill', height: 10 }),
        node('n_b', 'rect', { width: 'fill', height: 10 }),
      ]),
    );
    player.step(16);
    expect(player.getLayoutBox(P('n_b'))?.x).toBe(50);
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'add', path: '/root/children/0/children/1/props/gridRow', value: 2 }],
    });
    player.step(16);
    expect(player.getLayoutBox(P('n_b'))).toEqual({ x: 0, y: 10, width: 50, height: 10 });
    expect(player.getLayoutBox(P('n_grid'))?.height).toBe(20);
  });

  it('a scrollable grid scrolls to its far padding', () => {
    const { player } = loadPlayer(
      bundle([
        screen(
          'scr_main',
          node('n_root', 'group', {}, [
            {
              ...node(
                'n_grid',
                'group',
                {
                  layout: 'grid',
                  width: 100,
                  height: 50,
                  padding: [0, 0, 15, 0],
                  gridColumns: ['1fr'],
                  gridRows: ['40', '40'],
                },
                [
                  node('n_a', 'rect', { width: 'fill', height: 'fill' }),
                  node('n_b', 'rect', { width: 'fill', height: 'fill' }),
                ],
              ),
              behaviors: { scrollable: { axis: 'y' } },
            },
            node('n_label', 'text', { y: 200, text: { $bind: 'str(nodes.n_grid.scrollMaxY)' } }),
          ]),
        ),
      ]),
    );
    player.step(16);
    player.step(16);
    expect(player.getDisplayedValue(P('n_label'), 'text')?.value).toBe('45');
  });
});
