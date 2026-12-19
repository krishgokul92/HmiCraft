/**
 * Args of a translated value (02 § 2.3): `{"$t": "home.range", "args": {"km": …}}`. The
 * placeholders of the key's default-locale text (`Range {km} km`, plural blocks included,
 * 02 § 2.11) each get a row; an arg is a literal text or a binding (any value kind is allowed;
 * token and translated args are kept as they are). Apply writes the whole value in one step.
 */
import { parseMessage, type MessagePart } from '@hmicraft/expr';
import { useState } from 'react';

import { ExprInput, type ExprServices } from './ExprInput';

/**
 * Placeholder names of a string-table text, in order of first use: `{km}`, and the argument of
 * a plural block and the placeholders inside its cases (parsed like the runtime does, 02 § 2.11).
 * A malformed plural block fills only `{name}` placeholders at runtime, so only those count.
 */
export function placeholdersOf(text: string): string[] {
  const out: string[] = [];
  const add = (name: string) => {
    if (!out.includes(name)) out.push(name);
  };
  const parsed = parseMessage(text);
  if (!parsed.ok) {
    for (const m of text.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) add(m[1]!);
    return out;
  }
  const walk = (parts: readonly MessagePart[]): void => {
    for (const p of parts) {
      if (p.kind === 'arg') add(p.name);
      else if (p.kind === 'plural') {
        add(p.name);
        for (const c of p.cases) walk(c.parts);
      }
    }
  };
  walk(parsed.parts);
  return out;
}

type ArgKind = 'literal' | 'binding' | 'other';

interface ArgRow {
  name: string;
  kind: ArgKind;
  text: string;
  /** The authored arg, kept for fields this editor does not change (a binding's fallback…). */
  raw: unknown;
  inText: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function kindOfArg(v: unknown): ArgKind {
  if (isObject(v)) return '$bind' in v ? 'binding' : 'other';
  return 'literal';
}

/** The rows for a key: its placeholders, then args the value has that the text does not use. */
export function argRows(placeholders: readonly string[], args: unknown): ArgRow[] {
  const given = isObject(args) ? args : {};
  const row = (name: string, inText: boolean): ArgRow => {
    const raw = given[name];
    const kind = kindOfArg(raw);
    const text =
      kind === 'binding'
        ? String((raw as { $bind: unknown }).$bind)
        : kind === 'literal'
          ? raw === undefined || raw === null
            ? ''
            : String(raw)
          : JSON.stringify(raw);
    return { name, kind, text, raw, inText };
  };
  return [
    ...placeholders.map((n) => row(n, true)),
    ...Object.keys(given)
      .filter((n) => !placeholders.includes(n))
      .map((n) => row(n, false)),
  ];
}

/** The `args` object for the rows; empty rows are left out. */
export function argsFromRows(rows: readonly ArgRow[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const r of rows) {
    if (r.kind === 'other') {
      out[r.name] = r.raw;
      continue;
    }
    const t = r.kind === 'binding' ? r.text.trim() : r.text;
    if (t === '') continue;
    if (r.kind === 'binding') {
      out[r.name] = isObject(r.raw) && '$bind' in r.raw ? { ...r.raw, $bind: t } : { $bind: t };
    } else {
      // An unchanged number literal stays a number.
      out[r.name] = typeof r.raw === 'number' && String(r.raw) === t ? r.raw : t;
    }
  }
  return out;
}

export function TranslationArgsEditor({
  keyName,
  text,
  args,
  checkBinding,
  services,
  onApply,
  onCancel,
}: {
  keyName: string;
  /** The key's text in the default locale. */
  text: string;
  /** The value's current `args`, if any. */
  args: unknown;
  /** Error messages of a binding expression (no expected type: args may be text or numbers). */
  checkBinding(source: string): string[];
  services: ExprServices | null;
  onApply(value: { $t: string; args?: Record<string, unknown> }): void;
  onCancel(): void;
}) {
  const [rows, setRows] = useState(() => argRows(placeholdersOf(text), args));
  const errors = rows.map((r) =>
    r.kind === 'binding' && r.text.trim() !== '' ? checkBinding(r.text.trim()) : [],
  );
  const ok = errors.every((e) => e.length === 0);
  const update = (i: number, patch: Partial<ArgRow>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const apply = () => {
    if (!ok) return;
    const next = argsFromRows(rows);
    onApply(Object.keys(next).length > 0 ? { $t: keyName, args: next } : { $t: keyName });
  };
  return (
    <div
      className="vk-picker vk-args"
      role="group"
      aria-label="Translation args"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
      }}
    >
      <p className="small">
        <strong>{keyName}</strong> <span className="muted">{text}</span>
      </p>
      {rows.length === 0 && (
        <p className="muted small">The text has no {'{placeholders}'}: no args needed.</p>
      )}
      {rows.map((r, i) => (
        <div key={r.name} className="vk-arg">
          <span className="vk-arg-name" title={r.inText ? undefined : 'Not used by the text'}>
            {r.name}
            {!r.inText && ' ⚠'}
          </span>
          {r.kind === 'other' ? (
            <span className="non-literal" title="A token or translated arg, kept as it is">
              {r.text}
            </span>
          ) : (
            <>
              <select
                aria-label={`${r.name} kind`}
                value={r.kind}
                onChange={(e) => update(i, { kind: e.target.value as ArgKind })}
              >
                <option value="literal">• Text</option>
                <option value="binding">ƒ Binding</option>
              </select>
              {r.kind === 'binding' ? (
                <ExprInput
                  ariaLabel={`${r.name} expression`}
                  placeholder="e.g. formatNumber(data.vehicle.rangeKm)"
                  value={r.text}
                  services={services}
                  onChange={(t) => update(i, { text: t })}
                  onEnter={apply}
                  onEscape={onCancel}
                />
              ) : (
                <input
                  aria-label={`${r.name} value`}
                  value={r.text}
                  placeholder="(not set)"
                  onChange={(e) => update(i, { text: e.target.value })}
                  onKeyDown={(e) => e.key === 'Enter' && apply()}
                />
              )}
            </>
          )}
          {!r.inText && (
            <button
              type="button"
              className="secondary small-btn"
              aria-label={`Remove arg ${r.name}`}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              ✕
            </button>
          )}
          {errors[i]!.length > 0 && <p className="error small">{errors[i]!.join(' · ')}</p>}
        </div>
      ))}
      <div className="vk-args-actions">
        <button type="button" disabled={!ok} onClick={apply}>
          Apply
        </button>
        <button type="button" className="secondary" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
