/**
 * String table (07 § 7.16): one row per key, one column per locale. Missing cells are highlighted.
 * Search, copy key, add, rename (references follow) and delete keys. P1: CSV import and export
 * for translators (format and rules in `strings-csv.ts`); an import shows what it will change
 * first and applies as one undo step.
 */
import { useState } from 'react';

import { useEditor } from '../state/editor-store';
import { useRevealRequest } from '../state/reveal-request';
import { useProjectSettings } from '../state/settings-request';
import {
  planStringsImport,
  stringsToCsv,
  type StringEdit,
  type StringsImportPlan,
} from './strings-csv';
import './string-table.css';
import { ifConfirmed } from '../ui/confirm';
import { leaveByKey, useTyped } from '../ui/typed-text';

export interface StringActions {
  locales(): string[];
  defaultLocale(): string;
  /** Strings of a locale, or null if the locale has no strings file. */
  strings(locale: string): Readonly<Record<string, string>> | null;
  setString(locale: string, key: string, value: string | undefined): void;
  /** Why the strings file of a locale is not in the project, although it is there. */
  stringsProblem?(locale: string): string | null;
  /** Adds a key to every locale; false if that failed. */
  addStringKey(key: string, defaultText: string): boolean;
  renameStringKey(oldKey: string, newKey: string): void;
  deleteStringKey(key: string): void;
  /** Per-locale font fallback families (02 § 2.11 `settings.fontFallback`, P1). */
  fontFallback?(locale: string): string[];
  setFontFallback?(locale: string, families: readonly string[]): void;
  /** P1 CSV import: asks for a `.csv` file; its name and text, or null if cancelled. */
  pickStringsCsv?(): Promise<{ name: string; text: string } | null>;
  /** P1 CSV export: writes the text where the user chooses; the path, or null. */
  saveStringsCsv?(text: string): Promise<string | null>;
  /** Writes imported translations as one undo step. */
  importStrings?(edits: readonly StringEdit[], label: string): void;
}

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

export function StringTable({ actions }: { actions: StringActions }) {
  useEditor((s) => s.revision);
  const readOnly = useEditor((s) => s.session?.store.readOnly ?? true);
  const [search, setSearch] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  // 07 § 7.9: a problem's key, from the Problems panel.
  useRevealRequest('strings', (key) => {
    setSearch(key);
    setOnlyMissing(false);
  });
  const [newKey, setNewKey] = useState('');
  const [newText, setNewText] = useState('');
  const [csv, setCsv] = useState<
    { name: string; plan: StringsImportPlan } | { name: string; error: string } | null
  >(null);
  const locales = actions.locales();
  const def = actions.defaultLocale();
  const tables = locales.map((l) => [l, actions.strings(l)] as const);

  // Cheap to compute; recomputed on every render so it follows the store.
  const keys = (() => {
    const all = new Set<string>();
    for (const [, t] of tables) for (const k of Object.keys(t ?? {})) all.add(k);
    const q = search.toLowerCase();
    return [...all].sort().filter((k) => {
      if (onlyMissing && tables.every(([, t]) => (t?.[k] ?? '') !== '')) return false;
      if (q === '') return true;
      return (
        k.toLowerCase().includes(q) ||
        tables.some(([, t]) => (t?.[k] ?? '').toLowerCase().includes(q))
      );
    });
  })();

  return (
    <div className="string-table">
      <div className="panel-toolbar">
        <input
          placeholder="Search keys and text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search strings"
        />
        <label className="toggle">
          <input
            type="checkbox"
            checked={onlyMissing}
            onChange={(e) => setOnlyMissing(e.target.checked)}
          />{' '}
          Missing only
        </label>
        <button
          type="button"
          className="secondary"
          title="Add or remove a locale, or choose the default locale (Project settings)"
          onClick={() => useProjectSettings.getState().show('locales')}
        >
          Locales…
        </button>
        <span className="spacer" />
        <input
          placeholder="new.key"
          value={newKey}
          onChange={(e) => setNewKey(e.target.value)}
          aria-label="New key"
        />
        <input
          placeholder={`Text (${def})`}
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          aria-label="New key text"
        />
        <button
          type="button"
          disabled={readOnly || !KEY_RE.test(newKey) || keys.includes(newKey)}
          onClick={() => {
            if (!actions.addStringKey(newKey, newText)) return;
            setNewKey('');
            setNewText('');
          }}
        >
          New key
        </button>
        {actions.pickStringsCsv && actions.importStrings && (
          <button
            type="button"
            className="secondary"
            disabled={readOnly}
            title="Import translations from a CSV file (header: key, then locales)"
            onClick={() =>
              void actions.pickStringsCsv?.().then((file) => {
                if (!file) return;
                const r = planStringsImport(file.text, locales, (l) => actions.strings(l));
                setCsv(
                  r.ok ? { name: file.name, plan: r.plan } : { name: file.name, error: r.error },
                );
              })
            }
          >
            Import CSV…
          </button>
        )}
        {actions.saveStringsCsv && (
          <button
            type="button"
            className="secondary"
            title="Export every key and locale as CSV for translators"
            onClick={() =>
              void actions.saveStringsCsv?.(stringsToCsv(locales, (l) => actions.strings(l)))
            }
          >
            Export CSV…
          </button>
        )}
      </div>
      {csv && (
        <CsvImportDialog
          name={csv.name}
          result={csv}
          onCancel={() => setCsv(null)}
          onImport={(plan) => {
            actions.importStrings?.(plan.edits, `Import strings from ${csv.name}`);
            setCsv(null);
          }}
        />
      )}
      <table className="grid-table">
        <thead>
          <tr>
            <th>Key</th>
            {locales.map((l) => {
              const problem = actions.stringsProblem?.(l);
              return (
                <th key={l} title={problem ?? undefined}>
                  {l}
                  {l === def ? ' (default)' : ''}
                  {problem
                    ? ' — file cannot be read'
                    : actions.strings(l) === null
                      ? ' — no file'
                      : ''}
                </th>
              );
            })}
            <th />
          </tr>
          {actions.fontFallback && (
            <tr className="font-fallback">
              <th title="Fonts used, in order, for characters a text's own font lacks (e.g. CJK), before the default font">
                Font fallback
              </th>
              {locales.map((l) => (
                <th key={l}>
                  <FallbackInput
                    locale={l}
                    value={actions.fontFallback?.(l) ?? []}
                    disabled={readOnly || !actions.setFontFallback}
                    onChange={(families) => actions.setFontFallback?.(l, families)}
                  />
                </th>
              ))}
              <th />
            </tr>
          )}
        </thead>
        <tbody>
          {keys.map((k) => (
            <tr key={k}>
              <td>
                <input
                  className="token-name"
                  defaultValue={k}
                  key={k}
                  disabled={readOnly}
                  aria-label="String key"
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    if (v !== k && KEY_RE.test(v) && !keys.includes(v))
                      actions.renameStringKey(k, v);
                    else e.target.value = k;
                  }}
                  onKeyDown={leaveByKey}
                />
              </td>
              {tables.map(([l, t]) => {
                const v = t?.[k];
                const missing = v === undefined || v === '';
                return (
                  <td key={l} className={missing ? 'missing' : ''}>
                    <input
                      key={`${k}:${l}:${v ?? ''}`}
                      defaultValue={v ?? ''}
                      disabled={readOnly || t === null}
                      aria-label={`${k} in ${l}`}
                      placeholder={missing ? 'missing' : ''}
                      onBlur={(e) => {
                        if (e.target.value !== (v ?? '')) actions.setString(l, k, e.target.value);
                      }}
                      onKeyDown={leaveByKey}
                    />
                  </td>
                );
              })}
              <td className="row-actions">
                <button
                  type="button"
                  className="secondary small-btn"
                  title="Copy key"
                  onClick={() => void navigator.clipboard?.writeText(k)}
                >
                  ⧉
                </button>
                <button
                  type="button"
                  className="secondary small-btn"
                  disabled={readOnly}
                  title="Delete key"
                  onClick={() =>
                    ifConfirmed(`Delete the key ${k} from every locale?`, () =>
                      actions.deleteStringKey(k),
                    )
                  }
                >
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {keys.length === 0 && <p className="panel-empty">No strings match.</p>}
    </div>
  );
}

/** Rows of the import summary shown at most; the rest are counted. */
const SHOWN_CHANGES = 200;

/** What a CSV import will change (07 § 7.16): counts, warnings and the changed cells. */
function CsvImportDialog({
  name,
  result,
  onCancel,
  onImport,
}: {
  name: string;
  result: { plan: StringsImportPlan } | { error: string };
  onCancel(): void;
  onImport(plan: StringsImportPlan): void;
}) {
  const plan = 'plan' in result ? result.plan : null;
  const added = plan?.changes.filter((c) => c.from === undefined || c.from === '').length ?? 0;
  const changed = (plan?.changes.length ?? 0) - added;
  return (
    <div className="modal-backdrop">
      <div
        className="modal csv-import"
        role="dialog"
        aria-modal="true"
        aria-labelledby="csv-import-title"
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
      >
        <h2 id="csv-import-title">Import {name}</h2>
        {'error' in result ? (
          <p className="error">{result.error}</p>
        ) : (
          <>
            <p aria-label="Import summary">
              {changed} translation{changed === 1 ? '' : 's'} changed, {added} added
              {plan!.newKeys.length > 0
                ? `, ${plan!.newKeys.length} new key${plan!.newKeys.length === 1 ? '' : 's'}`
                : ''}
              ; {plan!.unchanged} already up to date. Empty cells change nothing.
            </p>
            {plan!.warnings.length > 0 && (
              <ul className="csv-warnings" aria-label="Import warnings">
                {plan!.warnings.map((w, i) => (
                  <li key={i} className="warn">
                    {w}
                  </li>
                ))}
              </ul>
            )}
            {plan!.changes.length > 0 && (
              <div className="csv-changes">
                <table className="grid-table" aria-label="Changes">
                  <thead>
                    <tr>
                      <th>Key</th>
                      <th>Locale</th>
                      <th>Now</th>
                      <th>Imported</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan!.changes.slice(0, SHOWN_CHANGES).map((c) => (
                      <tr key={`${c.key}\u0000${c.locale}`}>
                        <td>
                          {c.key}
                          {plan!.newKeys.includes(c.key) && <span className="muted"> (new)</span>}
                        </td>
                        <td>{c.locale}</td>
                        <td className={c.from ? 'csv-old' : 'missing'}>{c.from || 'missing'}</td>
                        <td className="csv-new">{c.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {plan!.changes.length > SHOWN_CHANGES && (
                  <p className="muted small">…and {plan!.changes.length - SHOWN_CHANGES} more.</p>
                )}
              </div>
            )}
          </>
        )}
        <div className="modal-actions">
          {plan && (
            <button type="button" disabled={plan.edits.length === 0} onClick={() => onImport(plan)}>
              Import
            </button>
          )}
          <button type="button" className="secondary" onClick={onCancel}>
            {plan ? 'Cancel' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Comma-separated fallback families of one locale, committed on blur or Enter. */
function FallbackInput({
  locale,
  value,
  disabled,
  onChange,
}: {
  locale: string;
  value: readonly string[];
  disabled: boolean;
  onChange(families: string[]): void;
}) {
  const shown = value.join(', ');
  const typed = useTyped(shown, (text) => {
    if (text === shown) return;
    const families = text.split(',').map((f) => f.trim());
    onChange(families.filter((f) => f !== ''));
  });
  return (
    <input
      aria-label={`Font fallback for ${locale}`}
      placeholder="e.g. Noto Sans JP"
      disabled={disabled}
      {...typed}
    />
  );
}
