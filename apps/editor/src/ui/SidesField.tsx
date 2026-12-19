/**
 * Inspector fields for `corners` and `insets` values (02 § 2.2): one number for all corners or
 * sides, or one per corner (`[tl, tr, br, bl]`) or side (`[top, right, bottom, left]`). Used for
 * `cornerRadius`, `padding` and the image `nineSlice` (02 § 2.6.8), which is nullable (off).
 *
 * Each committed edit is one call with `final` true; scrubbing a number reports `final` false so
 * callers can coalesce it into one undo step (07 § 7.6).
 */
import { useRef, useState, type PointerEvent } from 'react';

import { isMixed, NumberField, type Mixed } from './fields';
import './sides-field.css';

export type Vec4 = [number, number, number, number];
/** A corners or insets value: one number, or four. */
export type Sides = number | Vec4;

export const CORNER_LABELS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;
export const SIDE_LABELS = ['top', 'right', 'bottom', 'left'] as const;

/** The four values of a corners/insets value; null when it is neither a number nor four. */
export function toVec4(v: unknown): Vec4 | null {
  if (typeof v === 'number' && Number.isFinite(v)) return [v, v, v, v];
  if (
    Array.isArray(v) &&
    v.length === 4 &&
    v.every((x) => typeof x === 'number' && Number.isFinite(x))
  )
    return [v[0], v[1], v[2], v[3]] as Vec4;
  return null;
}

/** Four equal values collapse to one number (the shorter form 04 § 4.4 writes). */
export function compactSides(v: Vec4): Sides {
  return v.every((x) => x === v[0]) ? v[0] : v;
}

/** A copy of `v` with entry `i` set to `n`. */
export function withSide(v: Vec4, i: number, n: number): Vec4 {
  const out: Vec4 = [...v];
  out[i] = n;
  return out;
}

export function SidesField({
  label,
  kind,
  value,
  onChange,
  disabled,
  title,
  min = 0,
}: {
  label: string;
  kind: 'corners' | 'insets';
  value: unknown | Mixed;
  onChange(v: Sides, final: boolean): void;
  disabled?: boolean | undefined;
  title?: string | undefined;
  min?: number | undefined;
}) {
  const mixed = isMixed(value);
  const vec = mixed ? null : toVec4(value);
  // Per-side editing is shown for four different values, or after the user asked for it.
  const [split, setSplit] = useState(false);
  const perSide = !mixed && vec !== null && (Array.isArray(value) || split);
  const labels = kind === 'corners' ? CORNER_LABELS : SIDE_LABELS;
  const unit = kind === 'corners' ? 'corner' : 'side';
  if (!mixed && vec === null) {
    return (
      <div className="field" title={title}>
        <span className="field-label">{label}</span>
        <span className="field-control">
          <span className="non-literal">{JSON.stringify(value)}</span>
        </span>
      </div>
    );
  }
  return (
    <div className={`sides-field${perSide ? ' split' : ''}`} title={title}>
      <div className="sides-head">
        {perSide ? (
          <span className="field-label">{label}</span>
        ) : (
          <NumberField
            label={label}
            value={mixed ? value : vec![0]}
            min={min}
            disabled={disabled}
            onChange={(n, final) => onChange(n, final)}
          />
        )}
        <button
          type="button"
          className={`icon-btn sides-toggle${perSide ? ' on' : ''}`}
          aria-pressed={perSide}
          aria-label={perSide ? `One ${label} for every ${unit}` : `${label} per ${unit}`}
          title={perSide ? `Use one value for every ${unit}` : `Set each ${unit} separately`}
          disabled={disabled || mixed}
          onClick={() => {
            if (!vec) return;
            if (perSide) {
              setSplit(false);
              // Back to one value: the first corner or side wins.
              onChange(vec[0], true);
            } else {
              setSplit(true);
            }
          }}
        >
          {kind === 'corners' ? '⌜⌟' : '⊞'}
        </button>
      </div>
      {perSide && vec && (
        <div className="sides-grid">
          {labels.map((l, i) => (
            <NumberField
              key={l}
              label={l}
              value={vec[i]!}
              min={min}
              disabled={disabled}
              onChange={(n, final) => onChange(withSide(vec, i, n), final)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** Insets for a newly enabled nine-slice: a quarter of the shorter side, at least 1 px. */
export function defaultNineSlice(size: { width: number; height: number } | null): number {
  if (!size) return 8;
  return Math.max(1, Math.floor(Math.min(size.width, size.height) / 4));
}

/** Clamps insets so opposite edges never cross (`top + bottom ≤ height`, same for width). */
export function clampNineSlice(v: Vec4, size: { width: number; height: number }): Vec4 {
  const [t, r, b, l] = v.map((x) => Math.max(0, Math.round(x))) as Vec4;
  const h = Math.max(0, size.height);
  const w = Math.max(0, size.width);
  const top = Math.min(t, h);
  const right = Math.min(r, w);
  return [top, right, Math.min(b, h - top), Math.min(l, w - right)];
}

type Edge = 0 | 1 | 2 | 3;

/**
 * The image `nineSlice` (02 § 2.6.8): off, or source-pixel insets. With the image's size known,
 * a preview of the image shows the four slice lines, which can be dragged.
 */
export function NineSliceField({
  value,
  onChange,
  disabled,
  image,
}: {
  value: unknown | Mixed;
  onChange(v: Sides | null, final: boolean): void;
  disabled?: boolean | undefined;
  /** The source image: URL and natural size in px, when known. */
  image: { url: string; width: number; height: number } | null;
}) {
  const mixed = isMixed(value);
  const vec = mixed ? null : toVec4(value);
  const on = mixed || vec !== null;
  return (
    <div className="nine-slice">
      <label
        className="field"
        title={
          on
            ? 'Nine-slice: the edges keep their size when the image is scaled'
            : 'Off: the whole image stretches'
        }
      >
        <span className="field-label">nineSlice</span>
        <span className="field-control nine-slice-toggle">
          <input
            type="checkbox"
            aria-label="nineSlice"
            disabled={disabled || mixed}
            checked={on}
            onChange={(e) => onChange(e.target.checked ? defaultNineSlice(image) : null, true)}
          />
          <span className="muted">{mixed ? '—' : on ? 'on' : 'off'}</span>
        </span>
      </label>
      {on && (
        <SidesField
          label="insets"
          kind="insets"
          value={value}
          title="Source-pixel insets: top, right, bottom, left"
          disabled={disabled}
          onChange={(v, final) => onChange(v, final)}
        />
      )}
      {vec && image && image.width > 0 && image.height > 0 && (
        <SliceEditor
          value={vec}
          image={image}
          disabled={disabled}
          onChange={(v, final) => onChange(compactSides(v), final)}
        />
      )}
    </div>
  );
}

const PREVIEW_MAX = 220;

/** The image with its four slice lines; dragging a line moves that inset (in source px). */
function SliceEditor({
  value,
  image,
  disabled,
  onChange,
}: {
  value: Vec4;
  image: { url: string; width: number; height: number };
  disabled?: boolean | undefined;
  onChange(v: Vec4, final: boolean): void;
}) {
  const scale = Math.min(PREVIEW_MAX / image.width, PREVIEW_MAX / image.height, 4);
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const drag = useRef<{ edge: Edge; start: Vec4; x: number; y: number; moved: boolean } | null>(
    null,
  );
  const [t, r, b, l] = value;
  const lines: { edge: Edge; x1: number; y1: number; x2: number; y2: number; name: string }[] = [
    { edge: 0, x1: 0, y1: t * scale, x2: w, y2: t * scale, name: 'top' },
    { edge: 1, x1: w - r * scale, y1: 0, x2: w - r * scale, y2: h, name: 'right' },
    { edge: 2, x1: 0, y1: h - b * scale, x2: w, y2: h - b * scale, name: 'bottom' },
    { edge: 3, x1: l * scale, y1: 0, x2: l * scale, y2: h, name: 'left' },
  ];
  const move = (e: PointerEvent<SVGElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) / scale;
    const dy = (e.clientY - d.y) / scale;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 0.5) return;
    d.moved = true;
    const delta = d.edge === 0 ? dy : d.edge === 1 ? -dx : d.edge === 2 ? -dy : dx;
    onChange(clampNineSlice(withSide(d.start, d.edge, d.start[d.edge] + delta), image), false);
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) onChange(value, true);
  };
  return (
    <svg
      className="slice-editor"
      width={w}
      height={h}
      role="img"
      aria-label="Nine-slice preview"
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
    >
      <image href={image.url} width={w} height={h} preserveAspectRatio="none" />
      <rect
        className="slice-center"
        x={l * scale}
        y={t * scale}
        width={Math.max(0, w - (l + r) * scale)}
        height={Math.max(0, h - (t + b) * scale)}
      />
      {lines.map((ln) => (
        <g key={ln.name}>
          <line className="slice-line" x1={ln.x1} y1={ln.y1} x2={ln.x2} y2={ln.y2} />
          <line
            className={`slice-hit ${ln.edge % 2 === 0 ? 'h' : 'v'}`}
            data-edge={ln.name}
            aria-label={`Drag the ${ln.name} slice line`}
            x1={ln.x1}
            y1={ln.y1}
            x2={ln.x2}
            y2={ln.y2}
            onPointerDown={(e) => {
              if (disabled) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              drag.current = {
                edge: ln.edge,
                start: value,
                x: e.clientX,
                y: e.clientY,
                moved: false,
              };
            }}
          />
        </g>
      ))}
    </svg>
  );
}
