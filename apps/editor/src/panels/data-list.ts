/**
 * The Data panel's value editors without the UI (07 § 7.10, 02 § 2.13): value types and how a
 * value converts when its field's type changes, the table shape of a `list` value (records, as
 * the demo's 30 tracks, or plain values), and rows pasted as CSV or tab-separated text (from a
 * spreadsheet) turned into list items.
 */
import { normalizeColor } from '../ui/fields';
import { csvField, detectDelimiter, parseCsv } from './strings-csv';

/** Types of `value` fields (02 § 2.13). */
export const VALUE_TYPES = [
  'number',
  'integer',
  'boolean',
  'string',
  'color',
  'list',
  'object',
] as const;
export type ValueType = (typeof VALUE_TYPES)[number];

export const isValueType = (t: unknown): t is ValueType =>
  typeof t === 'string' && (VALUE_TYPES as readonly string[]).includes(t);

/** Types of a list column or object entry: scalars, or `json` for nested lists and objects. */
export const COLUMN_TYPES = ['number', 'string', 'boolean', 'color', 'json'] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonRecord = { [key: string]: Json };

export const isRecord = (v: unknown): v is JsonRecord =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const COLOR_RE = /^#[0-9A-F]{8}$/i;
/** A number as CSV cells and typed text hold it: strict decimal, no `0x`, no blanks. */
const NUMBER_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/** The value a new field, list cell or object entry of a type starts with. */
export function defaultValue(type: ValueType | ColumnType): Json {
  switch (type) {
    case 'number':
    case 'integer':
      return 0;
    case 'boolean':
      return false;
    case 'string':
      return '';
    case 'color':
      return '#FFFFFFFF';
    case 'list':
      return [];
    case 'object':
      return {};
    default:
      return null;
  }
}

/** A field definition of kind `value` with its type's default value. */
export function newValueField(type: ValueType): JsonRecord {
  return { kind: 'value', type, value: defaultValue(type) };
}

/**
 * `value` converted to `type` when a field's type changes (07 § 7.10): numbers ↔ strings and
 * booleans keep their meaning where they can, a color is normalized, anything else becomes the
 * type's default.
 */
export function convertValue(value: unknown, type: ValueType): Json {
  switch (type) {
    case 'number':
    case 'integer': {
      const n =
        typeof value === 'number'
          ? value
          : typeof value === 'boolean'
            ? Number(value)
            : typeof value === 'string' && NUMBER_RE.test(value.trim())
              ? Number(value.trim())
              : 0;
      const finite = Number.isFinite(n) ? n : 0;
      return type === 'integer' ? Math.round(finite) : finite;
    }
    case 'boolean':
      return value === true || value === 'true' || (typeof value === 'number' && value !== 0);
    case 'string':
      return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : '';
    case 'color':
      return (typeof value === 'string' ? normalizeColor(value) : null) ?? '#FFFFFFFF';
    case 'list':
      return Array.isArray(value) ? (value as Json[]) : [];
    case 'object':
      return isRecord(value) ? value : {};
  }
}

/** The column type that holds every value: numbers, booleans, colors, text, or JSON. */
export function inferColumnType(values: readonly unknown[]): ColumnType {
  const present = values.filter((v) => v !== undefined && v !== null);
  if (present.length === 0) return 'string';
  if (present.every((v) => typeof v === 'number')) return 'number';
  if (present.every((v) => typeof v === 'boolean')) return 'boolean';
  if (present.every((v) => typeof v === 'string' && COLOR_RE.test(v))) return 'color';
  if (present.every((v) => typeof v === 'string')) return 'string';
  return 'json';
}

/** A cell converted to a column type (pasted text, or a column whose type changes). */
export function toColumnType(value: unknown, type: ColumnType): Json {
  switch (type) {
    case 'number':
      return convertValue(value, 'number');
    case 'boolean':
      return convertValue(value, 'boolean');
    case 'color':
      return convertValue(value, 'color');
    case 'string':
      return typeof value === 'string'
        ? value
        : value === null || value === undefined
          ? ''
          : typeof value === 'object'
            ? JSON.stringify(value)
            : String(value);
    case 'json':
      if (typeof value === 'string') {
        try {
          return JSON.parse(value) as Json;
        } catch {
          return value;
        }
      }
      return value === undefined ? null : (value as Json);
  }
}

export interface ListColumn {
  name: string;
  type: ColumnType;
}

/**
 * A list as a table. `records`: every item is an object (one column per key, in first-seen
 * order); otherwise the items are plain values in one column named `value`. An empty list is
 * a table of records without columns.
 */
export interface ListTable {
  records: boolean;
  columns: ListColumn[];
  /** One record per item (plain values as `{ value }`). */
  rows: JsonRecord[];
}

/** The column of a list of plain values. */
export const VALUE_COLUMN = 'value';

export function listTable(list: readonly unknown[]): ListTable {
  const records = list.every(isRecord);
  if (!records) {
    return {
      records: false,
      columns: [{ name: VALUE_COLUMN, type: inferColumnType(list) }],
      rows: list.map((v) => ({ [VALUE_COLUMN]: (v ?? null) as Json })),
    };
  }
  const names: string[] = [];
  for (const item of list as readonly JsonRecord[])
    for (const k of Object.keys(item)) if (!names.includes(k)) names.push(k);
  return {
    records: true,
    columns: names.map((name) => ({
      name,
      type: inferColumnType((list as readonly JsonRecord[]).map((r) => r[name])),
    })),
    rows: (list as readonly JsonRecord[]).map((r) => ({ ...r })),
  };
}

/** The list a table stands for: records keep the column order (missing cells stay missing). */
export function tableList(table: ListTable): Json[] {
  if (!table.records) return table.rows.map((r) => r[VALUE_COLUMN] ?? null);
  return table.rows.map((r) => {
    const out: JsonRecord = {};
    for (const c of table.columns) if (Object.hasOwn(r, c.name)) out[c.name] = r[c.name] ?? null;
    return out;
  });
}

/** A new row: every column's default value. */
export function newRow(columns: readonly ListColumn[]): JsonRecord {
  const row: JsonRecord = {};
  for (const c of columns) row[c.name] = defaultValue(c.type);
  return row;
}

/** A pasted cell as a value: a strict number, `true`/`false`, or text. */
function cellValue(cell: string): Json {
  const t = cell.trim();
  if (NUMBER_RE.test(t)) return Number(t);
  if (t === 'true' || t === 'false') return t === 'true';
  return cell;
}

export type PastedRows =
  | { ok: true; columns: ListColumn[]; rows: JsonRecord[]; warnings: string[] }
  | { ok: false; error: string };

/**
 * Rows pasted as CSV (`,` or `;`) or tab-separated text, first line the header. A column holds
 * numbers when all its non-empty cells are numbers, booleans when all are `true`/`false`, colors
 * when all are `#RRGGBBAA`, and text otherwise; empty cells take the column's default. Columns
 * the list already has keep their type (`existing`). Rows with extra cells are cut, with a
 * warning; short rows are padded.
 */
export function parsePastedRows(text: string, existing: readonly ListColumn[] = []): PastedRows {
  const firstLine = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/, 1)[0] ?? '';
  const delimiter = firstLine.includes('\t') ? '\t' : detectDelimiter(text);
  const parsed = parseCsv(text, delimiter);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const lines = parsed.rows.filter((r) => r.some((c) => c.trim() !== ''));
  const header = (lines[0] ?? []).map((h) => h.trim());
  if (header.length === 0 || header.every((h) => h === ''))
    return { ok: false, error: 'Paste a header line (the column names) and then the rows.' };
  const blank = header.findIndex((h) => h === '');
  if (blank >= 0) return { ok: false, error: `Column ${blank + 1} has no name in the header.` };
  const dup = header.find((h, i) => header.indexOf(h) !== i);
  if (dup !== undefined) return { ok: false, error: `The header names "${dup}" twice.` };
  const body = lines.slice(1);
  const warnings: string[] = [];
  body.forEach((r, i) => {
    if (r.length > header.length)
      warnings.push(`Row ${i + 1}: ${r.length - header.length} extra cell(s) ignored.`);
  });
  const columns: ListColumn[] = header.map((name, ci) => {
    const known = existing.find((c) => c.name === name);
    if (known !== undefined) return known;
    const cells = body.map((r) => r[ci] ?? '').filter((c) => c.trim() !== '');
    return { name, type: inferColumnType(cells.map(cellValue)) };
  });
  const rows = body.map((r) => {
    const row: JsonRecord = {};
    columns.forEach((c, ci) => {
      const cell = r[ci] ?? '';
      row[c.name] =
        cell.trim() === ''
          ? defaultValue(c.type)
          : c.type === 'string'
            ? cell
            : toColumnType(c.type === 'json' ? cell : cellValue(cell), c.type);
    });
    return row;
  });
  return { ok: true, columns, rows, warnings };
}

/** A table as CSV text (header + rows, CRLF), for copying into a spreadsheet. */
export function tableToCsv(table: ListTable): string {
  const cell = (v: Json | undefined): string =>
    v === undefined || v === null
      ? ''
      : typeof v === 'object'
        ? csvField(JSON.stringify(v))
        : csvField(String(v));
  const lines = [table.columns.map((c) => csvField(c.name)).join(',')];
  for (const r of table.rows) lines.push(table.columns.map((c) => cell(r[c.name])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/** Text of a cell for its editor; `json` cells as JSON. */
export function cellText(value: Json | undefined, type: ColumnType): string {
  if (value === undefined || value === null) return '';
  if (type === 'json' || typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Parses an edited cell; `{ error }` when the text does not fit the column. */
export function parseCell(text: string, type: ColumnType): { value: Json } | { error: string } {
  switch (type) {
    case 'number': {
      const t = text.trim();
      if (!NUMBER_RE.test(t)) return { error: `"${text}" is not a number` };
      return { value: Number(t) };
    }
    case 'color': {
      const c = normalizeColor(text);
      return c === null ? { error: `"${text}" is not a color (#RRGGBBAA)` } : { value: c };
    }
    case 'json':
      try {
        return { value: JSON.parse(text) as Json };
      } catch {
        return { error: `"${text}" is not JSON` };
      }
    case 'boolean':
      return { value: text === 'true' };
    case 'string':
      return { value: text };
  }
}

/** Moves the item at `from` to `to` (both clamped), returning a new array. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const out = [...items];
  if (from < 0 || from >= out.length) return out;
  const [item] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, item as T);
  return out;
}
