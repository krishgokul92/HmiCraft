/**
 * Inspector › Behaviors (07 § 7.6, 02 § 2.8): add or remove `pressable`, `draggable`,
 * `scrollable` and `focusable` (P1), each with its configuration form. Configuration is static
 * (not bindable); behaviors switch on and off through the node's `enabled` prop.
 */
import type { ReactNode } from 'react';

import type { NodeData } from '../project/nodes';

export type BehaviorName = 'pressable' | 'draggable' | 'scrollable' | 'focusable';
export type BehaviorConfig = Record<string, unknown>;

interface FieldSpec {
  key: string;
  label: string;
  /** `snap`: the scrollable's snap points (P1): none, an interval, or the children. */
  type: 'number' | 'boolean' | 'enum' | 'snap';
  options?: readonly string[];
  /** Only shown when this predicate holds for the config. */
  when?: (c: BehaviorConfig) => boolean;
  /** Booleans: the value when the field is absent (default true). */
  defaultValue?: boolean;
  title?: string;
}

/** The snap mode of a scrollable's `snap` (02 § 2.8.3, P1). */
export type SnapMode = 'none' | 'interval' | 'children';

export function snapModeOf(snap: unknown): SnapMode {
  if (snap === 'children') return 'children';
  return typeof snap === 'object' && snap !== null ? 'interval' : 'none';
}

/** The `snap` value for a mode, keeping the interval when there is one (default 100). */
export function snapFor(mode: SnapMode, current: unknown): unknown {
  if (mode === 'none') return undefined;
  if (mode === 'children') return 'children';
  const i = (current as { interval?: unknown } | null)?.interval;
  return { interval: typeof i === 'number' && i > 0 ? i : 100 };
}

/** Defaults written when a behavior is added (02 § 2.8). */
export const BEHAVIOR_DEFAULTS: Record<BehaviorName, BehaviorConfig> = {
  pressable: { longPressMs: 500 },
  draggable: { mode: 'value', axis: 'x', min: 0, max: 1, step: 0 },
  scrollable: { axis: 'y', inertia: true, overscroll: 'bounce' },
  focusable: { order: 0 },
};

const isValue = (c: BehaviorConfig) => (c.mode ?? 'value') === 'value';

const FIELDS: Record<BehaviorName, readonly FieldSpec[]> = {
  pressable: [
    { key: 'longPressMs', label: 'Long press ms', type: 'number' },
    {
      key: 'swipe',
      label: 'Swipe (P1)',
      type: 'boolean',
      defaultValue: false,
      title: 'Fast flicks raise swipe instead of click',
    },
  ],
  draggable: [
    { key: 'mode', label: 'Mode', type: 'enum', options: ['value', 'move'] },
    { key: 'axis', label: 'Axis', type: 'enum', options: ['x', 'y', 'both'] },
    { key: 'min', label: 'Min', type: 'number', when: isValue },
    { key: 'max', label: 'Max', type: 'number', when: isValue },
    { key: 'step', label: 'Step', type: 'number', when: isValue },
    {
      key: 'bounds',
      label: 'Bounds',
      type: 'enum',
      options: ['parent', 'none'],
      when: (c) => !isValue(c),
    },
  ],
  scrollable: [
    { key: 'axis', label: 'Axis', type: 'enum', options: ['x', 'y', 'both'] },
    { key: 'inertia', label: 'Inertia', type: 'boolean' },
    { key: 'overscroll', label: 'Overscroll', type: 'enum', options: ['bounce', 'clamp'] },
    {
      key: 'snap',
      label: 'Snap (P1)',
      type: 'snap',
      title: 'Where scrolling comes to rest: anywhere, every n px, or at each child',
    },
  ],
  focusable: [
    {
      key: 'order',
      label: 'Order',
      type: 'number',
      title: 'Focus order: ascending, then tree order (Tab, arrows, rotary)',
    },
  ],
};

const NAMES: readonly { name: BehaviorName; label: string; p1?: boolean }[] = [
  { name: 'pressable', label: 'Pressable' },
  { name: 'draggable', label: 'Draggable' },
  { name: 'scrollable', label: 'Scrollable' },
  { name: 'focusable', label: 'Focusable', p1: true },
];

/** A copy of a config with `key` set, or removed when `value` is undefined. */
export function withKey(c: BehaviorConfig, key: string, value: unknown): BehaviorConfig {
  const out: BehaviorConfig = { ...c };
  if (value === undefined) delete out[key];
  else out[key] = value;
  return out;
}

/** `snap` (P1): none, every `interval` px, or at each child. */
function SnapControl({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange(snap: unknown): void;
}) {
  const mode = snapModeOf(value);
  const interval = (value as { interval?: unknown } | null)?.interval;
  return (
    <span className="snap-control">
      <select
        aria-label="Snap"
        disabled={disabled}
        value={mode}
        onChange={(e) => onChange(snapFor(e.target.value as SnapMode, value))}
      >
        <option value="none">none</option>
        <option value="interval">every n px</option>
        <option value="children">children</option>
      </select>
      {mode === 'interval' && (
        <input
          type="number"
          aria-label="Snap interval"
          min={1}
          disabled={disabled}
          value={typeof interval === 'number' ? interval : ''}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n) && n > 0) onChange({ interval: n });
          }}
        />
      )}
    </span>
  );
}

/**
 * Validity rules the form enforces: `axis: both` only in move mode (02 § 2.8.2). Returns the
 * corrected config.
 */
export function normalizeBehavior(name: BehaviorName, c: BehaviorConfig): BehaviorConfig {
  if (name === 'draggable' && isValue(c) && c.axis === 'both') return { ...c, axis: 'x' };
  return c;
}

/**
 * Node props a behavior owns (02 § 2.7–2.8): the draggable's `value` (bind it to data for a
 * two-way slider, 02 § 2.8.2) and the scrollable's writable `scrollX`/`scrollY`. Unlike the
 * configuration they are ordinary props, with a value-kind badge.
 */
export const BEHAVIOR_PROPS: Partial<Record<BehaviorName, readonly string[]>> = {
  draggable: ['value'],
  scrollable: ['scrollX', 'scrollY'],
};

export function BehaviorsSection({
  node,
  readOnly,
  onChange,
  propField,
}: {
  node: NodeData;
  readOnly: boolean;
  /** `undefined` removes the behavior. */
  onChange(name: BehaviorName, config: BehaviorConfig | undefined): void;
  /** Renders the Inspector field of a behavior prop (`value`, `scrollX`, `scrollY`). */
  propField?: (prop: string) => ReactNode;
}) {
  const behaviors = (node.behaviors ?? {}) as Partial<Record<BehaviorName, BehaviorConfig>>;
  return (
    <section aria-label="Behaviors">
      <h3>Behaviors</h3>
      {NAMES.map(({ name, label, p1 }) => {
        const config = behaviors[name];
        if (!config) {
          return (
            <button
              key={name}
              type="button"
              className="secondary small-btn behavior-add"
              disabled={readOnly}
              onClick={() => onChange(name, { ...BEHAVIOR_DEFAULTS[name] })}
            >
              + {label}
              {p1 ? ' (P1)' : ''}
            </button>
          );
        }
        return (
          <div key={name} className="behavior">
            <div className="behavior-head">
              <strong>{label}</strong>
              <span className="spacer" />
              <button
                type="button"
                className="icon-btn"
                title={`Remove ${label}`}
                disabled={readOnly}
                onClick={() => onChange(name, undefined)}
              >
                ✕
              </button>
            </div>
            {FIELDS[name]
              .filter((f) => !f.when || f.when(config))
              .map((f) => (
                <label key={f.key} className="trigger-field" title={f.title}>
                  <span>{f.label}</span>
                  {f.type === 'snap' ? (
                    <SnapControl
                      value={config[f.key]}
                      disabled={readOnly}
                      onChange={(snap) => onChange(name, withKey(config, f.key, snap))}
                    />
                  ) : f.type === 'boolean' && f.defaultValue === false ? (
                    <input
                      type="checkbox"
                      disabled={readOnly}
                      checked={config[f.key] === true}
                      onChange={(e) =>
                        onChange(name, withKey(config, f.key, e.target.checked ? true : undefined))
                      }
                    />
                  ) : f.type === 'number' ? (
                    <input
                      type="number"
                      disabled={readOnly}
                      value={typeof config[f.key] === 'number' ? (config[f.key] as number) : ''}
                      onChange={(e) =>
                        onChange(
                          name,
                          normalizeBehavior(name, {
                            ...config,
                            [f.key]: e.target.value === '' ? undefined : Number(e.target.value),
                          }),
                        )
                      }
                    />
                  ) : f.type === 'boolean' ? (
                    <input
                      type="checkbox"
                      disabled={readOnly}
                      checked={config[f.key] !== false}
                      onChange={(e) => onChange(name, { ...config, [f.key]: e.target.checked })}
                    />
                  ) : (
                    <select
                      disabled={readOnly}
                      value={
                        typeof config[f.key] === 'string'
                          ? (config[f.key] as string)
                          : (f.options?.[0] ?? '')
                      }
                      onChange={(e) =>
                        onChange(
                          name,
                          normalizeBehavior(name, { ...config, [f.key]: e.target.value }),
                        )
                      }
                    >
                      {(f.options ?? [])
                        .filter(
                          (o) =>
                            !(
                              name === 'draggable' &&
                              f.key === 'axis' &&
                              o === 'both' &&
                              isValue(config)
                            ),
                        )
                        .map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                    </select>
                  )}
                </label>
              ))}
            {propField && BEHAVIOR_PROPS[name] && (
              <div className="behavior-props" aria-label={`${label} props`}>
                {BEHAVIOR_PROPS[name].map((p) => propField(p))}
              </div>
            )}
            {name === 'scrollable' && (
              <p className="muted small-note">Scrollable nodes always clip.</p>
            )}
          </div>
        );
      })}
    </section>
  );
}
