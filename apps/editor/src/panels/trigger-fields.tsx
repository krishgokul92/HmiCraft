/**
 * Form fields for behavior authoring (07 § 7.5, § 7.7): transitions (kind, duration, easing with
 * the easing editor, delay), value-kind fields for action arguments (literal, token, translated,
 * binding), params and event-arg forms, overlay position and backdrop, `playAnimation.from`, and
 * the target picker that reaches into instances and viewports (03 § 3.3, 05 § 5.17).
 * Each committed edit calls `onChange` once, so it is one undo step.
 */
import { useState, type ReactNode } from 'react';

import { EasingPopover, EasingThumb, type AnchorRect } from '../ui/EasingEditor';
import { easingLabel, isSpringEasing, springSettleMs, type Easing } from '../ui/easing-presets';
import { ExprInput, type ExprServices } from '../ui/ExprInput';
import { ValueKindBadge, kindOf, type ValueKindSources } from '../ui/value-kind';
import type { ParamDeclInfo, TargetFilter, TargetOption } from './trigger-targets';
import { acceptsTarget } from './trigger-targets';
import './behavior.css';
import './timeline.css';

// ---- small inputs -----------------------------------------------------------------------------

/**
 * A number input that commits on Enter or blur (one undo step per committed edit). Empty
 * commits `undefined`; values below `min` are refused.
 */
export function NumInput({
  label,
  value,
  placeholder,
  min = 0,
  step = 10,
  disabled,
  className,
  onCommit,
}: {
  label: string;
  value: number | undefined;
  placeholder?: string | undefined;
  min?: number | undefined;
  step?: number | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
  onCommit(n: number | undefined): void;
}) {
  const shown = value === undefined ? '' : String(value);
  const [text, setText] = useState<string | null>(null);
  const commit = () => {
    const t = (text ?? shown).trim();
    setText(null);
    if (t === shown) return;
    if (t === '') {
      onCommit(undefined);
      return;
    }
    const n = Number(t);
    if (!Number.isFinite(n) || (min !== undefined && n < min)) return;
    onCommit(n);
  };
  return (
    <input
      type="number"
      className={className ?? 'ms-input'}
      aria-label={label}
      title={label}
      min={min}
      step={step}
      placeholder={placeholder}
      disabled={disabled}
      value={text ?? shown}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') setText(null);
      }}
    />
  );
}

/** A button showing an easing; it opens the easing editor (presets, curve, spring). */
export function EasingButton({
  label,
  value,
  defaultLabel,
  defaultEasing,
  disabled,
  onApply,
}: {
  /** Accessible name and popover title, e.g. `Easing of view`. */
  label: string;
  value: Easing | null;
  defaultLabel: string;
  defaultEasing: Easing;
  disabled?: boolean | undefined;
  onApply(e: Easing | null): void;
}) {
  const [open, setOpen] = useState<{ rect: AnchorRect; el: HTMLElement } | null>(null);
  return (
    <>
      <button
        type="button"
        className="easing-btn"
        aria-label={label}
        title={`${label}: ${easingLabel(value, defaultLabel)}`}
        disabled={disabled}
        onClick={(e) => {
          const el = e.currentTarget;
          const r = el.getBoundingClientRect();
          setOpen(open ? null : { el, rect: { left: r.left, top: r.top, bottom: r.bottom } });
        }}
      >
        <EasingThumb easing={value ?? defaultEasing} size={14} />
        <span>{easingLabel(value, defaultLabel)}</span>
      </button>
      {open && (
        <EasingPopover
          anchor={open.rect}
          anchorEl={open.el}
          title={label}
          value={value}
          defaultLabel={defaultLabel}
          defaultEasing={defaultEasing}
          disabled={disabled}
          onApply={(e) => {
            setOpen(null);
            onApply(e);
          }}
          onCancel={() => setOpen(null)}
        />
      )}
    </>
  );
}

// ---- transitions ------------------------------------------------------------------------------

/** Page and overlay transition kinds (common.schema.json `PageTransitionKind`, 03 § 3.6). */
export const PAGE_TRANSITION_KINDS = [
  'none',
  'fade',
  'slideLeft',
  'slideRight',
  'slideUp',
  'slideDown',
  'push',
  'cover',
  'reveal',
  'scale',
  'custom',
] as const;

export type TransitionField = 'kind' | 'durationMs' | 'easing' | 'delayMs' | 'animations';

type TransitionValue = Readonly<Record<string, unknown>>;

function asTransition(v: unknown): TransitionValue {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as TransitionValue) : {};
}

/**
 * A transition as a form (no JSON): `kind` for page transitions, `durationMs`, `easing` through
 * the easing editor (incl. spring) and `delayMs` for state transitions. Fields left empty are
 * removed; an empty transition is `undefined` (the default applies).
 */
export function TransitionEditor({
  label,
  value,
  fields,
  defaultEasing = 'easeInOutCubic',
  defaultEasingLabel,
  animationOptions,
  disabled,
  onChange,
}: {
  /** Names the controls, e.g. `transition` → `transition duration (ms)`. */
  label: string;
  value: unknown;
  fields: readonly TransitionField[];
  defaultEasing?: Easing | undefined;
  defaultEasingLabel?: string | undefined;
  /** Animation names for a `custom` page transition: out of the current, into the target. */
  animationOptions?: { out: readonly string[]; in: readonly string[] } | undefined;
  disabled?: boolean | undefined;
  onChange(next: Record<string, unknown> | undefined): void;
}) {
  const t = asTransition(value);
  const set = (key: string, v: unknown) => {
    const next: Record<string, unknown> = { ...t };
    if (v === undefined || v === null || v === '') delete next[key];
    else next[key] = v;
    onChange(Object.keys(next).length > 0 ? next : undefined);
  };
  const easing = (t['easing'] as Easing | undefined) ?? null;
  const spring = isSpringEasing(easing);
  const kind = typeof t['kind'] === 'string' ? t['kind'] : '';
  const custom = kind === 'custom';
  const listId = (dir: 'in' | 'out') => `hmc-anim-${dir}-${label.replace(/\W+/g, '-')}`;
  return (
    <span className="transition-editor" role="group" aria-label={label}>
      {fields.includes('kind') && (
        <select
          aria-label={`${label} kind`}
          value={kind}
          disabled={disabled}
          onChange={(e) => set('kind', e.target.value)}
        >
          <option value="">(default)</option>
          {PAGE_TRANSITION_KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      )}
      {fields.includes('durationMs') && (
        <span className="ms-pair" title={spring ? 'A spring sets its own duration' : undefined}>
          <NumInput
            label={`${label} duration (ms)`}
            value={typeof t['durationMs'] === 'number' ? t['durationMs'] : undefined}
            placeholder={
              spring ? `${springSettleMs(easing) ?? ''}` : fields.includes('kind') ? 'default' : '0'
            }
            disabled={disabled}
            onCommit={(n) => set('durationMs', n)}
          />
          <span className="muted">ms</span>
        </span>
      )}
      {fields.includes('easing') && !(custom && fields.includes('kind')) && (
        <EasingButton
          label={`${label} easing`}
          value={easing}
          defaultLabel={defaultEasingLabel ?? 'Default'}
          defaultEasing={defaultEasing}
          disabled={disabled}
          onApply={(e) => set('easing', e ?? undefined)}
        />
      )}
      {fields.includes('delayMs') && (
        <span className="ms-pair">
          <span className="muted">delay</span>
          <NumInput
            label={`${label} delay (ms)`}
            value={typeof t['delayMs'] === 'number' ? t['delayMs'] : undefined}
            placeholder="0"
            disabled={disabled}
            onCommit={(n) => set('delayMs', n === 0 ? undefined : n)}
          />
        </span>
      )}
      {fields.includes('animations') && custom && (
        <>
          {(['out', 'in'] as const).map((dir) => (
            <input
              // Re-mount when the stored name changes (undo, another edit).
              key={`${dir}:${String(t[`${dir}Animation`] ?? '')}`}
              className="anim-name"
              aria-label={`${label} ${dir} animation`}
              placeholder={`${dir}Animation`}
              list={listId(dir)}
              disabled={disabled}
              defaultValue={
                typeof t[`${dir}Animation`] === 'string' ? String(t[`${dir}Animation`]) : ''
              }
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v !== (t[`${dir}Animation`] ?? '')) set(`${dir}Animation`, v);
              }}
            />
          ))}
          {(['out', 'in'] as const).map((dir) => (
            <datalist key={dir} id={listId(dir)}>
              {(animationOptions?.[dir] ?? []).map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          ))}
        </>
      )}
      {Object.keys(t).length > 0 && (
        <button
          type="button"
          className="icon-btn"
          title="Remove (use the default)"
          aria-label={`Clear ${label}`}
          disabled={disabled}
          onClick={() => onChange(undefined)}
        >
          ✕
        </button>
      )}
    </span>
  );
}

// ---- value kinds ------------------------------------------------------------------------------

/** Token types a value-kind badge offers per prop type ('any' offers every type). */
const ANY_TOKEN_TYPES = ['paint', 'number', 'string', 'assetRef'];

/**
 * Value-kind sources for action arguments: tokens and string keys come from the project; a
 * binding is completed with the trigger's `event` scope and checked inline, not blocked here.
 * Extra prop types: `name` (string tokens, no translation), `bindOnly` (no tokens), `any`.
 */
export function argSources(
  base: ValueKindSources | undefined,
  services: ExprServices | null,
): ValueKindSources {
  return {
    tokensFor: (propType) => {
      if (!base || propType === 'bindOnly' || propType === 'boolean') return [];
      if (propType === 'name') return base.tokensFor('string');
      if (propType === 'any') {
        const seen = new Set<string>();
        return ANY_TOKEN_TYPES.flatMap((t) => base.tokensFor(t)).filter((t) =>
          seen.has(t.name) ? false : (seen.add(t.name), true),
        );
      }
      return base.tokensFor(propType);
    },
    stringKeys: () => base?.stringKeys() ?? [],
    addStringKey: (key, text) => base?.addStringKey(key, text),
    checkBinding: () => [],
    ...(services ? { bindingServices: () => services } : {}),
    ...(base?.stateGroups ? { stateGroups: () => base.stateGroups?.() ?? [] } : {}),
  };
}

function describeKind(v: unknown): string {
  const o = v as Record<string, unknown>;
  switch (kindOf(v)) {
    case 'token':
      return `◆ ${String(o['$token'])}`;
    case 'translated':
      return `文 ${String(o['$t'])}`;
    default:
      return '';
  }
}

/**
 * A field that is a literal or, through the value-kind badge (07 § 7.6), a token, a translated
 * string or a binding. A binding is edited inline with the trigger's autocomplete.
 */
export function DynField({
  label,
  value,
  propType,
  fallback,
  sources,
  services,
  disabled,
  literal,
  onChange,
}: {
  label: string;
  value: unknown;
  /** The badge's prop type: picks the tokens offered and whether translation is. */
  propType: string;
  /** The literal shown when switching back from another kind. */
  fallback: unknown;
  sources: ValueKindSources;
  services: ExprServices | null;
  disabled: boolean;
  /** The control for a literal value. */
  literal: ReactNode;
  onChange(v: unknown, coalesce?: boolean): void;
}) {
  const kind = kindOf(value);
  const binding = kind === 'binding' ? (value as Record<string, unknown>) : null;
  const fb = binding && 'fallback' in binding ? binding['fallback'] : fallback;
  return (
    <span className="value-field">
      <ValueKindBadge
        value={value}
        propType={propType}
        displayed={fb}
        sources={sources}
        disabled={disabled}
        smoothable={false}
        onSet={(v) => onChange(v)}
      />
      {binding ? (
        <ExprInput
          value={String(binding['$bind'] ?? '')}
          services={services}
          disabled={disabled}
          ariaLabel={`${label} binding`}
          // Keep the binding's other fields (e.g. `fallback`) while its expression is edited.
          onChange={(v) => onChange({ ...binding, $bind: v }, true)}
        />
      ) : kind === 'literal' ? (
        literal
      ) : (
        <span className="non-literal" aria-label={label}>
          {describeKind(value)}
        </span>
      )}
    </span>
  );
}

/** Literal text → JSON value where it parses (numbers, booleans, null, arrays, objects). */
export function parseTyped(text: string): unknown {
  const t = text.trim();
  if (t === '') return '';
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (t === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (t.startsWith('[') || t.startsWith('{')) {
    try {
      return JSON.parse(t) as unknown;
    } catch {
      return text;
    }
  }
  return text;
}

/** A literal input for a value of a declared type (params, event args). */
export function TypedLiteral({
  label,
  type,
  values,
  value,
  placeholder,
  disabled,
  onChange,
}: {
  label: string;
  type: string;
  values?: readonly string[] | undefined;
  value: unknown;
  placeholder?: string | undefined;
  disabled: boolean;
  onChange(v: unknown, coalesce?: boolean): void;
}) {
  if (type === 'enum' || type === 'boolean') {
    const opts = type === 'boolean' ? ['true', 'false'] : (values ?? []);
    const shown = value === undefined ? '' : String(value);
    return (
      <select
        aria-label={label}
        value={shown}
        disabled={disabled}
        onChange={(e) => {
          const v = e.target.value;
          onChange(v === '' ? undefined : type === 'boolean' ? v === 'true' : v);
        }}
      >
        <option value="">{placeholder ?? '(default)'}</option>
        {shown !== '' && !opts.includes(shown) && <option value={shown}>{shown} (invalid)</option>}
        {opts.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    );
  }
  const raw = type === 'text' || type === 'string' || type === 'color' || type === 'paint';
  const text = value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);
  return (
    <input
      aria-label={label}
      value={text}
      placeholder={placeholder}
      disabled={disabled}
      onChange={(e) => {
        const t = e.target.value;
        onChange(t === '' ? undefined : raw ? t : parseTyped(t), true);
      }}
    />
  );
}

/** Token prop type for a declared param/arg type. */
function badgeType(type: string): string {
  return type === 'integer' ? 'number' : type;
}

/** One row per declared param (or event arg), plus rows for undeclared keys to remove. */
export function DeclaredValuesForm({
  label,
  value,
  decls,
  owner,
  sources,
  services,
  disabled,
  onChange,
}: {
  /** `params` or `args`. */
  label: string;
  value: unknown;
  /** Declarations, or null when the owner is not known yet (no screen/component chosen). */
  decls: Readonly<Record<string, ParamDeclInfo>> | null;
  /** Who declares them, e.g. `Now Playing` or `event changed`. */
  owner: string;
  sources: ValueKindSources;
  services: ExprServices | null;
  disabled: boolean;
  onChange(next: Record<string, unknown> | undefined, coalesce?: boolean): void;
}) {
  const current =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const setKey = (key: string, v: unknown, coalesce?: boolean) => {
    const next = { ...current };
    if (v === undefined) delete next[key];
    else next[key] = v;
    onChange(Object.keys(next).length > 0 ? next : undefined, coalesce);
  };
  const declared = decls ?? {};
  const names = Object.keys(declared);
  const extra = Object.keys(current).filter((k) => !(k in declared));
  if (decls === null && extra.length === 0) return <span className="muted small">—</span>;
  return (
    <div className="declared-form" role="group" aria-label={`${label} of ${owner}`}>
      {names.length === 0 && extra.length === 0 && (
        <span className="muted small">
          {owner} declares no {label}.
        </span>
      )}
      {names.map((name) => {
        const d = declared[name]!;
        const v = current[name];
        const fallback = d.default !== undefined ? d.default : '';
        return (
          <div key={name} className="declared-row">
            <span className="arg-label" title={d.type}>
              {name}
            </span>
            <DynField
              label={`${label} ${name}`}
              value={v}
              propType={badgeType(d.type)}
              fallback={fallback}
              sources={sources}
              services={services}
              disabled={disabled}
              literal={
                <TypedLiteral
                  label={`${label} ${name}`}
                  type={d.type}
                  values={d.values}
                  value={v}
                  placeholder={
                    d.default === undefined
                      ? '(not set)'
                      : `default ${typeof d.default === 'string' ? d.default : JSON.stringify(d.default)}`
                  }
                  disabled={disabled}
                  onChange={(nv, c) => setKey(name, nv, c)}
                />
              }
              onChange={(nv, c) => setKey(name, nv === '' ? undefined : nv, c)}
            />
            {v !== undefined && (
              <button
                type="button"
                className="icon-btn"
                title="Remove (use the default)"
                aria-label={`Remove ${label} ${name}`}
                disabled={disabled}
                onClick={() => setKey(name, undefined)}
              >
                ↺
              </button>
            )}
          </div>
        );
      })}
      {extra.map((name) => (
        <div key={name} className="declared-row undeclared">
          <span className="arg-label" title={`${owner} does not declare ${name}`}>
            ⚠ {name}
          </span>
          <code className="muted">{JSON.stringify(current[name])}</code>
          <button
            type="button"
            className="icon-btn"
            title={`Remove: ${owner} does not declare it`}
            aria-label={`Remove ${label} ${name}`}
            disabled={disabled}
            onClick={() => setKey(name, undefined)}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}

// ---- overlays ---------------------------------------------------------------------------------

/** `openOverlay.position`: center, top, bottom or a top-left corner `{ x, y }` (03 § 3.7). */
export function PositionField({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange(v: unknown): void;
}) {
  const xy =
    typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as { x?: unknown; y?: unknown })
      : null;
  const mode = xy ? 'xy' : typeof value === 'string' ? value : '';
  const num = (k: 'x' | 'y') => (typeof xy?.[k] === 'number' ? xy[k] : 0);
  return (
    <span className="position-field">
      <select
        aria-label="position"
        value={mode}
        disabled={disabled}
        onChange={(e) => {
          const m = e.target.value;
          onChange(m === '' ? undefined : m === 'xy' ? { x: 0, y: 0 } : m);
        }}
      >
        <option value="">(default: center)</option>
        <option value="center">center</option>
        <option value="top">top</option>
        <option value="bottom">bottom</option>
        <option value="xy">at x, y…</option>
      </select>
      {xy && (
        <>
          {(['x', 'y'] as const).map((k) => (
            <span key={k} className="ms-pair">
              <span className="muted">{k}</span>
              <NumInput
                label={`position ${k}`}
                value={num(k)}
                min={-1e6}
                step={1}
                disabled={disabled}
                onCommit={(n) => onChange({ x: num('x'), y: num('y'), [k]: n ?? 0 })}
              />
            </span>
          ))}
        </>
      )}
    </span>
  );
}

/** `openOverlay.backdrop`: the default, none (`null`), a color or a color token (03 § 3.7). */
export function BackdropField({
  value,
  colorTokens,
  disabled,
  onChange,
}: {
  value: unknown;
  colorTokens: readonly string[];
  disabled: boolean;
  onChange(v: unknown): void;
}) {
  const token =
    typeof value === 'object' && value !== null && '$token' in value
      ? String((value as { $token: unknown }).$token)
      : null;
  const mode =
    value === undefined ? '' : value === null ? 'none' : token !== null ? 'token' : 'color';
  const color = typeof value === 'string' ? value : '#00000066';
  const [text, setText] = useState<string | null>(null);
  const commitHex = (raw: string) => {
    setText(null);
    const s = raw.trim().replace(/^#?/, '#').toUpperCase();
    const hex = /^#[0-9A-F]{6}$/.test(s) ? `${s}FF` : /^#[0-9A-F]{8}$/.test(s) ? s : null;
    if (hex && hex !== value) onChange(hex);
  };
  return (
    <span className="backdrop-field">
      <select
        aria-label="backdrop"
        value={mode}
        disabled={disabled}
        onChange={(e) => {
          const m = e.target.value;
          if (m === '') onChange(undefined);
          else if (m === 'none') onChange(null);
          else if (m === 'color') onChange('#00000066');
          else onChange({ $token: colorTokens[0] ?? '' });
        }}
      >
        <option value="">(default: dim if modal)</option>
        <option value="none">none</option>
        <option value="color">color</option>
        <option value="token" disabled={colorTokens.length === 0 && token === null}>
          ◆ token
        </option>
      </select>
      {mode === 'color' && (
        <>
          <input
            type="color"
            aria-label="backdrop color"
            disabled={disabled}
            value={color.slice(0, 7)}
            onChange={(e) =>
              onChange(`${e.target.value.toUpperCase()}${color.slice(7, 9) || 'FF'}`)
            }
          />
          <input
            className="hex"
            aria-label="backdrop hex"
            disabled={disabled}
            value={text ?? color}
            onChange={(e) => setText(e.target.value)}
            onBlur={(e) => commitHex(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        </>
      )}
      {mode === 'token' && (
        <select
          aria-label="backdrop token"
          value={token ?? ''}
          disabled={disabled}
          onChange={(e) => onChange({ $token: e.target.value })}
        >
          {token !== null && !colorTokens.includes(token) && (
            <option value={token}>{token} (missing)</option>
          )}
          {colorTokens.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      )}
    </span>
  );
}

// ---- animations -------------------------------------------------------------------------------

/** `playAnimation.from`: `start` (default), `current`, or a time in ms (a number, 03 § 3.3). */
export function FromField({
  value,
  disabled,
  onChange,
}: {
  value: unknown;
  disabled: boolean;
  onChange(v: unknown): void;
}) {
  // A time saved as text by older versions ("500") still shows as a time.
  const ms =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())
        ? Number(value)
        : null;
  const mode = ms !== null ? 'ms' : value === 'start' || value === 'current' ? value : '';
  return (
    <span className="from-field">
      <select
        aria-label="from"
        value={mode}
        disabled={disabled}
        onChange={(e) => {
          const m = e.target.value;
          onChange(m === '' ? undefined : m === 'ms' ? (ms ?? 0) : m);
        }}
      >
        <option value="">(default: start)</option>
        <option value="start">start</option>
        <option value="current">current</option>
        <option value="ms">at time…</option>
      </select>
      {ms !== null && (
        <span className="ms-pair">
          <NumInput
            label="from (ms)"
            value={ms}
            disabled={disabled}
            onCommit={(n) => onChange(n ?? 0)}
          />
          <span className="muted">ms</span>
        </span>
      )}
    </span>
  );
}

// ---- targets ----------------------------------------------------------------------------------

/**
 * A node-path picker (03 § 3.3): the document's own nodes, then the nodes inside each instance
 * and viewport it places, grouped by placement. A path into a placed document carries a warning
 * mark (it breaks encapsulation).
 */
export function TargetField({
  label,
  value,
  options,
  filter,
  required,
  hint,
  disabled,
  picking = false,
  onPick,
  onChange,
}: {
  label: string;
  value: unknown;
  options: readonly TargetOption[];
  filter: TargetFilter;
  required: boolean;
  hint?: string | undefined;
  disabled: boolean;
  /** The eyedropper of this field is armed: the next canvas click picks the target. */
  picking?: boolean | undefined;
  /** Arms (or disarms) the canvas eyedropper, when the canvas offers one. */
  onPick?: (() => void) | undefined;
  onChange(v: string | undefined): void;
}) {
  const current = typeof value === 'string' ? value : '';
  const usable = options.filter((o) => acceptsTarget(filter, o));
  const groups = new Map<string, TargetOption[]>();
  for (const o of usable) {
    const key = o.deep ? `${o.label.slice(0, o.label.lastIndexOf(' › '))} (${o.docName})` : '';
    const list = groups.get(key) ?? [];
    list.push(o);
    groups.set(key, list);
  }
  const known = options.find((o) => o.path === current);
  const deep = current.includes('/');
  const optionLabel = (o: TargetOption) =>
    `${o.deep ? o.label.slice(o.label.lastIndexOf(' › ') + 3) : o.label} (${o.type})`;
  return (
    <span className="target-field">
      <select
        aria-label={label}
        value={current}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
      >
        <option value="">{required ? 'choose…' : `(${hint ?? 'none'})`}</option>
        {current !== '' && !usable.some((o) => o.path === current) && (
          <option value={current}>
            {known ? `${known.label} (${known.type}, not usable here)` : `${current} (missing)`}
          </option>
        )}
        {[...groups].map(([key, list]) =>
          key === '' ? (
            list.map((o) => (
              <option key={o.path} value={o.path}>
                {optionLabel(o)}
              </option>
            ))
          ) : (
            <optgroup key={key} label={`⚠ inside ${key}`}>
              {list.map((o) => (
                <option key={o.path} value={o.path}>
                  {optionLabel(o)}
                </option>
              ))}
            </optgroup>
          ),
        )}
      </select>
      {deep && (
        <span
          className="deep-target"
          role="img"
          aria-label="Reaches into a placed document"
          title={`${known?.label ?? current}: reaches into a placed document, which breaks its encapsulation (03 § 3.3)`}
        >
          ⚠
        </span>
      )}
      {onPick && (
        <button
          type="button"
          className={`icon-btn${picking ? ' armed' : ''}`}
          title={
            picking
              ? 'Click a node on the canvas (Esc cancels)'
              : 'Pick the target on the canvas (eyedropper)'
          }
          aria-label={`Pick ${label} on the canvas`}
          aria-pressed={picking}
          disabled={disabled}
          onClick={onPick}
        >
          ⌖
        </button>
      )}
      {picking && <span className="muted small">Click a node on the canvas · Esc cancels</span>}
    </span>
  );
}
