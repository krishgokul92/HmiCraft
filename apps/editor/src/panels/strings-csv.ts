/**
 * CSV import and export of the string table for translators (07 § 7.16, P1).
 *
 * Format (RFC 4180): a header row `key,<locale>,<locale>,…`, then one row per key. Fields with a
 * comma, quote, line break or leading/trailing space are quoted, quotes doubled. Export writes the
 * project's locales in project order and every key sorted, with a UTF-8 BOM (so spreadsheet apps
 * read it as UTF-8) and CRLF line ends. Missing translations export as empty cells.
 *
 * Import rules (the spec only says "CSV import/export for translators"; these are this editor's
 * choices):
 * - The first header cell must be `key`. The delimiter is a comma, or `;`/tab when the header
 *   has no comma and does (spreadsheet apps in many locales save CSV that way).
 * - An **empty cell changes nothing**: it never deletes a translation. So exporting and importing
 *   the file again changes nothing (round-trip safe), and a translator may return only their
 *   locale's column.
 * - Columns of locales the project does not list are ignored and reported (adding a locale is a
 *   project setting, not a translation).
 * - Keys the project does not have are added, like **New key** (07 § 7.16): to every locale, with
 *   the CSV's text where it has some and `""` (reported missing) elsewhere. Rows with an invalid
 *   key, or repeating a key, are skipped and reported. Keys missing from the CSV are kept.
 * - Values are taken verbatim (no trimming); only the key and the header cells are trimmed.
 */

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/** One translation to write. */
export interface StringEdit {
  locale: string;
  key: string;
  value: string;
}

/** What an import would do, for the confirmation dialog. */
export interface StringsImportPlan {
  /** Translations that change, with their old text (undefined/"" = missing before). */
  changes: (StringEdit & { from: string | undefined })[];
  /** Keys the project does not have yet; their edits are in `changes` too. */
  newKeys: string[];
  /** Header locales the project does not list (their columns are ignored). */
  unknownLocales: string[];
  /** Skipped rows and other things the translator should know about. */
  warnings: string[];
  /** Non-empty cells that already match the project. */
  unchanged: number;
  /** The edits to apply (one undo step): changes plus `""` placeholders for new keys. */
  edits: StringEdit[];
}

/** A field as RFC 4180 wants it. */
export function csvField(s: string, delimiter = ','): string {
  return /["\r\n]/.test(s) || s.includes(delimiter) || /^\s|\s$/.test(s)
    ? `"${s.replace(/"/g, '""')}"`
    : s;
}

/** The export: header `key,<locales…>`, one row per key (sorted), BOM and CRLF. */
export function stringsToCsv(
  locales: readonly string[],
  strings: (locale: string) => Readonly<Record<string, string>> | null,
): string {
  const tables = locales.map((l) => strings(l) ?? {});
  const keys = new Set<string>();
  for (const t of tables) for (const k of Object.keys(t)) keys.add(k);
  const lines = [['key', ...locales].map((f) => csvField(f)).join(',')];
  for (const k of [...keys].sort())
    lines.push([k, ...tables.map((t) => t[k] ?? '')].map((f) => csvField(f)).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** The delimiter of a CSV: `,` unless the first line has none and has `;` or a tab. */
export function detectDelimiter(text: string): ',' | ';' | '\t' {
  let first = '';
  let quoted = false;
  for (const c of text) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted) first += c;
  }
  if (first.includes(',')) return ',';
  if (first.includes(';')) return ';';
  if (first.includes('\t')) return '\t';
  return ',';
}

export type CsvParse = { ok: true; rows: string[][] } | { ok: false; error: string };

/**
 * RFC 4180 records (CRLF, LF or CR line ends; quoted fields may hold line breaks). A blank last
 * line is ignored. Lenient about a stray quote inside an unquoted field (kept as text).
 */
export function parseCsv(input: string, delimiter = ','): CsvParse {
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let line = 1;
  let i = 0;
  let atFieldStart = true;
  const endField = () => {
    row.push(field);
    field = '';
    atFieldStart = true;
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };
  while (i < text.length) {
    const c = text[i]!;
    if (atFieldStart && c === '"') {
      // Quoted field: up to the closing quote; "" is a quote.
      const startLine = line;
      i++;
      for (;;) {
        if (i >= text.length)
          return { ok: false, error: `Line ${startLine}: a quoted field is never closed.` };
        const q = text[i]!;
        if (q === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        if (q === '\n') line++;
        field += q;
        i++;
      }
      atFieldStart = false;
      const next = text[i];
      if (next !== undefined && next !== delimiter && next !== '\r' && next !== '\n')
        return { ok: false, error: `Line ${line}: unexpected text after a closing quote.` };
      continue;
    }
    if (c === delimiter) {
      endField();
      i++;
      continue;
    }
    if (c === '\r' || c === '\n') {
      endRow();
      i += c === '\r' && text[i + 1] === '\n' ? 2 : 1;
      line++;
      continue;
    }
    field += c;
    atFieldStart = false;
    i++;
  }
  if (!atFieldStart || field !== '' || row.length > 0) endRow();
  return { ok: true, rows };
}

/**
 * What importing `text` would change in a project with `locales` and their `strings`.
 * Errors (no header, unreadable CSV) come back as `{ ok: false }`.
 */
export function planStringsImport(
  text: string,
  locales: readonly string[],
  strings: (locale: string) => Readonly<Record<string, string>> | null,
): { ok: true; plan: StringsImportPlan } | { ok: false; error: string } {
  const parsed = parseCsv(text, detectDelimiter(text.replace(/^\uFEFF/, '')));
  if (!parsed.ok) return parsed;
  const [header, ...body] = parsed.rows;
  if (!header || header[0]?.trim().toLowerCase() !== 'key')
    return {
      ok: false,
      error: 'The first row must be a header starting with "key", then locales.',
    };
  const cols = header.slice(1).map((h) => h.trim());
  const seen = new Set<string>();
  for (const c of cols) {
    if (c !== '' && seen.has(c)) return { ok: false, error: `The locale ${c} has two columns.` };
    seen.add(c);
  }
  const known = new Set(locales);
  const unknownLocales = cols.filter((c) => c !== '' && !known.has(c));
  const tables = new Map(locales.map((l) => [l, strings(l) ?? {}] as const));
  const exists = (key: string) => [...tables.values()].some((t) => Object.hasOwn(t, key));

  const plan: StringsImportPlan = {
    changes: [],
    newKeys: [],
    unknownLocales,
    warnings: [],
    unchanged: 0,
    edits: [],
  };
  if (unknownLocales.length > 0)
    plan.warnings.push(
      `Ignored the column${unknownLocales.length === 1 ? '' : 's'} of ${unknownLocales.join(', ')}: not a locale of this project.`,
    );
  if (cols.filter((c) => known.has(c)).length === 0)
    plan.warnings.push('No column matches a locale of this project.');
  const done = new Set<string>();
  body.forEach((row, r) => {
    const rowNo = r + 2;
    if (row.every((f) => f.trim() === '')) return;
    const key = (row[0] ?? '').trim();
    if (key === '') {
      plan.warnings.push(`Row ${rowNo}: no key; skipped.`);
      return;
    }
    if (!KEY_RE.test(key)) {
      plan.warnings.push(`Row ${rowNo}: "${key}" is not a valid key; skipped.`);
      return;
    }
    if (done.has(key)) {
      plan.warnings.push(`Row ${rowNo}: ${key} appears again; only its first row is used.`);
      return;
    }
    done.add(key);
    if (row.length > header.length)
      plan.warnings.push(`Row ${rowNo}: ${row.length - header.length} extra cell(s) ignored.`);
    const isNew = !exists(key);
    if (isNew) plan.newKeys.push(key);
    const filled = new Set<string>();
    cols.forEach((locale, c) => {
      if (!known.has(locale)) return;
      const value = row[c + 1] ?? '';
      if (value === '') return;
      const from = tables.get(locale)?.[key];
      filled.add(locale);
      if (from === value) {
        plan.unchanged++;
        return;
      }
      plan.changes.push({ locale, key, value, from });
      plan.edits.push({ locale, key, value });
    });
    // A new key goes to every locale, like New key: "" where the CSV has no text.
    if (isNew)
      for (const locale of locales)
        if (!filled.has(locale)) plan.edits.push({ locale, key, value: '' });
  });
  return { ok: true, plan };
}
