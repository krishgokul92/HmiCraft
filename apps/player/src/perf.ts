/**
 * Frame statistics for `perf` (08 § 8.3): frames per second and the median / 95th percentile of
 * the frame's CPU time (step + render), aggregated over one-second windows.
 */

export interface PerfSample {
  fps: number;
  frameP50: number;
  frameP95: number;
}

/** Nearest-rank percentile of an ascending list (0 for an empty list). */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? 0;
}

export class PerfMeter {
  private start: number | null = null;
  /** Frames that ended after `start` (fps counts frame intervals). */
  private intervals = 0;
  private times: number[] = [];

  constructor(private readonly windowMs = 1000) {}

  /**
   * Records a frame that ended at `now` (ms) and took `cpuMs`. Returns the window's statistics
   * when the window is complete, else null.
   */
  frame(now: number, cpuMs: number): PerfSample | null {
    this.times.push(Math.max(0, cpuMs));
    if (this.start === null) {
      this.start = now;
      return null;
    }
    this.intervals++;
    const elapsed = now - this.start;
    if (elapsed < this.windowMs) return null;
    const sorted = [...this.times].sort((a, b) => a - b);
    const sample: PerfSample = {
      fps: round1((this.intervals * 1000) / elapsed),
      frameP50: round2(percentile(sorted, 50)),
      frameP95: round2(percentile(sorted, 95)),
    };
    this.start = now;
    this.intervals = 0;
    this.times = [];
    return sample;
  }

  /** Starts a new window (e.g. after a pause in frames). */
  reset(): void {
    this.start = null;
    this.intervals = 0;
    this.times = [];
  }
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
