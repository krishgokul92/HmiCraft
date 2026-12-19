/**
 * Inspector field controls (07 § 7.6). Each field shows a value, reports edits through
 * `onChange(value, final)`: `final` is false while scrubbing and true when an edit is committed,
 * so callers can coalesce a gesture into one undo entry and break it on commit.
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';

import { evalArithmetic } from './arith';

export type Mixed = { mixed: true };
export const MIXED: Mixed = { mixed: true };
export const isMixed = (v: unknown): v is Mixed =>
  typeof v === 'object' && v !== null && 'mixed' in v;

export interface FieldProps<T> {
  label: string;
  value: T | Mixed;
  onChange(value: T, final: boolean): void;
  disabled?: boolean | undefined;
  title?: string | undefined;
}

export function FieldRow({
  label,
  children,
  title,
}: {
  label: string;
  children: ReactNode;
  title?: string | undefined;
}) {
  return (
    <label className="field" title={title}>
      <span className="field-label">{label}</span>
      <span className="field-control">{children}</span>
    </label>
  );
}

function formatNumber(n: number, digits: number): string {
  const f = 10 ** digits;
  return String(Math.round(n * f) / f);
}

/**
 * Number field: type a value or an arithmetic expression (`120/2`), or drag the label
 * horizontally to scrub (Shift ×10, Alt ×0.1).
 */
export function NumberField({
  label,
  value,
  onChange,
  disabled,
  title,
  step = 1,
  min,
  max,
  digits = 2,
  suffix,
}: FieldProps<number> & {
  step?: number | undefined;
  min?: number | undefined;
  max?: number | undefined;
  digits?: number | undefined;
  suffix?: string | undefined;
}) {
  const shown = isMixed(value) ? '' : formatNumber(value, digits);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  const scrub = useRef<{ x: number; start: number; moved: boolean } | null>(null);
  const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));

  if (!editing && text !== shown) setText(shown);

  const commit = () => {
    setEditing(false);
    const n = evalArithmetic(text);
    if (n === null) setText(shown);
    else onChange(clamp(n), true);
  };

  const onPointerDown = (e: PointerEvent<HTMLSpanElement>) => {
    if (disabled || isMixed(value)) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    scrub.current = { x: e.clientX, start: value, moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLSpanElement>) => {
    const s = scrub.current;
    if (!s) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) < 2 && !s.moved) return;
    s.moved = true;
    const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    onChange(clamp(s.start + Math.round(dx) * step * mult), false);
  };
  const onPointerUp = () => {
    const s = scrub.current;
    scrub.current = null;
    if (s?.moved && !isMixed(value)) onChange(value, true);
  };

  return (
    <div className="field" title={title}>
      <span
        className="field-label scrub"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {label}
      </span>
      <span className="field-control">
        <input
          aria-label={label}
          className="num"
          disabled={disabled}
          placeholder={isMixed(value) ? '—' : undefined}
          value={text}
          onFocus={() => setEditing(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              setText(shown);
              setEditing(false);
              e.currentTarget.blur();
            }
          }}
        />
        {suffix && <span className="suffix">{suffix}</span>}
      </span>
    </div>
  );
}

/** Parses `#RGB`, `#RRGGBB` or `#RRGGBBAA` into canonical `#RRGGBBAA`, or null. */
export function normalizeColor(input: string): string | null {
  const s = input.trim().replace(/^#?/, '#').toUpperCase();
  if (/^#[0-9A-F]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}FF`;
  if (/^#[0-9A-F]{6}$/.test(s)) return `${s}FF`;
  if (/^#[0-9A-F]{8}$/.test(s)) return s;
  return null;
}

/** Color field for `#RRGGBBAA` values: swatch picker, hex text and alpha percentage. */
export function ColorField({ label, value, onChange, disabled, title }: FieldProps<string>) {
  const hex = isMixed(value) ? null : normalizeColor(value);
  const [text, setText] = useState(hex ?? '');
  const [editing, setEditing] = useState(false);
  if (!editing && text !== (hex ?? '')) setText(hex ?? '');
  const rgb = hex ? hex.slice(0, 7) : '#000000';
  const alpha = hex ? parseInt(hex.slice(7, 9), 16) : 255;

  return (
    <div className="field" title={title}>
      <span className="field-label">{label}</span>
      <span className="field-control color">
        <input
          type="color"
          aria-label={`${label} color`}
          disabled={disabled}
          value={rgb}
          onChange={(e) =>
            onChange(
              `${e.target.value.toUpperCase()}${alpha.toString(16).padStart(2, '0').toUpperCase()}`,
              false,
            )
          }
          onBlur={() => hex && onChange(hex, true)}
        />
        <input
          aria-label={label}
          className="hex"
          disabled={disabled}
          placeholder={isMixed(value) ? '—' : undefined}
          value={text}
          onFocus={() => setEditing(true)}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            setEditing(false);
            const n = normalizeColor(text);
            if (n) onChange(n, true);
            else setText(hex ?? '');
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </span>
    </div>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  onChange,
  options,
  disabled,
  title,
}: FieldProps<T> & { options: readonly T[] }) {
  return (
    <FieldRow label={label} title={title}>
      <select
        aria-label={label}
        disabled={disabled}
        value={isMixed(value) ? '' : value}
        onChange={(e) => onChange(e.target.value as T, true)}
      >
        {isMixed(value) && <option value="">—</option>}
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </FieldRow>
  );
}

export function CheckboxField({ label, value, onChange, disabled, title }: FieldProps<boolean>) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = isMixed(value);
  }, [value]);
  return (
    <FieldRow label={label} title={title}>
      <input
        ref={ref}
        type="checkbox"
        aria-label={label}
        disabled={disabled}
        checked={!isMixed(value) && value}
        onChange={(e) => onChange(e.target.checked, true)}
      />
    </FieldRow>
  );
}

export function TextField({
  label,
  value,
  onChange,
  disabled,
  title,
  multiline,
}: FieldProps<string> & { multiline?: boolean | undefined }) {
  const shown = isMixed(value) ? '' : value;
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  if (!editing && text !== shown) setText(shown);
  const common = {
    'aria-label': label,
    disabled,
    placeholder: isMixed(value) ? '—' : undefined,
    value: text,
    onFocus: () => setEditing(true),
    onBlur: () => {
      setEditing(false);
      if (text !== shown) onChange(text, true);
    },
  };
  return (
    <FieldRow label={label} title={title}>
      {multiline ? (
        <textarea {...common} rows={3} onChange={(e) => setText(e.target.value)} />
      ) : (
        <input
          {...common}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      )}
    </FieldRow>
  );
}

/**
 * Size field: a number, `hug` or `fill` (02 § 2.2 size type).
 */
export function SizeField({
  label,
  value,
  onChange,
  disabled,
  measured,
}: FieldProps<number | 'hug' | 'fill'> & { measured?: number | undefined }) {
  const mode = isMixed(value) ? '' : typeof value === 'number' ? 'fixed' : value;
  return (
    <div className="field size-field">
      {mode === 'fixed' || mode === '' ? (
        <NumberField
          label={label}
          value={isMixed(value) || typeof value !== 'number' ? MIXED : value}
          onChange={(n, final) => onChange(n, final)}
          min={0}
          disabled={disabled}
        />
      ) : (
        <div className="field">
          <span className="field-label">{label}</span>
          <span className="field-control muted">
            {measured === undefined ? mode : `${mode} (${Math.round(measured)})`}
          </span>
        </div>
      )}
      <select
        aria-label={`${label} mode`}
        className="size-mode"
        disabled={disabled}
        value={mode}
        onChange={(e) => {
          const m = e.target.value;
          onChange(m === 'fixed' ? Math.round(measured ?? 100) : (m as 'hug' | 'fill'), true);
        }}
      >
        {mode === '' && <option value="">—</option>}
        <option value="fixed">Fixed</option>
        <option value="hug">Hug</option>
        <option value="fill">Fill</option>
      </select>
    </div>
  );
}

const H_MODES = ['left', 'right', 'leftRight', 'center', 'scale'] as const;
const V_MODES = ['top', 'bottom', 'topBottom', 'center', 'scale'] as const;
export type ConstraintH = (typeof H_MODES)[number];
export type ConstraintV = (typeof V_MODES)[number];

/** Constraint widget (07 § 7.6 "Size & position"): a box diagram plus two selects. */
export function ConstraintField({
  h,
  v,
  onChange,
  disabled,
}: {
  h: ConstraintH | Mixed;
  v: ConstraintV | Mixed;
  onChange(next: { constraintH?: ConstraintH; constraintV?: ConstraintV }): void;
  disabled?: boolean | undefined;
}) {
  const on = (cond: boolean) => (cond ? 'on' : '');
  const hv = isMixed(h) ? null : h;
  const vv = isMixed(v) ? null : v;
  return (
    <div className="constraints">
      <svg viewBox="0 0 60 60" width="60" height="60" aria-hidden="true">
        <rect x="1" y="1" width="58" height="58" className="outer" />
        <rect x="20" y="20" width="20" height="20" className="inner" />
        <line x1="4" y1="30" x2="18" y2="30" className={on(hv === 'left' || hv === 'leftRight')} />
        <line
          x1="42"
          y1="30"
          x2="56"
          y2="30"
          className={on(hv === 'right' || hv === 'leftRight')}
        />
        <line x1="30" y1="4" x2="30" y2="18" className={on(vv === 'top' || vv === 'topBottom')} />
        <line
          x1="30"
          y1="42"
          x2="30"
          y2="56"
          className={on(vv === 'bottom' || vv === 'topBottom')}
        />
        <line x1="25" y1="30" x2="35" y2="30" className={on(hv === 'center')} />
        <line x1="30" y1="25" x2="30" y2="35" className={on(vv === 'center')} />
      </svg>
      <div className="constraint-selects">
        <SelectField
          label="Horizontal"
          value={h}
          options={H_MODES}
          disabled={disabled}
          onChange={(x) => onChange({ constraintH: x })}
        />
        <SelectField
          label="Vertical"
          value={v}
          options={V_MODES}
          disabled={disabled}
          onChange={(x) => onChange({ constraintV: x })}
        />
      </div>
    </div>
  );
}
