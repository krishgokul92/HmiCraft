/**
 * The steps of a use case in the window of the client demo (07 § 7.25): each sets a value, at once
 * or evenly in a time, waits, presses a key of the prototype or shows the start screen again.
 */
import type { ClientDemoCase, ClientDemoStep } from '@hmicraft/schema';

import { NumInput } from '../ui/fields';
import { Movers } from './Movers';
import { newStep, type StepTarget, type StepValue } from './steps';

export interface StepChoices {
  /** What a step can set, by group. */
  groups: readonly { name: string; targets: readonly StepTarget[] }[];
  /** Keys that the design answers to, with what they do. */
  keys: readonly { key: string; name: string }[];
  /** The values at the start. */
  start(path: string): unknown;
  /** The field runs by itself until something holds it. */
  simulated(path: string): boolean;
  /** The field takes whole numbers only. */
  whole(path: string): boolean;
}

interface Props {
  control: ClientDemoCase;
  choices: StepChoices;
  change(next: ClientDemoCase): void;
}

const WAIT = '@wait';
const SHOW = '@show';
const PRESS = '@press ';

const idOf = (s: ClientDemoStep): string =>
  s.do === 'wait' ? WAIT : s.do === 'show' ? SHOW : s.do === 'press' ? PRESS + s.key : s.path;

export function CaseDetails({ control: c, choices, change }: Props) {
  const targets = new Map(choices.groups.flatMap((g) => g.targets).map((t) => [t.path, t]));
  const setSteps = (steps: readonly ClientDemoStep[]): void => change({ ...c, steps: [...steps] });
  const replace = (at: number, ...by: ClientDemoStep[]): void =>
    setSteps([...c.steps.slice(0, at), ...by, ...c.steps.slice(at + 1)]);
  const move = (at: number, by: -1 | 1): void => {
    const steps = [...c.steps];
    [steps[at], steps[at + by]] = [steps[at + by]!, steps[at]!];
    setSteps(steps);
  };
  const made = (id: string): ClientDemoStep | null => {
    if (id === WAIT) return { do: 'wait', ms: 1000 };
    if (id === SHOW) return { do: 'show' };
    if (id.startsWith(PRESS)) return { do: 'press', key: id.slice(PRESS.length) };
    const target = targets.get(id as StepTarget['path']);
    return target === undefined ? null : newStep(target, choices.start(id));
  };
  /** The first value that no step sets yet. */
  const next = (): ClientDemoStep => {
    const used = new Set(c.steps.map(idOf));
    const free = [...targets.values()].find((t) => t.path.startsWith('data.') && !used.has(t.path));
    return free === undefined ? { do: 'show' } : newStep(free, choices.start(free.path));
  };

  return (
    <div className="cd-case">
      <label>
        <input
          type="checkbox"
          checked={c.fresh === true}
          onChange={(e) => {
            const { fresh: _, ...rest } = c;
            change(e.target.checked ? { ...rest, fresh: true } : rest);
          }}
        />{' '}
        Start the prototype over first
      </label>
      <ol>
        {c.steps.map((s, i) => (
          <li key={i}>
            <select
              aria-label={`Step ${i + 1} of ${c.name}`}
              value={idOf(s)}
              onChange={(e) => {
                const step = made(e.target.value);
                if (step !== null) replace(i, step);
              }}
            >
              <option value={WAIT}>Wait</option>
              <option value={SHOW}>Start screen again</option>
              {s.do === 'set' && !targets.has(s.path) && <option value={s.path}>{s.path}</option>}
              {choices.groups.map((g) => (
                <optgroup key={g.name} label={g.name}>
                  {g.targets.map((t) => (
                    <option key={t.path} value={t.path}>
                      {t.name}
                    </option>
                  ))}
                </optgroup>
              ))}
              {choices.keys.length > 0 && (
                <optgroup label="Keys">
                  {choices.keys.map((k) => (
                    <option key={k.key} value={PRESS + k.key}>
                      {k.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {s.do === 'press' && !choices.keys.some((k) => k.key === s.key) && (
                <option value={PRESS + s.key}>Key {s.key}</option>
              )}
            </select>
            <span className="cd-step-value">
              {s.do === 'wait' && (
                <>
                  <NumInput
                    label={`Seconds of step ${i + 1}`}
                    value={s.ms / 1000}
                    step={0.5}
                    onCommit={(n) => n !== undefined && replace(i, { ...s, ms: n * 1000 })}
                  />{' '}
                  s
                </>
              )}
              {s.do === 'set' && (
                <StepValueField
                  at={i + 1}
                  step={s}
                  target={targets.get(s.path)}
                  simulated={choices.simulated(s.path)}
                  whole={choices.whole(s.path)}
                  change={(step) => replace(i, step)}
                />
              )}
            </span>
            <Movers
              what={`step ${i + 1}`}
              first={i === 0}
              last={i === c.steps.length - 1}
              disabled={false}
              move={(by) => move(i, by)}
            />
            <button
              type="button"
              className="icon-btn"
              aria-label={`Remove step ${i + 1}`}
              title="Remove"
              onClick={() => replace(i)}
            >
              ✕
            </button>
          </li>
        ))}
      </ol>
      <div className="cd-fields">
        <button type="button" className="secondary" onClick={() => setSteps([...c.steps, next()])}>
          + Step
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => setSteps([...c.steps, { do: 'wait', ms: 1000 }])}
        >
          + Wait
        </button>
      </div>
    </div>
  );
}

type SetStep = Extract<ClientDemoStep, { do: 'set' }>;

function StepValueField({
  at,
  step: s,
  target,
  simulated,
  whole,
  change,
}: {
  at: number;
  step: SetStep;
  target: StepTarget | undefined;
  simulated: boolean;
  whole: boolean;
  change(next: SetStep): void;
}) {
  const label = `Value of step ${at}`;
  const set = (value: StepValue): void => {
    const { overMs: _, along: __, ...rest } = s;
    // Only a number can take its time.
    change(typeof value === 'number' ? { ...s, value } : { ...rest, value });
  };
  if (target === undefined) return <span className="muted">{String(s.value)}</span>;
  if (target.kind === 'switch')
    return (
      <select
        aria-label={label}
        value={String(s.value)}
        onChange={(e) => set(e.target.value === 'true')}
      >
        <option value="true">on</option>
        <option value="false">off</option>
      </select>
    );
  if (target.kind === 'choice') {
    const known = target.options.some((o) => o.value === s.value);
    return (
      <select
        aria-label={label}
        value={known ? target.options.findIndex((o) => o.value === s.value) : ''}
        onChange={(e) => set(target.options[Number(e.target.value)]!.value)}
      >
        {!known && <option value="">{String(s.value)}</option>}
        {target.options.map((o, i) => (
          <option key={i} value={i}>
            {o.name}
          </option>
        ))}
      </select>
    );
  }
  return (
    <>
      {simulated && (
        <select
          aria-label={`Who sets step ${at}`}
          value={s.value === null ? 'auto' : 'set'}
          onChange={(e) => set(e.target.value === 'auto' ? null : target.max)}
        >
          <option value="set">to</option>
          <option value="auto">by itself</option>
        </select>
      )}
      {typeof s.value === 'number' && (
        <>
          <NumInput
            label={label}
            value={s.value}
            min={null}
            step={target.step ?? 1}
            onCommit={(n) => n !== undefined && set(whole ? Math.round(n) : n)}
          />{' '}
          {target.unit} in{' '}
          <NumInput
            label={`Seconds of step ${at}`}
            value={(s.overMs ?? 0) / 1000}
            step={0.5}
            onCommit={(n) => {
              const { overMs: _, along, ...rest } = s;
              if (n === undefined || n <= 0) change(rest);
              else change({ ...rest, overMs: n * 1000, ...(along === true ? { along } : {}) });
            }}
          />{' '}
          s
          {s.overMs !== undefined && (
            <label title="The next step does not wait for this one">
              <input
                type="checkbox"
                checked={s.along === true}
                onChange={(e) => {
                  const { along: _, ...rest } = s;
                  change(e.target.checked ? { ...rest, along: true } : rest);
                }}
              />{' '}
              with the next
            </label>
          )}
        </>
      )}
    </>
  );
}
