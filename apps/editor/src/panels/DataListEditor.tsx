/**
 * The items of a `list` value (02 § 2.13: "Lists of records (e.g. tracks) are value fields of
 * type list"), edited as a table (07 § 7.10): one row per item, one column per record key (or
 * one `value` column for a list of plain values). Rows are added, duplicated, moved and deleted;
 * columns are added, renamed, retyped and deleted; rows can be pasted from a spreadsheet (CSV or
 * tab-separated, with a header line). Edits stay in the dialog until **Apply**, which is one
 * undo step.
 */
import { useState } from 'react';

import {
  COLUMN_TYPES,
  VALUE_COLUMN,
  cellText,
  listTable,
  moveItem,
  newRow,
  parseCell,
  parsePastedRows,
  tableList,
  tableToCsv,
  toColumnType,
  type ColumnType,
  type Json,
  type JsonRecord,
  type ListColumn,
  type ListTable,
} from './data-list';

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** One cell: text committed on blur or Enter (Escape reverts); booleans are checkboxes. */
function Cell({
  value,
  type,
  label,
  disabled,
  onCommit,
}: {
  value: Json | undefined;
  type: ColumnType;
  label: string;
  disabled: boolean;
  onCommit(text: string): void;
}) {
  const shown = cellText(value, type);
  const [text, setText] = useState(shown);
  const [editing, setEditing] = useState(false);
  if (!editing && text !== shown) setText(shown);
  if (type === 'boolean')
    return (
      <input
        type="checkbox"
        aria-label={label}
        disabled={disabled}
        checked={value === true}
        onChange={(e) => onCommit(e.target.checked ? 'true' : 'false')}
      />
    );
  return (
    <span className="list-cell">
      {type === 'color' && typeof value === 'string' && (
        <span
          className="swatch"
          style={{
            background: `#${value.slice(1, 7)}`,
            opacity: parseInt(value.slice(7, 9) || 'FF', 16) / 255,
          }}
        />
      )}
      <input
        aria-label={label}
        disabled={disabled}
        className={type === 'number' ? 'num' : undefined}
        value={text}
        onFocus={() => setEditing(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setEditing(false);
          if (text !== shown) onCommit(text);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            setText(shown);
            setEditing(false);
          }
        }}
      />
    </span>
  );
}

/** A column header: name (records only), type and delete. */
function ColumnHead({
  column,
  index,
  records,
  disabled,
  onRename,
  onRetype,
  onDelete,
}: {
  column: ListColumn;
  index: number;
  records: boolean;
  disabled: boolean;
  onRename(name: string): string | null;
  onRetype(type: ColumnType): void;
  onDelete(): void;
}) {
  const [name, setName] = useState(column.name);
  const [error, setError] = useState<string | null>(null);
  return (
    <th>
      <div className="list-head">
        {records ? (
          <input
            aria-label={`Column ${index + 1} name`}
            disabled={disabled}
            style={{ width: `${Math.max(6, name.length + 2)}ch` }}
            value={name}
            aria-invalid={error !== null}
            title={error ?? undefined}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              if (name === column.name) return;
              const err = onRename(name.trim());
              setError(err);
              if (err !== null) setName(column.name);
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        ) : (
          <span>{column.name}</span>
        )}
        <select
          aria-label={`Type of ${column.name}`}
          disabled={disabled}
          value={column.type}
          onChange={(e) => onRetype(e.target.value as ColumnType)}
        >
          {COLUMN_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        {records && (
          <button
            type="button"
            className="icon-btn"
            title={`Delete column ${column.name}`}
            aria-label={`Delete column ${column.name}`}
            disabled={disabled}
            onClick={onDelete}
          >
            ✕
          </button>
        )}
      </div>
      {error !== null && <span className="problem-text">{error}</span>}
    </th>
  );
}

export function DataListEditor({
  title,
  value,
  disabled,
  onApply,
  onCancel,
}: {
  /** What is edited, e.g. `data.media.tracks`. */
  title: string;
  value: readonly unknown[];
  disabled: boolean;
  onApply(list: Json[]): void;
  onCancel(): void;
}) {
  const [table, setTable] = useState<ListTable>(() => listTable(value));
  const [error, setError] = useState<string | null>(null);
  const [newColumn, setNewColumn] = useState<{ name: string; type: ColumnType } | null>(null);
  const [paste, setPaste] = useState<{ text: string; replace: boolean } | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const changed = JSON.stringify(tableList(table)) !== JSON.stringify(value);
  const { columns, rows, records } = table;

  const setRows = (next: JsonRecord[]) => setTable({ ...table, rows: next });
  const setCell = (ri: number, column: ListColumn, text: string) => {
    const parsed = parseCell(text, column.type);
    if ('error' in parsed) {
      setError(`Row ${ri + 1}, ${column.name}: ${parsed.error}.`);
      return;
    }
    setError(null);
    setRows(rows.map((r, i) => (i === ri ? { ...r, [column.name]: parsed.value } : r)));
  };
  const renameColumn = (ci: number, name: string): string | null => {
    const from = columns[ci]!.name;
    if (!IDENT.test(name)) return `"${name}" is not a valid key (letters, digits, _)`;
    if (columns.some((c, i) => i !== ci && c.name === name)) return `There is already a ${name}`;
    setTable({
      ...table,
      columns: columns.map((c, i) => (i === ci ? { ...c, name } : c)),
      rows: rows.map((r) => {
        const out: JsonRecord = {};
        for (const [k, v] of Object.entries(r)) out[k === from ? name : k] = v;
        return out;
      }),
    });
    return null;
  };
  const retypeColumn = (ci: number, type: ColumnType) => {
    const c = columns[ci]!;
    setTable({
      ...table,
      columns: columns.map((col, i) => (i === ci ? { ...col, type } : col)),
      rows: rows.map((r) =>
        Object.hasOwn(r, c.name) ? { ...r, [c.name]: toColumnType(r[c.name], type) } : r,
      ),
    });
  };
  const deleteColumn = (ci: number) => {
    const name = columns[ci]!.name;
    setTable({
      ...table,
      columns: columns.filter((_, i) => i !== ci),
      rows: rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== name))),
    });
  };
  const addColumn = () => {
    if (newColumn === null) return;
    const name = newColumn.name.trim();
    if (!IDENT.test(name)) {
      setError(`"${name}" is not a valid key (letters, digits, _).`);
      return;
    }
    if (columns.some((c) => c.name === name)) {
      setError(`There is already a column ${name}.`);
      return;
    }
    const column = { name, type: newColumn.type };
    setError(null);
    setNewColumn(null);
    setTable({
      ...table,
      columns: [...columns, column],
      rows: rows.map((r) => ({ ...r, ...newRow([column]) })),
    });
  };
  const applyPaste = () => {
    if (paste === null) return;
    const r = parsePastedRows(paste.text, columns);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    if (!records && (r.columns.length !== 1 || r.columns[0]!.name !== VALUE_COLUMN)) {
      setError(`This list holds plain values: paste one column named "${VALUE_COLUMN}".`);
      return;
    }
    const merged = paste.replace
      ? r.columns
      : [...columns, ...r.columns.filter((c) => !columns.some((x) => x.name === c.name))];
    setTable({
      records,
      columns: merged,
      rows: paste.replace ? r.rows : [...rows, ...r.rows],
    });
    setWarnings(r.warnings);
    setError(null);
    setPaste(null);
  };

  return (
    <div className="modal-backdrop">
      <div
        className="modal list-editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="list-editor-title"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !(e.target instanceof HTMLInputElement)) onCancel();
        }}
      >
        <h2 id="list-editor-title">Items of {title}</h2>
        <p className="muted" aria-label="List size">
          {rows.length} {rows.length === 1 ? 'item' : 'items'}
          {records ? ` · ${columns.length} ${columns.length === 1 ? 'column' : 'columns'}` : ''}
        </p>
        <div className="list-toolbar">
          <button
            type="button"
            className="small-btn"
            disabled={disabled}
            onClick={() => setRows([...rows, newRow(columns)])}
          >
            + Item
          </button>
          {records && (
            <button
              type="button"
              className="small-btn secondary"
              disabled={disabled}
              onClick={() => setNewColumn(newColumn ? null : { name: '', type: 'string' })}
            >
              + Column…
            </button>
          )}
          <button
            type="button"
            className="small-btn secondary"
            disabled={disabled}
            title="Paste rows copied from a spreadsheet or a CSV file, header line first"
            onClick={() => setPaste(paste ? null : { text: '', replace: rows.length === 0 })}
          >
            Paste rows…
          </button>
          <button
            type="button"
            className="small-btn secondary"
            disabled={rows.length === 0 || !navigator.clipboard}
            title="Copy the items as CSV, e.g. to edit them in a spreadsheet"
            onClick={() => void navigator.clipboard?.writeText(tableToCsv(table))}
          >
            Copy as CSV
          </button>
          {rows.length === 0 && (
            <label className="list-kind">
              Items are{' '}
              <select
                aria-label="Items are"
                disabled={disabled}
                value={records ? 'records' : (columns[0]?.type ?? 'string')}
                onChange={(e) =>
                  setTable(
                    e.target.value === 'records'
                      ? { records: true, columns: [], rows: [] }
                      : {
                          records: false,
                          columns: [{ name: VALUE_COLUMN, type: e.target.value as ColumnType }],
                          rows: [],
                        },
                  )
                }
              >
                <option value="records">records (columns)</option>
                <option value="number">numbers</option>
                <option value="string">strings</option>
                <option value="boolean">booleans</option>
                <option value="color">colors</option>
              </select>
            </label>
          )}
        </div>
        {newColumn !== null && (
          <div className="list-toolbar" aria-label="New column">
            <input
              autoFocus
              aria-label="Column name"
              placeholder="name"
              value={newColumn.name}
              onChange={(e) => setNewColumn({ ...newColumn, name: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && addColumn()}
            />
            <select
              aria-label="Column type"
              value={newColumn.type}
              onChange={(e) => setNewColumn({ ...newColumn, type: e.target.value as ColumnType })}
            >
              {COLUMN_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <button type="button" className="small-btn" onClick={addColumn}>
              Add column
            </button>
          </div>
        )}
        {paste !== null && (
          <div className="list-paste" aria-label="Paste rows">
            <textarea
              autoFocus
              aria-label="Rows to paste"
              rows={6}
              placeholder={
                records
                  ? 'id,title,artist\nt01,Coastal Lights,The Night Ferries'
                  : `${VALUE_COLUMN}\n1\n2`
              }
              value={paste.text}
              onChange={(e) => setPaste({ ...paste, text: e.target.value })}
            />
            <div className="list-toolbar">
              <label>
                <input
                  type="checkbox"
                  checked={paste.replace}
                  onChange={(e) => setPaste({ ...paste, replace: e.target.checked })}
                />{' '}
                Replace the current items
              </label>
              <button
                type="button"
                className="small-btn"
                disabled={paste.text.trim() === ''}
                onClick={applyPaste}
              >
                Add rows
              </button>
            </div>
          </div>
        )}
        {error !== null && (
          <p className="error small" role="alert">
            {error}
          </p>
        )}
        {warnings.map((w) => (
          <p key={w} className="problem-text">
            {w}
          </p>
        ))}
        <div className="list-table">
          <table className="grid-table" aria-label="Items">
            <thead>
              <tr>
                <th>#</th>
                {columns.map((c, ci) => (
                  <ColumnHead
                    key={`${ci}:${c.name}`}
                    column={c}
                    index={ci}
                    records={records}
                    disabled={disabled}
                    onRename={(n) => renameColumn(ci, n)}
                    onRetype={(t) => retypeColumn(ci, t)}
                    onDelete={() => deleteColumn(ci)}
                  />
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  <td className="muted">{ri}</td>
                  {columns.map((c) => (
                    <td key={c.name}>
                      <Cell
                        value={r[c.name]}
                        type={c.type}
                        label={`Item ${ri} ${c.name}`}
                        disabled={disabled}
                        onCommit={(t) => setCell(ri, c, t)}
                      />
                    </td>
                  ))}
                  <td className="list-row-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Move item ${ri} up`}
                      title="Move up"
                      disabled={disabled || ri === 0}
                      onClick={() => setRows(moveItem(rows, ri, ri - 1))}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Move item ${ri} down`}
                      title="Move down"
                      disabled={disabled || ri === rows.length - 1}
                      onClick={() => setRows(moveItem(rows, ri, ri + 1))}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Duplicate item ${ri}`}
                      title="Duplicate"
                      disabled={disabled}
                      onClick={() => {
                        const next = [...rows];
                        next.splice(ri + 1, 0, { ...r });
                        setRows(next);
                      }}
                    >
                      ⧉
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Delete item ${ri}`}
                      title="Delete"
                      disabled={disabled}
                      onClick={() => setRows(rows.filter((_, i) => i !== ri))}
                    >
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && (
            <p className="muted small">
              No items yet. Click <strong>+ Item</strong>
              {records ? ', add columns,' : ''} or paste rows from a spreadsheet.
            </p>
          )}
        </div>
        <div className="modal-actions">
          <button
            type="button"
            disabled={disabled || !changed}
            onClick={() => onApply(tableList(table))}
          >
            Apply
          </button>
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
