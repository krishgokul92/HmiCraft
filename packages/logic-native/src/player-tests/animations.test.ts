/**
 * Keyframe animations (03 § 3.5, 05 § 5.6): timeline position, track sampling and definitions
 * (pure parts of `animations.ts`), the Player API around them (layer L4 in snapshots, design-mode
 * scrubbing, hot reload of tracks) and the performance of an animated step. The rules themselves
 * are covered by the `anim-*` conformance fixtures.
 */
import { performance } from 'node:perf_hooks';

import { describe, expect, it } from 'vitest';

import type { LogEntry } from '@hmicraft/runtime-core';
import { bundle, component, loadPlayer, node, screen } from './test-utils';

const S = 'root/scr_main@0';
type Json = Record<string, unknown>;

function play(docs: Json[], mode: 'play' | 'design' = 'play') {
  const t = loadPlayer(bundle(docs), { mode });
  const logs: LogEntry[] = [];
  t.player.onLog((e) => logs.push(e));
  return { ...t, logs };
}

const fade = (extra: Json = {}): Json => ({
  name: 'fade',
  durationMs: 100,
  tracks: [
    {
      target: 'n_box',
      prop: 'opacity',
      keys: [
        { t: 0, v: 0 },
        { t: 100, v: 1 },
      ],
    },
  ],
  ...extra,
});

function boxScreen(animations: Json[], triggers: Json[] = []): Json {
  return screen(
    'scr_main',
    node('n_root', 'group', { width: 400, height: 300 }, [
      node('n_box', 'rect', { width: 50, height: 50, opacity: 0.25 }),
    ]),
    { animations, triggers },
  );
}

describe('05.6 animations through the Player API', () => {
  it('05.2 snapshot values report the animation layer', () => {
    const p = play([
      boxScreen(
        [fade()],
        [{ on: 'created', do: [{ action: 'playAnimation', animation: 'fade' }] }],
      ),
    ]);
    p.player.step(10);
    p.player.step(50);
    expect(
      p.player.snapshot({ includeValues: [`${S}/n_box`] }).values?.[`${S}/n_box`]?.['opacity'],
    ).toEqual({ value: 0.5, layer: 'animation' });
  });

  it('08.3 a track added by hot reload leads from the displayed value at the reload', () => {
    const p = play([boxScreen([fade({ autoplay: true })])]);
    p.player.step(50);
    const r = p.player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_main',
      ops: [
        {
          op: 'add',
          path: '/animations/0/tracks/1',
          value: { target: 'n_box', prop: 'x', keys: [{ t: 100, v: 100 }] },
        },
      ],
    });
    expect(r.ok).toBe(true);
    // τ = 50: x leads from 0 (displayed at the reload) to 100 at t = 100 → 50.
    expect(p.player.getDisplayedValue(`${S}/n_box`, 'x')).toEqual({
      value: 50,
      layer: 'animation',
    });
    expect(p.player.getDisplayedValue(`${S}/n_box`, 'opacity')?.value).toBe(0.5);
  });

  it('05.16 scrubAnimation is design-mode only; load forgets scrubs; unknown names warn', () => {
    const live = play([boxScreen([fade()])]);
    live.player.scrubAnimation(S, 'fade', 50);
    expect(live.player.getDisplayedValue(`${S}/n_box`, 'opacity')?.layer).toBe('authored');

    const d = play([boxScreen([fade()])], 'design');
    d.player.scrubAnimation(S, 'fade', 50);
    expect(d.player.getDisplayedValue(`${S}/n_box`, 'opacity')).toEqual({
      value: 0.5,
      layer: 'animation',
    });
    d.player.scrubAnimation(S, 'nope', 10);
    expect(d.traces.some((e) => (e.detail as Json | undefined)?.['code'] === 'anim.unknown')).toBe(
      true,
    );
    d.player.load(bundle([boxScreen([fade()])]), {
      mode: 'design',
      deviceProfile: { id: 'd', name: 'd', width: 400, height: 300, class: 'desktop' },
      locale: 'en-US',
      theme: 'day',
      seed: 0,
      backend: d.backend,
    });
    expect(d.player.getDisplayedValue(`${S}/n_box`, 'opacity')?.layer).toBe('authored');
    // Re-applied after a design-mode root rebuild (Play from here / resetRoot).
    d.player.scrubAnimation(S, 'fade', 25);
    d.player.resetRoot('scr_main');
    expect(d.player.getDisplayedValue(`${S}/n_box`, 'opacity')?.value).toBe(0.25);
  });

  it('05.6 an instance of a component in a repeater animates per item', () => {
    const p = play([
      component('cmp_item', node('n_root', 'group', { width: 10, height: 10 }), {
        animations: [
          {
            name: 'spin',
            durationMs: 100,
            autoplay: true,
            tracks: [
              {
                target: 'n_root',
                prop: 'rotation',
                keys: [
                  { t: 0, v: 0 },
                  { t: 100, v: 90 },
                ],
              },
            ],
          },
        ],
      }),
      screen(
        'scr_main',
        node('n_root', 'group', { width: 400, height: 300 }, [
          node('n_list', 'repeater', { items: [1, 2] }, undefined, { template: 'cmp_item' }),
        ]),
      ),
    ]);
    p.player.step(50);
    expect(p.player.getDisplayedValue(`${S}/n_list[0]/n_root`, 'rotation')?.value).toBe(45);
    expect(p.player.getDisplayedValue(`${S}/n_list[1]/n_root`, 'rotation')?.value).toBe(45);
  });
});

describe('05.3 animation performance', () => {
  // Timing on a shared machine: per-batch CPU time of this thread and wall time, medians, and up
  // to two retries for a run starved even of CPU time.
  it(
    '05.3 a step with an animation of 200 tracks stays well inside a frame',
    {
      retry: 2,
      timeout: 60_000,
    },
    () => {
      const boxes: Json[] = [];
      const tracks: Json[] = [];
      for (let i = 0; i < 200; i++) {
        boxes.push(node(`n_b${i}`, 'rect', { x: (i % 20) * 20, y: Math.floor(i / 20) * 20 }));
        tracks.push({
          target: `n_b${i}`,
          prop: i % 2 === 0 ? 'opacity' : 'rotation',
          keys: [
            { t: 0, v: 0, easing: 'easeInOutCubic' },
            { t: 1000, v: i % 2 === 0 ? 1 : 360 },
          ],
        });
      }
      const p = play([
        screen('scr_main', node('n_root', 'group', { width: 400, height: 300 }, boxes), {
          animations: [{ name: 'all', durationMs: 1000, loop: 'loop', autoplay: true, tracks }],
        }),
      ]);
      /** CPU ms of this thread (Windows counts it in 15.6 ms ticks: batches are long enough). */
      const cpuMs = (): number => {
        const u = process.threadCpuUsage?.() ?? process.cpuUsage();
        return (u.user + u.system) / 1000;
      };
      const median = (xs: readonly number[]): number =>
        [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
      // Warm up (JIT), then 7 batches of 40 steps (at the limit, 160 ms each).
      for (let i = 0; i < 100; i++) p.player.step(16);
      let steps = 0;
      let updates = 0;
      const wall: number[] = [];
      const cpu: number[] = [];
      for (let b = 0; b < 7; b++) {
        const w0 = performance.now();
        const c0 = cpuMs();
        for (let i = 0; i < 40; i++, steps++) updates += p.player.step(16).renderUpdates;
        wall.push((performance.now() - w0) / 40);
        cpu.push((cpuMs() - c0) / 40);
      }
      expect(updates / steps).toBeGreaterThanOrEqual(190);
      const ms = Math.min(median(wall), median(cpu));
      expect(ms, `ms per step: wall ${median(wall)}, cpu ${median(cpu)}`).toBeLessThan(4);
    },
  );

  it('05.3 once its animation ended, a step does no per-node work again', () => {
    const p = play([boxScreen([fade({ autoplay: true })])]);
    for (let i = 0; i < 8; i++) p.player.step(16);
    expect(p.player.getDisplayedValue(`${S}/n_box`, 'opacity')?.layer).toBe('runtime');
    expect(p.player.step(16).renderUpdates).toBe(0);
    expect(p.player.step(16).renderUpdates).toBe(0);
  });
});
