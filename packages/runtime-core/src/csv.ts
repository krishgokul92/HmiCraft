/**
 * CSV data assets (02 § 2.12 `data`) and the sequences that play them back (P1, 02 § 2.13,
 * 05 § 5.9). Pure TypeScript: the editor's import and preview use the same rules as Play.
 *
 * **Parsing** (`parseCsv`):
 * - UTF-8 text; a leading byte-order mark is ignored. At most `CSV_MAX_BYTES` (50 MB, 09 § 9.7).
 * - Records end at LF, CRLF or a lone CR. Fields are separated by the delimiter; a field in
 *   double quotes may contain the delimiter, line breaks and `""` (one quote).
 * - The delimiter is a comma; if the header line has no comma outside quotes, a semicolon, then
 *   a tab.
 * - The first non-blank record is the header: the column names, trimmed. An empty name becomes
 *   `column_<i>` (i = 0-based column index); a repeated name gets `_<i>` appended.
 * - Every later non-blank record is a **row**, numbered from 0. Blank records are skipped. A row
 *   whose cell count differs from the header is a **bad row**: it keeps its number (so later
 *   rows do not move in time) but has no cells.
 *
 * **Numbers** (`csvNumber`): a cell, trimmed, is a number if it matches
 * `[+-]digits[.digits][e[+-]digits]` (`.5` and `5.` too). Anything else is not a number; an
 * empty cell is a missing sample. Decimal commas are not numbers.
 *
 * **Sequences** (`buildSequenceTrack`, `sampleSequence`): a sample per row that has a number in
 * the value column (and, with a `timeColumn`, in the time column):
 * - With `timeColumn`, the sample time is the time cell × the unit (`timeUnit`: `ms`, or `s` ×
 *   1000), relative to the first number of the time column, so recordings may start anywhere
 *   (e.g. at an epoch timestamp). Without it, row i is at i × `sampleMs`.
 * - A sample earlier than the previous one is skipped (times must never decrease); equal times
 *   are allowed and make a jump.
 * - Before the first sample the first value holds; after the last, the last value holds.
 * - `interpolate: step` gives the value of the last sample at or before τ; `linear` interpolates
 *   between it and the next sample.
 * - `loop`: τ = t mod P. With a time column P is the last sample's time (it wraps right after
 *   the last row). Without one, P is rows × `sampleMs`: every row lasts one sample period, and
 *   with `linear` the last period interpolates back towards the first row.
 */

/** Largest CSV accepted, in bytes of UTF-8 (09 § 9.7 untrusted input). */
export const CSV_MAX_BYTES = 50 * 1024 * 1024;

/** A parsed CSV file. */
export interface CsvTable {
  /** Column names (header), unique. */
  readonly columns: readonly string[];
  /** Data rows in file order; `null` = a bad row (wrong number of cells). */
  readonly rows: readonly (readonly string[] | null)[];
  /** 1-based line numbers of the bad rows (at most 100). */
  readonly badLines: readonly number[];
  /** Number of bad rows. */
  readonly badRows: number;
  /** The delimiter found in the header. */
  readonly delimiter: ',' | ';' | '\t';
}

/** Read-only stats of a CSV asset, stored in its meta (02 § 2.12 `stats`). */
export interface CsvStats {
  /** Data rows (bad rows included). */
  rows: number;
  /** Columns whose every non-empty cell is a number (and that have at least one). */
  numeric: string[];
  /** Numeric columns whose numbers never decrease: usable as a sequence's `timeColumn`. */
  ascending: string[];
  /** Rows with the wrong number of cells. */
  badRows: number;
}

export type CsvResult = { ok: true; table: CsvTable } | { ok: false; error: string };

const MAX_BAD_LINES = 100;
const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;

/**
 * Bytes of a string as UTF-8, without encoding it: the size check of `CSV_MAX_BYTES` for text
 * that was already decoded.
 */
export function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

/**
 * A cell as a number: a finite number, `null` for an empty cell (a missing sample), or `NaN`
 * when the cell is not a number.
 */
export function csvNumber(cell: string | undefined): number | null {
  if (cell === undefined) return null;
  const s = cell.trim();
  if (s === '') return null;
  if (!NUMBER.test(s)) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** Splits text into records of raw fields (RFC 4180 quoting) with their 1-based line numbers. */
function* records(
  text: string,
  delimiter: string,
): Generator<{ fields: string[]; line: number; blank: boolean }> {
  let i = 0;
  let line = 1;
  const n = text.length;
  while (i < n) {
    const start = line;
    const fields: string[] = [];
    let field = '';
    let quoted = false;
    let any = false;
    for (;;) {
      if (i >= n) {
        fields.push(field);
        break;
      }
      const c = text[i] as string;
      if (quoted) {
        if (c === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
          } else {
            quoted = false;
            i++;
          }
        } else {
          if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line++;
          field += c;
          i++;
        }
        continue;
      }
      if (c === '"' && field.trim() === '') {
        // A quoted field (spaces before the opening quote are dropped).
        field = '';
        quoted = true;
        any = true;
        i++;
        continue;
      }
      if (c === delimiter) {
        fields.push(field);
        field = '';
        any = true;
        i++;
        continue;
      }
      if (c === '\r' || c === '\n') {
        fields.push(field);
        i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
        line++;
        break;
      }
      field += c;
      i++;
    }
    const blank = !any && fields.length === 1 && (fields[0] as string).trim() === '';
    yield { fields, line: start, blank };
  }
}

/** The delimiter of a header line: comma, else semicolon, else tab (outside quotes). */
function detectDelimiter(text: string): ',' | ';' | '\t' {
  let quoted = false;
  let blank = true;
  const seen = { ',': false, ';': false, '\t': false };
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (c === '"') {
      quoted = !quoted;
      blank = false;
    } else if (quoted) {
      continue;
    } else if (c === '\n' || c === '\r') {
      // Only the first non-blank line decides.
      if (!blank) break;
    } else if (c === ',' || c === ';' || c === '\t') {
      seen[c] = true;
      blank = false;
    } else if (c !== ' ') {
      blank = false;
    }
  }
  return seen[','] ? ',' : seen[';'] ? ';' : seen['\t'] ? '\t' : ',';
}

/** Unique column names from header cells (see the module comment). */
function columnNames(cells: readonly string[]): string[] {
  const out: string[] = [];
  const used = new Set<string>();
  cells.forEach((cell, i) => {
    let name = cell.trim();
    if (name === '') name = `column_${i}`;
    if (used.has(name)) {
      const base = name;
      name = `${base}_${i}`;
      for (let k = 2; used.has(name); k++) name = `${base}_${i}_${k}`;
    }
    used.add(name);
    out.push(name);
  });
  return out;
}

/** Parses CSV text (module comment). Never throws. */
export function parseCsv(text: string): CsvResult {
  if (typeof text !== 'string') return { ok: false, error: 'The CSV file is not text' };
  if (text.length > CSV_MAX_BYTES || utf8Length(text) > CSV_MAX_BYTES) {
    return { ok: false, error: `The CSV file is larger than ${CSV_MAX_BYTES / 1024 / 1024} MB` };
  }
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const delimiter = detectDelimiter(body);
  let columns: string[] | null = null;
  const rows: (readonly string[] | null)[] = [];
  const badLines: number[] = [];
  let badRows = 0;
  for (const rec of records(body, delimiter)) {
    if (rec.blank) continue;
    if (columns === null) {
      columns = columnNames(rec.fields);
      continue;
    }
    if (rec.fields.length !== columns.length) {
      rows.push(null);
      badRows++;
      if (badLines.length < MAX_BAD_LINES) badLines.push(rec.line);
      continue;
    }
    rows.push(Object.freeze(rec.fields));
  }
  if (columns === null) return { ok: false, error: 'The CSV file has no header line' };
  return {
    ok: true,
    table: Object.freeze({
      columns: Object.freeze(columns),
      rows: Object.freeze(rows),
      badLines: Object.freeze(badLines),
      badRows,
      delimiter,
    }),
  };
}

/** Rows, numeric and ascending columns, and bad rows of a table (02 § 2.12 data `stats`). */
export function csvStats(table: CsvTable): CsvStats {
  const numeric: string[] = [];
  const ascending: string[] = [];
  table.columns.forEach((name, c) => {
    let count = 0;
    let ok = true;
    let asc = true;
    let prev = -Infinity;
    for (const row of table.rows) {
      if (row === null) continue;
      const v = csvNumber(row[c]);
      if (v === null) continue;
      if (Number.isNaN(v)) {
        ok = false;
        break;
      }
      count++;
      if (v < prev) asc = false;
      prev = v;
    }
    if (ok && count > 0) {
      numeric.push(name);
      if (asc) ascending.push(name);
    }
  });
  return { rows: table.rows.length, numeric, ascending, badRows: table.badRows };
}

/** The numbers of one column, row by row (`null`: missing, bad row or not a number). */
export function csvColumn(table: CsvTable, column: string): (number | null)[] | null {
  const c = table.columns.indexOf(column);
  if (c < 0) return null;
  return table.rows.map((row) => {
    if (row === null) return null;
    const v = csvNumber(row[c]);
    return v === null || Number.isNaN(v) ? null : v;
  });
}

// ---------------------------------------------------------------------------------------------
// Sequences (02 § 2.13, 05 § 5.9)
// ---------------------------------------------------------------------------------------------

/** The playback settings of a `sequence` field, with their defaults (02 § 2.13). */
export interface SequenceSpec {
  /** CSV asset id (`source`). */
  readonly source: string;
  readonly column: string;
  /** `null`: rows are `sampleMs` apart. */
  readonly timeColumn: string | null;
  /** ms per unit of the time column: 1 (`ms`) or 1000 (`s`). */
  readonly timeScale: number;
  readonly sampleMs: number;
  readonly loop: boolean;
  readonly step: boolean;
}

/** Default `sampleMs` (02 § 2.13). */
export const DEFAULT_SAMPLE_MS = 100;

/** The settings of a `sequence` field definition, defaults filled in. */
export function sequenceSpec(def: Readonly<Record<string, unknown>>): SequenceSpec {
  const sampleMs = def['sampleMs'];
  return {
    source: typeof def['source'] === 'string' ? def['source'] : '',
    column: typeof def['column'] === 'string' ? def['column'] : '',
    timeColumn:
      typeof def['timeColumn'] === 'string' && def['timeColumn'] !== '' ? def['timeColumn'] : null,
    timeScale: def['timeUnit'] === 's' ? 1000 : 1,
    sampleMs:
      typeof sampleMs === 'number' && Number.isFinite(sampleMs) && sampleMs > 0
        ? sampleMs
        : DEFAULT_SAMPLE_MS,
    loop: def['loop'] === true,
    step: def['interpolate'] === 'step',
  };
}

/** The samples of one sequence, ready to play. */
export interface SequenceTrack {
  /** Sample times in ms from the start, never decreasing. */
  readonly times: Float64Array;
  readonly values: Float64Array;
  /** Time of the last sample, ms. */
  readonly durationMs: number;
  /** Loop period in ms; 0 = no loop. */
  readonly periodMs: number;
  readonly step: boolean;
  /** Linear wrap from the last sample back to the first over the last period (`sampleMs` loops). */
  readonly wrapToFirst: boolean;
}

export interface SequenceBuild {
  /** Null when there is nothing to play (`error` says why). */
  track: SequenceTrack | null;
  error?: string;
  /** Rows that gave no sample: bad rows, empty or non-numeric cells, times going backwards. */
  skipped: number;
  /** Rows skipped for a problem: bad rows and cells that are not numbers (empty cells are not). */
  invalid: number;
  /** Rows skipped because their time was earlier than the previous sample's. */
  backwards: number;
}

/** Builds the samples of a sequence from a table (module comment). */
export function buildSequenceTrack(table: CsvTable, spec: SequenceSpec): SequenceBuild {
  const none = (error: string): SequenceBuild => ({
    track: null,
    error,
    skipped: 0,
    invalid: 0,
    backwards: 0,
  });
  const vc = table.columns.indexOf(spec.column);
  if (vc < 0) return none(`the CSV has no column "${spec.column}"`);
  const tc = spec.timeColumn === null ? -1 : table.columns.indexOf(spec.timeColumn);
  if (spec.timeColumn !== null && tc < 0) {
    return none(`the CSV has no time column "${spec.timeColumn}"`);
  }
  // The time origin: the first number of the time column (shared by every column).
  let origin = 0;
  if (tc >= 0) {
    for (const row of table.rows) {
      const t = row === null ? null : csvNumber(row[tc]);
      if (t !== null && !Number.isNaN(t)) {
        origin = t;
        break;
      }
    }
  }
  const times: number[] = [];
  const values: number[] = [];
  let skipped = 0;
  let invalid = 0;
  let backwards = 0;
  table.rows.forEach((row, i) => {
    if (row === null) {
      skipped++;
      invalid++;
      return;
    }
    const v = csvNumber(row[vc]);
    if (v === null || Number.isNaN(v)) {
      skipped++;
      if (v !== null) invalid++;
      return;
    }
    let t: number;
    if (tc >= 0) {
      const raw = csvNumber(row[tc]);
      if (raw === null || Number.isNaN(raw)) {
        skipped++;
        if (raw !== null) invalid++;
        return;
      }
      t = (raw - origin) * spec.timeScale;
    } else {
      t = i * spec.sampleMs;
    }
    if (times.length > 0 && t < (times[times.length - 1] as number)) {
      skipped++;
      backwards++;
      return;
    }
    times.push(t);
    values.push(v);
  });
  if (times.length === 0) {
    return {
      track: null,
      error: `column "${spec.column}" has no numbers`,
      skipped,
      invalid,
      backwards,
    };
  }
  const durationMs = times[times.length - 1] as number;
  const periodMs = !spec.loop ? 0 : tc >= 0 ? durationMs : table.rows.length * spec.sampleMs;
  return {
    track: {
      times: Float64Array.from(times),
      values: Float64Array.from(values),
      durationMs,
      periodMs: periodMs > 0 ? periodMs : 0,
      step: spec.step,
      wrapToFirst: spec.loop && tc < 0 && !spec.step,
    },
    skipped,
    invalid,
    backwards,
  };
}

/** Index of the last sample at or before `tau` (-1 if `tau` is before the first). */
function sampleIndex(times: Float64Array, tau: number): number {
  let lo = 0;
  let hi = times.length - 1;
  if (tau < (times[0] as number)) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((times[mid] as number) <= tau) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The value of a sequence at virtual time `t` ms (module comment). */
export function sampleSequence(track: SequenceTrack, t: number): number {
  const { times, values } = track;
  const n = times.length;
  let tau = t > 0 ? t : 0;
  if (track.periodMs > 0) tau -= Math.floor(tau / track.periodMs) * track.periodMs;
  const i = sampleIndex(times, tau);
  if (i < 0) return values[0] as number;
  const a = values[i] as number;
  if (track.step) return a;
  if (i === n - 1) {
    if (!track.wrapToFirst || n === 1) return a;
    // `sampleMs` loop: the last period runs from the last row back to the first.
    const ta = times[i] as number;
    const span = track.periodMs - ta;
    if (!(span > 0)) return a;
    return a + ((values[0] as number) - a) * ((tau - ta) / span);
  }
  const ta = times[i] as number;
  const tb = times[i + 1] as number;
  if (tb <= ta) return values[i + 1] as number;
  const b = values[i + 1] as number;
  return a + (b - a) * ((tau - ta) / (tb - ta));
}
