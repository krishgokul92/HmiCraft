/**
 * Paint editor (02 § 2.6.2, 07 § 7.6 Appearance/Text): solid ↔ linear / radial / conic (P1)
 * gradients for `paint` props (fills, arc and text colors) and paint tokens (07 § 7.16).
 *
 * - The type select switches modes (`switchMode`); a solid paint is the usual color field.
 * - Gradients show a live preview (CSS, mapped onto the node box like the renderer does; drag in
 *   it to move a radial/conic center or aim a linear gradient), their geometry fields, and a
 *   stop ramp: drag a stop to move it, click the ramp to add one. Each stop has a color (literal
 *   or a color token) and a position.
 *
 * Edits report `onChange(value, final)` like every Inspector field: `final` is false while a
 * gesture runs (drag, color picker) and true when it is committed, so callers coalesce a gesture
 * into one undo entry; discrete edits (add/remove a stop, switch type) are final at once.
 */
import { useRef, useState, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';

import { evalArithmetic } from './arith';
import {
  ColorField,
  ColorPicker,
  MIXED,
  NumberField,
  isMixed,
  normalizeColor,
  type Mixed,
} from './fields';
import {
  GRADIENT_TYPES,
  PAINT_DEFAULTS,
  addStop,
  describePaint,
  dragGeometry,
  hexToCss,
  isGradient,
  isTokenRef,
  paintCss,
  paintMode,
  rampCss,
  removeStop,
  setStop,
  sortedStops,
  stopHex,
  switchMode,
  type GradientValue,
  type PaintMode,
  type PaintStop,
  type TokenResolver,
} from './paint';
import { useTyped } from './typed-text';
import './paint-editor.css';

/** A color token stops can use, with its color in the previewed theme. */
export interface PaintToken {
  name: string;
  resolved: unknown;
}

export interface PaintFieldProps {
  label: string;
  value: unknown | Mixed;
  onChange(value: unknown, final: boolean): void;
  disabled?: boolean | undefined;
  title?: string | undefined;
  /** Color tokens for stop colors (02 § 2.6.2: "Stop colors may be tokens"). */
  colorTokens?: readonly PaintToken[] | undefined;
  /** The node box the paint fills, for the preview's shape and linear angle dragging. */
  box?: { width: number; height: number } | null | undefined;
}

const MODE_LABEL: Record<PaintMode, string> = {
  solid: 'Solid',
  linear: 'Linear',
  radial: 'Radial',
  conic: 'Conic',
};

/** Preview box size: the node's aspect ratio, kept between 1:3 and 3:1. */
function previewSize(box: PaintFieldProps['box']): { width: number; height: number } {
  const ratio = box && box.width > 0 && box.height > 0 ? box.width / box.height : 1;
  const r = Math.min(3, Math.max(1 / 3, ratio));
  return r >= 1
    ? { width: 168, height: Math.round(168 / r) }
    : { width: Math.round(96 * r), height: 96 };
}

export function PaintField({
  label,
  value,
  onChange,
  disabled,
  title,
  colorTokens = [],
  box,
}: PaintFieldProps) {
  const mixed = isMixed(value);
  const mode: PaintMode | '' = mixed ? '' : paintMode(value);
  const [open, setOpen] = useState(true);
  const resolve: TokenResolver = (name) => {
    const r = colorTokens.find((t) => t.name === name)?.resolved;
    return typeof r === 'string' ? r : undefined;
  };

  const modeSelect = (
    <select
      className="paint-mode"
      aria-label={`${label} paint type`}
      disabled={disabled}
      value={mode}
      onChange={(e) => {
        const next = e.target.value as PaintMode;
        onChange(switchMode(mixed ? '#808080FF' : value, next), true);
        setOpen(true);
      }}
    >
      {mode === '' && <option value="">—</option>}
      {(['solid', ...GRADIENT_TYPES] as const).map((m) => (
        <option key={m} value={m}>
          {MODE_LABEL[m]}
        </option>
      ))}
    </select>
  );

  if (!isGradient(value)) {
    // Solid (or mixed): the usual color field, plus the type select.
    const text = mixed ? MIXED : typeof value === 'string' ? value : '';
    return (
      <div className="paint-field" title={title}>
        <div className="paint-head">
          {isTokenRef(value) ? (
            <span className="field">
              <span className="field-label">{label}</span>
              <span className="field-control non-literal">◆ {value.$token}</span>
            </span>
          ) : (
            <ColorField label={label} value={text} disabled={disabled} onChange={onChange} />
          )}
          {modeSelect}
        </div>
      </div>
    );
  }

  const g = value;
  return (
    <div className="paint-field" title={title}>
      <div className="paint-head">
        <span className="field">
          <span className="field-label">{label}</span>
          <span className="field-control">
            <button
              type="button"
              className="paint-swatch checker"
              aria-label={`${label} gradient`}
              aria-expanded={open}
              title={open ? 'Hide the gradient editor' : 'Edit the gradient'}
              onClick={() => setOpen(!open)}
            >
              <span style={{ background: paintCss(g, resolve) }} />
            </button>
            <span className="muted paint-summary">{describePaint(g)}</span>
          </span>
        </span>
        {modeSelect}
      </div>
      {open && (
        <GradientEditor
          label={label}
          gradient={g}
          disabled={disabled}
          box={box}
          colorTokens={colorTokens}
          resolve={resolve}
          onChange={onChange}
        />
      )}
    </div>
  );
}

function GradientEditor({
  label,
  gradient: g,
  disabled,
  box,
  colorTokens,
  resolve,
  onChange,
}: {
  label: string;
  gradient: GradientValue;
  disabled: boolean | undefined;
  box: PaintFieldProps['box'];
  colorTokens: readonly PaintToken[];
  resolve: TokenResolver;
  onChange(value: unknown, final: boolean): void;
}) {
  const [selected, setSelected] = useState(0);
  const sel = Math.min(selected, g.stops.length - 1);
  const size = previewSize(box);
  const drag = useRef<{ kind: 'preview' | 'stop'; index: number; moved: boolean } | null>(null);
  /** The latest value of a running gesture, committed on release. */
  const last = useRef<GradientValue>(g);
  const ramp = useRef<HTMLDivElement>(null);

  const emit = (next: GradientValue, final: boolean) => {
    last.current = next;
    onChange(next, final);
  };
  /** The selected stop has the focus: Delete and the arrow keys are for it, not for the layer. */
  const focusSelected = () =>
    ramp.current?.querySelector<HTMLElement>('.paint-stop.selected')?.focus();
  /** Adds or removes a stop, and selects one. */
  const setStops = ({ gradient, index }: { gradient: GradientValue; index: number }) => {
    flushSync(() => {
      setSelected(index);
      emit(gradient, true);
    });
    focusSelected();
  };
  const remove = (i: number) =>
    setStops({ gradient: removeStop(g, i), index: Math.min(i, g.stops.length - 2) });
  const at = (e: PointerEvent<HTMLElement>, el: HTMLElement): [number, number] => {
    const r = el.getBoundingClientRect();
    return [
      r.width > 0 ? (e.clientX - r.left) / r.width : 0.5,
      r.height > 0 ? (e.clientY - r.top) / r.height : 0.5,
    ];
  };
  const endGesture = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.moved) onChange(last.current, true);
  };

  const center = Array.isArray(g.center) ? g.center : PAINT_DEFAULTS.center;

  return (
    <div className="paint-editor" role="group" aria-label={`${label} gradient editor`}>
      <div
        className="paint-preview checker"
        style={{ width: size.width, height: size.height }}
        title={
          g.type === 'linear'
            ? 'Drag to aim the gradient'
            : 'Drag to move the center (relative to the node box)'
        }
        onPointerDown={(e) => {
          if (disabled) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          drag.current = { kind: 'preview', index: -1, moved: true };
          const [x, y] = at(e, e.currentTarget);
          emit(dragGeometry(g, x, y, size), false);
        }}
        onPointerMove={(e) => {
          if (drag.current?.kind !== 'preview') return;
          const [x, y] = at(e, e.currentTarget);
          emit(dragGeometry(last.current, x, y, size), false);
        }}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
      >
        <div
          className="paint-preview-fill"
          aria-label={`${label} preview`}
          role="img"
          style={{ background: paintCss(g, resolve) }}
        />
        {g.type !== 'linear' && (
          <span
            className="paint-center"
            style={{ left: `${center[0] * 100}%`, top: `${center[1] * 100}%` }}
          />
        )}
      </div>
      <div className="paint-geometry">
        {g.type === 'linear' && (
          <NumberField
            label="angle"
            value={g.angle ?? PAINT_DEFAULTS.angle}
            disabled={disabled}
            suffix="°"
            onChange={(n, final) => emit({ ...g, angle: n }, final)}
          />
        )}
        {g.type !== 'linear' && (
          <div className="grid2">
            <NumberField
              label="center x"
              value={center[0]}
              disabled={disabled}
              step={0.01}
              onChange={(n, final) => emit({ ...g, center: [n, center[1]] }, final)}
            />
            <NumberField
              label="center y"
              value={center[1]}
              disabled={disabled}
              step={0.01}
              onChange={(n, final) => emit({ ...g, center: [center[0], n] }, final)}
            />
          </div>
        )}
        {g.type === 'radial' && (
          <NumberField
            label="radius"
            value={g.radius ?? PAINT_DEFAULTS.radius}
            disabled={disabled}
            min={0}
            step={0.01}
            onChange={(n, final) => emit({ ...g, radius: n }, final)}
          />
        )}
        {g.type === 'conic' && (
          <NumberField
            label="start angle"
            value={g.startAngle ?? PAINT_DEFAULTS.startAngle}
            disabled={disabled}
            suffix="°"
            onChange={(n, final) => emit({ ...g, startAngle: n }, final)}
          />
        )}
      </div>
      <div
        ref={ramp}
        className="paint-ramp checker"
        title="Click to add a stop; drag a stop to move it"
        onPointerDown={(e) => {
          if (disabled || e.target !== e.currentTarget) return;
          const [x] = at(e, e.currentTarget);
          const { gradient, index } = addStop(g, x, resolve);
          setSelected(index);
          emit(gradient, true);
        }}
        // After the press, with which the browser moves the focus.
        onClick={(e) => e.target === e.currentTarget && focusSelected()}
      >
        <span className="paint-ramp-fill" style={{ background: rampCss(g.stops, resolve) }} />
        {g.stops.map((s, i) => (
          <button
            key={i}
            type="button"
            className={`paint-stop${i === sel ? ' selected' : ''}`}
            aria-label={`Stop ${i + 1} at ${Math.round(s.at * 100)}%`}
            aria-pressed={i === sel}
            disabled={disabled}
            style={{
              left: `${Math.min(1, Math.max(0, s.at)) * 100}%`,
              background: hexToCss(stopHex(s.color, resolve) ?? '#808080FF'),
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              setSelected(i);
              if (!ramp.current) return;
              e.currentTarget.setPointerCapture?.(e.pointerId);
              drag.current = { kind: 'stop', index: i, moved: false };
              last.current = g;
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d?.kind !== 'stop' || !ramp.current) return;
              const [x] = at(e, ramp.current);
              d.moved = true;
              emit(setStop(last.current, d.index, { at: x }), false);
            }}
            onPointerUp={endGesture}
            onPointerCancel={endGesture}
            onKeyDown={(e) => {
              // ←/→ nudge the stop by 1% (Shift: 10%), Delete removes it. Not the layer either way.
              const nudge = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
              if (nudge === 0 && e.key !== 'Delete' && e.key !== 'Backspace') return;
              e.preventDefault();
              if (nudge !== 0)
                emit(setStop(g, i, { at: s.at + nudge * (e.shiftKey ? 0.1 : 0.01) }), true);
              else if (g.stops.length > 2) remove(i);
            }}
          />
        ))}
      </div>
      <ul className="paint-stops" aria-label={`${label} stops`}>
        {sortedStops(g.stops).map(({ stop, index }) => (
          <StopRow
            key={index}
            n={index + 1}
            stop={stop}
            selected={index === sel}
            canRemove={g.stops.length > 2}
            disabled={disabled}
            colorTokens={colorTokens}
            resolve={resolve}
            onSelect={() => setSelected(index)}
            onChange={(patch, final) => emit(setStop(g, index, patch), final)}
            onRemove={() => remove(index)}
          />
        ))}
      </ul>
      <button
        type="button"
        className="link-btn"
        disabled={disabled}
        onClick={() => setStops(addStop(g, undefined, resolve))}
      >
        + Stop
      </button>
    </div>
  );
}

/** One stop: color (literal or token), position in percent, remove. */
function StopRow({
  n,
  stop,
  selected,
  canRemove,
  disabled,
  colorTokens,
  resolve,
  onSelect,
  onChange,
  onRemove,
}: {
  n: number;
  stop: PaintStop;
  selected: boolean;
  canRemove: boolean;
  disabled: boolean | undefined;
  colorTokens: readonly PaintToken[];
  resolve: TokenResolver;
  onSelect(): void;
  onChange(patch: Partial<PaintStop>, final: boolean): void;
  onRemove(): void;
}) {
  const token = isTokenRef(stop.color) ? stop.color.$token : null;
  const [picking, setPicking] = useState(false);
  const hex = stopHex(stop.color, resolve);
  const typedHex = useTyped(hex ?? '', (text) => {
    const c = normalizeColor(text);
    if (c && c !== hex) onChange({ color: c }, true);
  });
  const pct = String(Math.round(stop.at * 1000) / 10);
  const typedPct = useTyped(pct, (text) => {
    const v = evalArithmetic(text);
    if (v !== null && String(v) !== pct) onChange({ at: v / 100 }, true);
  });
  const name = `Stop ${n}`;

  return (
    <li
      className={`paint-stop-row${selected ? ' selected' : ''}`}
      role="group"
      aria-label={name}
      onFocus={onSelect}
    >
      {token !== null || picking ? (
        <select
          aria-label={`${name} token`}
          disabled={disabled}
          value={token ?? ''}
          onChange={(e) => {
            setPicking(false);
            const v = e.target.value;
            if (v === '\u0000literal') onChange({ color: hex ?? '#808080FF' }, true);
            else if (v !== '') onChange({ color: { $token: v } }, true);
          }}
          onBlur={() => setPicking(false)}
        >
          {token === null && <option value="">choose a token…</option>}
          {token !== null && !colorTokens.some((t) => t.name === token) && (
            <option value={token}>{token} (missing)</option>
          )}
          {colorTokens.map((t) => (
            <option key={t.name} value={t.name}>
              ◆ {t.name}
            </option>
          ))}
          <option value={'\u0000literal'}>• Literal color</option>
        </select>
      ) : (
        <>
          <ColorPicker
            label={`${name} color`}
            hex={hex ?? '#808080FF'}
            disabled={disabled}
            onChange={(color, final) => onChange({ color }, final)}
          />
          <input className="hex" aria-label={`${name} hex`} disabled={disabled} {...typedHex} />
          <button
            type="button"
            className="icon-btn"
            title="Use a color token"
            aria-label={`${name}: use a token`}
            disabled={disabled || colorTokens.length === 0}
            onClick={() => setPicking(true)}
          >
            ◆
          </button>
        </>
      )}
      <input
        className="num paint-pos"
        aria-label={`${name} position`}
        disabled={disabled}
        {...typedPct}
      />
      <span className="muted">%</span>
      <button
        type="button"
        className="icon-btn"
        title={canRemove ? 'Remove stop' : 'A gradient needs at least two stops'}
        aria-label={`Remove ${name.toLowerCase()}`}
        disabled={disabled || !canRemove}
        onClick={onRemove}
      >
        ✕
      </button>
    </li>
  );
}
