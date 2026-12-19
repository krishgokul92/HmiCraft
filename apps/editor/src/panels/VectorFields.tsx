/**
 * Inspector fields for the P1 2D props that are not plain values (07 § 7.6): a rect's `shadow`
 * object (02 § 2.6.4), a path's `d` with its syntax check and its `viewBox` (02 § 2.6.7).
 */
import { parsePathData } from '@hmicraft/schema';

import { ColorField, FieldRow, NumberField, TextField, isMixed, type Mixed } from '../ui/fields';

/** The `shadow` object (02 § 2.6.4). */
export interface ShadowValue {
  color?: string;
  offsetX?: number;
  offsetY?: number;
  blur?: number;
  spread?: number;
}

/** What "Add shadow" creates: a soft drop shadow below the rect. */
export const NEW_SHADOW: Required<ShadowValue> = {
  color: '#00000040',
  offsetX: 0,
  offsetY: 4,
  blur: 12,
  spread: 0,
};

/** `shadow`: Add / Remove, then color, offsets, blur (CSS blur radius) and spread. */
export function ShadowField({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange(value: ShadowValue | null, final: boolean): void;
}) {
  if (isMixed(value)) {
    return (
      <FieldRow label="shadow">
        <span className="non-literal">—</span>
      </FieldRow>
    );
  }
  const s =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as ShadowValue)
      : null;
  if (s === null) {
    return (
      <FieldRow label="shadow">
        <button
          type="button"
          className="link"
          disabled={disabled}
          onClick={() => onChange({ ...NEW_SHADOW }, true)}
        >
          Add
        </button>
      </FieldRow>
    );
  }
  const num = (k: keyof ShadowValue): number => {
    const v = s[k];
    return typeof v === 'number' ? v : 0;
  };
  const set = (k: keyof ShadowValue, v: string | number, final: boolean) =>
    onChange({ ...s, [k]: v }, final);
  return (
    <div className="shadow-field">
      <FieldRow label="shadow">
        <button
          type="button"
          className="link"
          disabled={disabled}
          onClick={() => onChange(null, true)}
        >
          Remove
        </button>
      </FieldRow>
      <ColorField
        label="shadow color"
        value={typeof s.color === 'string' ? s.color : NEW_SHADOW.color}
        disabled={disabled}
        onChange={(c, final) => set('color', c, final)}
      />
      <NumberField
        label="offset x"
        value={num('offsetX')}
        disabled={disabled}
        onChange={(n, f) => set('offsetX', n, f)}
      />
      <NumberField
        label="offset y"
        value={num('offsetY')}
        disabled={disabled}
        onChange={(n, f) => set('offsetY', n, f)}
      />
      <NumberField
        label="blur"
        value={num('blur')}
        min={0}
        disabled={disabled}
        title="Blur radius in px, as in CSS (σ = blur / 2)"
        onChange={(n, f) => set('blur', n, f)}
      />
      <NumberField
        label="spread"
        value={num('spread')}
        disabled={disabled}
        onChange={(n, f) => set('spread', n, f)}
      />
    </div>
  );
}

/** A path's `d`, with the first syntax error shown under it (02 § 2.6.7). */
export function PathDataField({
  value,
  disabled,
  onChange,
}: {
  value: string | Mixed;
  disabled: boolean;
  onChange(value: string): void;
}) {
  const error = isMixed(value) ? null : parsePathData(value).error;
  return (
    <>
      <TextField
        label="d"
        multiline
        value={value}
        disabled={disabled}
        title="SVG path data"
        onChange={(s) => onChange(s.trim())}
      />
      {error !== null && (
        <p className="field-error" role="alert">
          Error at character {error.offset + 1}: {error.message}. The path is drawn up to it.
        </p>
      )}
    </>
  );
}

/** Formats a `viewBox` for editing: `x y w h`, empty for null (the bounds of `d`). */
export function formatViewBox(v: unknown): string {
  return Array.isArray(v) && v.length === 4 ? v.join(' ') : '';
}

/** Parses edited `viewBox` text: four numbers with a positive size, `null` when empty. */
export function parseViewBox(text: string): [number, number, number, number] | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  const n = t.split(/[\s,]+/).map(Number);
  if (
    n.length !== 4 ||
    !n.every(Number.isFinite) ||
    !((n[2] as number) > 0 && (n[3] as number) > 0)
  )
    return undefined;
  return n as [number, number, number, number];
}

/** A path's `viewBox`: `x y w h`, or empty for the bounds of `d`. */
export function ViewBoxField({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange(value: [number, number, number, number] | null): void;
}) {
  return (
    <TextField
      label="viewBox"
      value={isMixed(value) ? value : formatViewBox(value)}
      disabled={disabled}
      title="x y width height, scaled to fit the node box. Empty: the bounds of d."
      onChange={(s) => {
        const vb = parseViewBox(s);
        if (vb !== undefined) onChange(vb);
      }}
    />
  );
}
