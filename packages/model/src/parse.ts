/** Layer-1 parsing (04 § 4.6): JSON text to a value, or an error with line and column. */

/** Result of parsing document text. */
export type ParseResult =
  | { ok: true; value: unknown }
  | { ok: false; message: string; line: number; column: number; offset: number };

class ScanError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
  }
}

const NUMBER_RE = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const MAX_DEPTH = 10_000;

/** Strict RFC 8259 scanner: throws a ScanError at the first syntax error. */
function scan(text: string): void {
  let i = 0;
  const fail = (message: string, at: number = i): never => {
    throw new ScanError(message, at);
  };
  const describe = (at: number): string =>
    at >= text.length ? 'end of input' : `character ${JSON.stringify(text[at])}`;
  const ws = (): void => {
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i++;
      else break;
    }
  };
  const literal = (word: string): void => {
    if (text.startsWith(word, i)) i += word.length;
    else fail(`Unexpected ${describe(i)}`);
  };
  const string = (): void => {
    i++;
    for (;;) {
      if (i >= text.length) fail('Unterminated string');
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        i++;
        return;
      }
      if (c === 0x5c) {
        const e = text[i + 1];
        if (e === 'u') {
          if (!/^[0-9A-Fa-f]{4}$/.test(text.slice(i + 2, i + 6))) fail('Invalid \\u escape');
          i += 6;
        } else if (e !== undefined && '"\\/bfnrt'.includes(e)) i += 2;
        else fail('Invalid escape in string');
      } else if (c < 0x20) fail('Unescaped control character in string');
      else i++;
    }
  };
  const value = (depth: number): void => {
    if (depth > MAX_DEPTH) fail('Too deeply nested');
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      ws();
      if (text[i] === '}') {
        i++;
        return;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(`Expected a property name, found ${describe(i)}`);
        string();
        ws();
        if (text[i] !== ':') fail(`Expected ':' after property name, found ${describe(i)}`);
        i++;
        value(depth + 1);
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === '}') {
          i++;
          return;
        }
        fail(`Expected ',' or '}', found ${describe(i)}`);
      }
    }
    if (c === '[') {
      i++;
      ws();
      if (text[i] === ']') {
        i++;
        return;
      }
      for (;;) {
        value(depth + 1);
        ws();
        if (text[i] === ',') {
          i++;
          continue;
        }
        if (text[i] === ']') {
          i++;
          return;
        }
        fail(`Expected ',' or ']', found ${describe(i)}`);
      }
    }
    if (c === '"') return string();
    if (c === 't') return literal('true');
    if (c === 'f') return literal('false');
    if (c === 'n') return literal('null');
    if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) {
      NUMBER_RE.lastIndex = i;
      const m = NUMBER_RE.exec(text);
      if (m === null) fail('Invalid number');
      else i += m[0].length;
      return;
    }
    fail(`Unexpected ${describe(i)}`);
  };
  value(0);
  ws();
  if (i < text.length) fail(`Unexpected ${describe(i)} after the JSON value`);
}

/** 1-based line and column (UTF-16 code units) of an offset. */
export function lineColumn(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let lineStart = 0;
  const end = Math.min(offset, text.length);
  for (let k = 0; k < end; k++) {
    if (text.charCodeAt(k) === 0x0a) {
      line++;
      lineStart = k + 1;
    }
  }
  return { line, column: end - lineStart + 1 };
}

/**
 * Parses document text. A leading UTF-8 BOM is tolerated. On failure, returns the first syntax
 * error with its 1-based line and column.
 */
export function parseJsonText(text: string): ParseResult {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  try {
    return { ok: true, value: JSON.parse(body) as unknown };
  } catch (err) {
    let offset = 0;
    let message = err instanceof Error ? err.message : String(err);
    try {
      scan(body);
      const m = /position (\d+)/.exec(message);
      if (m?.[1] !== undefined) offset = Number(m[1]);
    } catch (scanErr) {
      if (scanErr instanceof ScanError) {
        offset = scanErr.offset;
        message = scanErr.message;
      } else if (scanErr instanceof RangeError) {
        message = 'Too deeply nested';
      }
    }
    const { line, column } = lineColumn(body, offset);
    return { ok: false, message, line, column, offset };
  }
}
