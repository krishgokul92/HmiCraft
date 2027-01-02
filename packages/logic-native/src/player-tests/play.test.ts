/**
 * Play mode (05 § 5.3–5.15): frame phases, input, behaviors, events, actions, states, data
 * simulation, theme/locale switching and the Player API additions of M3.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

import { describe, expect, it } from 'vitest';

import type { LogEntry, TraceEntry } from '@hmicraft/runtime-core';
import {
  bundle,
  component,
  loadPlayer,
  node,
  project,
  screen,
  stringsDoc,
  tokensDoc,
} from './test-utils';

const S = 'root/scr_main@0';

type Json = Record<string, unknown>;

function dataDoc(name: string, fields: Json): Json {
  return { format: 'hmicraft.data', formatVersion: 1, id: `ds_${name}`, name, fields };
}

function play(docs: Json[], extra: { project?: Json } = {}) {
  const t = loadPlayer(bundle(docs, extra), { mode: 'play' });
  const logs: LogEntry[] = [];
  t.player.onLog((e) => logs.push(e));
  return { ...t, logs };
}

const value = (p: ReturnType<typeof play>, path: string, prop: string): unknown =>
  p.player.getDisplayedValue(`${S}/${path}`, prop)?.value;

const kinds = (traces: TraceEntry[], kind: string) => traces.filter((e) => e.kind === kind);

function eventNames(traces: TraceEntry[]): string[] {
  return kinds(traces, 'event').map((e) => (e.detail as { name: string }).name);
}

describe('05.3 frame loop', () => {
  it('05.3 virtual time follows dt × timeScale; pause holds it; step advances while paused', () => {
    const p = play([screen('scr_main', node('n_root', 'group', { width: 100, height: 100 }))]);
    expect(p.player.step(16).t).toBe(16);
    p.player.control({ type: 'timeScale', value: 0.5 });
    expect(p.player.step(16).t).toBe(24);
    p.player.control({ type: 'pause' });
    expect(p.player.step(16).t).toBe(24);
    expect(p.player.snapshot().paused).toBe(true);
    p.player.control({ type: 'step', dtMs: 10 });
    expect(p.player.snapshot().t).toBe(34);
    p.player.control({ type: 'resume' });
    expect(p.player.step(200).t).toBe(84);
  });

  it('05.1 created is dispatched in phase 6 of the first step, parent before children', () => {
    const card = component('cmp_card', node('n_croot', 'group', { width: 10, height: 10 }), {
      triggers: [{ on: 'created', do: [{ action: 'log', message: 'card' }] }],
    });
    const p = play([
      card,
      screen(
        'scr_main',
        node('n_root', 'group', { width: 100, height: 100 }, [
          node('n_card', 'instance', {}, undefined, { component: 'cmp_card' }),
        ]),
        { triggers: [{ on: 'created', do: [{ action: 'log', message: 'screen' }] }] },
      ),
    ]);
    expect(p.logs).toEqual([]);
    p.player.step(16);
    expect(p.logs.map((l) => l.message)).toEqual(['screen', 'card']);
    expect(p.logs[1]).toMatchObject({ level: 'info', docId: 'cmp_card', t: 16 });
  });
});

describe('05.7 input', () => {
  const button = (extra: Json = {}): Json =>
    node('n_btn', 'rect', { x: 10, y: 10, width: 100, height: 50 }, undefined, {
      triggers: [
        { on: 'press', do: [{ action: 'log', message: 'press' }] },
        { on: 'release', do: [{ action: 'log', message: 'release' }] },
        { on: 'click', do: [{ action: 'log', message: 'click' }] },
        { on: 'cancel', do: [{ action: 'log', message: 'cancel' }] },
        { on: 'longPress', do: [{ action: 'log', message: 'long' }] },
      ],
      ...extra,
    });

  it('05.7.2 press, release and click', () => {
    const p = play([
      screen('scr_main', node('n_root', 'group', { width: 400, height: 300 }, [button()])),
    ]);
    p.player.step(16);
    p.player.dispatch({ type: 'pointerDown', x: 20, y: 20, t: 20 });
    p.player.step(16);
    expect(p.player.snapshot().t).toBe(32);
    p.player.dispatch({ type: 'pointerUp', x: 22, y: 21, t: 40 });
    p.player.step(16);
    expect(p.logs.map((l) => l.message)).toEqual(['press', 'release', 'click']);
  });

  it('05.7.2 release outside gives no click; slop without a candidate keeps the press', () => {
    const p = play([
      screen('scr_main', node('n_root', 'group', { width: 400, height: 300 }, [button()])),
    ]);
    p.player.step(16);
    p.player.dispatch({ type: 'pointerDown', x: 20, y: 20, t: 20 });
    p.player.dispatch({ type: 'pointerMove', x: 200, y: 200, t: 30 });
    p.player.dispatch({ type: 'pointerUp', x: 200, y: 200, t: 40 });
    p.player.step(16);
    expect(p.logs.map((l) => l.message)).toEqual(['press', 'release']);
  });

  it('05.7.2 long press: release but no click', () => {
    const p = play([
      screen('scr_main', node('n_root', 'group', { width: 400, height: 300 }, [button()])),
    ]);
    p.player.dispatch({ type: 'pointerDown', x: 20, y: 20, t: 0 });
    for (let i = 0; i < 6; i++) p.player.step(100);
    p.player.dispatch({ type: 'pointerUp', x: 20, y: 20, t: 600 });
    p.player.step(16);
    expect(p.logs.map((l) => l.message)).toEqual(['press', 'long', 'release']);
  });

  it('05.7.1 hitTest never is transparent; disabled blocks without events', () => {
    const p = play([
      screen(
        'scr_main',
        node('n_root', 'group', { width: 400, height: 300 }, [
          button(),
          node('n_glass', 'rect', { x: 0, y: 0, width: 400, height: 300, hitTest: 'never' }),
        ]),
      ),
    ]);
    p.player.dispatch({ type: 'pointerDown', x: 20, y: 20, t: 0 });
    p.player.dispatch({ type: 'pointerUp', x: 20, y: 20, t: 10 });
    p.player.step(16);
    expect(p.logs.map((l) => l.message)).toEqual(['press', 'release', 'click']);
  });

  it('02.8.2 value-mode draggable writes value and raises valueChanged', () => {
    const p = play([
      screen(
        'scr_main',
        node('n_root', 'group', { width: 400, height: 300 }, [
          node('n_slider', 'rect', { x: 0, y: 0, width: 200, height: 40 }, undefined, {
            behaviors: { draggable: { mode: 'value', min: 0, max: 100 } },
            triggers: [
              {
                on: 'valueChanged',
                do: [{ action: 'log', message: { $bind: "'v=' + event.value" } }],
              },
            ],
          }),
        ]),
      ),
    ]);
    p.player.step(16);
    p.player.dispatch({ type: 'pointerDown', x: 50, y: 20, t: 20 });
    p.player.dispatch({ type: 'pointerMove', x: 100, y: 20, t: 30 });
    p.player.step(16);
    expect(value(p, 'n_slider', 'value')).toBe(50);
    expect(p.player.getDisplayedValue(`${S}/n_slider`, 'value')?.layer).toBe('runtime');
    expect(p.logs.map((l) => l.message)).toEqual(['v=50']);
  });
});

describe('03.4 state groups', () => {
  const doc = (transition: Json): Json =>
    screen(
      'scr_main',
      node('n_root', 'group', { width: 400, height: 300 }, [
        node('n_box', 'rect', { width: 100, height: 100, opacity: 0 }),
      ]),
      {
        stateGroups: [
          {
            id: 'sg_mode',
            name: 'mode',
            initial: 'off',
            states: [
              { name: 'off' },
              { name: 'on', overrides: [{ target: 'n_box', prop: 'opacity', value: 1 }] },
            ],
            transition,
          },
        ],
        triggers: [
          { on: 'keyDown', key: 'a', do: [{ action: 'setState', group: 'mode', state: 'on' }] },
        ],
      },
    );

  it('05.5 a state change transitions from the displayed value', () => {
    const p = play([doc({ durationMs: 100, easing: 'linear' })]);
    p.player.step(10);
    p.player.dispatch({ type: 'keyDown', key: 'a', t: 10 });
    p.player.step(10);
    expect(value(p, 'n_box', 'opacity')).toBe(0);
    p.player.step(50);
    expect(value(p, 'n_box', 'opacity')).toBe(0.5);
    p.player.step(50);
    expect(p.player.getDisplayedValue(`${S}/n_box`, 'opacity')).toEqual({
      value: 1,
      layer: 'state',
    });
    expect(p.player.snapshot().states).toEqual({ [S]: { mode: 'on' } });
  });

  it('05.16 design mode shows the pinned state overrides at once', () => {
    const t = loadPlayer(bundle([doc({ durationMs: 100 })]));
    expect(t.player.getDisplayedValue(`${S}/n_box`, 'opacity')).toEqual({
      value: 0,
      layer: 'authored',
    });
    t.player.pinState(S, 'mode', 'on');
    expect(t.player.getDisplayedValue(`${S}/n_box`, 'opacity')).toEqual({
      value: 1,
      layer: 'state',
    });
    t.player.pinState(S, 'mode', null);
    expect(t.player.getDisplayedValue(`${S}/n_box`, 'opacity')?.layer).toBe('authored');
  });

  it('07.5 design mode previews a state change with its transition, without events', () => {
    const d = doc({ durationMs: 100, easing: 'linear', delayMs: 20 });
    // A from → to rule wins over the group's default (05 § 5.5 step 1).
    const withRule = structuredClone(d);
    ((withRule['stateGroups'] as Json[])[0] as Json)['transitions'] = [
      { from: 'on', to: 'off', durationMs: 40, easing: 'linear' },
    ];
    const t = loadPlayer(bundle([withRule]));
    const opacity = () => t.player.getDisplayedValue(`${S}/n_box`, 'opacity');
    expect(t.player.previewStateTransition(S, 'mode', 'on')).toBe(120);
    // Held during the delay, then linear over 100 ms; the layer is already the state's.
    expect(opacity()).toEqual({ value: 0, layer: 'state' });
    t.player.step(20);
    expect(opacity()?.value).toBe(0);
    t.player.step(50);
    expect(opacity()?.value).toBe(0.5);
    t.player.step(50);
    expect(opacity()).toEqual({ value: 1, layer: 'state' });
    expect(t.player.snapshot().states).toEqual({ [S]: { mode: 'on' } });
    // Back with the rule: 40 ms, no delay.
    expect(t.player.previewStateTransition(S, 'mode', 'off')).toBe(40);
    t.player.step(10);
    expect(opacity()?.value).toBe(0.75);
    // Pinning another state ends a running preview at once.
    t.player.pinState(S, 'mode', 'on');
    expect(opacity()?.value).toBe(1);
    t.player.step(50);
    expect(opacity()?.value).toBe(1);
    // Nothing to preview: unknown group or state, or already there.
    expect(t.player.previewStateTransition(S, 'mode', 'on')).toBe(0);
    expect(t.player.previewStateTransition(S, 'mode', 'nope')).toBe(0);
    expect(t.player.previewStateTransition(S, 'nope', 'on')).toBe(0);
    // No events and no triggers in design mode (05 § 5.16).
    expect(t.traces.filter((e) => ['state', 'event', 'error'].includes(e.kind))).toEqual([]);
    // A spring sets the duration (03 § 3.5); Play mode ignores the call.
    const spring = loadPlayer(
      bundle([doc({ easing: { spring: { stiffness: 170, damping: 26, mass: 1 } } })]),
    );
    expect(spring.player.previewStateTransition(S, 'mode', 'on')).toBeGreaterThan(0);
    const live = play([doc({ durationMs: 100 })]);
    expect(live.player.previewStateTransition(S, 'mode', 'on')).toBe(0);
    expect(live.player.getDisplayedValue(`${S}/n_box`, 'opacity')?.value).toBe(0);
  });
});

describe('05.9 data simulation', () => {
  it('05.9 signals follow virtual time; setDataOverride replaces until cleared', () => {
    const p = play([
      dataDoc('v', {
        saw: { kind: 'signal', wave: 'saw', min: 0, max: 100, periodMs: 1000 },
        gear: { kind: 'value', type: 'string', value: 'D' },
      }),
      screen('scr_main', node('n_root', 'group', { width: 10, height: 10 })),
    ]);
    expect(p.player.getData('data.v.saw')).toBe(0);
    p.player.step(50);
    expect(p.player.getData('data.v.saw')).toBe(5);
    p.player.setDataOverride('data.v.gear', 'R');
    expect(p.player.getData('data.v.gear')).toBe('D');
    p.player.step(50);
    expect(p.player.getData('data.v.gear')).toBe('R');
    p.player.setDataOverride('data.v.gear', null);
    p.player.step(50);
    expect(p.player.getData('data.v.gear')).toBe('D');
  });

  it('03.3 setData ops and dataChanged with path filters', () => {
    const p = play([
      dataDoc('m', {
        n: { kind: 'value', type: 'number', value: 1 },
        list: { kind: 'value', type: 'list', value: [{ fav: false }] },
      }),
      screen('scr_main', node('n_root', 'group', { width: 10, height: 10 }), {
        triggers: [
          {
            on: 'keyDown',
            do: [
              { action: 'setData', path: 'data.m.n', op: 'increment', value: 2 },
              { action: 'setData', path: 'data.m.n', op: 'increment' },
              { action: 'setData', path: 'data.m.list.0.fav', op: 'toggle' },
            ],
          },
          {
            on: 'dataChanged',
            path: 'data.m.list',
            do: [{ action: 'log', message: { $bind: "event.path + '=' + str(event.value)" } }],
          },
          {
            on: 'dataChanged',
            path: 'data.m.n',
            do: [
              {
                action: 'log',
                message: { $bind: "str(event.previous) + '->' + str(event.value)" },
              },
            ],
          },
        ],
      }),
    ]);
    p.player.dispatch({ type: 'keyDown', key: 'x', t: 0 });
    p.player.step(16);
    expect(p.logs.map((l) => l.message)).toEqual(['1->4', 'data.m.list.0.fav=true']);
  });
});

describe('05.10 theme and locale', () => {
  it('05.10 setTheme transitions token props and raises themeChanged; unknown logs an error', () => {
    const p = play(
      [
        tokensDoc({ 'c.x': { type: 'number', values: { day: 0, night: 100 } } }),
        screen(
          'scr_main',
          node('n_root', 'group', { width: 400, height: 300 }, [
            node('n_box', 'rect', { x: { $token: 'c.x' }, width: 10, height: 10 }),
          ]),
          {
            triggers: [
              { on: 'themeChanged', do: [{ action: 'log', message: { $bind: 'event.theme' } }] },
            ],
          },
        ),
        stringsDoc('en-US', {}),
      ],
      { project: project({ settings: { themeTransitionMs: 100 } }) },
    );
    p.player.step(10);
    p.player.setTheme('night');
    p.player.step(50);
    expect(value(p, 'n_box', 'x')).toBe(50);
    p.player.step(50);
    expect(value(p, 'n_box', 'x')).toBe(100);
    expect(p.logs.map((l) => l.message)).toEqual(['night']);
    p.player.setTheme('dusk');
    expect(p.logs[1]).toMatchObject({ level: 'error' });
    expect(eventNames(p.traces).filter((n) => n === 'themeChanged')).toHaveLength(1);
  });
});

describe('08.3 Player API (M3 additions)', () => {
  it('05.14 onLog mirrors runtime errors and warnings with docId and nodeId', () => {
    const p = play([
      screen('scr_main', node('n_root', 'group', { width: 100, height: 100 }), {
        triggers: [
          {
            on: 'keyDown',
            do: [{ action: 'setProperty', target: 'n_nope', prop: 'opacity', value: 1 }],
          },
        ],
      }),
    ]);
    p.player.dispatch({ type: 'keyDown', key: 'a', t: 0 });
    p.player.step(10);
    expect(p.logs).toHaveLength(1);
    expect(p.logs[0]).toMatchObject({ level: 'error', docId: 'scr_main', t: 10 });
    expect(p.logs[0]?.message).toContain('trigger 0');
  });

  it('08.3 snapshot reports states, paused, timeScale and requested values; stats counts', () => {
    const p = play([
      screen(
        'scr_main',
        node('n_root', 'group', { width: 100, height: 100 }, [
          node('n_box', 'rect', { opacity: { $bind: '0.5' } }),
        ]),
        {
          stateGroups: [
            { id: 'sg_m', name: 'm', initial: 'a', states: [{ name: 'a' }, { name: 'b' }] },
          ],
        },
      ),
    ]);
    p.player.control({ type: 'timeScale', value: 1.5 });
    const snap = p.player.snapshot({ includeValues: [`${S}/n_box`] });
    expect(snap.states).toEqual({ [S]: { m: 'a' } });
    expect(snap.paused).toBe(false);
    expect(snap.timeScale).toBe(1.5);
    expect(snap.values?.[`${S}/n_box`]?.['opacity']).toEqual({ value: 0.5, layer: 'authored' });
    p.player.control({ type: 'pause' });
    expect(p.player.snapshot().timeScale).toBe(0);
    expect(p.player.stats()).toEqual({ nodes: 2, bindings: 1, instances: 1 });
  });

  it('08.3 getData reads design values in design mode and live values in Play', () => {
    const docs = [
      dataDoc('v', { s: { kind: 'signal', wave: 'saw', min: 0, max: 100, periodMs: 800 } }),
      screen('scr_main', node('n_root', 'group', {})),
    ];
    const d = loadPlayer(bundle(docs));
    expect(d.player.getData('data.v.s')).toBe(50);
    expect(d.player.getData('data.v.nope')).toBeUndefined();
    const p = play(docs);
    p.player.step(100);
    expect(p.player.getData('data.v.s')).toBe(12.5);
    expect(p.player.getData('data.v')).toEqual({ s: 12.5 });
  });

  it('05.14 the player never throws: a failing listener and bad input are contained', () => {
    const p = play([screen('scr_main', node('n_root', 'group', {}))]);
    p.player.onLog(() => {
      throw new Error('listener');
    });
    p.player.dispatch({ type: 'pointerMove', x: Number.NaN, y: 1, t: 0 });
    expect(() => p.player.step(Number.NaN)).not.toThrow();
    expect(() => p.player.setTheme('nope')).not.toThrow();
  });
});

describe('05.3 Play performance', () => {
  /** A 2,000-node screen: 100 rows of a pressable row with 18 children, a few bindings. */
  function bigScreen(signal: boolean): Json[] {
    const rows: Json[] = [];
    for (let r = 0; r < 100; r++) {
      const kids: Json[] = [];
      for (let c = 0; c < 18; c++) {
        kids.push(node(`n_c${r}x${c}`, 'rect', { x: c * 20, width: 16, height: 16 }));
      }
      kids.push(
        node(`n_t${r}`, 'text', {
          text: r < 40 ? { $bind: 'fixed(data.v.speed, 0)' } : `row ${r}`,
          y: 20,
        }),
      );
      rows.push(
        node(`n_row${r}`, 'group', { y: r * 40, width: 400, height: 40 }, kids, {
          triggers: [{ on: 'click', do: [{ action: 'setState', group: 'mode', state: 'on' }] }],
        }),
      );
    }
    const speed = signal
      ? { kind: 'signal', wave: 'sine', min: 0, max: 180, periodMs: 20000 }
      : { kind: 'value', type: 'number', value: 90 };
    return [
      dataDoc('v', { speed }),
      screen('scr_main', node('n_root', 'group', {}, rows), {
        stateGroups: [
          {
            id: 'sg_mode',
            name: 'mode',
            initial: 'off',
            states: [
              { name: 'off' },
              {
                name: 'on',
                overrides: Array.from({ length: 100 }, (_, r) => ({
                  target: `n_row${r}`,
                  prop: 'opacity',
                  value: 0.5,
                })),
              },
            ],
            transition: { durationMs: 100000, easing: 'linear' },
          },
        ],
      }),
    ];
  }

  /** CPU ms of this thread (Windows counts it in 15.6 ms ticks: batches are long enough). */
  const cpuMs = (): number => {
    const u = process.threadCpuUsage?.() ?? process.cpuUsage();
    return (u.user + u.system) / 1000;
  };
  const median = (xs: readonly number[]): number =>
    [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

  /**
   * Cost of one step, ms: after `warmUp` steps, 7 batches of `perBatch` steps; the smaller of the
   * median wall time and the median CPU time of this thread. On a machine loaded by parallel test
   * runs the thread waits for a core (wall time grows, CPU time much less); the median ignores a
   * burst of load or a GC in one batch.
   */
  function measure(p: ReturnType<typeof play>, warmUp: number, perBatch: number): number {
    for (let i = 0; i < warmUp; i++) p.player.step(16);
    const wall: number[] = [];
    const cpu: number[] = [];
    for (let b = 0; b < 7; b++) {
      const w0 = performance.now();
      const c0 = cpuMs();
      for (let i = 0; i < perBatch; i++) p.player.step(16);
      wall.push((performance.now() - w0) / perBatch);
      cpu.push((cpuMs() - c0) / perBatch);
    }
    return Math.min(median(wall), median(cpu));
  }

  // Timing on a shared machine: up to two retries absorb a run starved even of CPU time.
  it(
    '05.3 an idle step on a 2,000-node screen does no per-node work',
    {
      retry: 2,
      timeout: 60_000,
    },
    () => {
      const p = play(bigScreen(false));
      p.player.step(16);
      p.player.step(16);
      expect(p.player.stats().nodes).toBeGreaterThanOrEqual(2000);
      p.backend.clearCalls();
      // At the limit (0.5 ms) a batch of 300 steps takes 150 ms: several CPU clock ticks.
      const idle = measure(p, 100, 300);
      expect(p.backend.callsOf('updateNode')).toHaveLength(0);
      expect(idle).toBeLessThan(0.5);
      // A busy step: a signal read by 40 texts, and 100 rows transitioning their opacity.
      const q = play(bigScreen(true));
      q.player.step(16);
      q.player.dispatch({ type: 'pointerDown', x: 5, y: 5, t: 32 });
      q.player.dispatch({ type: 'pointerUp', x: 5, y: 5, t: 32 });
      q.player.step(16);
      const busy = measure(q, 10, 15);
      expect(q.player.getDisplayedValue(`${S}/n_row0`, 'opacity')?.layer).toBe('state');
      expect(busy).toBeLessThan(16);
      const out = process.env['HMC_PERF_OUT'];
      if (out !== undefined) writeFileSync(out, JSON.stringify({ idle, busy }));
    },
  );
});

describe('std-library components in Play mode', () => {
  const std = (file: string): Json =>
    JSON.parse(
      readFileSync(
        new URL(`../../../std-library/components/std/${file}.component.json`, import.meta.url),
        'utf8',
      ),
    ) as Json;

  it('03.2 button, toggle and slider raise their custom events', () => {
    const p = play([
      std('button'),
      std('toggle'),
      std('slider'),
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_btn', 'instance', {}, undefined, {
            component: 'cmp_stdButton',
            triggers: [{ on: 'activated', do: [{ action: 'log', message: 'activated' }] }],
          }),
          node('n_toggle', 'instance', { y: 100 }, undefined, {
            component: 'cmp_stdToggle',
            triggers: [
              { on: 'changed', do: [{ action: 'log', message: { $bind: 'str(event.on)' } }] },
            ],
          }),
          node('n_slider', 'instance', { y: 200 }, undefined, {
            component: 'cmp_stdSlider',
            triggers: [
              {
                on: 'valueChanged',
                do: [{ action: 'log', message: { $bind: 'str(event.value)' } }],
              },
            ],
          }),
        ]),
      ),
    ]);
    p.player.step(16);
    p.player.dispatch({ type: 'pointerDown', x: 100, y: 36, t: 20 });
    p.player.dispatch({ type: 'pointerUp', x: 100, y: 36, t: 25 });
    p.player.dispatch({ type: 'pointerDown', x: 50, y: 132, t: 26 });
    p.player.dispatch({ type: 'pointerUp', x: 50, y: 132, t: 30 });
    p.player.step(16);
    // Slider: rail x 24, width 432; 216 → 0.5, 324 → 0.75.
    p.player.dispatch({ type: 'pointerDown', x: 240, y: 232, t: 40 });
    p.player.dispatch({ type: 'pointerMove', x: 348, y: 232, t: 45 });
    p.player.step(16);
    p.player.dispatch({ type: 'pointerUp', x: 348, y: 232, t: 60 });
    p.player.step(16);
    p.player.step(16);
    const messages = p.logs.filter((l) => l.level === 'info').map((l) => l.message);
    expect(messages).toEqual(['activated', 'true', '75']);
    // dragEnd clears the bound value's L2, then the slider's own trigger writes `self.value`
    // (the previous step's displayed value), so the thumb stays where it was dropped.
    expect(p.player.getDisplayedValue(`${S}/n_slider/n_rail`, 'value')).toEqual({
      value: 0.75,
      layer: 'runtime',
    });
    expect(p.player.snapshot().states[`${S}/n_toggle`]).toMatchObject({ local: 'on', value: 'on' });
  });
});

describe('05.8 navigation and overlays (API)', () => {
  const docs = (): Json[] => [
    component(
      'cmp_dlg',
      node('n_droot', 'group', { width: 100, height: 50 }, [
        node('n_t', 'text', { text: { $bind: 'param.label' } }),
      ]),
      { params: { label: { type: 'text', default: '?' } } },
    ),
    screen(
      'scr_main',
      node('n_root', 'group', {}, [
        node('n_host', 'navigator', { initialScreen: 'scr_a', width: 200, height: 100 }),
      ]),
      {
        triggers: [
          {
            on: 'keyDown',
            key: 'n',
            do: [{ action: 'navigate', to: 'scr_b', transition: { kind: 'none' } }],
          },
          {
            on: 'keyDown',
            key: 'h',
            do: [
              {
                action: 'navigate',
                to: 'scr_b',
                host: 'n_host',
                transition: { kind: 'slideLeft' },
              },
            ],
          },
          {
            on: 'keyDown',
            key: 'o',
            do: [
              {
                action: 'openOverlay',
                component: 'cmp_dlg',
                id: 'd',
                modal: false,
                params: { label: 'L' },
              },
            ],
          },
        ],
      },
    ),
    screen('scr_a', node('n_root', 'group', {})),
    screen('scr_b', node('n_root', 'group', {})),
  ];

  it('05.8 resetRoot takes the open overlays away with the screens that opened them', () => {
    const p = play(docs());
    const press = (key: string) => {
      p.player.dispatch({ type: 'keyDown', key, t: 0 });
      p.player.step(16);
    };
    press('o');
    expect(p.player.snapshot().overlays).toHaveLength(1);
    const before = p.backend.nodeCount;
    p.player.resetRoot('scr_main');
    for (let i = 0; i < 3; i++) p.player.step(16);
    expect(p.player.snapshot().overlays).toEqual([]);
    expect(p.backend.nodeCount).toBeLessThan(before);
    // The new screen opens it again.
    press('o');
    expect(p.player.snapshot().overlays).toHaveLength(1);
    expect(p.backend.violations).toEqual([]);
    p.player.dispose();
    expect(p.backend.nodeCount).toBe(0);
  });

  it('09.4 dispose, restart and load after navigation leave no render nodes behind', () => {
    const p = play(docs());
    // h and o first: after n the main screen is inactive and gets no keys.
    for (const k of ['h', 'o', 'n']) {
      p.player.dispatch({ type: 'keyDown', key: k, t: 0 });
      p.player.step(16);
    }
    expect(p.player.snapshot().overlays).toHaveLength(1);
    p.player.control({ type: 'restart' });
    p.player.step(16);
    expect(p.player.snapshot().overlays).toEqual([]);
    expect(p.player.snapshot().navigators.map((n) => n.stack.length)).toEqual([1, 1]);
    p.player.dispose();
    expect(p.backend.violations).toEqual([]);
    expect(p.backend.nodeCount).toBe(0);
  });

  it('08.3 hot reload keeps open overlays and updates them in place', () => {
    const p = play(docs());
    p.player.dispatch({ type: 'keyDown', key: 'o', t: 0 });
    p.player.step(16);
    expect(p.player.getDisplayedValue('overlay:d/n_t', 'text')?.value).toBe('L');
    const r = p.player.applyDocChange({
      type: 'docPatch',
      docId: 'cmp_dlg',
      ops: [{ op: 'replace', path: '/root/children/0/props/text', value: 'static' }],
    });
    expect(r.ok).toBe(true);
    expect(p.player.getDisplayedValue('overlay:d/n_t', 'text')?.value).toBe('static');
    p.player.applyDocChange({ type: 'docRemove', docId: 'cmp_dlg' });
    expect(p.player.snapshot().overlays).toEqual([]);
    expect(p.logs.map((l) => l.level)).toEqual(['warn']);
    expect(p.backend.violations).toEqual([]);
  });

  it('05.8 a navigator node transition keeps both screens laid out at the host size', () => {
    const p = play(docs());
    p.player.step(16);
    p.player.dispatch({ type: 'keyDown', key: 'h', t: 0 });
    p.player.step(16);
    p.player.step(100);
    const host = `${S}/n_host`;
    expect(p.player.getLayoutBox(`${host}/scr_b@1/n_root`)).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });
    expect(p.player.getLayoutBox(`${host}/scr_a@0/n_root`)).toEqual({
      x: 0,
      y: 0,
      width: 200,
      height: 100,
    });
    p.player.step(100);
    p.player.step(100);
    expect(p.player.snapshot().navigators[1]).toEqual({
      host,
      stack: [`${host}/scr_a@0`, `${host}/scr_b@1`],
    });
    expect(p.backend.violations).toEqual([]);
  });
});
