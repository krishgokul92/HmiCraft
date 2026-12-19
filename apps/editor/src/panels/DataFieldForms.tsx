/**
 * Definition forms of the Data panel (07 § 7.10, 02 § 2.13): value fields (type, value,
 * `writable`, `designValue`), signal fields (every parameter of 05 § 5.9 with a live sparkline)
 * and the form that adds a field. Inputs commit on blur or Enter, and each commit is one undo
 * step (07 § 7.17); a color drag is one step too.
 */
import { useMemo, useState, type ReactNode } from 'react';

import { evalArithmetic } from '../ui/arith';
import { normalizeColor } from '../ui/fields';
import type { CsvAssetInfo } from './DataSequence';
import { Sparkline } from './DataSequence';
import { DataListEditor } from './DataListEditor';
import {
  COLUMN_TYPES,
  VALUE_TYPES,
  cellText,
  convertValue,
  defaultValue,
  inferColumnType,
  isRecord,
  isValueType,
  newValueField,
  parseCell,
  toColumnType,
  type ColumnType,
  type Json,
  type JsonRecord,
  type ValueType,
} from './data-list';
import { sampleSignal, type SignalDefLike } from './signal-preview';

/** Applies field changes (`undefined` removes a key). `final: false` while a gesture goes on. */
export type UpdateField = (changes: Record<string, unknown>, final?: boolean) => void;

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A labelled row of the field form (the Data panel's grid rows). */
export function Row({
  label,
  title,
  children,
}: {
  label: string;
  title?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className="trigger-field" title={title}>
      <span>{label}</span>
      <span className="data-control">{children}</span>
    </div>
  );
}

/** Text input committed on blur or Enter; Escape reverts. */
export function CommitText({
  label,
  value,
  disabled,
  placeholder,
  onCommit,
}: {
  label: string;
  value: string;
  disabled: boolean;
  placeholder?: string | undefined;
  onCommit(text: string): void;
}) {
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  if (!editing && text !== value) setText(value);
  return (
    <input
      aria-label={label}
      disabled={disabled}
      placeholder={placeholder}
      value={text}
      onFocus={() => setEditing(true)}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        setEditing(false);
        if (text !== value) onCommit(text);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setText(value);
          setEditing(false);
        }
      }}
    />
  );
}

/**
 * Number input committed on blur or Enter; accepts arithmetic (`1696 - 80`). Empty clears the
 * value when `optional`. `check` refuses a number with a message shown under the input.
 */
export function CommitNumber({
  label,
  value,
  disabled,
  placeholder,
  integer,
  optional,
  check,
  onCommit,
}: {
  label: string;
  value: number | undefined;
  disabled: boolean;
  placeholder?: string | undefined;
  integer?: boolean | undefined;
  optional?: boolean | undefined;
  check?: ((n: number) => string | null) | undefined;
  onCommit(n: number | undefined): void;
}) {
  const shown = value === undefined ? '' : String(value);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!editing && text !== shown) setText(shown);
  const commit = () => {
    setEditing(false);
    if (text === shown) return;
    if (text.trim() === '') {
      if (optional) {
        setError(null);
        onCommit(undefined);
      } else setText(shown);
      return;
    }
    const n = evalArithmetic(text);
    const err =
      n === null || !Number.isFinite(n)
        ? `"${text}" is not a number`
        : integer && !Number.isInteger(n)
          ? `${label} must be a whole number`
          : (check?.(n) ?? null);
    setError(err);
    if (err !== null || n === null) {
      setText(shown);
      return;
    }
    onCommit(n);
  };
  return (
    <>
      <input
        aria-label={label}
        className="num"
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={error !== null}
        value={text}
        onFocus={() => setEditing(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setText(shown);
            setEditing(false);
          }
        }}
      />
      {error !== null && (
        <span className="problem-text" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

/** A `#RRGGBBAA` color: native picker (one undo step per drag) plus hex text. */
export function ColorInput({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  /** `final` is false while the picker is dragged. */
  onChange(color: string, final: boolean): void;
}) {
  const hex = normalizeColor(value);
  const alpha = hex ? hex.slice(7, 9) : 'FF';
  return (
    <span className="data-color">
      <input
        type="color"
        aria-label={`${label} picker`}
        disabled={disabled}
        value={hex ? hex.slice(0, 7) : '#000000'}
        onChange={(e) => onChange(`${e.target.value.toUpperCase()}${alpha}`, false)}
        onBlur={() => hex && onChange(hex, true)}
      />
      <CommitText
        label={label}
        value={hex ?? value}
        disabled={disabled}
        onCommit={(t) => {
          const c = normalizeColor(t);
          if (c !== null) onChange(c, true);
        }}
      />
    </span>
  );
}

/** Short text of a list or object value. */
function countText(v: unknown): string {
  if (Array.isArray(v)) return `${v.length} ${v.length === 1 ? 'item' : 'items'}`;
  if (isRecord(v)) {
    const n = Object.keys(v).length;
    return `${n} ${n === 1 ? 'entry' : 'entries'}`;
  }
  return '—';
}

/** The entries of an `object` value: key, type and value per row. Each commit is one step. */
export function ObjectValueEditor({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: JsonRecord;
  disabled: boolean;
  onCommit(next: JsonRecord): void;
}) {
  const [error, setError] = useState<string | null>(null);
  const entries = Object.entries(value);
  const replaceAt = (i: number, key: string, v: Json) =>
    onCommit(Object.fromEntries(entries.map((e, j) => (j === i ? [key, v] : e))));
  return (
    <div className="object-value" aria-label={`${label} entries`}>
      {entries.map(([k, v], i) => {
        const type = inferColumnType([v]);
        return (
          <div key={`${i}:${k}`} className="object-entry">
            <CommitText
              label={`${label} key ${i + 1}`}
              value={k}
              disabled={disabled}
              onCommit={(next) => {
                const key = next.trim();
                if (!IDENT.test(key))
                  setError(`"${next}" is not a valid key (letters, digits, _).`);
                else if (key !== k && Object.hasOwn(value, key))
                  setError(`There is already a ${key}.`);
                else {
                  setError(null);
                  replaceAt(i, key, v);
                }
              }}
            />
            <select
              aria-label={`Type of ${k}`}
              disabled={disabled}
              value={type}
              onChange={(e) => replaceAt(i, k, toColumnType(v, e.target.value as ColumnType))}
            >
              {COLUMN_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            {type === 'boolean' ? (
              <input
                type="checkbox"
                aria-label={`${label} ${k}`}
                disabled={disabled}
                checked={v === true}
                onChange={(e) => replaceAt(i, k, e.target.checked)}
              />
            ) : (
              <CommitText
                label={`${label} ${k}`}
                value={cellText(v, type)}
                disabled={disabled}
                onCommit={(t) => {
                  const parsed = parseCell(t, type);
                  if ('error' in parsed) setError(`${k}: ${parsed.error}.`);
                  else {
                    setError(null);
                    replaceAt(i, k, parsed.value);
                  }
                }}
              />
            )}
            <button
              type="button"
              className="icon-btn"
              aria-label={`Delete ${k}`}
              title={`Delete ${k}`}
              disabled={disabled}
              onClick={() => onCommit(Object.fromEntries(entries.filter((_, j) => j !== i)))}
            >
              ✕
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="link-btn"
        disabled={disabled}
        onClick={() => {
          let n = entries.length + 1;
          while (Object.hasOwn(value, `key${n}`)) n++;
          onCommit({ ...value, [`key${n}`]: '' });
        }}
      >
        + Entry
      </button>
      {error !== null && (
        <span className="problem-text" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

/** The editor of one value of a type: number, text, switch, color, list (dialog) or object. */
export function ValueInput({
  label,
  type,
  value,
  path,
  disabled,
  onChange,
}: {
  label: string;
  type: ValueType;
  value: unknown;
  /** Data path, for the list dialog's title. */
  path: string;
  disabled: boolean;
  onChange(value: Json, final: boolean): void;
}) {
  const [listOpen, setListOpen] = useState(false);
  switch (type) {
    case 'number':
    case 'integer':
      return (
        <CommitNumber
          label={label}
          value={typeof value === 'number' ? value : undefined}
          integer={type === 'integer'}
          disabled={disabled}
          onCommit={(n) => onChange(n ?? 0, true)}
        />
      );
    case 'boolean':
      return (
        <input
          type="checkbox"
          aria-label={label}
          disabled={disabled}
          checked={value === true}
          onChange={(e) => onChange(e.target.checked, true)}
        />
      );
    case 'string':
      return (
        <CommitText
          label={label}
          value={typeof value === 'string' ? value : ''}
          disabled={disabled}
          onCommit={(t) => onChange(t, true)}
        />
      );
    case 'color':
      return (
        <ColorInput
          label={label}
          value={typeof value === 'string' ? value : '#FFFFFFFF'}
          disabled={disabled}
          onChange={onChange}
        />
      );
    case 'list':
      return (
        <>
          <span className="data-value">{countText(value)}</span>
          <button
            type="button"
            className="small-btn"
            aria-label={`Edit ${label.toLowerCase()} items`}
            disabled={disabled}
            onClick={() => setListOpen(true)}
          >
            Edit items…
          </button>
          {listOpen && (
            <DataListEditor
              title={label === 'Value' ? path : `${path} (${label.toLowerCase()})`}
              value={Array.isArray(value) ? value : []}
              disabled={disabled}
              onCancel={() => setListOpen(false)}
              onApply={(list) => {
                setListOpen(false);
                onChange(list, true);
              }}
            />
          )}
        </>
      );
    case 'object':
      return (
        <ObjectValueEditor
          label={label}
          value={isRecord(value) ? value : {}}
          disabled={disabled}
          onCommit={(v) => onChange(v, true)}
        />
      );
  }
}

/** Form of a `value` field: type, value, writable and design value (02 § 2.13, 05 § 5.16). */
export function ValueFieldForm({
  def,
  path,
  disabled,
  update,
}: {
  def: Readonly<Record<string, unknown>>;
  path: string;
  disabled: boolean;
  update: UpdateField;
}) {
  const type: ValueType = isValueType(def['type']) ? def['type'] : 'string';
  const hasDesign = def['designValue'] !== undefined;
  return (
    <>
      <Row label="Type">
        <select
          aria-label="Type"
          disabled={disabled}
          value={type}
          onChange={(e) => {
            const next = e.target.value as ValueType;
            update({
              type: next,
              value: convertValue(def['value'], next),
              ...(hasDesign ? { designValue: convertValue(def['designValue'], next) } : {}),
            });
          }}
        >
          {VALUE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Value">
        <ValueInput
          label="Value"
          type={type}
          value={def['value']}
          path={path}
          disabled={disabled}
          onChange={(v, final) => update({ value: v }, final)}
        />
      </Row>
      <Row label="Writable" title="setData may change it in Play (02 § 2.13)">
        <input
          type="checkbox"
          aria-label="Writable"
          disabled={disabled}
          checked={def['writable'] !== false}
          onChange={(e) => update({ writable: e.target.checked ? undefined : false })}
        />
      </Row>
      <Row
        label="Design"
        title="The value the design canvas shows (05 § 5.16); without it, the value"
      >
        <label className="data-inline">
          <input
            type="checkbox"
            aria-label="Own design value"
            disabled={disabled}
            checked={hasDesign}
            onChange={(e) =>
              update({
                designValue: e.target.checked
                  ? convertValue(def['value'] ?? defaultValue(type), type)
                  : undefined,
              })
            }
          />{' '}
          {hasDesign ? '' : 'same as value'}
        </label>
        {hasDesign && (
          <ValueInput
            label="Design value"
            type={type}
            value={def['designValue']}
            path={path}
            disabled={disabled}
            onChange={(v, final) => update({ designValue: v }, final)}
          />
        )}
      </Row>
    </>
  );
}

/** Signal waves (02 § 2.13, 05 § 5.9). */
export const WAVES = [
  'sine',
  'triangle',
  'saw',
  'square',
  'ramp',
  'randomWalk',
  'constant',
] as const;
const PERIODIC = new Set(['sine', 'triangle', 'saw', 'square']);

function formatSeconds(ms: number): string {
  const s = ms / 1000;
  return `${Math.round(s * 10) / 10} s`;
}

const numOf = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);

/** Form of a `signal` field: every parameter of 05 § 5.9, a live sparkline and the design value. */
export function SignalForm({
  def,
  disabled,
  randomSeed,
  update,
}: {
  def: Readonly<Record<string, unknown>>;
  disabled: boolean;
  /** `project.settings.randomSeed`, part of randomWalk seeds. */
  randomSeed: number;
  update: UpdateField;
}) {
  const wave = typeof def['wave'] === 'string' ? def['wave'] : 'sine';
  const min = numOf(def['min']);
  const max = numOf(def['max']);
  const signal: SignalDefLike = {
    wave,
    min,
    max,
    periodMs: numOf(def['periodMs']),
    phase: numOf(def['phase']),
    stepPerSec: numOf(def['stepPerSec']),
    seed: numOf(def['seed']),
    integer: def['integer'] === true,
  };
  // The parameters as a key: the definition is a new object after every change.
  const signalKey = JSON.stringify(signal);
  const preview = useMemo(
    () => sampleSignal(JSON.parse(signalKey) as SignalDefLike, { randomSeed }),
    [signalKey, randomSeed],
  );
  const set = (key: string) => (n: number | undefined) => update({ [key]: n });
  const lo = min ?? 0;
  const hi = max ?? 1;
  const mid = (lo + hi) / 2;
  return (
    <>
      <Row label="Wave">
        <select
          aria-label="Wave"
          disabled={disabled}
          value={wave}
          onChange={(e) => update({ wave: e.target.value })}
        >
          {WAVES.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </Row>
      <Row label="Min">
        <CommitNumber
          label="Min"
          value={min}
          placeholder="0"
          optional
          disabled={disabled}
          onCommit={set('min')}
        />
      </Row>
      <Row label="Max">
        <CommitNumber
          label="Max"
          value={max}
          placeholder="1"
          optional
          disabled={disabled}
          onCommit={set('max')}
        />
      </Row>
      {(PERIODIC.has(wave) || wave === 'ramp') && (
        <Row
          label="Period ms"
          title={wave === 'ramp' ? 'The ramp runs once over this time' : 'One full cycle'}
        >
          <CommitNumber
            label="Period ms"
            value={numOf(def['periodMs'])}
            placeholder="1000"
            optional
            disabled={disabled}
            check={(n) => (n > 0 ? null : 'The period must be more than 0 ms')}
            onCommit={set('periodMs')}
          />
        </Row>
      )}
      {PERIODIC.has(wave) && (
        <Row label="Phase" title="Where the cycle starts, 0–1">
          <CommitNumber
            label="Phase"
            value={numOf(def['phase'])}
            placeholder="0"
            optional
            disabled={disabled}
            check={(n) => (n >= 0 && n <= 1 ? null : 'The phase is between 0 and 1')}
            onCommit={set('phase')}
          />
        </Row>
      )}
      {wave === 'randomWalk' && (
        <>
          <Row label="Step/s" title="Largest change per second">
            <CommitNumber
              label="Step per second"
              value={numOf(def['stepPerSec'])}
              placeholder={String((hi - lo) / 2)}
              optional
              disabled={disabled}
              check={(n) => (n >= 0 ? null : 'The step cannot be negative')}
              onCommit={set('stepPerSec')}
            />
          </Row>
          <Row label="Seed" title="Another seed gives another walk (mixed with the project seed)">
            <CommitNumber
              label="Seed"
              value={numOf(def['seed'])}
              placeholder="0"
              integer
              optional
              disabled={disabled}
              onCommit={set('seed')}
            />
          </Row>
        </>
      )}
      <Row label="Integer" title="Round the output to whole numbers">
        <input
          type="checkbox"
          aria-label="Integer"
          disabled={disabled}
          checked={def['integer'] === true}
          onChange={(e) => update({ integer: e.target.checked ? true : undefined })}
        />
      </Row>
      <Row label="Design" title="The value the design canvas shows (05 § 5.16)">
        <CommitNumber
          label="Design value"
          value={numOf(def['designValue'])}
          placeholder={String(def['integer'] === true ? Math.round(mid) : mid)}
          optional
          disabled={disabled}
          onCommit={set('designValue')}
        />
      </Row>
      <div className="signal-preview" aria-label="Signal preview">
        <Sparkline values={preview.points} />
        <span className="muted small">
          {Math.round(preview.low * 1000) / 1000} … {Math.round(preview.high * 1000) / 1000} over{' '}
          {formatSeconds(preview.durationMs)}
        </span>
      </div>
    </>
  );
}

/** Kinds a new field can have (02 § 2.13); `sequence` needs a CSV asset. */
type NewKind = 'value' | 'object' | 'signal' | 'sequence';

/** The definition of a new field of a kind (and value type). */
export function newFieldDef(
  kind: NewKind,
  type: ValueType,
  csv: CsvAssetInfo | undefined,
): Record<string, unknown> {
  switch (kind) {
    case 'object':
      return { kind: 'object', fields: {} };
    case 'signal':
      return { kind: 'signal', type: 'number', wave: 'sine', min: 0, max: 100, periodMs: 10000 };
    case 'sequence':
      return {
        kind: 'sequence',
        type: 'number',
        source: csv?.id ?? '',
        column: csv?.numeric[0] ?? csv?.columns[0] ?? 'value',
      };
    default:
      return newValueField(type);
  }
}

/**
 * Adds a field to a source or object field: name, kind and (for values) type. `onAdd` returns
 * the model's message when it refuses; names are checked here first.
 */
export function AddFieldForm({
  parent,
  taken,
  csvAssets,
  disabled,
  onAdd,
  onClose,
}: {
  /** Data path of the source or object field, e.g. `data.vehicle`. */
  parent: string;
  taken: readonly string[];
  csvAssets: readonly CsvAssetInfo[];
  disabled: boolean;
  onAdd(name: string, def: Record<string, unknown>): string | null | void;
  onClose(): void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<NewKind>('value');
  const [type, setType] = useState<ValueType>('number');
  const [error, setError] = useState<string | null>(null);
  const add = () => {
    const n = name.trim();
    if (!IDENT.test(n)) {
      setError(
        n === ''
          ? 'Type a name.'
          : `"${n}" is not a valid name: use letters, digits and _, not starting with a digit.`,
      );
      return;
    }
    if (taken.includes(n)) {
      setError(`${parent}.${n} already exists.`);
      return;
    }
    const err = onAdd(n, newFieldDef(kind, type, csvAssets[0]));
    if (typeof err === 'string') setError(err);
    else {
      setError(null);
      setName('');
      onClose();
    }
  };
  return (
    <div className="add-field" aria-label={`New field in ${parent}`}>
      <Row label="Name">
        <input
          autoFocus
          aria-label="Field name"
          placeholder="e.g. speed"
          disabled={disabled}
          value={name}
          aria-invalid={error !== null}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
            if (e.key === 'Escape') onClose();
          }}
        />
      </Row>
      <Row label="Kind">
        <select
          aria-label="Field kind"
          disabled={disabled}
          value={kind}
          onChange={(e) => setKind(e.target.value as NewKind)}
        >
          <option value="value">value</option>
          <option value="object">object (nested fields)</option>
          <option value="signal">signal (simulated)</option>
          {csvAssets.length > 0 && <option value="sequence">sequence (CSV)</option>}
        </select>
      </Row>
      {kind === 'value' && (
        <Row label="Type">
          <select
            aria-label="Field type"
            disabled={disabled}
            value={type}
            onChange={(e) => setType(e.target.value as ValueType)}
          >
            {VALUE_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Row>
      )}
      {error !== null && (
        <p className="problem-text" role="alert">
          {error}
        </p>
      )}
      <div className="state-actions">
        <button type="button" className="small-btn" disabled={disabled} onClick={add}>
          Add field
        </button>
        <button type="button" className="link-btn" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Name form for a new data source (`data.<name>`): checked here, then by the model. */
export function NewSourceForm({
  taken,
  disabled,
  onCreate,
  onClose,
}: {
  taken: readonly string[];
  disabled: boolean;
  onCreate(name: string): string | null | void;
  onClose?: (() => void) | undefined;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const create = () => {
    const n = name.trim();
    if (!IDENT.test(n)) {
      setError(
        n === ''
          ? 'Type a name, e.g. vehicle.'
          : `"${n}" is not a valid name: use letters, digits and _, not starting with a digit.`,
      );
      return;
    }
    if (taken.includes(n)) {
      setError(`data.${n} already exists.`);
      return;
    }
    const err = onCreate(n);
    if (typeof err === 'string') setError(err);
    else {
      setError(null);
      setName('');
      onClose?.();
    }
  };
  return (
    <div className="add-field" aria-label="New data source">
      <Row label="Source" title="Bindings read it as data.<name>">
        <input
          autoFocus
          aria-label="Data source name"
          placeholder="e.g. vehicle"
          disabled={disabled}
          value={name}
          aria-invalid={error !== null}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') create();
            if (e.key === 'Escape') onClose?.();
          }}
        />
      </Row>
      {error !== null && (
        <p className="problem-text" role="alert">
          {error}
        </p>
      )}
      <div className="state-actions">
        <button type="button" className="small-btn" disabled={disabled} onClick={create}>
          Create source
        </button>
        {onClose && (
          <button type="button" className="link-btn" onClick={onClose}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
