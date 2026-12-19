/**
 * Micro benchmarks in Node (09 § 9.5 "binding throughput, layout of 2,000 nodes"; 09 § 9.6
 * "5,000 binding evaluations ≤ 2 ms"), run by `tools/perf/run.ts` through Vitest
 * (`tools/perf/vitest.config.ts`) and written to `HMICRAFT_MICRO_OUT` as JSON.
 *
 * Each benchmark reports the best (min) and median of its rounds. A fixed pure-JS workload,
 * `calibration`, runs before and after them: CI compares benchmark / calibration ratios, which
 * stay comparable across runners of different speeds (tools/perf/README.md).
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';

import { afterAll, describe, it } from 'vitest';

import { compile, evaluate, type CompiledExpr, type EvalEnv, type Value } from '@hmicraft/expr';
import { createSeededRng, loadProject, setProps, walkNodes } from '@hmicraft/model';

import {
  baseProjectFiles,
  generateScreen,
  screenFile,
} from '../../../packages/model/src/test-utils.ts';
import {
  bundle,
  buildBundle,
  device,
  loadPlayer,
  node,
  screen,
  REPO_ROOT,
} from '../../../packages/logic-native/src/player-tests/test-utils.ts';

interface Bench {
  id: string;
  label: string;
  unit: 'ms';
  min: number;
  median: number;
  rounds: number;
  details?: Record<string, unknown>;
}

const results: Bench[] = [];

// Work per timed round: tens of ms, so timer resolution and one-off pauses (GC, a context
// switch) stay small against it. Results are per operation.
const EDITS = 60;
const STEPS = 300;
const COMMANDS = 200;

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const r3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Times `fn` `rounds` times after `warmup` untimed runs. */
function time(rounds: number, warmup: number, fn: () => void): number[] {
  for (let i = 0; i < warmup; i++) fn();
  const out: number[] = [];
  for (let i = 0; i < rounds; i++) {
    const t0 = performance.now();
    fn();
    out.push(performance.now() - t0);
  }
  return out;
}

function record(
  id: string,
  label: string,
  times: number[],
  details?: Record<string, unknown>,
): void {
  results.push({
    id,
    label,
    unit: 'ms',
    min: r3(Math.min(...times)),
    median: r3(median(times)),
    rounds: times.length,
    ...(details ? { details } : {}),
  });
}

/** A fixed pure-JS workload (array sort, string building, float math): the speed of this CPU. */
function calibration(): void {
  let seed = 12345;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const a = Array.from({ length: 20_000 }, rnd);
  a.sort((x, y) => x - y);
  let s = '';
  for (let i = 0; i < 2000; i++) s += String.fromCharCode(65 + (i % 26));
  let acc = 0;
  for (let i = 0; i < 200_000; i++) acc += Math.sin(i * 0.001) * Math.sqrt(i);
  if (acc === 42 || s.length === 0 || a[0]! < 0) throw new Error('unreachable');
}

describe('micro benchmarks', { timeout: 600_000 }, () => {
  it('calibration (before)', () => {
    record('calibration.before', 'Calibration workload', time(30, 10, calibration));
  });

  it('expr: 5,000 binding evaluations (09 § 9.6)', () => {
    const SOURCES = [
      'mapRange(data.vehicle.speed, 0, 240, -135, 135, true)',
      'data.vehicle.speed > 120 && data.vehicle.gear != "R"',
      'fixed(data.vehicle.speed, 0)',
      'index == data.media.currentIndex',
      'data.media.current.title ?? "-"',
      'clamp(round(data.ev.soc), 0, 100) / 100',
      'mapRange(nodes.track.value, 0, 100, 0, nodes.track.layoutWidth - self.layoutWidth)',
      'self.pressed ? 0.6 : 1',
      'data.ev.soc < 20 ? "#FF3B30FF" : "#34C759FF"',
      'item.title',
    ];
    const DATA: Value = {
      vehicle: { speed: 88, gear: 'D' },
      ev: { soc: 42 },
      media: { currentIndex: 1, current: null },
    };
    const roots: Record<string, Value> = {
      data: DATA,
      index: 1,
      nodes: { track: { value: 25, layoutWidth: 400 } },
      self: { layoutWidth: 40, pressed: false },
      item: { title: 'Track' },
    };
    const env: EvalEnv = {
      locale: 'en-US',
      root: (name: string) => roots[name],
      onDependency: () => undefined,
      translate: (key: string) => key,
      random: () => 0.5,
    };
    const exprs: CompiledExpr[] = SOURCES.map((s) => {
      const c = compile(s);
      if (!c.ok) throw new Error(`${s}: ${c.error.message}`);
      return c.expr;
    });
    const per = 5000 / exprs.length;
    const run = (): void => {
      for (let i = 0; i < per; i++)
        for (const e of exprs) if (!evaluate(e, env).ok) throw new Error('evaluation failed');
    };
    record('expr.bindings5000', '5,000 evaluations of typical bindings', time(60, 40, run), {
      bindings: SOURCES.length,
    });
  });

  it('layout: 2,000-node stack screen (09 § 9.5)', () => {
    const rows = [];
    for (let r = 0; r < 100; r++) {
      const chips = [];
      for (let c = 0; c < 15; c++)
        chips.push(node(`n_c${r}_${c}`, 'text', { text: `chip ${r}.${c}`, fontSize: 14 }));
      rows.push(
        node(
          `n_row${r}`,
          'group',
          {
            layout: 'stack',
            direction: 'row',
            width: 'fill',
            alignItems: 'center',
            padding: [8, 16, 8, 16],
            gap: 12,
          },
          [
            node(`n_icon${r}`, 'rect', { width: 48, height: 48 }),
            node(`n_label${r}`, 'text', { text: `Track title number ${r}`, fontSize: 24 }),
            node(`n_spacer${r}`, 'rect', { width: 'fill', height: 1 }),
            node(
              `n_chips${r}`,
              'group',
              {
                layout: 'stack',
                direction: 'row',
                wrap: true,
                gap: 6,
                maxWidth: 900,
                justifyContent: 'end',
              },
              chips,
            ),
          ],
        ),
      );
    }
    const b = bundle([
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_list', 'group', { layout: 'stack', width: 'fill', padding: 24, gap: 8 }, rows),
        ]),
      ),
    ]);
    const full = time(8, 3, () => {
      const t = loadPlayer(b);
      t.player.step(16);
      t.player.dispose();
    });
    record('layout.stack2000.full', 'Load and lay out a 2,000-node stack screen', full);
    const { player, backend } = loadPlayer(b);
    player.step(16);
    let k = 0;
    const edit = (): void => {
      for (let j = 0; j < EDITS; j++) {
        const row = k++ % 100;
        player.applyDocChange({
          type: 'docPatch',
          docId: 'scr_main',
          ops: [
            {
              op: 'replace',
              path: `/root/children/0/children/${row}/children/1/props/text`,
              value: `Changed title ${k}`,
            },
          ],
        });
        player.step(16);
      }
      backend.clearCalls();
    };
    record(
      'layout.stack2000.edit',
      'One text edit + step on the 2,000-node stack screen (incremental layout)',
      time(15, 5, edit).map((t) => t / EDITS),
    );
  });

  it('runtime: golden demo step (Play, no rendering)', () => {
    const dir = join(REPO_ROOT, 'samples', 'drive-demo');
    const { bundle: b } = buildBundle(dir);
    const project = (b as unknown as { project: { startScreen?: string } }).project;
    const { player, backend } = loadPlayer(b, {
      mode: 'play',
      deviceProfile: device(1920, 1080),
      ...(project.startScreen ? { rootDocId: project.startScreen } : {}),
    });
    const frames = (): void => {
      for (let i = 0; i < STEPS; i++) player.step(1000 / 60);
      backend.clearCalls();
    };
    record(
      'runtime.demoStep',
      'Golden demo start screen: one Play step (16.7 ms of time) on NullRenderBackend',
      time(20, 5, frames).map((t) => t / STEPS),
      { startScreen: project.startScreen ?? null },
    );
  });

  it('model: setProps on a 2,000-node screen', () => {
    const rng = createSeededRng(2000);
    const scr = generateScreen(2000, rng, 'scr_home');
    const { store } = loadProject(baseProjectFiles([screenFile(scr)]));
    const ids: string[] = [];
    walkNodes(store.getDoc('scr_home')?.data ?? {}, (n) => {
      ids.push(String(n['id']));
    });
    let i = 0;
    const batch = (): void => {
      for (let j = 0; j < COMMANDS; j++) {
        const id = ids[(i++ * 7919) % ids.length] ?? '';
        store.apply(
          setProps('scr_home', [{ nodeId: id, prop: 'opacity', value: ((i % 9) + 1) / 10 }]),
        );
      }
    };
    record(
      'model.setProps2000',
      'One setProps command on a 2,000-node screen (apply + undo entry)',
      time(15, 5, batch).map((t) => t / COMMANDS),
      { nodes: ids.length },
    );
  });

  it('calibration (after)', () => {
    record('calibration.after', 'Calibration workload', time(30, 10, calibration));
  });

  afterAll(() => {
    const out = process.env['HMICRAFT_MICRO_OUT'];
    if (!out) return;
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify({ node: process.version, results }, null, 2)}\n`);
  });
});
