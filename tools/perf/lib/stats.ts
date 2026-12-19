/** Small statistics helpers for timing samples. */

/** Nearest-rank percentile of a list (any order); NaN for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? NaN;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? NaN)
    : ((sorted[mid - 1] ?? NaN) + (sorted[mid] ?? NaN)) / 2;
}

export function mean(values: readonly number[]): number {
  return values.length === 0 ? NaN : values.reduce((a, b) => a + b, 0) / values.length;
}

export function min(values: readonly number[]): number {
  return values.length === 0 ? NaN : Math.min(...values);
}

export function max(values: readonly number[]): number {
  return values.length === 0 ? NaN : Math.max(...values);
}

/** Rounds to `digits` decimals (NaN and infinities pass through). */
export function round(v: number, digits = 2): number {
  if (!Number.isFinite(v)) return v;
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/** Frame statistics of a list of frame timestamps (ms, ascending). */
export interface FrameStats {
  frames: number;
  durationMs: number;
  fps: number;
  intervalP50: number;
  intervalP95: number;
  intervalP99: number;
  intervalMax: number;
  /** Share of intervals longer than 1.5 × the median interval (a missed display refresh). */
  droppedShare: number;
}

export function frameStats(timestamps: readonly number[]): FrameStats {
  const intervals: number[] = [];
  for (let i = 1; i < timestamps.length; i++)
    intervals.push((timestamps[i] ?? 0) - (timestamps[i - 1] ?? 0));
  const duration =
    timestamps.length > 1 ? (timestamps[timestamps.length - 1] ?? 0) - (timestamps[0] ?? 0) : 0;
  const p50 = percentile(intervals, 50);
  return {
    frames: intervals.length,
    durationMs: round(duration, 1),
    fps: duration > 0 ? round((intervals.length * 1000) / duration, 1) : 0,
    intervalP50: round(p50),
    intervalP95: round(percentile(intervals, 95)),
    intervalP99: round(percentile(intervals, 99)),
    intervalMax: round(max(intervals)),
    droppedShare:
      intervals.length === 0
        ? 0
        : round(intervals.filter((d) => d > p50 * 1.5).length / intervals.length, 4),
  };
}

/** Summary of latency samples (ms). */
export interface LatencyStats {
  n: number;
  p50: number;
  p95: number;
  max: number;
  min: number;
}

export function latencyStats(values: readonly number[]): LatencyStats {
  return {
    n: values.length,
    p50: round(percentile(values, 50), 1),
    p95: round(percentile(values, 95), 1),
    max: round(max(values), 1),
    min: round(min(values), 1),
  };
}
