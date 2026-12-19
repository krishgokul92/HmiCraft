import { performance } from 'node:perf_hooks';

import { randomDraw } from '@hmicraft/expr';
import { describe, expect, it } from 'vitest';

import { createPlayer } from '../node';
import { NullRenderBackend } from '@hmicraft/runtime-core';
import type { Bundle } from '@hmicraft/runtime-core';
import {
  bundle,
  component,
  device,
  loadPlayer,
  node,
  project,
  screen,
  stringsDoc,
} from './test-utils';

type Json = Record<string, unknown>;

const S = 'root/scr_main@0';

function dataDoc(id: string, name: string, fields: Json): Json {
  return { format: 'hmicraft.data', formatVersion: 1, id, name, fields };
}

const vehicle = dataDoc('ds_vehicle', 'vehicle', {
  speed: { kind: 'signal', wave: 'sine', min: 0, max: 180, periodMs: 20000 },
  gear: { kind: 'value', type: 'string', value: 'D' },
  rpm: { kind: 'signal', wave: 'saw', min: 0, max: 5, integer: true },
  unit: { kind: 'signal', wave: 'square' },
  temp: { kind: 'value', type: 'number', value: 18, designValue: 21.5 },
  doors: {
    kind: 'object',
    fields: { frontLeft: { kind: 'value', type: 'boolean', value: true } },
  },
});

/** A screen with text nodes bound to expressions, in order. */
function texts(exprs: Record<string, unknown>, docs: Json[] = [], extra: Json = {}): Bundle {
  const kids = Object.entries(exprs).map(([id, text]) => node(id, 'text', { text }));
  return bundle([screen('scr_main', node('n_root', 'group', {}, kids), extra), ...docs]);
}

const value = (player: ReturnType<typeof loadPlayer>['player'], id: string, prop = 'text') =>
  player.getDisplayedValue(`${S}/${id}`, prop)?.value;

describe('06.4 scope roots in design mode', () => {
  it('06.4 data uses design values; results are coerced to the prop type (06.6)', () => {
    const { player, traces } = loadPlayer(
      texts(
        {
          n_speed: { $bind: 'data.vehicle.speed' },
          n_gear: { $bind: "data.vehicle.gear + ' / ' + data.vehicle.rpm" },
          n_door: { $bind: 'data.vehicle.doors.frontLeft' },
        },
        [vehicle],
      ),
    );
    expect(value(player, 'n_speed')).toBe('90');
    expect(value(player, 'n_gear')).toBe('D / 3');
    expect(value(player, 'n_door')).toBe('true');
    expect(traces).toEqual([]);
  });

  it('06.4 theme, locale, screen, device and time', () => {
    const b = texts({
      n_a: { $bind: "theme + ' ' + locale" },
      n_b: { $bind: "screen.width + 'x' + screen.height + ' ' + device.id + ' ' + device.class" },
      n_c: { $bind: "time.ms + ' ' + time.now" },
    });
    const backend = new NullRenderBackend();
    const player = createPlayer();
    player.setClock(() => 1_700_000_123_456);
    player.load(b, {
      mode: 'design',
      deviceProfile: device(1000, 600),
      locale: 'de-DE',
      theme: 'night',
      seed: 0,
      backend,
    });
    expect(player.getDisplayedValue(`${S}/n_a`, 'text')?.value).toBe('night de-DE');
    expect(player.getDisplayedValue(`${S}/n_b`, 'text')?.value).toBe('1000x600 dev_test desktop');
    // time.now updates once per second: whole seconds
    expect(player.getDisplayedValue(`${S}/n_c`, 'text')?.value).toBe('0 1700000123000');
  });

  it('06.4 self, parent and nodes read displayed props; layout reads the previous frame', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_box', 'group', { width: 300, height: 100 }, [
            node('n_half', 'rect', {
              width: { $bind: 'parent.width / 2' },
              height: { $bind: 'self.width / 10' },
            }),
          ]),
          node('n_label', 'text', { y: 200, text: { $bind: "'w=' + nodes.n_box.layoutWidth" } }),
          node('n_hug', 'group', { y: 300 }, [node('n_r', 'rect', { width: 120, height: 10 })]),
          node('n_follow', 'rect', { y: 400, width: { $bind: 'nodes.n_hug.layoutWidth + 1' } }),
        ]),
      ),
    ]);
    const { player } = loadPlayer(b);
    // before the first frame, self.width reads the default (100)
    expect(player.getLayoutBox(`${S}/n_half`)).toEqual({ x: 0, y: 0, width: 150, height: 10 });
    // before the first layout, layoutWidth is 0
    expect(value(player, 'n_label')).toBe('w=0');
    player.step(16);
    player.step(16);
    expect(value(player, 'n_label')).toBe('w=300');
    expect(player.getLayoutBox(`${S}/n_half`)?.height).toBe(15);
    expect(player.getLayoutBox(`${S}/n_follow`)?.width).toBe(121);
  });

  it('02.7 read-only behavior props: scrollMax* from the content, nothing pressed', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node(
            'n_view',
            'group',
            { layout: 'stack', width: 200, height: 100, padding: 10, clip: true },
            [node('n_content', 'rect', { width: 300, height: 250 })],
            { behaviors: { scrollable: {}, pressable: {} } },
          ),
          node('n_info', 'text', {
            y: 200,
            text: {
              $bind:
                "nodes.n_view.scrollMaxX + ',' + nodes.n_view.scrollMaxY + ',' + nodes.n_view.pressed + ',' + nodes.n_view.scrollY",
            },
          }),
        ]),
      ),
    ]);
    const { player } = loadPlayer(b);
    player.step(16);
    player.step(16);
    // content 10 + 300 + 10 = 320 → 120; 10 + 250 + 10 = 270 → 170
    expect(value(player, 'n_info')).toBe('120,170,false,0');
  });

  it('06.4 state.<group>: initial, automatic rules against design values, pinned', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_mode', 'text', { text: { $bind: 'state.mode' } }),
          node('n_auto', 'text', { y: 50, text: { $bind: 'state.speed' } }),
        ]),
        {
          stateGroups: [
            {
              id: 'sg_mode',
              name: 'mode',
              initial: 'idle',
              states: [{ name: 'idle' }, { name: 'busy' }],
            },
            {
              id: 'sg_speed',
              name: 'speed',
              initial: 'normal',
              states: [{ name: 'normal' }, { name: 'fast' }, { name: 'slow' }],
              auto: [
                { when: 'data.vehicle.speed > 120', state: 'fast' },
                { when: 'data.vehicle.speed > 60', state: 'slow' },
              ],
            },
          ],
        },
      ),
      vehicle,
    ]);
    const { player } = loadPlayer(b);
    expect(value(player, 'n_mode')).toBe('idle');
    // 90 > 60: the second rule
    expect(value(player, 'n_auto')).toBe('slow');
    player.pinState(S, 'mode', 'busy');
    expect(value(player, 'n_mode')).toBe('busy');
    player.pinState(S, 'mode', null);
    expect(value(player, 'n_mode')).toBe('idle');
    player.applyDocChange({
      type: 'docPatch',
      docId: 'ds_vehicle',
      ops: [{ op: 'add', path: '/fields/speed/designValue', value: 10 }],
    });
    // no rule matches: autoElse, default initial
    expect(value(player, 'n_auto')).toBe('normal');
  });

  it('02.11 t() translates through the strings documents and follows their changes', () => {
    const b = texts(
      {
        n_t: { $bind: "t('media.count', { n: 3 })" },
        n_miss: { $bind: "t('nope')" },
        n_arg: { $t: 'media.count', args: { n: { $bind: '1 + 1' } } },
      },
      [stringsDoc('en-US', { 'media.count': '{n} tracks' }), stringsDoc('de-DE', {})],
    );
    const { player, traces } = loadPlayer(b, { locale: 'de-DE' });
    // de-DE misses the key: the default locale is used
    expect(value(player, 'n_t')).toBe('3 tracks');
    expect(value(player, 'n_miss')).toBe('⟦nope⟧');
    expect(value(player, 'n_arg')).toBe('2 tracks');
    expect(traces.map((t) => (t.detail as { code: string }).code)).toEqual(['string.missing']);
    player.applyDocChange({
      type: 'docPatch',
      docId: 'strings:de-DE',
      ops: [{ op: 'add', path: '/strings/media.count', value: '{n} Titel' }],
    });
    expect(value(player, 'n_t')).toBe('3 Titel');
    expect(value(player, 'n_arg')).toBe('2 Titel');
  });

  it('06.5 random() is deterministic: FNV-1a + mulberry32 of seed, path, site, call, count', () => {
    const b = texts({ n_r: { $bind: 'random()' } });
    const a = loadPlayer(b, { seed: 42 });
    const again = loadPlayer(b, { seed: 42 });
    const expected = randomDraw(42, `${S}/n_r`, 'text', 0, 0);
    expect(Number(value(a.player, 'n_r'))).toBe(expected);
    expect(value(again.player, 'n_r')).toBe(value(a.player, 'n_r'));
    // project.settings.randomSeed is the session seed when set
    const seeded = bundle(
      [
        screen(
          'scr_main',
          node('n_root', 'group', {}, [node('n_r', 'text', { text: { $bind: 'random()' } })]),
        ),
      ],
      { project: project({ settings: { randomSeed: 7 } }) },
    );
    const p = loadPlayer(seeded, { seed: 42 });
    expect(Number(value(p.player, 'n_r'))).toBe(randomDraw(7, `${S}/n_r`, 'text', 0, 0));
  });

  it('06.5 formatTime uses the injected time zone offset', () => {
    const b = texts({ n_clock: { $bind: "formatTime(0, 'HH:mm')" } });
    const { player } = loadPlayer(b, { utcOffsetMinutes: () => 90 });
    expect(value(player, 'n_clock')).toBe('01:30');
  });
});

/** 2026-12-10 09:30:01 UTC: an odd second. */
const T0 = Date.UTC(2026, 11, 10, 9, 30, 1);

/**
 * A design-mode player whose clock the test sets. `formatTime` calls the injected time zone
 * offset once per evaluation, so `formats` lists the `epochMs` of every `formatTime` evaluated.
 */
function clocked(b: Bundle, start: number) {
  let now = start;
  let clockCalls = 0;
  const formats: number[] = [];
  const backend = new NullRenderBackend();
  const player = createPlayer();
  player.setClock(() => {
    clockCalls++;
    return now;
  });
  player.load(b, {
    mode: 'design',
    deviceProfile: device(1000, 600),
    locale: 'en-US',
    theme: 'day',
    seed: 0,
    backend,
    utcOffsetMinutes: (ms) => {
      formats.push(ms);
      return 0;
    },
  });
  return {
    player,
    backend,
    formats,
    setClock: (ms: number): void => {
      now = ms;
    },
    clockCalls: (): number => clockCalls,
  };
}

describe('06.4 time.now in design mode (05.16)', () => {
  it('06.4 time.now ticks: a new second re-evaluates its readers in the next step', () => {
    const c = clocked(texts({ n_clock: { $bind: "formatTime(time.now, 'HH:mm:ss')" } }), T0 + 250);
    expect(value(c.player, 'n_clock')).toBe('09:30:01');
    c.player.step(16);
    c.setClock(T0 + 999);
    c.player.step(16);
    expect(value(c.player, 'n_clock')).toBe('09:30:01');
    c.setClock(T0 + 1000);
    // the value follows only when a step samples the clock
    expect(value(c.player, 'n_clock')).toBe('09:30:01');
    const stats = c.player.step(16);
    expect(value(c.player, 'n_clock')).toBe('09:30:02');
    // the text is sent once; same length, same width (05.4.4 metrics)
    expect(stats.renderUpdates).toBe(1);
    expect(c.backend.callsOf('updateNode').at(-1)?.update).toEqual({
      props: { text: '09:30:02' },
    });
    // jumps of several seconds and a clock set back are ticks too
    c.setClock(T0 + 5500);
    c.player.step(16);
    expect(value(c.player, 'n_clock')).toBe('09:30:06');
    c.setClock(T0);
    c.player.step(16);
    expect(value(c.player, 'n_clock')).toBe('09:30:01');
    // a clock set after load is picked up by the next step
    c.player.setClock(() => T0 + 60_000);
    c.player.step(16);
    expect(value(c.player, 'n_clock')).toBe('09:31:01');
  });

  it('06.4 time.now: no re-evaluation within the same second', () => {
    const c = clocked(texts({ n_clock: { $bind: "formatTime(time.now, 'HH:mm:ss')" } }), T0);
    expect(c.formats).toEqual([T0]);
    c.player.step(16);
    for (let ms = 0; ms < 1000; ms += 7) {
      c.setClock(T0 + ms);
      const stats = c.player.step(16);
      expect(stats.layoutNodes).toBe(0);
      expect(stats.renderUpdates).toBe(0);
    }
    expect(c.formats).toEqual([T0]);
  });

  it('06.4 time.now: a new second re-evaluates only the props, params and rules that read it', () => {
    const card = component(
      'cmp_card',
      node('n_root', 'group', { width: 200, height: 100 }, [
        node('n_stamp', 'text', { text: { $bind: 'param.stamp' } }),
        node('n_seed', 'text', { y: 50, text: { $bind: 'str(param.seed)' } }),
      ]),
      { params: { stamp: { type: 'string' }, seed: { type: 'number' } } },
    );
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_clock', 'text', { text: { $bind: "formatTime(time.now, 'HH:mm:ss')" } }),
          // one prop reads time.now, the other does not
          node('n_mixed', 'text', {
            y: 50,
            text: { $bind: "formatTime(time.now, 'ss')" },
            opacity: { $bind: 'random()' },
          }),
          node('n_static', 'text', { y: 100, text: { $bind: "formatTime(0, 'HH')" } }),
          node('n_rand', 'text', { y: 150, text: { $bind: 'str(random())' } }),
          node('n_state', 'text', { y: 200, text: { $bind: "state.parity + ' ' + state.fixed" } }),
          node('n_card', 'instance', { y: 300 }, undefined, {
            component: 'cmp_card',
            params: {
              stamp: { $bind: "formatTime(time.now, 'ss')" },
              seed: { $bind: 'random()' },
            },
          }),
        ]),
        {
          stateGroups: [
            {
              id: 'sg_parity',
              name: 'parity',
              initial: 'odd',
              states: [{ name: 'odd' }, { name: 'even' }],
              auto: [{ when: 'time.now % 2000 == 0', state: 'even' }],
            },
            {
              id: 'sg_fixed',
              name: 'fixed',
              initial: 'off',
              states: [{ name: 'off' }, { name: 'on' }],
              auto: [{ when: "formatTime(0, 'HH') == '00'", state: 'on' }],
            },
          ],
        },
      ),
      card,
    ]);
    const c = clocked(b, T0);
    const p = c.player;
    c.player.step(16);
    const before = {
      opacity: p.getDisplayedValue(`${S}/n_mixed`, 'opacity')?.value,
      rand: value(p, 'n_rand'),
      seed: p.getDisplayedValue(`${S}/n_card/n_seed`, 'text')?.value,
    };
    expect(value(p, 'n_state')).toBe('odd on');
    expect(p.getDisplayedValue(`${S}/n_card/n_stamp`, 'text')?.value).toBe('01');
    const evaluated = c.formats.length;

    c.setClock(T0 + 1000);
    p.step(16);
    // n_clock, n_mixed.text and the stamp param, in tree order; nothing else (no epoch 0)
    expect(c.formats.slice(evaluated)).toEqual([T0 + 1000, T0 + 1000, T0 + 1000]);
    expect(value(p, 'n_clock')).toBe('09:30:02');
    expect(value(p, 'n_mixed')).toBe('02');
    expect(p.getDisplayedValue(`${S}/n_card/n_stamp`, 'text')?.value).toBe('02');
    // the automatic group that reads time.now follows; its reader is re-evaluated (cascade)
    expect(value(p, 'n_state')).toBe('even on');
    // random() draws again on every evaluation (06.5): unchanged means not re-evaluated
    expect(p.getDisplayedValue(`${S}/n_mixed`, 'opacity')?.value).toBe(before.opacity);
    expect(value(p, 'n_rand')).toBe(before.rand);
    expect(p.getDisplayedValue(`${S}/n_card/n_seed`, 'text')?.value).toBe(before.seed);
  });

  // Timing on a shared machine: per-batch CPU time of this thread (a thread waiting for a core does
  // not count) and wall time, medians of several batches, and up to two retries for a run starved
  // even of CPU time. The exact checks (clock reads, no work) never depend on timing.
  it(
    '06.4 time.now: an idle step is cheap (one clock read; nothing evaluated, laid out or sent)',
    {
      retry: 2,
      timeout: 60_000,
    },
    () => {
      const groups = [];
      for (let g = 0; g < 40; g++) {
        const kids = [];
        for (let i = 0; i < 49; i++) {
          kids.push(
            i === 0
              ? node(`n_c${g}`, 'text', { text: { $bind: "formatTime(time.now, 'HH:mm:ss')" } })
              : node(`n_r${g}_${i}`, 'rect', { x: i * 10, width: 8, height: 8 }),
          );
        }
        groups.push(node(`n_g${g}`, 'group', { y: g * 20, width: 900, height: 18 }, kids));
      }
      const c = clocked(bundle([screen('scr_main', node('n_root', 'group', {}, groups))]), T0);
      c.player.step(16);
      expect(c.backend.nodeCount).toBe(2001);
      // a tick re-evaluates the 40 clocks only
      c.setClock(T0 + 1000);
      expect(c.player.step(16).renderUpdates).toBe(40);
      expect(c.formats).toHaveLength(80);

      /** CPU ms of this thread (Windows counts it in 15.6 ms ticks: batches are long enough). */
      const cpuMs = (): number => {
        const u = process.threadCpuUsage?.() ?? process.cpuUsage();
        return (u.user + u.system) / 1000;
      };
      const median = (xs: readonly number[]): number =>
        [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
      const calls = c.clockCalls();
      let work = 0;
      let steps = 0;
      /** Runs `n` idle steps (the clock moves within one second); returns [wall, cpu] ms per step. */
      const batch = (n: number): [number, number] => {
        const w0 = performance.now();
        const c0 = cpuMs();
        for (let k = 0; k < n; k++, steps++) {
          c.setClock(T0 + 1000 + (steps % 1000));
          const stats = c.player.step(16);
          work += stats.layoutNodes + stats.renderUpdates;
        }
        return [(performance.now() - w0) / n, (cpuMs() - c0) / n];
      };
      batch(500); // warm-up (JIT)
      const samples = Array.from({ length: 7 }, () => batch(2000));
      expect(c.clockCalls() - calls).toBe(steps);
      expect(c.formats).toHaveLength(80);
      expect(work).toBe(0);
      // About 1 µs; a walk of the 2,001 nodes per step would cost far more. At the limit a batch
      // takes 100 ms, several CPU clock ticks.
      const wall = median(samples.map((s) => s[0]));
      const cpu = median(samples.map((s) => s[1]));
      expect(Math.min(wall, cpu), `ms per step: wall ${wall}, cpu ${cpu}`).toBeLessThan(0.05);
    },
  );
});

describe('05.14 binding errors', () => {
  it('05.14 an error uses the fallback, else L0, and is traced once per binding', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_a', 'rect', {
            opacity: { $bind: 'nope.x', fallback: 0.25 },
            width: { $bind: '1 / 0' },
            fill: { $bind: "'red'" },
            fontWeight: 3,
          }),
        ]),
      ),
    ]);
    const { player, traces } = loadPlayer(b);
    expect(player.getDisplayedValue(`${S}/n_a`, 'opacity')).toEqual({
      value: 0.25,
      layer: 'authored',
    });
    expect(player.getDisplayedValue(`${S}/n_a`, 'width')).toEqual({ value: 100, layer: 'default' });
    expect(player.getDisplayedValue(`${S}/n_a`, 'fill')?.value).toBe('#D9D9D9FF');
    const project = (t: (typeof traces)[number]): unknown[] => {
      const d = t.detail as { code: string; prop: string; start: number; end: number };
      return [t.kind, t.path, d.code, d.prop, d.start, d.end];
    };
    // in prop order (props.json)
    expect(traces.map(project)).toEqual([
      // the range is expr's: the zero divisor
      ['error', `${S}/n_a`, 'expr.divideByZero', 'width', 4, 5],
      ['error', `${S}/n_a`, 'expr.unknownName', 'opacity', 0, 4],
      // coercion errors cover the whole binding
      ['error', `${S}/n_a`, 'expr.assign', 'fill', 0, 5],
    ]);
    // re-evaluating the same error does not trace again
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'add', path: '/root/children/0/props/x', value: 5 }],
    });
    expect(traces).toHaveLength(3);
    // fixing the binding clears it; breaking it again traces again
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root/children/0/props/width', value: { $bind: '10 * 3' } }],
    });
    expect(player.getDisplayedValue(`${S}/n_a`, 'width')).toEqual({ value: 30, layer: 'authored' });
    player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [{ op: 'replace', path: '/root/children/0/props/width', value: { $bind: '1 / 0' } }],
    });
    expect(traces).toHaveLength(4);
  });

  it('06.6 coercion: integers round half away from zero, colors normalize, enums check', () => {
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_t', 'text', {
            fontWeight: { $bind: '450.5' },
            color: { $bind: "'#ff0000'" },
            alignH: { $bind: "'middle'" },
            wrap: { $bind: "'none'" },
          }),
        ]),
      ),
    ]);
    const { player, traces } = loadPlayer(b);
    expect(value(player, 'n_t', 'fontWeight')).toBe(451);
    expect(value(player, 'n_t', 'color')).toBe('#FF0000FF');
    expect(player.getDisplayedValue(`${S}/n_t`, 'alignH')).toEqual({
      value: 'left',
      layer: 'default',
    });
    expect(value(player, 'n_t', 'wrap')).toBe('none');
    expect(traces.map((t) => (t.detail as { code: string }).code)).toEqual(['expr.assign']);
  });

  it('06.7 a data change re-evaluates the bindings that read data', () => {
    const b = texts({ n_speed: { $bind: 'data.vehicle.speed' }, n_lit: 'x' }, [vehicle]);
    const { player, backend } = loadPlayer(b);
    player.step(16);
    backend.clearCalls();
    player.applyDocChange({
      type: 'docPatch',
      docId: 'ds_vehicle',
      ops: [{ op: 'replace', path: '/fields/speed/max', value: 100 }],
    });
    expect(value(player, 'n_speed')).toBe('50');
    player.step(16);
    expect(backend.callsOf('updateNode').map((c) => c.update.props)).toEqual([{ text: '50' }]);
    player.applyDocChange({ type: 'docRemove', docId: 'ds_vehicle' });
    // data.vehicle is gone: null.speed → null → ""
    expect(value(player, 'n_speed')).toBe('');
  });

  it('02.9 params bound to data follow data changes inside instances', () => {
    const cmp = component(
      'cmp_gauge',
      node('n_root', 'group', { width: 100, height: 100 }, [
        node('n_val', 'text', { text: { $bind: "fixed(param.value, 1) + ' ' + param.unit" } }),
      ]),
      {
        params: {
          value: { type: 'number', default: 0 },
          unit: { type: 'text', default: { $t: 'units.speed' } },
        },
      },
    );
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_g', 'instance', {}, undefined, {
            component: 'cmp_gauge',
            params: { value: { $bind: 'data.vehicle.speed / 4' } },
          }),
        ]),
      ),
      cmp,
      vehicle,
      stringsDoc('en-US', { 'units.speed': 'km/h' }),
    ]);
    const { player } = loadPlayer(b);
    expect(player.getDisplayedValue(`${S}/n_g/n_val`, 'text')?.value).toBe('22.5 km/h');
    player.applyDocChange({
      type: 'docPatch',
      docId: 'ds_vehicle',
      ops: [{ op: 'add', path: '/fields/speed/designValue', value: 10 }],
    });
    expect(player.getDisplayedValue(`${S}/n_g/n_val`, 'text')?.value).toBe('2.5 km/h');
    player.applyDocChange({
      type: 'docPatch',
      docId: 'strings:en-US',
      ops: [{ op: 'replace', path: '/strings/units.speed', value: 'mph' }],
    });
    expect(player.getDisplayedValue(`${S}/n_g/n_val`, 'text')?.value).toBe('2.5 mph');
  });
});
