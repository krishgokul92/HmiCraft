/**
 * What a run records: one `Measurement` per measured value, tied to a row of 09 § 9.6 and, where
 * the spec gives one, a target it passes or fails.
 */

/** Rows of 09 § 9.6, plus `Extra` for related numbers (undo, scaling, sizes, micro benchmarks). */
export const ROWS = [
  'Startup',
  'Editing',
  'Save',
  'Play',
  'Expressions',
  'Device preview (P1)',
  'Memory',
  'Reliability',
  'Install size',
  'Platforms',
  'Extra',
] as const;
export type Row = (typeof ROWS)[number];

export interface Target {
  op: '<=' | '>=';
  value: number;
}

export interface Measurement {
  row: Row;
  /** Stable id, e.g. `startup.coldStart`, `play.vehicle`. */
  id: string;
  /** What was measured, in words. */
  label: string;
  /** Where: `browser/hardware`, `browser/swiftshader`, `desktop`, `node`, `files`. */
  env: string;
  value: number | null;
  unit: string;
  target?: Target;
  /** True/false against `target`; null when there is no target or no value. */
  pass: boolean | null;
  /** How it was measured (one or two sentences). */
  method: string;
  details?: Record<string, unknown>;
  error?: string;
}

export function check(value: number | null, target: Target | undefined): boolean | null {
  if (value === null || !Number.isFinite(value) || target === undefined) return null;
  return target.op === '<=' ? value <= target.value : value >= target.value;
}

/** A measurement whose `pass` may be left out (then it comes from the target). */
export type MeasurementInput = Omit<Measurement, 'pass'> & { pass?: boolean | null };

/** A measurement with `pass` filled in from its target. */
export function measurement(m: MeasurementInput): Measurement {
  return { ...m, pass: m.pass !== undefined ? m.pass : check(m.value, m.target) };
}

/** A measurement that could not be taken (the error says why). */
export function failed(
  m: Omit<Measurement, 'pass' | 'value' | 'error'>,
  error: unknown,
): Measurement {
  return {
    ...m,
    value: null,
    pass: null,
    error: error instanceof Error ? error.message.split('\n')[0]! : String(error),
  };
}

/** Collects measurements; `attempt` turns an exception into a `failed` record. */
export class Results {
  readonly list: Measurement[] = [];

  add(input: MeasurementInput): Measurement {
    const m = measurement(input);
    this.list.push(m);
    const v = m.value === null ? `— (${m.error ?? 'no value'})` : `${m.value} ${m.unit}`;
    const verdict = m.pass === null ? '' : m.pass ? ' PASS' : ' FAIL';
    console.log(`  [${m.env}] ${m.id}: ${v}${verdict}`);
    return m;
  }

  async attempt(
    meta: Omit<Measurement, 'pass' | 'value' | 'error'>,
    fn: () => Promise<MeasurementInput | MeasurementInput[]>,
  ): Promise<void> {
    try {
      const r = await fn();
      for (const m of Array.isArray(r) ? r : [r]) this.add(m);
    } catch (e) {
      this.add(failed(meta, e));
    }
  }
}
