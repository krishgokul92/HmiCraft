/**
 * Binding presets (10 § 10.4, P1): dialogs that write a `$bind` expression for designers who
 * would rather fill in a form than type one.
 *
 * - **Map range…** `mapRange(input, inMin, inMax, outMin, outMax, clamp)` for numeric props.
 * - **Format number…** `prefix + formatNumber(input, decimals, grouping) + suffix` for text props
 *   (06 § 6.5: the active locale's separators).
 * - **Switch on state…** `state.g == 'a' ? A : state.g == 'b' ? B : C` for any prop: one value
 *   per state of a state group of the document; the last state is the `else` branch.
 *
 * The input is an expression with autocomplete (usually a data path). The result is checked
 * like any binding before it can be applied, and the caller keeps the current value as the
 * binding's `fallback`.
 */
import { useMemo, useState } from 'react';

import { ExprInput, type ExprServices } from './ExprInput';
import './binding-presets.css';

export type PresetKind = 'mapRange' | 'formatNumber' | 'switchState';

export const PRESET_TITLES: Record<PresetKind, string> = {
  mapRange: 'Map range…',
  formatNumber: 'Format number…',
  switchState: 'Switch on state…',
};

/** A state group of the document a binding belongs to. */
export interface PresetStateGroup {
  name: string;
  states: readonly string[];
}

/** What the dialogs need from the editor. */
export interface PresetSources {
  /** Static check of a binding for a prop type: error messages (empty = fine). */
  checkBinding(source: string, propType: string): string[];
  bindingServices?(propType: string): ExprServices;
  /** State groups of the active document (Switch on state…). */
  stateGroups?(): readonly PresetStateGroup[];
}

const NUMERIC = new Set(['number', 'integer', 'size', 'corners', 'insets']);
const TEXTUAL = new Set(['text', 'string']);

/** The presets that make sense for a prop type, in menu order. */
export function presetsFor(propType: string): PresetKind[] {
  const out: PresetKind[] = [];
  if (NUMERIC.has(propType)) out.push('mapRange');
  if (TEXTUAL.has(propType)) out.push('formatNumber');
  if (propType !== 'list' && propType !== 'object') out.push('switchState');
  return out;
}

/** A string literal in the expression language (06 § 6.1), single-quoted. */
export function quoteExpr(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\t/g, '\\t')}'`;
}

/** A number literal: the grammar has no exponent and no sign, so `-x` is a unary minus. */
export function numberExpr(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Not a finite number: ${n}`);
  const abs = Math.abs(n);
  let text = String(abs);
  if (/e/i.test(text))
    // Large doubles are integers; small ones need their digits written out.
    text = abs >= 1e21 ? BigInt(abs).toString() : abs.toFixed(20).replace(/\.?0+$/, '');
  return n < 0 ? `-${text}` : text;
}

export interface MapRangeOptions {
  input: string;
  inMin: number;
  inMax: number;
  outMin: number;
  outMax: number;
  clamp: boolean;
}

export function mapRangeExpr(o: MapRangeOptions): string {
  const args = [o.input.trim(), ...[o.inMin, o.inMax, o.outMin, o.outMax].map(numberExpr)];
  if (o.clamp) args.push('true');
  return `mapRange(${args.join(', ')})`;
}

export interface FormatNumberOptions {
  input: string;
  decimals: number;
  grouping: boolean;
  prefix: string;
  suffix: string;
}

export function formatNumberExpr(o: FormatNumberOptions): string {
  const call = `formatNumber(${o.input.trim()}, ${numberExpr(Math.max(0, Math.round(o.decimals)))}${o.grouping ? '' : ', false'})`;
  const parts = [
    o.prefix !== '' ? quoteExpr(o.prefix) : '',
    call,
    o.suffix !== '' ? quoteExpr(o.suffix) : '',
  ];
  return parts.filter((p) => p !== '').join(' + ');
}

/**
 * A value typed in a form as an expression literal for a prop type: numbers for numeric types
 * (undefined when not a number; `size` also takes `hug`/`fill`), `true`/`false` for booleans,
 * quoted strings otherwise (colors included).
 */
export function literalFor(raw: string, propType: string): string | undefined {
  const t = raw.trim();
  if (propType === 'boolean') return t === 'true' ? 'true' : 'false';
  if (NUMERIC.has(propType)) {
    if (propType === 'size' && (t === 'hug' || t === 'fill')) return quoteExpr(t);
    if (t === '' || !Number.isFinite(Number(t))) return undefined;
    return numberExpr(Number(t));
  }
  return quoteExpr(raw);
}

/** `state.g == 'a' ? A : state.g == 'b' ? B : C`; the last state's value is the else branch. */
export function switchStateExpr(
  group: string,
  cases: readonly { state: string; value: string }[],
): string {
  const last = cases[cases.length - 1];
  if (last === undefined) throw new Error('A state group has at least one state');
  const read = /^[A-Za-z_]\w*$/.test(group) ? `state.${group}` : `state[${quoteExpr(group)}]`;
  return (
    cases
      .slice(0, -1)
      .map((c) => `${read} == ${quoteExpr(c.state)} ? ${c.value} : `)
      .join('') + last.value
  );
}

/** A form value for a literal: what the inputs show first. */
function rawOf(v: unknown): string {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'string') return v;
  return '';
}

function NumberInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange(v: string): void;
}) {
  return (
    <label className="preset-field">
      <span>{label}</span>
      <input
        type="number"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

const num = (s: string): number | undefined =>
  s.trim() !== '' && Number.isFinite(Number(s)) ? Number(s) : undefined;

/**
 * The dialog for one preset. `input` pre-fills the input expression (e.g. the binding the prop
 * has now); `displayed` is the prop's current value, used for defaults.
 */
export function BindingPresetDialog({
  kind,
  propType,
  sources,
  input: initialInput = '',
  displayed,
  onApply,
  onCancel,
}: {
  kind: PresetKind;
  propType: string;
  sources: PresetSources;
  input?: string | undefined;
  displayed?: unknown;
  onApply(expr: string): void;
  onCancel(): void;
}) {
  const [input, setInput] = useState(initialInput);
  const shown = typeof displayed === 'number' ? displayed : undefined;
  const [range, setRange] = useState({
    inMin: '0',
    inMax: '100',
    outMin: '0',
    outMax: shown !== undefined && shown !== 0 ? String(shown) : '1',
  });
  const [clamp, setClamp] = useState(true);
  const [decimals, setDecimals] = useState('0');
  const [grouping, setGrouping] = useState(true);
  const [prefix, setPrefix] = useState('');
  const [suffix, setSuffix] = useState('');
  const groups = useMemo(() => sources.stateGroups?.() ?? [], [sources]);
  const [groupName, setGroupName] = useState(groups[0]?.name ?? '');
  const group = groups.find((g) => g.name === groupName);
  const [values, setValues] = useState<Record<string, string>>({});
  const valueOf = (state: string): string =>
    values[`${groupName}\u0000${state}`] ?? rawOf(displayed);

  /** The expression, or why there is none yet. */
  const built = ((): { expr: string } | { missing: string } => {
    if (kind === 'switchState') {
      if (!group) return { missing: 'Choose a state group.' };
      const cases: { state: string; value: string }[] = [];
      for (const state of group.states) {
        const lit = literalFor(valueOf(state), propType);
        if (lit === undefined) return { missing: `Enter a number for ${state}.` };
        cases.push({ state, value: lit });
      }
      return { expr: switchStateExpr(group.name, cases) };
    }
    if (input.trim() === '') return { missing: 'Enter the input expression.' };
    if (kind === 'mapRange') {
      const [a, b, c, d] = [range.inMin, range.inMax, range.outMin, range.outMax].map(num);
      if (a === undefined || b === undefined || c === undefined || d === undefined)
        return { missing: 'Enter all four range ends.' };
      if (a === b) return { missing: 'The input range needs two different ends.' };
      return {
        expr: mapRangeExpr({ input, inMin: a, inMax: b, outMin: c, outMax: d, clamp }),
      };
    }
    const dec = num(decimals);
    if (dec === undefined || dec < 0 || dec > 10 || !Number.isInteger(dec))
      return { missing: 'Decimals must be a whole number from 0 to 10.' };
    return {
      expr: formatNumberExpr({ input, decimals: dec, grouping, prefix, suffix }),
    };
  })();
  const errors = 'expr' in built ? sources.checkBinding(built.expr, propType) : [];
  const ok = 'expr' in built && errors.length === 0;
  const apply = () => {
    if (ok) onApply(built.expr);
  };
  const services = sources.bindingServices?.('number') ?? null;
  const title = PRESET_TITLES[kind].replace('…', '');

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.stopPropagation()}>
      <div
        className="modal preset-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="preset-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onCancel();
          }
        }}
      >
        <h2 id="preset-title">{title}</h2>
        {kind !== 'switchState' && (
          <label className="preset-field wide">
            <span>Input</span>
            <ExprInput
              autoFocus
              value={input}
              onChange={setInput}
              services={services}
              ariaLabel="Input expression"
              placeholder="e.g. data.vehicle.speed"
              onEnter={apply}
              onEscape={onCancel}
            />
          </label>
        )}
        {kind === 'mapRange' && (
          <>
            <div className="preset-row">
              <NumberInput
                label="Input from"
                value={range.inMin}
                onChange={(v) => setRange({ ...range, inMin: v })}
              />
              <NumberInput
                label="Input to"
                value={range.inMax}
                onChange={(v) => setRange({ ...range, inMax: v })}
              />
            </div>
            <div className="preset-row">
              <NumberInput
                label="Output from"
                value={range.outMin}
                onChange={(v) => setRange({ ...range, outMin: v })}
              />
              <NumberInput
                label="Output to"
                value={range.outMax}
                onChange={(v) => setRange({ ...range, outMax: v })}
              />
            </div>
            <label className="preset-check">
              <input type="checkbox" checked={clamp} onChange={(e) => setClamp(e.target.checked)} />{' '}
              Keep the output inside its range
            </label>
          </>
        )}
        {kind === 'formatNumber' && (
          <>
            <div className="preset-row">
              <NumberInput label="Decimals" value={decimals} onChange={setDecimals} />
              <label className="preset-check">
                <input
                  type="checkbox"
                  checked={grouping}
                  onChange={(e) => setGrouping(e.target.checked)}
                />{' '}
                Group thousands
              </label>
            </div>
            <div className="preset-row">
              <label className="preset-field">
                <span>Before</span>
                <input
                  aria-label="Text before"
                  value={prefix}
                  onChange={(e) => setPrefix(e.target.value)}
                />
              </label>
              <label className="preset-field">
                <span>After</span>
                <input
                  aria-label="Text after"
                  placeholder="e.g.  km/h"
                  value={suffix}
                  onChange={(e) => setSuffix(e.target.value)}
                />
              </label>
            </div>
            <p className="muted small">Separators follow the active locale.</p>
          </>
        )}
        {kind === 'switchState' &&
          (groups.length === 0 ? (
            <p className="panel-empty">
              This document has no state groups. Add one in the States panel first.
            </p>
          ) : (
            <>
              <label className="preset-field wide">
                <span>State group</span>
                <select
                  aria-label="State group"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                >
                  {groups.map((g) => (
                    <option key={g.name} value={g.name}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <table className="preset-cases">
                <tbody>
                  {group?.states.map((state, i) => {
                    const key = `${groupName}\u0000${state}`;
                    const last = i === group.states.length - 1;
                    return (
                      <tr key={key}>
                        <th scope="row">
                          {state}
                          {last && group.states.length > 1 && (
                            <span className="muted"> (and anything else)</span>
                          )}
                        </th>
                        <td>
                          {propType === 'boolean' ? (
                            <input
                              type="checkbox"
                              aria-label={`Value in ${state}`}
                              checked={valueOf(state) === 'true'}
                              onChange={(e) =>
                                setValues({ ...values, [key]: String(e.target.checked) })
                              }
                            />
                          ) : (
                            <input
                              aria-label={`Value in ${state}`}
                              type={
                                NUMERIC.has(propType) && propType !== 'size' ? 'number' : 'text'
                              }
                              value={valueOf(state)}
                              onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          ))}
        <pre className="preset-preview" aria-label="Expression">
          {'expr' in built ? built.expr : ''}
        </pre>
        {'missing' in built ? (
          <p className="muted small">{built.missing}</p>
        ) : errors.length > 0 ? (
          <p className="error small">{errors.join(' · ')}</p>
        ) : null}
        <div className="modal-actions">
          <button type="button" disabled={!ok} onClick={apply}>
            Apply
          </button>
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
