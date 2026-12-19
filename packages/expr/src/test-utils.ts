import { expect } from 'vitest';
import type { EvalEnv, ExprError, Value } from './api';
import { compile, evaluate } from './index';

/** A data tree resembling the spec's examples. */
export const SAMPLE_DATA: Value = {
  vehicle: { speed: 88.4, gear: 'D', rangeKm: 12345.6 },
  ev: { soc: 42 },
  media: {
    currentIndex: 1,
    current: null,
    tracks: [
      { title: 'One', favorite: false },
      { title: 'Two', favorite: true },
      { title: 'Three', favorite: false },
    ],
  },
  list: [10, 20, 30],
  'weird key': 1,
};

export interface TestEnv extends EvalEnv {
  /** Every dependency reported, in order. */
  readonly deps: string[];
  /** Every random() callIndex requested, in order. */
  readonly randomCalls: number[];
  /** Every translate() call. */
  readonly translations: { key: string; args: Readonly<Record<string, Value>> }[];
}

export interface EnvOptions {
  locale?: string;
  utcOffsetMinutes?: number;
  random?: (callIndex: number) => number;
  strings?: Readonly<Record<string, string>>;
}

/** An `EvalEnv` with the given roots (default: `data` = SAMPLE_DATA) that records its calls. */
export function makeEnv(
  roots: Readonly<Record<string, Value>> = {},
  options: EnvOptions = {},
): TestEnv {
  const all: Record<string, Value> = {
    data: SAMPLE_DATA,
    locale: options.locale ?? 'en-US',
    ...roots,
  };
  const deps: string[] = [];
  const randomCalls: number[] = [];
  const translations: { key: string; args: Readonly<Record<string, Value>> }[] = [];
  const strings = options.strings ?? {};
  const offset = options.utcOffsetMinutes ?? 0;
  return {
    deps,
    randomCalls,
    translations,
    locale: options.locale ?? 'en-US',
    root: (name) => (Object.hasOwn(all, name) ? all[name] : undefined),
    onDependency: (path) => {
      deps.push(path);
    },
    translate: (key, args) => {
      translations.push({ key, args });
      const template = strings[key] ?? `⟦${key}⟧`;
      return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m: string, name: string) => {
        if (!Object.hasOwn(args, name)) return m;
        const v = args[name];
        return typeof v === 'string' ? v : JSON.stringify(v);
      });
    },
    random: (callIndex) => {
      randomCalls.push(callIndex);
      return options.random ? options.random(callIndex) : 0.25;
    },
    utcOffsetMinutes: () => offset,
  };
}

/** Compiles and evaluates; fails the test if either step fails. */
export function run(source: string, env: EvalEnv = makeEnv()): Value {
  const compiled = compile(source);
  if (!compiled.ok) {
    expect.fail(`compile(${source}) failed: ${compiled.error.code} ${compiled.error.message}`);
  }
  const result = evaluate(compiled.expr, env);
  if (!result.ok) {
    expect.fail(`evaluate(${source}) failed: ${result.error.code} ${result.error.message}`);
  }
  return result.value;
}

/** Compiles and evaluates; returns the error of whichever step fails (fails the test if none). */
export function runError(source: string, env: EvalEnv = makeEnv()): ExprError {
  const compiled = compile(source);
  if (!compiled.ok) return compiled.error;
  const result = evaluate(compiled.expr, env);
  if (result.ok) expect.fail(`expected ${source} to fail, got ${JSON.stringify(result.value)}`);
  return result.error;
}

/** The source text an error range covers. */
export function errorText(source: string, error: ExprError): string {
  return source.slice(error.start, error.end);
}
