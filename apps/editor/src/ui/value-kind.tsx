/**
 * Value-kind badge and switcher (07 § 7.6): `•` literal, `◆` token, `文` translated, `ƒ` binding.
 * Clicking the badge opens a menu to switch kinds, with a token picker, a string-key picker
 * (with New key…) and a binding input.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BindingPresetDialog,
  PRESET_TITLES,
  presetsFor,
  type PresetKind,
  type PresetStateGroup,
} from './BindingPresets';
import { ExprInput, type ExprServices } from './ExprInput';
import { TranslationArgsEditor, placeholdersOf } from './TranslationArgs';
import './value-kind.css';

export type ValueKind = 'literal' | 'token' | 'translated' | 'binding';

export const BADGE: Record<ValueKind, string> = {
  literal: '•',
  token: '◆',
  translated: '文',
  binding: 'ƒ',
};

/**
 * The binding that replaces `value` when its expression is (re)applied from the binding editor or
 * a binding preset (07 § 7.6, 10 § 10.4). Re-editing a binding keeps every other field it has
 * (`fallback`, P1 `smoothMs`, anything newer), so nothing is lost silently. Turning a literal
 * into a binding keeps the literal (or the displayed value) as the `fallback`.
 *
 * `smoothMs`: `undefined` leaves it as it is, `null` removes it, a number sets it (02 § 2.3).
 */
export function rebind(
  value: unknown,
  displayed: unknown,
  source: string,
  smoothMs?: number | null,
): Record<string, unknown> {
  const kind = kindOf(value);
  let next: Record<string, unknown>;
  if (kind === 'binding') {
    next = { ...(value as Record<string, unknown>), $bind: source };
  } else {
    const fallback = kind === 'literal' ? (value ?? displayed) : undefined;
    next =
      fallback === undefined || fallback === null ? { $bind: source } : { $bind: source, fallback };
  }
  if (smoothMs === null) delete next['smoothMs'];
  else if (smoothMs !== undefined) next['smoothMs'] = smoothMs;
  return next;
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

export interface TokenOption {
  name: string;
  type: string;
  /** Resolved value in the previewed theme, for swatches. */
  resolved: unknown;
}

export interface ValueKindSources {
  /** Tokens whose type fits a prop type. */
  tokensFor(propType: string): TokenOption[];
  /** Keys and default-locale text. */
  stringKeys(): readonly { key: string; text: string }[];
  addStringKey(key: string, text: string): void;
  /** Static check of a binding expression: error messages (empty = fine). */
  checkBinding(source: string, propType: string): string[];
  /** Autocomplete for a binding assigned to `propType` in the active document (06 § 6.8). */
  bindingServices?(propType: string): ExprServices;
  /** P1 binding presets (Switch on state…): the active document's state groups. */
  stateGroups?(): readonly PresetStateGroup[];
}

const TEXT_TYPES = new Set(['text', 'string']);

function Swatch({ value }: { value: unknown }) {
  if (typeof value !== 'string' || !value.startsWith('#')) return null;
  return (
    <span
      className="swatch"
      style={{
        background: `#${value.slice(1, 7)}`,
        opacity: parseInt(value.slice(7, 9) || 'FF', 16) / 255,
      }}
    />
  );
}

/** The badge plus its popup menu. `onSet` receives the new authored value. */
export function ValueKindBadge({
  value,
  propType,
  displayed,
  sources,
  disabled,
  smoothable = true,
  onSet,
}: {
  value: unknown;
  propType: string;
  /** The current displayed value, used when switching back to a literal. */
  displayed: unknown;
  sources: ValueKindSources;
  disabled?: boolean | undefined;
  /**
   * P1 `smoothMs` (02 § 2.3, 05 § 5.2) eases changes of node-prop bindings that interpolate:
   * false hides the binding editor's "Smooth (ms)" field (unless the binding already has one).
   */
  smoothable?: boolean | undefined;
  onSet(next: unknown): void;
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

  const tokens = useMemo(
    () => (open === 'token' ? sources.tokensFor(propType) : []),
    [open, sources, propType],
  );
  const keys = useMemo(() => (open === 'translated' ? sources.stringKeys() : []), [open, sources]);
  const q = query.toLowerCase();
  const errors =
    open === 'binding' && expr.trim() !== '' ? sources.checkBinding(expr, propType) : [];
  const smoothParsed = parseSmooth(smooth);
  const showSmooth = smoothable || smoothOf(value) !== undefined;

  const start = (next: NonNullable<typeof open>) => {
    setQuery('');
    if (next === 'binding') {
      setExpr(kind === 'binding' ? String((value as { $bind: unknown }).$bind) : '');
      setSmooth(String(smoothOf(value) ?? ''));
    }
    setOpen(next);
  };
  /** Applies the binding editor: the expression plus the Smooth field, keeping other fields. */
  const applyBinding = () => {
    if (expr.trim() === '' || smoothParsed === 'invalid') return;
    onSet(rebind(value, displayed, expr.trim(), showSmooth ? smoothParsed : undefined));
    setOpen(null);
  };

  return (
    <span className="vk" ref={ref}>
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
              onSet(displayed ?? null);
              setOpen(null);
            }}
          >
            {BADGE.literal} Literal
          </li>
          <li role="menuitem" onClick={() => start('token')}>
            {BADGE.token} Token…
          </li>
          {TEXT_TYPES.has(propType) && (
            <li role="menuitem" onClick={() => start('translated')}>
              {BADGE.translated} Translated…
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
              {BADGE.translated} Translation args…
            </li>
          )}
          <li role="menuitem" onClick={() => start('binding')}>
            {BADGE.binding} Binding…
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
              {BADGE.binding} {PRESET_TITLES[p]}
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
            input={kind === 'binding' ? String((value as { $bind: unknown }).$bind) : ''}
            displayed={displayed}
            onCancel={() => setPreset(null)}
            onApply={(source) => {
              // Re-applying keeps the binding's other fields (fallback, smoothMs).
              onSet(rebind(value, displayed, source));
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
                    <Swatch value={t.resolved} /> {t.name}
                    <span className="muted">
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
                    {k.key} <span className="muted">{k.text}</span>
                  </li>
                ))}
            {open === 'token' && tokens.length === 0 && (
              <li className="muted">No tokens of a matching type.</li>
            )}
          </ul>
          {open === 'translated' && (
            <button
              type="button"
              onClick={() => {
                const key = window.prompt(
                  'New string key (e.g. home.title)',
                  query.replace(/[^A-Za-z0-9_.]/g, ''),
                );
                if (!key) return;
                const text = typeof displayed === 'string' ? displayed : '';
                sources.addStringKey(key, text);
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
              className="vk-smooth"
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
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyBinding();
                  if (e.key === 'Escape') setOpen(null);
                }}
              />
            </label>
          )}
          {errors.length > 0 ? (
            <p className="error small">{errors.join(' · ')}</p>
          ) : smoothParsed === 'invalid' ? (
            <p className="error small">Smooth must be a number of milliseconds, 0 or more.</p>
          ) : (
            <p className="muted small">
              Enter to apply.{' '}
              {kind === 'binding'
                ? 'The fallback and other settings are kept.'
                : 'The current value is kept as the fallback.'}
            </p>
          )}
        </div>
      )}
    </span>
  );
}
