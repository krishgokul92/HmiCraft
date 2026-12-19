/**
 * Easing editor (07 § 7.8): the named presets as small curve buttons and a cubic-bezier curve
 * editor whose two control points can be dragged (y may leave [0, 1] for overshoot) or typed.
 * "Spring" (P1) swaps the control points for stiffness, damping and mass, and shows how long the
 * spring takes to settle. Curves are drawn with runtime-core's `easingOf`, so the picture is what
 * plays (a spring over its own settle time).
 * `EasingPopover` shows the editor in a floating popover anchored to a button.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';

import {
  BEZIER_Y_MAX,
  BEZIER_Y_MIN,
  EASING_DIRECTIONS,
  EASING_FAMILIES,
  NEUTRAL_BEZIER,
  SPRING_PRESET,
  bezierOf,
  clampBezier,
  curvePath,
  curveRange,
  curveSamples,
  easingLabel,
  isBezierEasing,
  isSpringEasing,
  presetName,
  sameEasing,
  springOf,
  springSettleMs,
  type Bezier,
  type Easing,
} from './easing-presets';

/** The spring fields and the values each accepts (03 § 3.5; common.schema.json `SpringEasing`). */
const SPRING_FIELDS = [
  { key: 'stiffness', label: 'Stiffness', ok: (n: number) => n > 0 },
  { key: 'damping', label: 'Damping', ok: (n: number) => n >= 0 },
  { key: 'mass', label: 'Mass', ok: (n: number) => n > 0 },
] as const;

// Curve editor geometry (SVG user units): x ∈ [0, 1] → [PX0, PX0 + PW]; y ∈ [Y_MIN, Y_MAX] → [PY0 + PH, PY0].
const VB_W = 220;
const VB_H = 220;
const PX0 = 30;
const PW = 160;
const PY0 = 10;
const PH = 200;
const Y_SPAN = BEZIER_Y_MAX - BEZIER_Y_MIN;

const toSvg = (x: number, y: number): [number, number] => [
  PX0 + x * PW,
  PY0 + ((BEZIER_Y_MAX - y) / Y_SPAN) * PH,
];
const fromSvg = (sx: number, sy: number): [number, number] => [
  (sx - PX0) / PW,
  BEZIER_Y_MAX - ((sy - PY0) / PH) * Y_SPAN,
];

/** Path of curve samples in the editor's coordinates. */
function editorPath(samples: readonly (readonly [number, number])[]): string {
  return samples
    .map(([p, y], i) => {
      const [sx, sy] = toSvg(p, y);
      return `${i === 0 ? 'M' : 'L'}${Math.round(sx * 100) / 100} ${Math.round(sy * 100) / 100}`;
    })
    .join(' ');
}

/** A small picture of an easing curve. */
export function EasingThumb({ easing, size = 22 }: { easing: Easing; size?: number }) {
  const samples = curveSamples(easing, 'linear', 32);
  if (!samples) return null;
  const { min, max } = curveRange(samples);
  return (
    <svg
      className="easing-thumb"
      viewBox={`0 0 ${size} ${size}`}
      width={size}
      height={size}
      aria-hidden="true"
    >
      <path d={curvePath(samples, size, size, min, max, 2)} />
    </svg>
  );
}

/** Text input for one Bézier coordinate: commits on Enter or blur. */
function CoordInput({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: number;
  disabled: boolean;
  onCommit(n: number): void;
}) {
  const shown = String(value);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  if (!editing && text !== shown) setText(shown);
  const commit = () => {
    setEditing(false);
    const n = Number(text);
    if (text.trim() !== '' && Number.isFinite(n)) onCommit(n);
    else setText(shown);
  };
  return (
    <label className="easing-coord">
      <span>{label}</span>
      <input
        aria-label={label}
        disabled={disabled}
        inputMode="decimal"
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
    </label>
  );
}

export interface EasingEditorProps {
  /** The current easing; null = none set (the default applies). */
  value: Easing | null;
  /** The keys being edited have different easings. */
  mixed?: boolean | undefined;
  /** Name of the "none set" choice, e.g. `Default (linear)`. */
  defaultLabel?: string | undefined;
  /** The curve the default stands for, to draw it. */
  defaultEasing?: Easing | undefined;
  disabled?: boolean | undefined;
  onApply(easing: Easing | null): void;
  onCancel(): void;
}

/** Presets plus the cubic-bezier editor, with Apply and Cancel. */
export function EasingEditor({
  value,
  mixed = false,
  defaultLabel = 'Default',
  defaultEasing = 'linear',
  disabled = false,
  onApply,
  onCancel,
}: EasingEditorProps) {
  const [draft, setDraft] = useState<Easing | null>(value);
  const [touched, setTouched] = useState(!mixed);
  const dragging = useRef<0 | 1 | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const choose = (e: Easing | null) => {
    setDraft(e);
    setTouched(true);
  };
  const ownBezier = isBezierEasing(draft);
  const spring = isSpringEasing(draft) ? springOf(draft) : null;
  const handles: Bezier = bezierOf(draft ?? defaultEasing) ?? NEUTRAL_BEZIER;
  const setBezier = (b: readonly number[]) => choose({ cubicBezier: clampBezier(b) });

  const samples = touched ? curveSamples(draft, defaultEasing, 96) : null;
  const [p1x, p1y] = toSvg(handles[0], handles[1]);
  const [p2x, p2y] = toSvg(handles[2], handles[3]);
  const [o0x, o0y] = toSvg(0, 0);
  const [o1x, o1y] = toSvg(1, 1);

  const svgPoint = (clientX: number, clientY: number): [number, number] => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r) return [clientX, clientY];
    const sx = r.width > 0 ? VB_W / r.width : 1;
    const sy = r.height > 0 ? VB_H / r.height : 1;
    return fromSvg((clientX - r.left) * sx, (clientY - r.top) * sy);
  };
  const onHandleDown = (i: 0 | 1) => (e: ReactPointerEvent<SVGCircleElement>) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    const svg = svgRef.current;
    if (svg && typeof svg.setPointerCapture === 'function') svg.setPointerCapture(e.pointerId);
    dragging.current = i;
  };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const i = dragging.current;
    if (i === null) return;
    const [x, y] = svgPoint(e.clientX, e.clientY);
    const b: number[] = [...handles];
    b[i * 2] = x;
    b[i * 2 + 1] = y;
    setBezier(b);
  };
  const onUp = () => {
    dragging.current = null;
  };
  const onHandleKey = (i: 0 | 1) => (e: KeyboardEvent<SVGCircleElement>) => {
    const step = e.shiftKey ? 0.1 : 0.01;
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const delta = d[e.key];
    if (!delta || disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const b: number[] = [...handles];
    b[i * 2] = (b[i * 2] ?? 0) + delta[0];
    b[i * 2 + 1] = (b[i * 2 + 1] ?? 0) + delta[1];
    setBezier(b);
  };

  const presetButton = (name: string, text?: string) => (
    <button
      key={name}
      type="button"
      className="easing-preset"
      aria-label={name}
      title={name}
      aria-pressed={touched && sameEasing(draft, name)}
      disabled={disabled}
      onClick={() => choose(name)}
    >
      {text ?? <EasingThumb easing={name} />}
    </button>
  );

  return (
    <div className="easing-editor">
      <div className="easing-presets" role="group" aria-label="Easing presets">
        <div className="easing-row">
          {presetButton('linear')}
          {presetButton('stepStart')}
          {presetButton('stepEnd')}
          <button
            type="button"
            className="easing-preset easing-default"
            aria-pressed={touched && spring !== null}
            title="Spring (P1): a damped oscillator; transitions last until it settles"
            disabled={disabled}
            onClick={() => {
              if (spring === null) choose(structuredClone(SPRING_PRESET) as Easing);
            }}
          >
            Spring
          </button>
          <button
            type="button"
            className="easing-preset easing-default"
            aria-pressed={touched && draft === null}
            title={`${defaultLabel}: remove the easing`}
            disabled={disabled}
            onClick={() => choose(null)}
          >
            {defaultLabel}
          </button>
        </div>
        <div className="easing-row easing-head" aria-hidden="true">
          <span />
          {EASING_DIRECTIONS.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>
        {EASING_FAMILIES.map((f) => (
          <div key={f} className="easing-row">
            <span className="easing-family">{f}</span>
            {EASING_DIRECTIONS.map((d) => presetButton(presetName(d, f)))}
          </div>
        ))}
      </div>
      <div className="easing-curve">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${VB_W} ${VB_H}`}
          className="easing-svg"
          role="group"
          aria-label="Cubic-bezier curve"
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <rect
            className="easing-unit"
            x={PX0}
            y={toSvg(0, 1)[1]}
            width={PW}
            height={toSvg(0, 0)[1] - toSvg(0, 1)[1]}
          />
          {samples && <path className="easing-path" d={editorPath(samples)} />}
          <g className={ownBezier ? 'easing-handles' : 'easing-handles inactive'}>
            <line x1={o0x} y1={o0y} x2={p1x} y2={p1y} />
            <line x1={o1x} y1={o1y} x2={p2x} y2={p2y} />
            {([0, 1] as const).map((i) => (
              <circle
                key={i}
                className="easing-handle"
                cx={i === 0 ? p1x : p2x}
                cy={i === 0 ? p1y : p2y}
                r={6}
                tabIndex={disabled ? -1 : 0}
                role="button"
                aria-label={`Control point ${i + 1} (${handles[i * 2]}, ${handles[i * 2 + 1]})`}
                onPointerDown={onHandleDown(i)}
                onKeyDown={onHandleKey(i)}
              />
            ))}
          </g>
        </svg>
        <div className="easing-coords">
          {spring !== null
            ? SPRING_FIELDS.map((f) => (
                <CoordInput
                  key={f.key}
                  label={f.label}
                  value={spring[f.key]}
                  disabled={disabled}
                  onCommit={(n) => {
                    if (f.ok(n)) choose({ spring: { ...spring, [f.key]: n } });
                  }}
                />
              ))
            : (['x1', 'y1', 'x2', 'y2'] as const).map((label, i) => (
                <CoordInput
                  key={label}
                  label={label}
                  value={handles[i] ?? 0}
                  disabled={disabled}
                  onCommit={(n) => {
                    const b: number[] = [...handles];
                    b[i] = n;
                    setBezier(b);
                  }}
                />
              ))}
        </div>
      </div>
      <div className="easing-footer">
        <span
          className="easing-current"
          aria-live="polite"
          title={
            spring !== null
              ? 'Transitions last until the spring settles; a key segment keeps its length and the spring is scaled to fit it'
              : undefined
          }
        >
          {!touched
            ? 'Mixed'
            : spring !== null
              ? `${easingLabel(draft)} · settles in ${springSettleMs(draft) ?? 0} ms`
              : easingLabel(draft, defaultLabel)}
        </span>
        <span className="spacer" />
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          disabled={disabled || !touched}
          onClick={() => onApply(draft === null ? null : structuredClone(draft))}
        >
          Apply
        </button>
      </div>
    </div>
  );
}

/** Where a popover should open: the anchor's client rectangle. */
export interface AnchorRect {
  left: number;
  top: number;
  bottom: number;
}

const POPOVER_W = 470;
const POPOVER_H = 340;

/**
 * The editor in a floating dialog next to `anchor`, rendered into `document.body` so the
 * docked panel does not clip it. Esc or a press outside cancels.
 */
export function EasingPopover({
  anchor,
  anchorEl,
  title,
  ...editor
}: EasingEditorProps & {
  anchor: AnchorRect;
  /** The opening button: pressing it again is not an outside press. */
  anchorEl?: Element | null | undefined;
  title: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { onCancel } = editor;
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || ref.current?.contains(t) || anchorEl?.contains(t)) return;
      onCancel();
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [onCancel, anchorEl]);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-pressed="true"], button')?.focus();
  }, []);
  // Place it by its rendered height (it grows with a long default label), so Apply stays on
  // screen: below the anchor if it fits, else above, else as low as the window allows.
  const [height, setHeight] = useState(POPOVER_H);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const h = el.getBoundingClientRect().height;
      if (h > 0) setHeight((old) => (Math.abs(old - h) > 1 ? h : old));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const vw = window.innerWidth || POPOVER_W;
  const vh = window.innerHeight || POPOVER_H;
  const left = Math.max(4, Math.min(anchor.left, vw - POPOVER_W - 4));
  const below = anchor.bottom + 4 + height <= vh;
  const above = anchor.top - 4 - height >= 4;
  const style = below
    ? { left, top: anchor.bottom + 4 }
    : above
      ? { left, top: anchor.top - 4 - height }
      : { left, top: Math.max(4, vh - height - 4) };

  return createPortal(
    <div
      ref={ref}
      className="easing-popover"
      role="dialog"
      aria-label={title}
      style={style}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className="easing-title">{title}</div>
      <EasingEditor {...editor} />
    </div>,
    document.body,
  );
}
