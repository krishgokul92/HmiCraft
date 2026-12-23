/**
 * Texts of a project in the files of a kit. A project may come from someone else, and its name, a
 * unit or a CAN signal's name may hold anything: line breaks that would start a line of their own
 * in a build file, the end of a C comment, headings for a coding agent's brief. These functions
 * keep such a text what it is, a text, wherever it is written.
 */

/**
 * What nobody sees: control characters, line and paragraph separators, marks that turn the
 * reading direction, invisible spaces and tag characters, which can hold a whole hidden text.
 * Letters and emoji are joined or varied with one such character each, so only a row of those is
 * taken for hidden.
 */
const UNSEEN =
  /(?:(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|[\u200c\u200d]{2,}|[\ufe00-\ufe0f\u{e0100}-\u{e01ef}]{2,})+/gu;

/** The text on one line, at most `most` characters long (then with `…`). */
export function oneLine(text: string, most = 80): string {
  const line = text.replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim();
  const letters = [...line];
  return letters.length <= most
    ? line
    : `${letters
        .slice(0, most - 1)
        .join('')
        .trimEnd()}…`;
}

/** The text inside a C comment, which it cannot end. */
export function inComment(text: string, most = 400): string {
  // A backslash at the end of a line would join the next one to it.
  let out = oneLine(text, most).replace(/\\/g, '/');
  // Until none is left: `/*/` holds two, and taking one apart may leave the other.
  while (/\*\/|\/\*/.test(out)) out = out.replace(/\*\//g, '* /').replace(/\/\*/g, '/ *');
  return out;
}

/** The very text as a C string literal, with its quotes; what nobody sees, byte by byte. */
export function cString(text: string): string {
  const letter = (c: string): string => {
    // A `?` too: `??/` and its like are other characters for older compilers.
    if ('\\"?'.includes(c)) return `\\${c}`;
    if (c.replace(UNSEEN, '') !== '') return c;
    const bytes = encodeURIComponent(c).match(/%..|./g)!;
    return bytes
      .map((b) => (b.length === 1 ? b.charCodeAt(0) : Number.parseInt(b.slice(1), 16)))
      .map((b) => `\\${b.toString(8).padStart(3, '0')}`)
      .join('');
  };
  return `"${[...text].map(letter).join('')}"`;
}

/** The value as JSON text for people and tools, with what nobody sees written as `\\uXXXX`. */
export function plainJson(value: unknown): string {
  // A line's end alone belongs to the JSON: in a text it is written as `\\n`.
  return JSON.stringify(value, null, 2).replace(UNSEEN, (run) =>
    run === '\n'
      ? run
      : run
          .split('')
          .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`)
          .join(''),
  );
}

/** The text in Markdown: no link, code, tag, emphasis or table cell starts or ends in it. */
export function inMarkdown(text: string, most = 80): string {
  return oneLine(text, most).replace(/[\\`*[\]<>|]/g, (c) => `\\${c}`);
}

/** The text between backticks in Markdown, also in a table. */
export function asCode(text: string, most = 120): string {
  return `\`${oneLine(text, most).replace(/`/g, "'").replace(/\|/g, '/')}\``;
}
