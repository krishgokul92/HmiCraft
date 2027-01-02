/** The steps of a use case of the client demo (07 § 7.25): what they can set, and in words. */
import { demoField, demoWords, type ProjectStore } from '@hmicraft/model';
import { caseTimes, isInstantCase, numberText, type DemoStep } from '@hmicraft/player';
import type {
  ClientDemoCase,
  ClientDemoChoice,
  ClientDemoControl,
  ClientDemoNumber,
  ClientDemoStep,
  ClientDemoSwitch,
} from '@hmicraft/schema';

import { newId } from '../shell/model-commands';

/** A control that holds a value: what a step can set. */
export type StepTarget = ClientDemoSwitch | ClientDemoChoice | ClientDemoNumber;
export type StepTargets = ReadonlyMap<string, StepTarget>;
type SetStep = Extract<ClientDemoStep, { do: 'set' }>;
export type StepValue = SetStep['value'];

/** The values that `controls` hold, by path; the first one of a path names it. */
export function stepTargets(controls: Iterable<ClientDemoControl>): StepTargets {
  const out = new Map<string, StepTarget>();
  for (const c of controls) if ('path' in c && !out.has(c.path)) out.set(c.path, c);
  return out;
}

/** "Gear D", "Speed 100 km/h", "Turn left on", "Night". */
export function stepText(
  step: ClientDemoStep,
  targets: StepTargets,
  keys: ReadonlyMap<string, string> = new Map(),
): string {
  if (step.do === 'wait') return `Wait ${seconds(step.ms)}`;
  if (step.do === 'show') return 'Start screen';
  if (step.do === 'press') return keys.get(step.key) ?? `Key ${step.key}`;
  const { path, value } = step;
  const target = targets.get(path);
  const name = target?.name ?? demoWords(path.slice(path.lastIndexOf('.') + 1));
  if (value === null) return `${name} by itself`;
  if (typeof value === 'boolean') return `${name} ${value ? 'on' : 'off'}`;
  if (target?.kind === 'choice') {
    const option = target.options.find((o) => o.value === value)?.name ?? String(value);
    return path.startsWith('data.') ? `${name} ${option}` : option;
  }
  if (typeof value === 'number' && target?.kind === 'number')
    return `${name} ${numberText(value, target)}`;
  return `${name} ${String(value)}`;
}

/** "3 s", "1.5 s". */
export const seconds = (ms: number): string => `${Number((ms / 1000).toFixed(1))} s`;

/** What a use case does, in short words. */
export function caseText(c: ClientDemoCase, targets: StepTargets): string {
  if (isInstantCase(c))
    return c.steps.length === 1 ? stepText(c.steps[0]!, targets) : `sets ${c.steps.length} values`;
  const { total } = caseTimes(c.steps);
  return `plays ${c.steps.length === 1 ? '1 step' : `${c.steps.length} steps`}, ${seconds(total)}`;
}

/** The steps as the page gets them. */
export function pageSteps(
  store: ProjectStore,
  steps: readonly ClientDemoStep[],
  targets: StepTargets,
  keys: ReadonlyMap<string, string>,
): DemoStep[] {
  return steps.map((step): DemoStep => {
    if (step.do === 'wait') return step;
    const label = stepText(step, targets, keys);
    const field = step.do === 'set' ? demoField(store, step.path) : null;
    const whole = step.do === 'set' && wholeOnly(store, step.path);
    return {
      ...step,
      ...(whole && typeof step.value === 'number' ? { value: Math.round(step.value) } : {}),
      label,
      ...(field !== null && !field.writable ? { hold: true } : {}),
      ...(whole ? { whole } : {}),
    };
  });
}

/** True if the field takes whole numbers only. */
export function wholeOnly(store: ProjectStore, path: string): boolean {
  const def = demoField(store, path)?.def;
  return def?.['type'] === 'integer' || def?.['integer'] === true;
}

/** True if the field runs by itself until something holds it. */
export const runsByItself = (store: ProjectStore, path: string): boolean =>
  demoField(store, path)?.writable === false;

/** A step for `target`, with a value that is not the one at the start. */
export function newStep(target: StepTarget, now: unknown): SetStep {
  const { path } = target;
  if (target.kind === 'switch') return { do: 'set', path, value: now !== true };
  if (target.kind === 'choice')
    return {
      do: 'set',
      path,
      value: (target.options.find((o) => o.value !== now) ?? target.options[0])?.value ?? '',
    };
  return { do: 'set', path, value: now === target.max ? target.min : target.max };
}

/**
 * "Use case 1", or the next free name like it. Its id is never used again: what a client said of a use
 * case that is gone must not stand at another one.
 */
export function newCase(
  controls: readonly ClientDemoControl[],
  steps: readonly ClientDemoStep[],
): ClientDemoCase {
  const cases = controls.filter((c) => c.kind === 'case');
  for (let n = 1; ; n++) {
    const name = `Use case ${n}`;
    if (!cases.some((c) => c.name === name))
      return { kind: 'case', id: newId('case'), name, steps: [...steps] };
  }
}
