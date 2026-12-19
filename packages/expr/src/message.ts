/**
 * String templates (02 § 2.11): `{name}` placeholders and, P1, plural forms in ICU MessageFormat
 * syntax: `{n, plural, one {# track} other {# tracks}}`.
 *
 * - A plural block is `{<arg>, plural, [offset:<k>] <case> {<message>} …}`. A case is a CLDR
 *   category (`zero`, `one`, `two`, `few`, `many`, `other`) or an exact value `=<number>`.
 *   `other` is required. Case messages may hold placeholders and further plural blocks.
 * - Selection: an exact case equal to the arg's value wins; otherwise the category of
 *   value − offset in the locale (`plural.ts`); otherwise `other`. `#` in the chosen message shows
 *   value − offset as text (06 § 6.5 `str`, like `{n}`; no digit grouping).
 * - The arg is a number, or a string holding a decimal number (`"3"`, `"-1.5"`). Any other value
 *   selects `other` (exact cases never match) and `#` shows it as text.
 * - A placeholder whose arg is missing stays as written, and so does a whole plural block.
 * - Any other `{` is literal text (as before plural forms). A `{` that starts like a plural block
 *   (`{name, plural,`) but is malformed makes the whole template invalid: `parseMessage` reports
 *   where, and `formatMessage` then fills only the `{name}` placeholders and leaves the rest as
 *   written.
 */
import { pluralCategory, type PluralCategory } from './plural';

export type MessagePart =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'arg'; readonly name: string; readonly raw: string }
  | {
      readonly kind: 'plural';
      readonly name: string;
      readonly offset: number;
      /** Cases in order: `=<number>` or a category. */
      readonly cases: readonly { readonly key: string; readonly parts: readonly MessagePart[] }[];
      readonly raw: string;
    }
  /** `#` inside a plural case. */
  | { readonly kind: 'pound' };

export type MessageParse =
  | { readonly ok: true; readonly parts: readonly MessagePart[] }
  | {
      readonly ok: false;
      readonly message: string;
      /** UTF-16 offsets of the problem in the template. */
      readonly start: number;
      readonly end: number;
    };

const CATEGORIES: ReadonlySet<string> = new Set<PluralCategory>([
  'zero',
  'one',
  'two',
  'few',
  'many',
  'other',
]);

const IDENT = /[A-Za-z_][A-Za-z0-9_]*/y;
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/y;
const PLURAL_START = /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*,\s*plural\s*,/y;
const NUMBER = /-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const DECIMAL_TEXT = /^\s*-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?\s*$/;

class MessageSyntaxError extends Error {
  constructor(
    message: string,
    readonly start: number,
    readonly end: number,
  ) {
    super(message);
  }
}

class Parser {
  pos = 0;

  constructor(private readonly src: string) {}

  private match(re: RegExp): RegExpExecArray | null {
    re.lastIndex = this.pos;
    const m = re.exec(this.src);
    if (m !== null) this.pos = re.lastIndex;
    return m;
  }

  private skipSpace(): void {
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos] ?? '')) this.pos++;
  }

  /**
   * Parts until the end, or (inside a plural case) until the `}` closing the case. `pound`: `#`
   * is the plural's number here.
   */
  parts(inCase: boolean): MessagePart[] {
    const out: MessagePart[] = [];
    let text = '';
    const flush = (): void => {
      if (text !== '') out.push({ kind: 'text', text });
      text = '';
    };
    // Depth of literal braces (`{` that are neither placeholders nor plurals) inside a case.
    let literal = 0;
    while (this.pos < this.src.length) {
      const c = this.src[this.pos] as string;
      if (c === '{') {
        const at = this.pos;
        const ph = this.match(PLACEHOLDER);
        if (ph !== null) {
          flush();
          out.push({ kind: 'arg', name: ph[1] as string, raw: this.src.slice(at, this.pos) });
          continue;
        }
        const pl = this.match(PLURAL_START);
        if (pl !== null) {
          flush();
          out.push(this.plural(at, pl[1] as string));
          continue;
        }
        if (inCase) literal++;
        text += c;
        this.pos++;
        continue;
      }
      if (c === '}' && inCase) {
        if (literal === 0) break;
        literal--;
      }
      if (c === '#' && inCase && literal === 0) {
        flush();
        out.push({ kind: 'pound' });
        this.pos++;
        continue;
      }
      text += c;
      this.pos++;
    }
    flush();
    return out;
  }

  /** The rest of a plural block after `{name, plural,`. */
  private plural(start: number, name: string): MessagePart {
    let offset = 0;
    this.skipSpace();
    if (this.src.startsWith('offset:', this.pos)) {
      this.pos += 'offset:'.length;
      this.skipSpace();
      const at = this.pos;
      const m = this.match(NUMBER);
      const k = m === null ? NaN : Number(m[0]);
      if (!Number.isFinite(k)) throw new MessageSyntaxError('offset needs a number', at, at + 1);
      offset = k;
    }
    const cases: { key: string; parts: MessagePart[] }[] = [];
    for (;;) {
      this.skipSpace();
      if (this.pos >= this.src.length) {
        throw new MessageSyntaxError(
          `The plural block of "${name}" is not closed`,
          start,
          start + 1,
        );
      }
      if (this.src[this.pos] === '}') {
        this.pos++;
        break;
      }
      const at = this.pos;
      let key: string;
      if (this.src[this.pos] === '=') {
        this.pos++;
        const m = this.match(NUMBER);
        if (m === null || !Number.isFinite(Number(m[0]))) {
          throw new MessageSyntaxError('"=" needs a number, e.g. =0', at, this.pos + 1);
        }
        key = `=${Number(m[0])}`;
      } else {
        const m = this.match(IDENT);
        if (m === null) {
          throw new MessageSyntaxError(
            'Expected a plural case (zero, one, two, few, many, other or =<number>)',
            at,
            at + 1,
          );
        }
        key = m[0];
        if (!CATEGORIES.has(key)) {
          throw new MessageSyntaxError(
            `"${key}" is not a plural case (zero, one, two, few, many, other or =<number>)`,
            at,
            this.pos,
          );
        }
      }
      if (cases.some((c) => c.key === key)) {
        throw new MessageSyntaxError(`The plural case "${key}" appears twice`, at, this.pos);
      }
      this.skipSpace();
      if (this.src[this.pos] !== '{') {
        throw new MessageSyntaxError(`Expected "{" after the plural case "${key}"`, at, this.pos);
      }
      const open = this.pos;
      this.pos++;
      const parts = this.parts(true);
      if (this.src[this.pos] !== '}') {
        throw new MessageSyntaxError(
          `The message of the case "${key}" is not closed`,
          open,
          open + 1,
        );
      }
      this.pos++;
      cases.push({ key, parts });
    }
    if (!cases.some((c) => c.key === 'other')) {
      throw new MessageSyntaxError(
        `The plural block of "${name}" needs an "other" case`,
        start,
        this.pos,
      );
    }
    return { kind: 'plural', name, offset, cases, raw: this.src.slice(start, this.pos) };
  }
}

const CACHE_LIMIT = 512;
const cache = new Map<string, MessageParse>();

/** Parses a template (02 § 2.11). Results are cached. */
export function parseMessage(template: string): MessageParse {
  const hit = cache.get(template);
  if (hit !== undefined) return hit;
  let result: MessageParse;
  // Templates without a plural block parse trivially (the common case).
  if (!template.includes(',')) {
    result = { ok: true, parts: new Parser(template).parts(false) };
  } else {
    const p = new Parser(template);
    try {
      result = { ok: true, parts: p.parts(false) };
    } catch (e) {
      if (!(e instanceof MessageSyntaxError)) throw e;
      result = { ok: false, message: e.message, start: e.start, end: e.end };
    }
  }
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(template, result);
  return result;
}

const PLURAL_ANYWHERE = /\{\s*[A-Za-z_][A-Za-z0-9_]*\s*,\s*plural\s*,/;

/** True if a template has a plural block (valid or not). */
export function hasPluralForms(template: string): boolean {
  return PLURAL_ANYWHERE.test(template);
}

/** The number a plural arg selects with, or null (02 § 2.11: numbers and decimal strings). */
function pluralNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && DECIMAL_TEXT.test(v)) {
    const x = Number(v);
    return Number.isFinite(x) ? x : null;
  }
  return null;
}

/**
 * Fills a template (02 § 2.11). `arg(name)` returns `{ value }` for a supplied arg, undefined for
 * a missing one; `text(value)` turns a value into text (`str`). `locale` picks the plural rules:
 * that of the strings table the template came from.
 */
export function formatMessage(
  template: string,
  locale: string,
  arg: (name: string) => { value: unknown } | undefined,
  text: (value: unknown) => string,
): string {
  const parsed = parseMessage(template);
  if (!parsed.ok) {
    // Invalid plural syntax: only `{name}` placeholders are filled; the rest stays as written.
    return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (whole, name: string) => {
      const a = arg(name);
      return a === undefined ? whole : text(a.value);
    });
  }
  return render(parsed.parts, locale, arg, text, null);
}

function render(
  parts: readonly MessagePart[],
  locale: string,
  arg: (name: string) => { value: unknown } | undefined,
  text: (value: unknown) => string,
  pound: string | null,
): string {
  let out = '';
  for (const p of parts) {
    switch (p.kind) {
      case 'text':
        out += p.text;
        break;
      case 'pound':
        out += pound ?? '#';
        break;
      case 'arg': {
        const a = arg(p.name);
        out += a === undefined ? p.raw : text(a.value);
        break;
      }
      case 'plural': {
        const a = arg(p.name);
        if (a === undefined) {
          out += p.raw;
          break;
        }
        const x = pluralNumber(a.value);
        let chosen = x === null ? undefined : p.cases.find((c) => c.key === `=${x}`);
        if (chosen === undefined && x !== null) {
          const category = pluralCategory(locale, x - p.offset);
          chosen = p.cases.find((c) => c.key === category);
        }
        chosen ??= p.cases.find((c) => c.key === 'other');
        if (chosen === undefined) break;
        const shown = x === null ? text(a.value) : text(x - p.offset);
        out += render(chosen.parts, locale, arg, text, shown);
        break;
      }
    }
  }
  return out;
}
