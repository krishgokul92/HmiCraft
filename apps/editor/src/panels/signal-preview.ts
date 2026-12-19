/**
 * The Data panel's signal sparkline (07 § 7.10 "signal parameters with a live sparkline"): a
 * signal field sampled over virtual time with the formulas of 05 § 5.9, so the preview matches
 * what Play generates (randomWalk included: same sub-steps, generator and seed).
 */

/** The signal parameters of a field definition (02 § 2.13). Absent keys take their defaults. */
export interface SignalDefLike {
  wave?: string | undefined;
  min?: number | undefined;
  max?: number | undefined;
  periodMs?: number | undefined;
  phase?: number | undefined;
  stepPerSec?: number | undefined;
  seed?: number | undefined;
  integer?: boolean | undefined;
}

export interface SignalPreview {
  /** Evenly spaced samples from t = 0 to `durationMs`. */
  points: number[];
  durationMs: number;
  /** Lowest and highest sample. */
  low: number;
  high: number;
}

const num = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/** mulberry32 as a stateful generator (05 § 5.9 randomWalk; runtime-core's generator). */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Rounds half away from zero (05 § 5.9 `integer`). */
function roundHalfAway(x: number): number {
  return Math.sign(x) * Math.round(Math.abs(x));
}

/** How long the preview shows: two periods; a ramp runs once and holds; a random walk 10 s. */
export function previewDuration(def: SignalDefLike): number {
  const periodMs = num(def.periodMs, 1000) > 0 ? num(def.periodMs, 1000) : 1000;
  if (def.wave === 'ramp') return periodMs * 1.25;
  if (def.wave === 'randomWalk') return 10_000;
  return periodMs * 2;
}

/**
 * Samples a signal (05 § 5.9) at `count` (default 121: quarter periods fall on samples) evenly
 * spaced times from 0 to `durationMs` (default `previewDuration`). `randomSeed` is `project.settings.randomSeed`, XORed into randomWalk seeds.
 */
export function sampleSignal(
  def: SignalDefLike,
  opts: { count?: number; durationMs?: number; randomSeed?: number } = {},
): SignalPreview {
  const min = num(def.min, 0);
  const max = num(def.max, 1);
  const periodMs = num(def.periodMs, 1000) > 0 ? num(def.periodMs, 1000) : 1000;
  const phase = num(def.phase, 0);
  const stepPerSec = num(def.stepPerSec, (max - min) / 2);
  const wave = def.wave ?? 'constant';
  const count = Math.max(2, Math.trunc(opts.count ?? 121));
  const durationMs = opts.durationMs ?? previewDuration(def);
  const seed = ((num(def.seed, 0) | 0) ^ (num(opts.randomSeed, 0) | 0)) >>> 0;
  const next = mulberry32(seed);
  let walk = (min + max) / 2;
  let steps = 0;
  const valueAt = (t: number): number => {
    const p = (t / periodMs + phase) % 1;
    switch (wave) {
      case 'sine':
        return min + (max - min) * (0.5 - 0.5 * Math.cos(2 * Math.PI * p));
      case 'triangle':
        return min + (max - min) * (1 - Math.abs(2 * p - 1));
      case 'saw':
        return min + (max - min) * p;
      case 'square':
        return p < 0.5 ? min : max;
      case 'ramp':
        return min + (max - min) * Math.min(1, Math.max(0, t / periodMs));
      case 'randomWalk': {
        const target = Math.floor((t * 60) / 1000);
        while (steps < target) {
          steps++;
          walk += ((2 * next() - 1) * stepPerSec) / 60;
          walk = Math.min(max, Math.max(min, walk));
        }
        return walk;
      }
      default:
        return min;
    }
  };
  const points: number[] = [];
  for (let i = 0; i < count; i++) {
    const v = valueAt((durationMs * i) / (count - 1));
    points.push(def.integer === true ? roundHalfAway(v) : v);
  }
  return { points, durationMs, low: Math.min(...points), high: Math.max(...points) };
}
