import { describe, expect, it } from 'vitest';
import { setProps } from './commands';
import { createSeededRng } from './ids';
import { loadProject } from './store';
import { baseProjectFiles, generateScreen, screenFile } from './test-utils';
import { walkNodes } from './tree';

/**
 * CPU milliseconds this thread has used (user + system). Wall time also counts the time the
 * thread waits for a core, which a full parallel test run on a loaded machine multiplies; CPU
 * time grows far less, and grows with more work. Node < 23.9 has no `threadCpuUsage`: the
 * process total is used instead (vitest runs each test file in its own process by default).
 * Core packages may not use `performance`. On Windows the clock ticks every 15.6 ms.
 */
function cpuMs(): number {
  const { user, system } = process.threadCpuUsage?.() ?? process.cpuUsage();
  return (user + system) / 1000;
}

/** CPU milliseconds each run of `fn` takes, `runs` times. */
function sampleCpu(runs: number, fn: (i: number) => void): number[] {
  const out: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = cpuMs();
    fn(i);
    out.push(cpuMs() - start);
  }
  return out;
}

/** The median of some timings: a few slow samples (GC, a burst of load) do not move it. */
function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

const ms = (times: readonly number[]): string => times.map((t) => t.toFixed(1)).join(', ');

// Timing tests measure CPU time (see `cpuMs`); on a loaded machine the wall time of the whole
// test can still pass vitest's 5 s default, hence the longer timeout. A retry absorbs a burst of
// load that lasts through all samples.
describe('09.6 performance sanity', { timeout: 60_000, retry: 2 }, () => {
  const rng = createSeededRng(2000);
  const screen = generateScreen(2000, rng, 'scr_home');
  const { store } = loadProject(baseProjectFiles([screenFile(screen)]));
  const ids: string[] = [];
  walkNodes(store.getDoc('scr_home')?.data ?? {}, (n) => {
    ids.push(String(n['id']));
  });

  it('09.6 one setProps on a 2,000-node screen takes well under 5 ms', () => {
    expect(ids).toHaveLength(2000);
    // Warm-up.
    for (let i = 0; i < 10; i++)
      store.apply(setProps('scr_home', [{ nodeId: ids[i * 7] ?? '', prop: 'x', value: i }]));
    // Batches of 50 edits: one edit is far shorter than a tick of the CPU clock (15.6 ms on
    // Windows).
    const batches = sampleCpu(7, (b) => {
      for (let i = 0; i < 50; i++) {
        const id = ids[Math.floor(rng() * ids.length)] ?? '';
        store.apply(
          setProps('scr_home', [
            { nodeId: id, prop: 'opacity', value: ((b + i) % 10) / 10 + 0.05 },
          ]),
        );
      }
    }).map((t) => t / 50);
    // Typically well below 1 ms; the threshold is generous so CI stays stable.
    expect(median(batches), `ms per edit, per batch: ${ms(batches)}`).toBeLessThan(5);
  });

  it('09.6 validating and serializing only the edited document stays fast', () => {
    const edit = (i: number): void => {
      store.apply(
        setProps('scr_home', [{ nodeId: ids[100 + (i % 50)] ?? '', prop: 'x', value: 1000 + i }]),
      );
      store.validate(['scr_home']);
      store.serialize('scr_home');
    };
    // Warm-up: the first validation builds the project index and context, and the JIT settles.
    store.validate(['scr_home']);
    sampleCpu(2, edit);
    // About 60 ms per edit on a developer laptop, about 200 ms while other test runs load all its
    // cores. The old wall-clock average of 5 edits went over the limit in full parallel runs; the
    // median CPU time of 9 edits stays under it, and still catches an edit path that does several
    // times the work.
    const times = sampleCpu(9, (i) => edit(i + 2));
    expect(median(times), `ms per edit: ${ms(times)}`).toBeLessThan(250);
  });
});
