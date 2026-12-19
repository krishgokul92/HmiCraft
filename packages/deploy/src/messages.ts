/** The texts of all languages, ready to fill in (12.6, 02 § 2.11). */
import { parseMessage, type MessagePart } from '@hmicraft/expr';

import type { TextTable } from './tables';
import type { Writer } from './writer';

const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];
const EXACT = 6;
/** Plural blocks inside plural blocks beyond this depth are a mistake, as in the engine. */
const MAX_PLURAL_DEPTH = 64;
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/** One language: its code and its texts by key. */
export interface Language {
  locale: string;
  strings: Readonly<Record<string, string>>;
}

/** A mistake in a plural block (02 § 2.11): the text then only fills its placeholders. */
export interface MessageProblem {
  locale: string;
  key: string;
  message: string;
}

/** The parts of a template whose plural syntax is wrong: text and `{name}` placeholders. */
function placeholdersOnly(template: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let at = 0;
  for (const m of template.matchAll(PLACEHOLDER)) {
    if (m.index > at) parts.push({ kind: 'text', text: template.slice(at, m.index) });
    parts.push({ kind: 'arg', name: m[1] as string, raw: m[0] });
    at = m.index + m[0].length;
  }
  if (at < template.length) parts.push({ kind: 'text', text: template.slice(at) });
  return parts;
}

/** How deep plural blocks are nested. */
function pluralDepth(parts: readonly MessagePart[]): number {
  return parts.reduce(
    (most, p) =>
      p.kind === 'plural'
        ? Math.max(most, 1 + Math.max(...p.cases.map((c) => pluralDepth(c.parts))))
        : most,
    0,
  );
}

function writeParts(out: Writer, parts: readonly MessagePart[], texts: TextTable): void {
  out.v(parts.length);
  for (const part of parts) {
    switch (part.kind) {
      case 'text':
        out.u8(0);
        out.v(texts.add(part.text));
        break;
      case 'arg':
        out.u8(1);
        out.v(texts.add(part.name));
        out.v(texts.add(part.raw));
        break;
      case 'plural':
        out.u8(2);
        out.v(texts.add(part.name));
        out.v(texts.add(part.raw));
        out.f64(part.offset);
        out.v(part.cases.length);
        for (const { key, parts: inner } of part.cases) {
          if (key.startsWith('=')) {
            out.u8(EXACT);
            out.f64(Number(key.slice(1)));
          } else {
            out.u8(CATEGORIES.indexOf(key));
          }
          writeParts(out, inner, texts);
        }
        break;
      case 'pound':
        out.u8(3);
        break;
    }
  }
}

/** Writes the `MSGS` section and returns the mistakes that were found. */
export function writeMessages(
  out: Writer,
  languages: readonly Language[],
  texts: TextTable,
): MessageProblem[] {
  const problems: MessageProblem[] = [];
  const sorted = [...languages].sort((a, b) =>
    a.locale < b.locale ? -1 : a.locale > b.locale ? 1 : 0,
  );
  out.v(sorted.length);
  for (const { locale, strings } of sorted) {
    const entries = Object.entries(strings);
    out.v(texts.add(locale));
    out.v(entries.length);
    for (const [key, template] of entries) {
      let parsed = parseMessage(template);
      if (parsed.ok && pluralDepth(parsed.parts) > MAX_PLURAL_DEPTH) {
        parsed = { ok: false, message: 'Plural blocks are nested too deep', start: 0, end: 0 };
      }
      out.v(texts.add(key));
      if (parsed.ok) {
        out.v(0);
        writeParts(out, parsed.parts, texts);
      } else {
        problems.push({ locale, key, message: parsed.message });
        out.v(texts.add(parsed.message) + 1);
        writeParts(out, placeholdersOnly(template), texts);
      }
    }
  }
  return problems;
}
