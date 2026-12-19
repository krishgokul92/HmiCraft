/**
 * CI benchmarks with relative thresholds (09 § 9.5: "> 10 % regression fails").
 *
 * Shared runners differ in speed from run to run, so a benchmark is compared as a **ratio** to a
 * fixed pure-JS calibration workload measured in the same run (`calibration.*`, best of 30). The
 * committed baseline (`tools/perf/baseline.json`) holds those ratios; a metric regresses when its
 * ratio grows by more than its tolerance. Against noise: every benchmark is the best of many
 * rounds, and a regressed metric is measured again (up to `attempts` runs; its best counts).
 *
 * Ratios still shift between CPU models, so a baseline only gates when it was recorded on the same
 * kind of runner (`source: "ci"`, written by `--update-baseline` in CI and committed from the
 * job's artifact); a baseline recorded elsewhere only reports.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export interface MicroBench {
  id: string;
  label: string;
  min: number;
  median: number;
  rounds: number;
}

export interface BaselineMetric {
  /** Metric / calibration. */
  ratio: number;
  /** Allowed growth of the ratio, e.g. 0.1 = 10 %. */
  tolerance: number;
  /** False: reported, never fails the job (noisy metrics). */
  gate: boolean;
  label?: string;
}

export interface Baseline {
  version: 1;
  /** `ci`: recorded on a CI runner (gates); anything else: reports only. */
  source: string;
  recordedAt: string;
  runner: string;
  note?: string;
  metrics: Record<string, BaselineMetric>;
}

export interface Comparison {
  id: string;
  label: string;
  ratio: number;
  baseline: number | null;
  change: number | null;
  tolerance: number;
  gate: boolean;
  regressed: boolean;
}

/** Metric → ratio to the run's calibration (best of the before/after calibrations). */
export function ratios(
  micro: readonly MicroBench[],
  extra: Readonly<Record<string, number>> = {},
): { calibration: number; ratios: Record<string, number>; labels: Record<string, string> } {
  const cal = Math.min(...micro.filter((b) => b.id.startsWith('calibration.')).map((b) => b.min));
  if (!Number.isFinite(cal) || cal <= 0) throw new Error('No calibration result');
  const out: Record<string, number> = {};
  const labels: Record<string, string> = {};
  for (const b of micro) {
    if (b.id.startsWith('calibration.')) continue;
    out[b.id] = b.min / cal;
    labels[b.id] = b.label;
  }
  for (const [id, v] of Object.entries(extra)) {
    out[id] = v / cal;
    labels[id] = id;
  }
  return { calibration: cal, ratios: out, labels };
}

export function readBaseline(path: string): Baseline | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as Baseline;
}

/** Default tolerance and gating of a metric (micro benchmarks gate, browser numbers report). */
export function defaults(id: string): { tolerance: number; gate: boolean } {
  return id.startsWith('browser.')
    ? { tolerance: 0.25, gate: false }
    : { tolerance: 0.1, gate: true };
}

export function compare(
  current: Readonly<Record<string, number>>,
  labels: Readonly<Record<string, string>>,
  baseline: Baseline | null,
): Comparison[] {
  const gates = baseline?.source === 'ci';
  return Object.entries(current).map(([id, ratio]) => {
    const b = baseline?.metrics[id];
    const d = defaults(id);
    const tolerance = b?.tolerance ?? d.tolerance;
    const gate = gates && (b?.gate ?? d.gate);
    const change = b ? ratio / b.ratio - 1 : null;
    return {
      id,
      label: labels[id] ?? id,
      ratio: Math.round(ratio * 10_000) / 10_000,
      baseline: b ? b.ratio : null,
      change: change === null ? null : Math.round(change * 1000) / 1000,
      tolerance,
      gate,
      regressed: change !== null && change > tolerance,
    };
  });
}

export function writeBaseline(
  path: string,
  current: Readonly<Record<string, number>>,
  labels: Readonly<Record<string, string>>,
  previous: Baseline | null,
  source: string,
  runner: string,
): Baseline {
  const metrics: Record<string, BaselineMetric> = {};
  for (const [id, ratio] of Object.entries(current)) {
    const old = previous?.metrics[id];
    const d = defaults(id);
    metrics[id] = {
      ratio: Math.round(ratio * 10_000) / 10_000,
      tolerance: old?.tolerance ?? d.tolerance,
      gate: old?.gate ?? d.gate,
      label: labels[id] ?? id,
    };
  }
  const baseline: Baseline = {
    version: 1,
    source,
    recordedAt: new Date().toISOString(),
    runner,
    note:
      source === 'ci'
        ? 'Recorded on a CI runner: gates the CI benchmark job.'
        : 'Recorded outside CI: the CI job only reports against it. Refresh it from a CI run (README, "CI benchmarks").',
    metrics,
  };
  writeFileSync(path, `${JSON.stringify(baseline, null, 2)}\n`);
  return baseline;
}

/** A Markdown table of a comparison (the job summary). */
export function comparisonMarkdown(rows: readonly Comparison[], baseline: Baseline | null): string {
  const pct = (v: number | null): string =>
    v === null ? '—' : `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)} %`;
  const lines = [
    '## Benchmarks (ratios to the calibration workload)',
    '',
    baseline === null
      ? 'No baseline: nothing to compare (`--update-baseline` writes one).'
      : `Baseline: ${baseline.source === 'ci' ? 'recorded on CI (gates)' : `recorded on ${baseline.runner} (reports only)`}, ${baseline.recordedAt}.`,
    '',
    '| Metric | Ratio | Baseline | Change | Tolerance | Gate | Result |',
    '|---|---:|---:|---:|---:|:---:|---|',
    ...rows.map(
      (r) =>
        `| ${r.label} (\`${r.id}\`) | ${r.ratio} | ${r.baseline ?? '—'} | ${pct(r.change)} | ${pct(r.tolerance)} | ${r.gate ? 'yes' : 'no'} | ${r.regressed ? (r.gate ? '**regressed**' : 'slower (not gated)') : 'ok'} |`,
    ),
    '',
  ];
  return lines.join('\n');
}
