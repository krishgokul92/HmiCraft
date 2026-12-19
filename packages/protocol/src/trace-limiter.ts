/**
 * Player-side trace rate limit (08 § 8.3 `trace`): at most `maxPerSecond` (200) entries per
 * second; the excess is collapsed into one `{ kind: "dropped", count }` per second.
 *
 * Windows are one second long and start with the first entry after an idle period, so an idle
 * player runs no timer. The `dropped` summary is sent when its window ends and does not count
 * against the next window's budget.
 */
import type { TracePayload } from './messages';
import type { Timers } from './timers';

export const TRACE_LIMIT_PER_SECOND = 200;
const WINDOW_MS = 1000;

export class TraceLimiter {
  private sent = 0;
  private dropped = 0;
  private lastDroppedT = 0;
  private timer: unknown = null;

  constructor(
    private readonly emit: (entry: TracePayload) => void,
    private readonly timers: Timers,
    private readonly maxPerSecond = TRACE_LIMIT_PER_SECOND,
  ) {}

  /** Sends the entry, or counts it as dropped. Returns true if it was sent. */
  push(entry: TracePayload): boolean {
    if (this.timer === null) {
      this.timer = this.timers.setTimeout(() => this.endWindow(), WINDOW_MS);
    }
    if (this.sent < this.maxPerSecond) {
      this.sent++;
      this.emit(entry);
      return true;
    }
    this.dropped++;
    this.lastDroppedT = entry.t;
    return false;
  }

  /** Ends the current window now: sends the pending `dropped` summary, if any. */
  flush(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.endWindow();
  }

  /** Stops the timer without sending anything. */
  dispose(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
    this.sent = 0;
    this.dropped = 0;
  }

  private endWindow(): void {
    this.timer = null;
    const dropped = this.dropped;
    this.sent = 0;
    this.dropped = 0;
    if (dropped > 0) this.emit({ t: this.lastDroppedT, kind: 'dropped', count: dropped });
  }
}
