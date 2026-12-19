/**
 * Token editor (07 § 7.16): one row per token, one column per theme. Color cells have swatches;
 * paint cells also open the paint editor (solid or gradient, 02 § 2.6.2); alias cells link to
 * their target. Tokens can be added, renamed (references follow) and deleted; rows are grouped by
 * prefix and can be filtered.
 */
import { Fragment, useState } from 'react';
import { createPortal } from 'react-dom';

import { useEditor } from '../state/editor-store';
import { useRevealRequest } from '../state/reveal-request';
import { useProjectSettings } from '../state/settings-request';
import { normalizeColor } from '../ui/fields';
import { PaintField, type PaintToken } from '../ui/PaintEditor';
import { describePaint, isGradient, paintCss } from '../ui/paint';
import { ifConfirmed } from '../ui/confirm';

export type TokenType = 'color' | 'paint' | 'number' | 'string' | 'assetRef';

export interface TokenDef {
  type: TokenType;
  value?: unknown;
  values?: Record<string, unknown>;
}

export interface TokenActions {
  tokensDoc(): { tokens: Record<string, TokenDef> } | null;
  themes(): string[];
  /** The project's default theme, marked in its column header. */
  defaultTheme?(): string;
  /**
   * `theme` null sets the theme-independent `value`. A `coalesceKey` merges the edits of one
   * gesture (e.g. dragging a gradient stop) into one undo entry until `breakCoalescing`.
   */
  setTokenValue(name: string, theme: string | null, value: unknown, coalesceKey?: string): void;
  breakCoalescing(): void;
  addToken(name: string, type: TokenType): void;
  renameToken(oldName: string, newName: string): void;
  deleteToken(name: string): void;
  /** Document names that reference a token. */
  tokenUsers(name: string): string[];
  /** Every reference to a token, for the "used by" list. */
  tokenUsages(name: string): TokenUsageRow[];
  /** Opens the document and selects the node of a usage. */
  revealProblem(docId: string, nodeId: string | undefined): void;
}

export interface TokenUsageRow {
  docId: string;
  nodeId: string | undefined;
  doc: string;
  label: string;
}

const NAME_RE = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/;

function isAlias(v: unknown): v is { $token: string } {
  return typeof v === 'object' && v !== null && '$token' in v;
}

/**
 * Color tokens with their color in `theme` (aliases followed), for gradient stop colors.
 * `theme` null: the theme-independent values (else the first theme's).
 */
export function colorTokensFor(
  tokens: Readonly<Record<string, TokenDef>>,
  theme: string | null,
  themes: readonly string[],
): PaintToken[] {
  const t = theme ?? themes[0] ?? null;
  const resolve = (name: string, depth: number): unknown => {
    const def = tokens[name];
    if (!def || depth > 16) return undefined;
    const v = (t !== null ? def.values?.[t] : undefined) ?? def.value;
    return isAlias(v) ? resolve(v.$token, depth + 1) : v;
  };
  return Object.keys(tokens)
    .filter((n) => tokens[n]!.type === 'color')
    .sort()
    .map((name) => ({ name, resolved: resolve(name, 0) }));
}

/**
 * The paint editor for a paint token cell (02 § 2.6.2), in a dialog. Edits apply as they are
 * made, so the canvas previews them; each committed edit is one undo entry.
 */
function PaintDialog({
  title,
  value,
  colorTokens,
  onChange,
  onClose,
}: {
  title: string;
  value: unknown;
  colorTokens: readonly PaintToken[];
  onChange(v: unknown, final: boolean): void;
  onClose(): void;
}) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal paint-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <h2>{title}</h2>
        <PaintField
          label="paint"
          value={typeof value === 'string' || isGradient(value) ? value : '#808080FF'}
          colorTokens={colorTokens}
          onChange={onChange}
        />
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

function Cell({
  type,
  value,
  inherited,
  onChange,
  onJump,
  paint,
}: {
  type: TokenType;
  value: unknown;
  inherited: boolean;
  onChange(v: unknown): void;
  onJump(name: string): void;
  /** Paint tokens: the gradient editor (title, stop tokens, live edits). */
  paint?:
    | {
        title: string;
        colorTokens: readonly PaintToken[];
        onChange(v: unknown, final: boolean): void;
        disabled: boolean;
      }
    | undefined;
}) {
  const [text, setText] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  if (isAlias(value)) {
    return (
      <button
        type="button"
        className="link alias"
        title="Go to the aliased token"
        onClick={() => onJump(value.$token)}
      >
        → {value.$token}
      </button>
    );
  }
  const shown =
    value === undefined || value === null
      ? ''
      : typeof value === 'string'
        ? value
        : JSON.stringify(value);
  const commit = (raw: string) => {
    setText(null);
    if (raw === shown) return;
    if (raw.trim() === '') return onChange(undefined);
    if (raw.startsWith('@')) return onChange({ $token: raw.slice(1) });
    if (type === 'color' || (type === 'paint' && !raw.startsWith('{'))) {
      const c = normalizeColor(raw);
      if (c) onChange(c);
      return;
    }
    if (type === 'number') {
      const n = Number(raw);
      if (Number.isFinite(n)) onChange(n);
      return;
    }
    if (type === 'paint') {
      try {
        onChange(JSON.parse(raw));
      } catch {
        // Invalid gradient JSON: keep the old value.
      }
      return;
    }
    onChange(raw);
  };
  return (
    <span className={`token-cell ${inherited ? 'inherited' : ''}`}>
      {type === 'paint' && paint && (
        <button
          type="button"
          className="paint-swatch checker"
          title={`Edit paint (${describePaint(value) || 'none'})`}
          aria-label={`Edit paint: ${paint.title}`}
          disabled={paint.disabled}
          onClick={() => setEditing(true)}
        >
          <span style={{ background: paintCss(value) }} />
        </button>
      )}
      {editing &&
        paint &&
        // Outside the table, so the table's cell styles do not apply to the dialog.
        createPortal(
          <PaintDialog
            title={paint.title}
            value={value}
            colorTokens={paint.colorTokens}
            onChange={paint.onChange}
            onClose={() => setEditing(false)}
          />,
          document.body,
        )}
      {(type === 'color' || type === 'paint') && typeof value === 'string' && (
        <input
          type="color"
          aria-label="Pick color"
          value={(normalizeColor(value) ?? '#000000FF').slice(0, 7)}
          onChange={(e) =>
            onChange(
              `${e.target.value.toUpperCase()}${(normalizeColor(value) ?? '#000000FF').slice(7)}`,
            )
          }
        />
      )}
      <input
        aria-label="Token value"
        value={text ?? shown}
        placeholder={inherited ? '(default)' : ''}
        title="A value, or @token.name for an alias. Empty removes this theme's value."
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      />
    </span>
  );
}

export function TokenEditor({ actions }: { actions: TokenActions }) {
  useEditor((s) => s.revision);
  const [filter, setFilter] = useState('');
  const [highlight, setHighlight] = useState<string | null>(null);
  // 07 § 7.9: a problem's token, from the Problems panel.
  useRevealRequest('tokens', (name) => {
    setFilter(name);
    setHighlight(name);
  });
  /** Token whose usages are listed below its row. */
  const [usagesOf, setUsagesOf] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<TokenType>('color');
  const doc = actions.tokensDoc();
  const themes = actions.themes();
  const tokens = doc?.tokens ?? {};
  const readOnly = useEditor((s) => s.session?.store.readOnly ?? true);

  const groups = (() => {
    const names = Object.keys(tokens)
      .filter((n) => n.toLowerCase().includes(filter.toLowerCase()))
      .sort();
    const by = new Map<string, string[]>();
    for (const n of names) {
      const prefix = n.split('.')[0] ?? n;
      by.set(prefix, [...(by.get(prefix) ?? []), n]);
    }
    return [...by.entries()];
  })();

  if (!doc) return <p className="panel-empty">This project has no themes/tokens.json.</p>;

  /** Gradient editing of a paint token's value in one theme (or all themes). */
  const paintEditing = (name: string, theme: string | null) => ({
    title: `${name} — ${theme ?? 'all themes'}`,
    colorTokens: colorTokensFor(tokens, theme, themes),
    disabled: readOnly,
    onChange: (v: unknown, final: boolean) => {
      actions.setTokenValue(name, theme, v, `tokenpaint:${name}:${theme ?? ''}`);
      if (final) actions.breakCoalescing();
    },
  });

  const jump = (name: string) => {
    setFilter('');
    setHighlight(name);
    document.getElementById(`token-${name}`)?.scrollIntoView({ block: 'center' });
  };

  return (
    <div className="token-editor">
      <div className="panel-toolbar">
        <input
          placeholder="Filter tokens"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter tokens"
        />
        <button
          type="button"
          className="secondary"
          title="Add, remove or choose the default theme, and set the theme transition (Project settings)"
          onClick={() => useProjectSettings.getState().show('themes')}
        >
          Themes…
        </button>
        <span className="spacer" />
        <input
          placeholder="new.token.name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          aria-label="New token name"
        />
        <select
          value={newType}
          onChange={(e) => setNewType(e.target.value as TokenType)}
          aria-label="New token type"
        >
          {(['color', 'paint', 'number', 'string', 'assetRef'] as const).map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <button
          type="button"
          disabled={readOnly || !NAME_RE.test(newName) || newName in tokens}
          onClick={() => {
            actions.addToken(newName, newType);
            setNewName('');
          }}
        >
          Add
        </button>
      </div>
      <table className="grid-table">
        <thead>
          <tr>
            <th>Token</th>
            <th>Type</th>
            <th>All themes</th>
            {themes.map((t) => (
              <th key={t}>
                {t}
                {t === actions.defaultTheme?.() ? ' (default)' : ''}
              </th>
            ))}
            <th>Used by</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {groups.map(([prefix, names]) => (
            <Fragment key={prefix}>
              <tr className="group-row">
                <td colSpan={themes.length + 5}>{prefix}</td>
              </tr>
              {names.map((name) => {
                const def = tokens[name]!;
                const users = actions.tokenUsers(name);
                const row = (
                  <tr
                    key={name}
                    id={`token-${name}`}
                    className={highlight === name ? 'highlight' : ''}
                  >
                    <td>
                      <input
                        className="token-name"
                        defaultValue={name}
                        key={name}
                        disabled={readOnly}
                        aria-label="Token name"
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v !== name && NAME_RE.test(v) && !(v in tokens))
                            actions.renameToken(name, v);
                          else e.target.value = name;
                        }}
                        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                      />
                    </td>
                    <td className="muted">{def.type}</td>
                    <td>
                      <Cell
                        type={def.type}
                        value={def.value}
                        inherited={false}
                        onJump={jump}
                        onChange={(v) => actions.setTokenValue(name, null, v)}
                        paint={def.type === 'paint' ? paintEditing(name, null) : undefined}
                      />
                    </td>
                    {themes.map((t) => (
                      <td key={t}>
                        <Cell
                          type={def.type}
                          value={def.values?.[t] ?? def.value}
                          inherited={def.values?.[t] === undefined}
                          onJump={jump}
                          onChange={(v) => actions.setTokenValue(name, t, v)}
                          paint={def.type === 'paint' ? paintEditing(name, t) : undefined}
                        />
                      </td>
                    ))}
                    <td className="muted">
                      <button
                        type="button"
                        className="link-btn"
                        title={users.length > 0 ? `Used in ${users.join(', ')}` : 'Not used'}
                        aria-expanded={usagesOf === name}
                        disabled={users.length === 0}
                        onClick={() => setUsagesOf(usagesOf === name ? null : name)}
                      >
                        {users.length > 0 ? `${users.length} ▾` : '0'}
                      </button>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="secondary small-btn"
                        disabled={readOnly}
                        title="Delete token"
                        onClick={() => {
                          const msg =
                            users.length > 0
                              ? `Delete ${name}? It is used by ${users.join(', ')}.`
                              : `Delete ${name}?`;
                          ifConfirmed(msg, () => actions.deleteToken(name));
                        }}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                );
                return usagesOf === name ? (
                  <Fragment key={name}>
                    {row}
                    <tr className="usage-row">
                      <td colSpan={themes.length + 5}>
                        <ul className="usages">
                          {actions.tokenUsages(name).map((us, i) => (
                            <li key={i}>
                              <button
                                type="button"
                                className="link-btn"
                                onClick={() => actions.revealProblem(us.docId, us.nodeId)}
                              >
                                {us.doc}
                              </button>{' '}
                              <span className="muted">{us.label}</span>
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  </Fragment>
                ) : (
                  row
                );
              })}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
