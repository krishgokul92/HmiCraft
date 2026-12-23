/**
 * Value-kind badge and switcher (07 § 7.6): `•` literal, `◆` token, `文` translated, `ƒ` binding.
 * Clicking the badge opens a menu to switch kinds, with a token picker, a string-key picker
 * (with New key…) and a binding editor: the expression, its smoothing, and what shows while it
 * has no value.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BindingPresetDialog,
  PRESET_TITLES,
  presetsFor,
  type PresetKind,
  type PresetStateGroup,
} from './BindingPresets';
import { ExprInput, type ExprServices } from './ExprInput';
import { normalizeColor } from './fields';
import { isGradient, paintCss, type TokenResolver } from './paint';
import { TranslationArgsEditor, placeholdersOf } from './TranslationArgs';
import './paint-editor.css';
import './value-kind.css';

export type ValueKind = 'literal' | 'token' | 'translated' | 'binding';

export const BADGE: Record<ValueKind, string> = {
  literal: '•',
  token: '◆',
  translated: '文',
  binding: 'ƒ',
};

/** What a binding shows while it has no value (05 § 5.2); `{}`: no fallback of its own. */
export interface Fallback {
  fallback?: unknown;
}

/**
 * The binding that replaces `value` when its expression is (re)applied from the binding editor or
 * a binding preset (07 § 7.6, 10 § 10.4). Re-editing a binding keeps every other field it has
 * (`fallback`, P1 `smoothMs`, anything newer), so nothing is lost silently. Turning a literal
 * into a binding keeps the literal (or the displayed value) as the `fallback`, unless another one
 * is given: an expression that can be without a value must not show the number that was drawn.
 *
 * `smoothMs`: `undefined` leaves it as it is, `null` removes it, a number sets it (02 § 2.3).
 */
export function rebind(
  value: unknown,
  displayed: unknown,
  source: string,
  opts: { smoothMs?: number | null | undefined; fallback?: Fallback | undefined } = {},
): Record<string, unknown> {
  const kind = kindOf(value);
  const next: Record<string, unknown> =
    kind === 'binding'
      ? { ...(value as Record<string, unknown>), $bind: source }
      : { $bind: source };
  const shown = opts.fallback ?? (kind === 'literal' ? { fallback: value ?? displayed } : null);
  if (shown !== null) {
    if (shown.fallback === undefined || shown.fallback === null) delete next['fallback'];
    else next['fallback'] = shown.fallback;
  }
  if (opts.smoothMs === null) delete next['smoothMs'];
  else if (opts.smoothMs !== undefined) next['smoothMs'] = opts.smoothMs;
  return next;
}

/** The fallback of a binding value, if it has one. */
function fallbackOf(value: unknown): unknown {
  return kindOf(value) === 'binding' ? (value as Fallback).fallback : undefined;
}

/** Is the "Without a value" field of the binding editor for this prop type and fallback? */
function typedFallback(propType: string, fallback: unknown): boolean {
  if (typeof fallback === 'object' && fallback !== null) return false;
  return TEXT_TYPES.has(propType) || /^(?:number|integer|size|boolean|color|paint)$/.test(propType);
}

/** The "Without a value" field's text as a fallback; null when it is no value of the type. */
export function parseFallback(text: string, propType: string): Fallback | null {
  if (TEXT_TYPES.has(propType)) return text === '' ? {} : { fallback: text };
  const t = text.trim();
  if (t === '') return {};
  if (propType === 'boolean') return { fallback: t === 'true' };
  if (propType === 'color' || propType === 'paint') {
    const color = normalizeColor(t);
    return color === null ? null : { fallback: color };
  }
  if (propType === 'size' && (t === 'hug' || t === 'fill')) return { fallback: t };
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return { fallback: propType === 'integer' ? Math.round(n) : n };
}

/** `smoothMs` of a binding value, if it has one. */
export function smoothOf(value: unknown): number | undefined {
  if (kindOf(value) !== 'binding') return undefined;
  const s = (value as { smoothMs?: unknown }).smoothMs;
  return typeof s === 'number' ? s : undefined;
}

/**
 * The "Smooth (ms)" field's text as a `rebind` argument: empty or 0 removes `smoothMs`, a
 * positive number sets it; anything else is invalid (`'invalid'`).
 */
export function parseSmooth(text: string): number | null | 'invalid' {
  const t = text.trim();
  if (t === '') return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return 'invalid';
  return n === 0 ? null : n;
}

export function kindOf(v: unknown): ValueKind {
  if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
    if ('$token' in v) return 'token';
    if ('$t' in v) return 'translated';
    if ('$bind' in v) return 'binding';
  }
  return 'literal';
}

/**
 * The plain value of a token, a translated text or a binding where nothing is displayed to take
 * it from (a param, an argument of an action): what the token is in the previewed theme, the text
 * of the key in the default language, the fallback of the binding. Undefined: it has none.
 */
export function plainValue(value: unknown, propType: string, sources: ValueKindSources): unknown {
  const o = value as Record<string, unknown>;
  switch (kindOf(value)) {
    case 'token':
      return sources.tokensFor(propType).find((t) => t.name === o['$token'])?.resolved;
    case 'translated':
      return sources.stringKeys().find((k) => k.key === o['$t'])?.text;
    case 'binding':
      return o['fallback'];
    default:
      return value;
  }
}

export interface TokenOption {
  name: string;
  type: string;
  /** Resolved value in the previewed theme, for swatches. */
  resolved: unknown;
}

/** Where a value stands: a prop of a node, or a param of a placed component. */
export interface ValuePlace {
  docId: string;
  nodeId: string;
  prop: string;
  param?: boolean;
}

export interface ValueKindSources {
  /** Tokens whose type fits a prop type. */
  tokensFor(propType: string): TokenOption[];
  /** Keys and default-locale text. */
  stringKeys(): readonly { key: string; text: string }[];
  /** Adds a key with its text; false if that failed. */
  addStringKey(key: string, text: string): boolean;
  /** Static check of a binding expression: error messages (empty = fine). */
  checkBinding(source: string, propType: string): string[];
  /**
   * What a binding at a place should show while it has no value, worked out from its expression:
   * undefined when it always has one. A param shows nothing: the component knows what to show.
   */
  withoutValue?(place: ValuePlace, source: string): Fallback | undefined;
  /** Autocomplete for a binding assigned to `propType` in the active document (06 § 6.8). */
  bindingServices?(propType: string): ExprServices;
  /** P1 binding presets (Switch on state…): the active document's state groups. */
  stateGroups?(): readonly PresetStateGroup[];
}

const TEXT_TYPES = new Set(['text', 'string']);

/** The kind's sign in front of a menu row; the words of all rows start in one line. */
function Glyph({ kind }: { kind: ValueKind }) {
  return <span className="vk-glyph">{BADGE[kind]}</span>;
}

/** A small picture of a color or gradient, over a checkerboard where it is see-through. */
function Swatch({ value, resolve }: { value: unknown; resolve: TokenResolver }) {
  if (!(typeof value === 'string' && value.startsWith('#')) && !isGradient(value)) return null;
  return (
    <span className="swatch checker" aria-hidden="true">
      <span style={{ background: paintCss(value, resolve) }} />
    </span>
  );
}

/** Px between a badge and its popup, and between the popup and the edge of the window. */
const POPUP_GAP = 4;

/**
 * Puts a popup under its badge, or above it where there is more room, inside the window. The
 * popup is `position: fixed`: the panel around the badge scrolls, and would cut it off.
 */
export function placePopup(popup: HTMLElement, badge: HTMLElement): void {
  const at = badge.getBoundingClientRect();
  const { width, height } = popup.getBoundingClientRect();
  const below = window.innerHeight - at.bottom - 2 * POPUP_GAP;
  const above = at.top - 2 * POPUP_GAP;
  const up = height > below && above > below;
  const s = popup.style;
  s.left = `${Math.max(POPUP_GAP, Math.min(at.left, window.innerWidth - width - POPUP_GAP))}px`;
  s.top = up ? 'auto' : `${at.bottom + POPUP_GAP}px`;
  s.bottom = up ? `${window.innerHeight - at.top + POPUP_GAP}px` : 'auto';
  s.maxHeight = `${Math.max(80, up ? above : below)}px`;
}

/**
 * The badge plus its popup menu. `onSet` receives the new authored value. "Literal" puts the
 * displayed value in the place of a token, a text key or a binding; a plain value stays.
 */
export function ValueKindBadge({
  value,
  propType,
  displayed,
  sources,
  place,
  disabled,
  smoothable = true,
  onSet,
  onLiteral,
}: {
  value: unknown;
  propType: string;
  /** The current displayed value, used when switching back to a literal. */
  displayed: unknown;
  sources: ValueKindSources;
  /** Where the value stands, to work out what a binding shows without a value. */
  place?: ValuePlace | undefined;
  disabled?: boolean | undefined;
  /**
   * P1 `smoothMs` (02 § 2.3, 05 § 5.2) eases changes of node-prop bindings that interpolate:
   * false hides the binding editor's "Smooth (ms)" field (unless the binding already has one).
   */
  smoothable?: boolean | undefined;
  onSet(next: unknown): void;
  /** "Literal" for several layers, where each one keeps what it displays. */
  onLiteral?: (() => void) | undefined;
}) {
  const kind = kindOf(value);
  const [open, setOpen] = useState<null | 'menu' | 'token' | 'translated' | 'binding' | 'args'>(
    null,
  );
  /** The key whose args are being edited (02 § 2.3 `$t` args). */
  const [argsKey, setArgsKey] = useState<{ key: string; text: string } | null>(null);
  const [query, setQuery] = useState('');
  const [expr, setExpr] = useState('');
  const [smooth, setSmooth] = useState('');
  /** The "Without a value" field once it was typed in; before that it follows the expression. */
  const [noValue, setNoValue] = useState<string | null>(null);
  const [preset, setPreset] = useState<PresetKind | null>(null);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);
  // The popup stays beside the badge when the panel scrolls or the popup gets longer.
  useLayoutEffect(() => {
    const badge = ref.current;
    const popup = badge?.querySelector<HTMLElement>(':scope > .vk-menu, :scope > .vk-picker');
    if (!open || !badge || !popup) return;
    const place = () => placePopup(popup, badge);
    place();
    const ro = new ResizeObserver(place);
    ro.observe(popup);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  const tokens = useMemo(
    () => (open === 'token' ? sources.tokensFor(propType) : []),
    [open, sources, propType],
  );
  /** Color tokens inside a gradient token, for its swatch. */
  const colorOf: TokenResolver = (name) => {
    const v = sources.tokensFor('color').find((t) => t.name === name)?.resolved;
    return typeof v === 'string' ? v : undefined;
  };
  const keys = useMemo(() => (open === 'translated' ? sources.stringKeys() : []), [open, sources]);
  const q = query.toLowerCase();
  const errors =
    open === 'binding' && expr.trim() !== '' ? sources.checkBinding(expr, propType) : [];
  const smoothParsed = parseSmooth(smooth);
  const showSmooth = smoothable || smoothOf(value) !== undefined;

  const boundTo = kind === 'binding' ? String((value as { $bind: unknown }).$bind) : '';
  /**
   * The fallback for an expression; undefined: the one the binding has, or the literal. The
   * fallback of a binding follows a new expression as long as nobody chose another one.
   */
  const fallbackFor = (source: string): Fallback | undefined => {
    const work = (src: string) => (place ? sources.withoutValue?.(place, src) : undefined);
    if (kind !== 'binding') return work(source);
    const own = fallbackOf(value);
    if (own === undefined || source === boundTo) return undefined;
    const before = work(boundTo);
    const same = before !== undefined && JSON.stringify(before.fallback) === JSON.stringify(own);
    return same ? work(source) : undefined;
  };
  const source = expr.trim();
  const editing = open === 'binding' && source !== '' && errors.length === 0;
  const worked = editing ? fallbackFor(source) : undefined;
  const shownFallback =
    worked !== undefined || !editing
      ? worked?.fallback
      : kind === 'literal'
        ? (value ?? displayed)
        : fallbackOf(value);
  const showNoValue = typedFallback(propType, shownFallback);
  const noValueText = noValue ?? (shownFallback === undefined ? '' : String(shownFallback ?? ''));
  const noValueParsed = noValue === null ? undefined : parseFallback(noValue, propType);

  const start = (next: NonNullable<typeof open>) => {
    setQuery('');
    if (next === 'binding') {
      setExpr(boundTo);
      setSmooth(String(smoothOf(value) ?? ''));
      setNoValue(null);
    }
    setOpen(next);
  };
  /** Applies the binding editor: the expression and the fields under it, keeping the others. */
  const applyBinding = () => {
    if (source === '' || smoothParsed === 'invalid' || noValueParsed === null) return;
    onSet(
      rebind(value, displayed, source, {
        smoothMs: showSmooth ? smoothParsed : undefined,
        fallback: noValueParsed ?? worked,
      }),
    );
    setOpen(null);
  };
  const fieldKeys = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') applyBinding();
    if (e.key === 'Escape') setOpen(null);
  };

  return (
    <span
      className="vk"
      ref={ref}
      onKeyDown={(e) => {
        // Esc closes the popup, and does not deselect the layer under it.
        if (e.key !== 'Escape' || open === null) return;
        e.stopPropagation();
        setOpen(null);
      }}
    >
      <button
        type="button"
        className={`kind-badge kind-${kind}`}
        title={`${kind} value — click to change`}
        disabled={disabled}
        onClick={() => setOpen(open ? null : 'menu')}
      >
        {BADGE[kind]}
      </button>
      {open === 'menu' && (
        <ul className="vk-menu" role="menu">
          <li
            role="menuitem"
            onClick={() => {
              if (kind !== 'literal') {
                if (onLiteral) onLiteral();
                else if (displayed !== undefined) onSet(displayed);
                else onSet(plainValue(value, propType, sources) ?? null);
              }
              setOpen(null);
            }}
          >
            <Glyph kind="literal" /> Literal
          </li>
          <li role="menuitem" onClick={() => start('token')}>
            <Glyph kind="token" /> Token…
          </li>
          {TEXT_TYPES.has(propType) && (
            <li role="menuitem" onClick={() => start('translated')}>
              <Glyph kind="translated" /> Translated…
            </li>
          )}
          {kind === 'translated' && (
            <li
              role="menuitem"
              onClick={() => {
                const key = String((value as { $t: unknown }).$t);
                const text = sources.stringKeys().find((k) => k.key === key)?.text ?? '';
                setArgsKey({ key, text });
                setOpen('args');
              }}
            >
              <Glyph kind="translated" /> Translation args…
            </li>
          )}
          <li role="menuitem" onClick={() => start('binding')}>
            <Glyph kind="binding" /> Binding…
          </li>
          {presetsFor(propType).map((p) => (
            <li
              key={p}
              role="menuitem"
              className="vk-preset"
              onClick={() => {
                setOpen(null);
                setPreset(p);
              }}
            >
              <Glyph kind="binding" /> {PRESET_TITLES[p]}
            </li>
          ))}
        </ul>
      )}
      {preset !== null &&
        createPortal(
          <BindingPresetDialog
            kind={preset}
            propType={propType}
            sources={sources}
            input={boundTo}
            displayed={displayed}
            onCancel={() => setPreset(null)}
            onApply={(built) => {
              // Re-applying keeps the binding's other fields (smoothMs, a chosen fallback).
              onSet(rebind(value, displayed, built, { fallback: fallbackFor(built) }));
              setPreset(null);
            }}
          />,
          document.body,
        )}
      {(open === 'token' || open === 'translated') && (
        <div className="vk-picker">
          <input
            autoFocus
            placeholder={open === 'token' ? 'Search tokens' : 'Search keys'}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <ul>
            {open === 'token' &&
              tokens
                .filter((t) => t.name.toLowerCase().includes(q))
                .map((t) => (
                  <li
                    key={t.name}
                    onClick={() => {
                      onSet({ $token: t.name });
                      setOpen(null);
                    }}
                  >
                    <Swatch value={t.resolved} resolve={colorOf} />{' '}
                    <span className="vk-name">{t.name}</span>
                    <span className="vk-value muted">
                      {' '}
                      {typeof t.resolved === 'string' || typeof t.resolved === 'number'
                        ? String(t.resolved)
                        : ''}
                    </span>
                  </li>
                ))}
            {open === 'translated' &&
              keys
                .filter((k) => k.key.toLowerCase().includes(q) || k.text.toLowerCase().includes(q))
                .map((k) => (
                  <li
                    key={k.key}
                    onClick={() => {
                      // A text with {placeholders} asks for its args first.
                      if (placeholdersOf(k.text).length > 0) {
                        setArgsKey({ key: k.key, text: k.text });
                        setOpen('args');
                        return;
                      }
                      onSet({ $t: k.key });
                      setOpen(null);
                    }}
                  >
                    <span className="vk-name">{k.key}</span>{' '}
                    <span className="vk-value muted">{k.text}</span>
                  </li>
                ))}
            {open === 'token' && tokens.length === 0 && (
              <li className="vk-empty muted">No tokens of a matching type.</li>
            )}
          </ul>
          {open === 'translated' && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                const key = window.prompt(
                  'New string key (e.g. home.title)',
                  query.replace(/[^A-Za-z0-9_.]/g, ''),
                );
                if (!key) return;
                const text = typeof displayed === 'string' ? displayed : '';
                if (!sources.addStringKey(key, text)) return;
                onSet({ $t: key });
                // `Range {km} km` typed first: fill its args next.
                if (placeholdersOf(text).length > 0) {
                  setArgsKey({ key, text });
                  setOpen('args');
                } else setOpen(null);
              }}
            >
              New key…
            </button>
          )}
        </div>
      )}
      {open === 'args' && argsKey !== null && (
        <TranslationArgsEditor
          keyName={argsKey.key}
          text={argsKey.text}
          args={kind === 'translated' ? (value as { args?: unknown }).args : undefined}
          // '' = no expected type: an arg may be a text or a number.
          checkBinding={(src) => sources.checkBinding(src, '')}
          services={sources.bindingServices?.('') ?? null}
          onApply={(next) => {
            onSet(next);
            setOpen(null);
          }}
          onCancel={() => setOpen(null)}
        />
      )}
      {open === 'binding' && (
        <div className="vk-picker">
          <ExprInput
            autoFocus
            placeholder="e.g. data.vehicle.speed"
            ariaLabel="Binding expression"
            value={expr}
            services={sources.bindingServices?.(propType) ?? null}
            onChange={setExpr}
            onEscape={() => setOpen(null)}
            onEnter={applyBinding}
          />
          {showSmooth && (
            <label
              className="vk-option"
              title="P1: eases every change of the result in Play, e.g. needle damping (easeOutCubic). Empty or 0 = off."
            >
              <span>Smooth (ms)</span>
              <input
                type="number"
                min={0}
                step={10}
                aria-label="Smooth (ms)"
                placeholder="off"
                value={smooth}
                onChange={(e) => setSmooth(e.target.value)}
                onKeyDown={fieldKeys}
              />
            </label>
          )}
          {showNoValue && (
            <label
              className="vk-option"
              title={`What shows while the expression has no value: before the first CAN frame, after a message stopped, or when it is in error. Empty: ${place?.param ? 'the component shows its own' : "the prop's default"}.`}
            >
              <span>Without a value</span>
              {propType === 'boolean' ? (
                <select
                  aria-label="Without a value"
                  value={noValueText}
                  onChange={(e) => setNoValue(e.target.value)}
                  onKeyDown={fieldKeys}
                >
                  <option value="">not set</option>
                  <option value="false">false</option>
                  <option value="true">true</option>
                </select>
              ) : (
                <input
                  aria-label="Without a value"
                  placeholder="not set"
                  value={noValueText}
                  onChange={(e) => setNoValue(e.target.value)}
                  onKeyDown={fieldKeys}
                />
              )}
            </label>
          )}
          {errors.length > 0 ? (
            <p className="error small">{errors.join(' · ')}</p>
          ) : smoothParsed === 'invalid' ? (
            <p className="error small">Smooth must be a number of milliseconds, 0 or more.</p>
          ) : noValueParsed === null ? (
            <p className="error small">
              Without a value must be {/color|paint/.test(propType) ? 'a color' : 'a number'}, or
              empty.
            </p>
          ) : (
            <p className="muted small">Enter to apply.</p>
          )}
        </div>
      )}
    </span>
  );
}
