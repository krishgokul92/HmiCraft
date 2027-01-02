/**
 * Use cases of a client demo (07 § 7.25): one button that sets several values at once, or plays a
 * sequence of steps. `CaseRunner` plays one at a time; it knows neither the page nor the player.
 */
import type { ClientDemoCase, ClientDemoStep } from '@hmicraft/schema';

/** A step as the panel gets it. */
export type DemoStep = ClientDemoStep & {
  /** As for a control: the value is held from outside until it is let go. */
  hold?: boolean;
  /** The field takes whole numbers only. */
  whole?: boolean;
  /** What is shown while it runs: "Gear D". */
  label?: string;
};

export type DemoCase = Omit<ClientDemoCase, 'steps'> & { steps: readonly DemoStep[] };

/**
 * A use case that only sets values, at once: its button is a switch, which puts the earlier values
 * back. Any other one is played.
 */
export const isInstantCase = (c: Pick<DemoCase, 'fresh' | 'steps'>): boolean =>
  c.fresh !== true &&
  c.steps.length > 0 &&
  c.steps.every((s) => s.do === 'set' && s.overMs === undefined && s.value !== null);

/** When each step starts, and how long all of them take, ms. */
export function caseTimes(steps: readonly ClientDemoStep[]): { starts: number[]; total: number } {
  const starts: number[] = [];
  let at = 0;
  let total = 0;
  for (const s of steps) {
    starts.push(at);
    const long = s.do === 'wait' ? s.ms : s.do === 'set' ? (s.overMs ?? 0) : 0;
    total = Math.max(total, at + long);
    if (!(s.do === 'set' && s.along === true)) at += long;
  }
  return { starts, total: Math.max(total, at) };
}

/** What the steps need of the panel. */
export interface CaseActions {
  set(step: Extract<DemoStep, { do: 'set' }>, value: string | number | boolean | null): void;
  show(): void;
  press(key: string): void;
  /** The prototype starts over, with all its values. */
  restart(): void;
  /** The value a field has now. */
  value(path: string): unknown;
}

/** How far a use case is: the share of its time, and the text of its step. Null: it is over. */
export type CaseProgress = { share: number; label: string } | null;

const TICK_MS = 33;
/** After a restart the values are known again. */
const RESTART_MS = 300;
/** The prototype takes a key before the values of the same moment: it waits until they are there. */
const KEY_AFTER_SET_MS = 80;

interface Ramp {
  step: Extract<DemoStep, { do: 'set' }>;
  from: number;
  to: number;
  start: number;
  ms: number;
}

export class CaseRunner {
  private timer: ReturnType<typeof setInterval> | null = null;
  private now: DemoCase | null = null;
  private tell: (p: CaseProgress) => void = () => {};
  private next = 0;
  /** Numbers that are on their way. */
  private readonly ramps: Ramp[] = [];

  constructor(
    private readonly actions: CaseActions,
    private readonly clock: () => number = () => performance.now(),
  ) {}

  get running(): DemoCase | null {
    return this.now;
  }

  /** Plays `c` from its first step; one that is being played ends where it is. */
  play(c: DemoCase, tell: (p: CaseProgress) => void = () => {}): void {
    this.stop();
    this.now = c;
    this.tell = tell;
    this.next = 0;
    if (c.fresh === true) this.actions.restart();
    const begin = this.clock() + (c.fresh === true ? RESTART_MS : 0);
    const { starts, total } = caseTimes(c.steps);
    const ramps = this.ramps;
    const known = new Map<string, unknown>();
    let label = '';
    let setAt = -Infinity;
    const tick = (): void => {
      const at = this.clock() - begin;
      for (; this.next < c.steps.length && starts[this.next]! <= at; this.next++) {
        const step = c.steps[this.next]!;
        const acts = step.do === 'press' || step.do === 'show';
        if (acts && this.clock() - setAt < KEY_AFTER_SET_MS) break;
        if (step.do === 'set') setAt = this.clock();
        if (step.label !== undefined) label = step.label;
        if (step.do === 'show') this.actions.show();
        else if (step.do === 'press') this.actions.press(step.key);
        else if (step.do === 'set') {
          // A later step for a field ends the way another one is still on.
          const on = ramps.findIndex((r) => r.step.path === step.path);
          if (on >= 0) ramps.splice(on, 1);
          const from = known.get(step.path) ?? this.actions.value(step.path);
          known.set(step.path, step.value);
          if (
            step.overMs !== undefined &&
            typeof step.value === 'number' &&
            typeof from === 'number'
          )
            ramps.push({ step, from, to: step.value, start: starts[this.next]!, ms: step.overMs });
          else this.actions.set(step, step.value);
        }
        // A step may have stopped it, or started another one.
        if (this.now !== c) return;
      }
      for (const r of [...ramps]) {
        const k = Math.min(1, Math.max(0, (at - r.start) / r.ms));
        const v = k >= 1 ? r.to : r.from + (r.to - r.from) * k;
        known.set(r.step.path, v);
        this.actions.set(r.step, r.step.whole === true ? Math.round(v) : v);
        if (k >= 1) ramps.splice(ramps.indexOf(r), 1);
      }
      if (at >= total && this.next >= c.steps.length) this.end();
      else tell({ share: total > 0 ? Math.min(1, Math.max(0, at / total)) : 1, label });
    };
    this.timer = setInterval(tick, TICK_MS);
    tick();
  }

  /** Ends it where it is. What it would have let go in the end runs by itself again now. */
  stop(): void {
    const c = this.now;
    if (c === null) return;
    const left = c.steps.slice(this.next);
    this.end();
    for (const s of left) if (s.do === 'set' && s.value === null) this.actions.set(s, null);
  }

  private end(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.now = null;
    this.ramps.length = 0;
    this.tell(null);
  }

  /** The client changed the value of `path`: a use case that still sets it ends, the client wins. */
  touched(path: string): void {
    const ahead = this.now?.steps.slice(this.next) ?? [];
    if (
      ahead.some((s) => s.do === 'set' && s.path === path) ||
      this.ramps.some((r) => r.step.path === path)
    )
      this.stop();
  }
}
