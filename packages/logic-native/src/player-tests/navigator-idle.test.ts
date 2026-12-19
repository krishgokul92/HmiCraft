/**
 * Change isolation through navigator nodes (09 § 9.4, 05 § 5.3): a page shown in a navigator node costs a
 * Play step the same work as the page played on its own. Per step only the bindings that read the
 * changed data are evaluated, only nodes whose layout inputs changed are laid out, and only the
 * changed nodes are sent; the host, its shell and the page's static nodes cost nothing.
 *
 * Work counters, not wall time: binding evaluations (each `formatTime` asks the injected time zone
 * offset once), `FrameStats`, and the calls the render backend received.
 */
import { describe, expect, it } from 'vitest';

import { createPlayer } from '../node';
import { NullRenderBackend } from '@hmicraft/runtime-core';
import type { FrameStats, Player } from '@hmicraft/runtime-core';
import { bundle, device, node, project, screen } from './test-utils';

type Json = Record<string, unknown>;

function dataDoc(id: string, name: string, fields: Json): Json {
  return { format: 'hmicraft.data', formatVersion: 1, id, name, fields };
}

const DATA = [
  dataDoc('ds_vehicle', 'vehicle', {
    speed: { kind: 'signal', wave: 'sine', min: 0, max: 180, periodMs: 20000 },
    range: { kind: 'value', type: 'number', value: 412 },
  }),
  dataDoc('ds_settings', 'settings', { brightness: { kind: 'value', type: 'number', value: 80 } }),
];

/**
 * A page like the golden demo's Home: a speed readout and a gauge arc that follow a signal every
 * frame, a list of 40 static rows in a stack, and a static text bound to a value.
 */
const PAGE = screen(
  'scr_page',
  node('n_root', 'group', { fill: '#0B0F14FF' }, [
    node('n_speed', 'text', {
      x: 40,
      y: 40,
      fontSize: 48,
      // 06 § 6.4: formatTime reads the time zone offset once per evaluation.
      text: { $bind: "formatTime(round(data.vehicle.speed) * 60000, 'mm')" },
    }),
    node('n_gauge', 'arc', {
      x: 300,
      y: 40,
      width: 200,
      height: 200,
      startAngle: 0,
      endAngle: { $bind: 'data.vehicle.speed * 1.5' },
    }),
    node('n_range', 'text', { x: 40, y: 120, text: { $bind: "'Range ' + data.vehicle.range" } }),
    node(
      'n_list',
      'group',
      { x: 560, y: 40, width: 300, layout: 'stack', direction: 'column', gap: 4 },
      Array.from({ length: 40 }, (_, i) =>
        node(`n_row${i}`, 'group', { width: 'fill', height: 'hug', layout: 'stack', padding: 4 }, [
          node(`n_label${i}`, 'text', { text: `Row ${i}`, fontSize: 14 }),
        ]),
      ),
    ),
  ]),
  { designSize: [800, 600] },
);

/** A shell like the golden demo's: a vertical tab bar, the navigator node and a dimming layer. */
const SHELL = screen(
  'scr_shell',
  node('n_root', 'group', { fill: '#0B0F14FF' }, [
    node(
      'n_tabs',
      'group',
      { width: 200, height: 'fill', fill: '#161C24FF', layout: 'stack', gap: 8, padding: 16 },
      ['Home', 'Media', 'Vehicle', 'Settings'].map((t, i) =>
        node(`n_tab${i}`, 'text', { text: t, fontSize: 20 }),
      ),
    ),
    node('n_host', 'navigator', { x: 200, width: 800, height: 600, initialScreen: 'scr_page' }),
    node('n_dim', 'rect', {
      width: 'fill',
      height: 'fill',
      hitTest: 'never',
      fill: '#000000FF',
      opacity: { $bind: '1 - data.settings.brightness / 100' },
    }),
  ]),
);

interface Run {
  player: Player;
  backend: NullRenderBackend;
  /** Binding evaluations of `formatTime` so far. */
  evaluations: () => number;
}

function play(rootDocId: string): Run {
  const b = bundle([SHELL, PAGE, ...DATA], {
    project: project({ startScreen: 'scr_shell', deviceProfiles: [device(1000, 600)] }),
  });
  const backend = new NullRenderBackend();
  const player = createPlayer();
  let evaluations = 0;
  player.load(b, {
    mode: 'play',
    rootDocId,
    deviceProfile: device(1000, 600),
    locale: 'en-US',
    theme: 'day',
    seed: 0,
    backend,
    utcOffsetMinutes: () => {
      evaluations++;
      return 0;
    },
  });
  return { player, backend, evaluations: () => evaluations };
}

interface StepWork {
  evaluations: number;
  layoutNodes: number;
  renderUpdates: number;
  measures: number;
  /** Backend calls other than `updateNode` and `render` (tree changes). */
  structural: number;
  /** Props, size and transform changes sent, by name. */
  sent: string[];
}

/** Runs `n` steps of 16 ms and returns the work of each. */
function steps(r: Run, n: number): StepWork[] {
  const out: StepWork[] = [];
  for (let i = 0; i < n; i++) {
    r.backend.clearCalls();
    const e0 = r.evaluations();
    const stats: FrameStats = r.player.step(16);
    const sent: string[] = [];
    let structural = 0;
    for (const c of r.backend.calls) {
      if (c.method === 'updateNode') {
        sent.push(...Object.keys(c.update.props ?? {}));
        if (c.update.size) sent.push('<size>');
        if (c.update.transform) sent.push('<transform>');
        if (c.update.visible !== undefined) sent.push('<visible>');
      } else if (c.method !== 'render') {
        structural++;
      }
    }
    out.push({
      evaluations: r.evaluations() - e0,
      layoutNodes: stats.layoutNodes,
      renderUpdates: stats.renderUpdates,
      measures: r.backend.measureCount,
      structural,
      sent: sent.sort(),
    });
  }
  return out;
}

describe('09.4 change isolation through navigator nodes (05.3)', () => {
  it('09.4 a page in a navigator node costs a step the same work as the page on its own', () => {
    const hosted = play('scr_shell');
    const alone = play('scr_page');
    // The page is in the host.
    expect(hosted.player.getLayoutBox('root/scr_shell@0/n_host/scr_page@0/n_gauge')).toEqual({
      x: 300,
      y: 40,
      width: 200,
      height: 200,
    });
    // Settle: the first steps lay out and send everything.
    steps(hosted, 3);
    steps(alone, 3);

    // 2 s of frames: the signal moves every frame.
    const h = steps(hosted, 120);
    const a = steps(alone, 120);
    expect(h).toEqual(a);

    const sum = (f: (w: StepWork) => number): number => h.reduce((s, w) => s + f(w), 0);
    // Per step: one evaluation of the readout (the arc's binding has no formatTime), the arc's
    // new angle; the readout's text and size only when its minute string changes.
    expect(h.every((w) => w.evaluations === 1)).toBe(true);
    expect(h.every((w) => w.structural === 0)).toBe(true);
    expect(h.every((w) => w.sent.filter((k) => k === 'endAngle').length === 1)).toBe(true);
    const textSteps = h.filter((w) => w.sent.includes('text')).length;
    expect(textSteps).toBeGreaterThan(0);
    expect(textSteps).toBeLessThan(120);
    // Nothing but the arc and the readout is sent: no host, shell, list or static text updates.
    const allowed = new Set(['endAngle', 'text', '<size>']);
    expect(h.flatMap((w) => w.sent).filter((k) => !allowed.has(k))).toEqual([]);
    expect(sum((w) => w.renderUpdates)).toBe(120 + textSteps);
    // Layout: at most the readout, when its text changed (its parent is absolute: no reflow of
    // the 40-row list, the page or the host).
    expect(h.every((w) => w.layoutNodes <= (w.sent.includes('text') ? 2 : 0))).toBe(true);
    expect(sum((w) => w.measures)).toBeLessThanOrEqual(textSteps);
  });

  it('09.4 an idle step in a navigator node does nothing when no data moves', () => {
    // Paused (time scale 0): the signal stands still, so nothing reads a change.
    const still = play('scr_shell');
    still.player.control({ type: 'pause' });
    steps(still, 3);
    for (const w of steps(still, 60)) {
      expect(w).toEqual({
        evaluations: 0,
        layoutNodes: 0,
        renderUpdates: 0,
        measures: 0,
        structural: 0,
        sent: [],
      });
    }
  });
});
