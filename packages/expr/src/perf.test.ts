import { PerformanceObserver, performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import {
  compile,
  evaluate,
  evaluateInto,
  type CompiledExpr,
  type EvalEnv,
  type EvalOutput,
  type Value,
} from './index';

/** Typical bindings (06 § 6.9 and similar): numbers, comparisons, text, colors, lists. */
const BINDINGS = [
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
const NODES: Value = { track: { value: 25, layoutWidth: 400 } };
const SELF: Value = { layoutWidth: 40, pressed: false };
const ITEM: Value = { title: 'Track' };

function makeHostEnv(): EvalEnv & { count: number } {
  const env = {
    count: 0,
    locale: 'en-US',
    root(name: string): Value | undefined {
      switch (name) {
        case 'data':
          return DATA;
        case 'index':
          return 1;
        case 'nodes':
          return NODES;
        case 'self':
          return SELF;
        case 'item':
          return ITEM;
        default:
          return undefined;
      }
    },
    onDependency(): void {
      env.count++;
    },
    translate: (key: string): string => key,
    random: (): number => 0.5,
  };
  return env;
}

function compileAll(sources: readonly string[]): CompiledExpr[] {
  return sources.map((s) => {
    const c = compile(s);
    if (!c.ok) throw new Error(`${s}: ${c.error.message}`);
    return c.expr;
  });
}

/** Number of garbage collections while `fn` runs. */
async function countCollections(fn: () => void): Promise<number> {
  let count = 0;
  const observer = new PerformanceObserver((list) => {
    count += list.getEntries().length;
  });
  observer.observe({ entryTypes: ['gc'] });
  fn();
  await new Promise((resolve) => setTimeout(resolve, 50));
  observer.disconnect();
  return count;
}

/** Best of `rounds` timings of 5,000 evaluations spread over the bindings. */
function time5000(exprs: readonly CompiledExpr[], env: EvalEnv, rounds: number): number {
  const perExpr = 5000 / exprs.length;
  let best = Infinity;
  for (let r = 0; r < rounds; r++) {
    const t0 = performance.now();
    for (let i = 0; i < perExpr; i++) {
      for (const e of exprs) {
        if (!evaluate(e, env).ok) throw new Error('evaluation failed');
      }
    }
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

/** CPU ms of this thread: a thread waiting for a core (a loaded machine) does not count. */
function cpuMs(): number {
  const u = process.threadCpuUsage?.() ?? process.cpuUsage();
  return (u.user + u.system) / 1000;
}

describe('06.7 performance budget', () => {
  // Timing on a shared machine: the best wall time of 10 rounds, or the average CPU time of this
  // thread over 50 rounds (Windows counts CPU time in 15.6 ms ticks), whichever is smaller; up to
  // two retries for a run starved even of CPU time.
  it(
    '06.7 5,000 evaluations of typical bindings stay far within budget (spec: 2 ms; CI: 20 ms)',
    {
      retry: 2,
      timeout: 60_000,
    },
    () => {
      const exprs = compileAll(BINDINGS);
      const env = makeHostEnv();
      time5000(exprs, env, 20); // warm up the JIT
      const best = time5000(exprs, env, 10);
      const c0 = cpuMs();
      for (let r = 0; r < 5; r++) time5000(exprs, env, 10);
      const cpu = (cpuMs() - c0) / 50;
      const ms = Math.min(best, cpu);
      console.info(
        `expr benchmark: 5,000 evaluations in ${best.toFixed(3)} ms (best of 10), ${cpu.toFixed(3)} ms CPU (mean of 50)`,
      );
      expect(ms).toBeLessThan(20);
    },
  );

  it('06.7 number-only expressions do not allocate per evaluation', async () => {
    const exprs = compileAll([
      'clamp(round(data.ev.soc * 2), 0, 100)',
      'mapRange(nodes.track.value, 0, 100, 0, nodes.track.layoutWidth - self.layoutWidth)',
      'data.vehicle.speed > 120 ? 1 : 0',
      'max(index, 3) % 2',
    ]);
    const env = makeHostEnv();
    const out: EvalOutput = { ok: false, value: null, error: null };
    const loop = (n: number): void => {
      for (let i = 0; i < n; i++) for (const e of exprs) evaluateInto(e, env, out);
    };
    loop(50_000); // warm up and optimize
    // 2,000,000 evaluations. Allocating even one small object each triggers 10+ collections
    // (measured: 14 when the result objects of evaluate() escape); allocation-free gives 0–2.
    const collections = await countCollections(() => loop(500_000));
    expect(collections).toBeLessThanOrEqual(3);
    expect(out).toEqual({ ok: true, value: 1, error: null });
  });
});
