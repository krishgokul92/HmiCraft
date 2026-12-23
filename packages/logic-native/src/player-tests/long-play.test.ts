/**
 * Play that goes on for long: a restart begins anew, also with the pointer on a button, and layers
 * that went are freed, also while something still waits.
 */
import type { InputEvent, LogEntry } from '@hmicraft/runtime-core';
import { describe, expect, it } from 'vitest';

import type { LogicModule } from '../module';
import { bundle, component, loadPlayer, node, screen } from './test-utils';

const say = (message: string) => ({ action: 'log', message });

const button = (id: string, x: number) =>
  node(id, 'rect', { x, y: 0, width: 100, height: 100 }, undefined, {
    behaviors: { pressable: {}, focusable: {} },
    triggers: [
      ...['hoverEnter', 'hoverLeave', 'pressStart', 'pressEnd', 'click', 'focus', 'blur'].map(
        (on) => ({ on, do: [say(`${on} ${id}`)] }),
      ),
    ],
  });

describe('05.8 a restart while the pointer and the keys are in use', () => {
  const start = () => {
    const t = loadPlayer(
      bundle([screen('scr_main', node('n_root', 'group', {}, [button('a', 0), button('b', 200)]))]),
      { mode: 'play' },
    );
    const said: string[] = [];
    t.player.onLog((e: LogEntry) => said.push(e.message));
    t.player.step(16);
    return { ...t, said };
  };
  const mouse = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', x: number): InputEvent => ({
    type,
    x,
    y: 50,
    t: 0,
    pointerType: 'mouse',
  });
  const key = (k: string): InputEvent => ({ type: 'keyDown', key: k, t: 0 });
  type Player = ReturnType<typeof start>['player'];
  const play = (player: Player, events: InputEvent[]) => {
    for (const e of events) {
      player.dispatch(e);
      player.step(16);
    }
  };

  it.each<[string, InputEvent[], InputEvent[]]>([
    ['on a button', [mouse('pointerMove', 50)], [mouse('pointerMove', 250)]],
    ['on a button it goes back to', [mouse('pointerMove', 50)], [mouse('pointerMove', 51)]],
    [
      'pressed',
      [mouse('pointerMove', 50), mouse('pointerDown', 50)],
      [mouse('pointerUp', 50), mouse('pointerMove', 250), mouse('pointerDown', 250)],
    ],
    ['with the focus on a button', [key('Tab')], [key('Tab'), key('Enter')]],
  ])('%s: goes on like a new player', (_, before, after) => {
    const again = start();
    play(again.player, before);
    again.player.control({ type: 'restart' });
    again.said.length = 0;
    again.player.step(16);
    const fresh = start();
    play(again.player, after);
    play(fresh.player, after);
    expect(again.said).toEqual(fresh.said);
    expect(again.backend.violations).toEqual([]);
  });
});

describe('09.4 memory in a long run', () => {
  /** A list whose rows are all new in every step, while `wait` may wait. */
  const grown = (wait: Record<string, unknown>[], steps: number) => {
    const rows = { type: 'list', items: { type: 'object', fields: { id: { type: 'string' } } } };
    const t = loadPlayer(
      bundle([
        {
          format: 'hmicraft.data',
          formatVersion: 1,
          id: 'dat_list',
          name: 'list',
          fields: { rows: { kind: 'value', ...rows, value: [] } },
        },
        component(
          'cmp_row',
          node('n_row', 'group', { width: 10, height: 10 }, [
            node('n_a', 'rect', { width: 5, height: 5 }),
            node('n_b', 'rect', { width: 5, height: 5 }),
          ]),
        ),
        screen(
          'scr_main',
          node('n_root', 'group', {}, [
            node('n_wait', 'rect', { width: 5, height: 5 }),
            node('n_list', 'repeater', { items: { $bind: 'data.list.rows' } }, undefined, {
              template: 'cmp_row',
              itemKey: 'item.id',
            }),
          ]),
          {
            animations: [
              {
                name: 'endless',
                durationMs: 100,
                loop: 'loop',
                tracks: [
                  {
                    target: 'n_wait',
                    prop: 'opacity',
                    keys: [
                      { t: 0, v: 0 },
                      { t: 100, v: 1 },
                    ],
                  },
                ],
              },
            ],
            triggers: [{ on: 'created', do: wait }],
          },
        ),
      ]),
      { mode: 'play' },
    );
    const memory = () =>
      (t.player as unknown as { logic: LogicModule }).logic.m.HEAPU8.length / 1024 / 1024;
    let id = 0;
    const play = (n: number) => {
      for (let i = 0; i < n; i++) {
        const items = Array.from({ length: 8 }, () => ({ id: `r${id++}` }));
        t.player.setDataOverride('data.list.rows', items);
        t.player.step(16);
      }
    };
    play(200);
    const before = memory();
    play(steps);
    // The eight rows of now, with three layers each.
    expect(t.backend.nodeCount).toBeGreaterThanOrEqual(24);
    expect(t.backend.nodeCount).toBeLessThan(50);
    return memory() - before;
  };

  it.each([
    ['nothing waits', []],
    [
      'an await waits',
      [{ action: 'playAnimation', animation: 'endless', await: true }, say('after it')],
    ],
  ])('rows that went are freed while %s', (_, wait) => {
    expect(grown(wait, 600)).toBe(0);
  });
});
