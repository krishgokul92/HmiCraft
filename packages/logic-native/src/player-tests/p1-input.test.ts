/**
 * P1 input (02 § 2.7, 02 § 2.8, 03 § 3.1, 03 § 3.6, 05 § 5.7): snapping math (`snap.ts`), focus
 * keys and order (`focus.ts`), and Player behavior the conformance fixtures do not reach: the
 * focus ring's clipping and theme, hover bookkeeping, secondary buttons, snapping after an
 * overscroll, and hardware back without navigators to pop.
 */
import { describe, expect, it } from 'vitest';

import type { InputEvent, LogEntry } from '@hmicraft/runtime-core';
import { bundle, loadPlayer, node, screen, tokensDoc } from './test-utils';

const P = (id: string): string => `root/scr_main@0/${id}`;

/** A Play-mode player of one screen, with its Console. */
function play(children: Record<string, unknown>[], docs: Record<string, unknown>[] = []) {
  const t = loadPlayer(
    bundle([screen('scr_main', node('n_root', 'group', {}, children)), ...docs]),
    {
      mode: 'play',
    },
  );
  const logs: LogEntry[] = [];
  t.player.onLog((e) => logs.push(e));
  let clock = 0;
  const send = (...events: InputEvent[]): void => {
    for (const e of events) t.player.dispatch(e);
    clock += 10;
    t.player.step(10);
  };
  return { ...t, logs, send, now: () => clock };
}

describe('05.7.5 focus ring (P1)', () => {
  it('hides while the node is clipped away, and follows the theme', () => {
    const items = [0, 1, 2].map((i) =>
      node(`n_i${i}`, 'rect', { width: 100, height: 60 }, undefined, {
        behaviors: { focusable: {} },
      }),
    );
    const tokens = tokensDoc({
      'focus.ring': { type: 'color', values: { day: '#00FF00FF', night: '#0000FFFF' } },
    });
    const { player, backend, send } = play(
      [
        node('n_list', 'group', { layout: 'stack', width: 100, height: 100 }, items, {
          behaviors: { scrollable: { axis: 'y', inertia: false } },
        }),
      ],
      [tokens],
    );
    const ring = () => {
      const rects = backend
        .callsOf('createNode')
        .filter((c) => c.type === 'rect')
        .map((c) => backend.getNode(c.id));
      return rects[3];
    };
    send({ type: 'keyDown', key: 'Tab', t: 0 });
    expect(ring()?.props['stroke']).toBe('#00FF00FF');
    // Item 1 (60–120) is half outside the 100 px viewport, so focusing it scrolls it in.
    send({ type: 'keyDown', key: 'Tab', t: 10 });
    for (let i = 0; i < 100; i++) player.step(10);
    expect(player.getDisplayedValue(P('n_list'), 'scrollY')?.value).toBe(20);
    const stage = backend.getNode(backend.callsOf('setRoot')[0]?.id as number);
    expect(stage?.children.at(-1)).toBe(ring()?.id);
    // Scrolling by hand moves it out of view: the ring leaves the stage.
    send(
      { type: 'pointerDown', x: 50, y: 50, t: 2000 },
      { type: 'pointerMove', x: 50, y: 0, t: 2100 },
      { type: 'pointerMove', x: 50, y: -60, t: 2200 },
      { type: 'pointerUp', x: 50, y: -60, t: 2300 },
    );
    expect(stage?.children.includes(ring()?.id as number)).toBe(false);
    player.setTheme('night');
    send({ type: 'keyDown', key: 'Tab', t: 3000 });
    expect(ring()?.props['stroke']).toBe('#0000FFFF');
  });

  it('a ring width of 0 hides it', () => {
    const { backend, send } = play(
      [node('n_a', 'rect', { width: 50, height: 50 }, undefined, { behaviors: { focusable: {} } })],
      [tokensDoc({ 'focus.ringWidth': { type: 'number', value: 0 } })],
    );
    send({ type: 'keyDown', key: 'Tab', t: 0 });
    expect(backend.callsOf('createNode').filter((c) => c.type === 'rect')).toHaveLength(1);
  });
});

describe('03.1 hover and secondary buttons (P1)', () => {
  const button = (id: string, x: number) =>
    node(id, 'rect', { x, width: 50, height: 50 }, undefined, {
      triggers: [
        { on: 'hoverEnter', do: [{ action: 'log', message: `enter ${id}` }] },
        { on: 'hoverLeave', do: [{ action: 'log', message: `leave ${id}` }] },
        { on: 'press', do: [{ action: 'log', message: `press ${id}` }] },
      ],
    });

  it('a pointerLeave during a gesture keeps the hover; a destroyed node is forgotten silently', () => {
    const { player, logs, send } = play([button('n_a', 0), button('n_b', 100)]);
    send({ type: 'pointerMove', x: 10, y: 10, t: 0, pointerType: 'mouse' });
    send({ type: 'pointerDown', x: 10, y: 10, t: 10, pointerType: 'mouse' });
    send({ type: 'pointerLeave', t: 20 });
    expect(logs.map((l) => l.message)).toEqual(['enter n_a', 'press n_a']);
    send({ type: 'pointerUp', x: 10, y: 10, t: 30, pointerType: 'mouse' });
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'remove', path: '/root/children/0' }],
    });
    send({ type: 'pointerMove', x: 110, y: 10, t: 40, pointerType: 'mouse' });
    expect(logs.map((l) => l.message)).toEqual(['enter n_a', 'press n_a', 'enter n_b']);
  });

  it('secondary and middle buttons press nothing', () => {
    const { logs, send } = play([button('n_a', 0)]);
    send({ type: 'pointerDown', x: 10, y: 10, t: 0, button: 2 });
    send({ type: 'pointerUp', x: 10, y: 10, t: 10, button: 2 });
    send({ type: 'pointerDown', x: 10, y: 10, t: 20, button: 1 });
    send({ type: 'pointerUp', x: 10, y: 10, t: 30 });
    expect(logs).toEqual([]);
  });
});

describe('05.7.3 snapping after an overscroll (P1)', () => {
  it('a release past the edge springs back onto the nearest snap point', () => {
    const { player, send } = play([
      node(
        'n_view',
        'group',
        { width: 100, height: 100 },
        [node('n_c', 'rect', { y: 20, width: 100, height: 300 })],
        {
          behaviors: { scrollable: { axis: 'y', snap: 'children', inertia: false } },
        },
      ),
    ]);
    // Pull down 40 px past the top: the spring goes to the first child's edge (20), not 0.
    send(
      { type: 'pointerDown', x: 50, y: 10, t: 0 },
      { type: 'pointerMove', x: 50, y: 50, t: 100 },
      { type: 'pointerUp', x: 50, y: 50, t: 300 },
    );
    for (let i = 0; i < 50; i++) player.step(10);
    expect(player.getDisplayedValue(P('n_view'), 'scrollY')?.value).toBe(20);
  });
});

describe('03.6 hardware back (P1)', () => {
  it('does nothing (no warning) when no shown navigator can go back', () => {
    const { traces, send } = play([]);
    send({ type: 'keyDown', key: 'Escape', t: 0 }, { type: 'keyDown', key: 'GoBack', t: 1 });
    expect(traces.filter((e) => e.kind === 'warning' || e.kind === 'error')).toEqual([]);
    expect(traces.filter((e) => e.kind === 'nav')).toEqual([]);
  });

  it('an Escape trigger wins over hardware back', () => {
    const b = bundle([
      screen('scr_main', node('n_root', 'group'), {
        triggers: [
          {
            on: 'keyDown',
            key: 'n',
            do: [{ action: 'navigate', to: 'scr_b', transition: { kind: 'none' } }],
          },
        ],
      }),
      screen('scr_b', node('n_root', 'group'), {
        triggers: [
          { on: 'keyDown', key: 'Escape', do: [{ action: 'log', message: 'own escape' }] },
        ],
      }),
    ]);
    const { player } = loadPlayer(b, { mode: 'play' });
    player.dispatch({ type: 'keyDown', key: 'n', t: 0 });
    player.step(10);
    player.step(10);
    player.dispatch({ type: 'keyDown', key: 'Escape', t: 20 });
    player.step(10);
    player.step(10);
    expect(player.snapshot().navigators[0]?.stack).toEqual(['root/scr_main@0', 'root/scr_b@1']);
  });
});
