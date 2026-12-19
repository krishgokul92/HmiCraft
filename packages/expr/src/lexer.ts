/**
 * Lexer (06 § 6.1). Never stops at an error: invalid input becomes tokens that carry an error,
 * so the editor can still highlight a half-typed expression. The parser fails on the first
 * erroneous token it reaches.
 */
import type { ExprError } from './api';
import { EXPR_ERROR_CODES } from './errors';

export type TokenKind =
  | 'number'
  | 'string'
  | 'identifier'
  /** `true`, `false`, `null`. */
  | 'keyword'
  /** `?? || && == != < <= > >= + - * / % ! ? :` */
  | 'operator'
  /** `. , ( ) [ ] { }` */
  | 'punctuation'
  | 'invalid'
  | 'eof';

export interface Token {
  readonly kind: TokenKind;
  readonly start: number;
  readonly end: number;
  /**
   * Number value for numbers, decoded text for strings (as far as it could be decoded), and the
   * source text for every other kind.
   */
  readonly value: string | number;
  /** Set when the token is malformed (bad escape, unterminated string, unexpected character). */
  readonly error: ExprError | null;
}

export const KEYWORDS: ReadonlySet<string> = new Set(['true', 'false', 'null']);

const TWO_CHAR_OPERATORS: ReadonlySet<string> = new Set(['??', '||', '&&', '==', '!=', '<=', '>=']);
const ONE_CHAR_OPERATORS = '<>+-*/%!?:';
const PUNCTUATION = '.,()[]{}';

function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

function isIdentStart(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
}

function isIdentPart(c: number): boolean {
  return isIdentStart(c) || isDigit(c);
}

function isWhitespace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12;
}

function hexValue(c: number): number {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}

function syntaxError(message: string, start: number, end: number): ExprError {
  return { code: EXPR_ERROR_CODES.syntax, message, start, end };
}

/** Hints for character sequences that people coming from JavaScript tend to type. */
function invalidSequence(source: string, i: number): { length: number; message: string } {
  const rest = source.slice(i, i + 3);
  if (rest === '===' || rest === '!==') {
    return {
      length: 3,
      message: `'${rest}' is not an operator: use '${rest.slice(0, 2)}' (comparisons are always strict)`,
    };
  }
  const two = source.slice(i, i + 2);
  if (two === '=>') return { length: 2, message: "Lambdas ('x => …') are not supported" };
  if (two === '?.') {
    return {
      length: 2,
      message: "'?.' is not needed: member access on null already gives null (write 'a.b')",
    };
  }
  const c = source[i] ?? '';
  switch (c) {
    case '=':
      return { length: 1, message: "'=' is not an operator: use '==' to compare" };
    case '&':
      return { length: 1, message: "'&' is not an operator: use '&&'" };
    case '|':
      return { length: 1, message: "'|' is not an operator: use '||'" };
    case '`':
      return { length: 1, message: 'Template strings are not supported: use format() or +' };
    default: {
      const code = source.codePointAt(i) ?? 0;
      const length = code > 0xffff ? 2 : 1;
      return { length, message: `Unexpected character '${source.slice(i, i + length)}'` };
    }
  }
}

/** Splits `source` into tokens. The last token is always `eof`. */
export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const n = source.length;
  let i = 0;
  while (i < n) {
    const c = source.charCodeAt(i);
    if (isWhitespace(c)) {
      i++;
      continue;
    }
    const start = i;
    if (isDigit(c)) {
      i = lexNumber(source, i, tokens);
      continue;
    }
    if (isIdentStart(c)) {
      while (i < n && isIdentPart(source.charCodeAt(i))) i++;
      const text = source.slice(start, i);
      tokens.push({
        kind: KEYWORDS.has(text) ? 'keyword' : 'identifier',
        start,
        end: i,
        value: text,
        error: null,
      });
      continue;
    }
    if (c === 39 || c === 34) {
      i = lexString(source, i, tokens);
      continue;
    }
    const two = source.slice(i, i + 2);
    const three = source.slice(i, i + 3);
    if (TWO_CHAR_OPERATORS.has(two) && three !== '===' && three !== '!==') {
      tokens.push({ kind: 'operator', start, end: i + 2, value: two, error: null });
      i += 2;
      continue;
    }
    const ch = source[i] ?? '';
    if (two !== '?.' && three !== '!==' && ONE_CHAR_OPERATORS.includes(ch)) {
      tokens.push({ kind: 'operator', start, end: i + 1, value: ch, error: null });
      i++;
      continue;
    }
    if (PUNCTUATION.includes(ch)) {
      tokens.push({ kind: 'punctuation', start, end: i + 1, value: ch, error: null });
      i++;
      continue;
    }
    const bad = invalidSequence(source, i);
    const end = i + bad.length;
    tokens.push({
      kind: 'invalid',
      start,
      end,
      value: source.slice(start, end),
      error: syntaxError(bad.message, start, end),
    });
    i = end;
  }
  tokens.push({ kind: 'eof', start: n, end: n, value: '', error: null });
  return tokens;
}

/** Number = Digit { Digit } [ "." Digit { Digit } ]. Returns the index after the token. */
function lexNumber(source: string, start: number, tokens: Token[]): number {
  const n = source.length;
  let i = start;
  while (i < n && isDigit(source.charCodeAt(i))) i++;
  let error: ExprError | null = null;
  if (source.charCodeAt(i) === 46) {
    const after = source.charCodeAt(i + 1);
    if (isDigit(after)) {
      i++;
      while (i < n && isDigit(source.charCodeAt(i))) i++;
    } else if (!isIdentStart(after)) {
      // `5.` is not a number; `5.x` is a member access on 5.
      error = syntaxError("Expected a digit after '.' in a number", i, i + 1);
      i++;
    }
  }
  const raw = source.slice(start, error === null ? i : i - 1);
  tokens.push({ kind: 'number', start, end: i, value: Number(raw), error });
  return i;
}

/** String = quote { Char | Escape } quote. Returns the index after the token. */
function lexString(source: string, start: number, tokens: Token[]): number {
  const n = source.length;
  const quote = source.charCodeAt(start);
  let i = start + 1;
  let value = '';
  let chunkStart = i;
  let error: ExprError | null = null;
  while (i < n) {
    const c = source.charCodeAt(i);
    if (c === quote) break;
    if (c !== 92) {
      i++;
      continue;
    }
    value += source.slice(chunkStart, i);
    const e = source[i + 1];
    let length = 2;
    switch (e) {
      case "'":
      case '"':
      case '\\':
        value += e;
        break;
      case 'n':
        value += '\n';
        break;
      case 't':
        value += '\t';
        break;
      case 'u': {
        let code = 0;
        let valid = true;
        for (let k = 0; k < 4; k++) {
          const h = hexValue(source.charCodeAt(i + 2 + k));
          if (h < 0) {
            valid = false;
            break;
          }
          code = code * 16 + h;
        }
        if (valid) {
          value += String.fromCharCode(code);
          length = 6;
        } else {
          error ??= syntaxError(
            "Invalid escape: '\\u' must be followed by 4 hex digits",
            i,
            Math.min(i + 6, n),
          );
        }
        break;
      }
      case undefined:
        length = 1;
        break;
      default:
        error ??= syntaxError(
          `Invalid escape '\\${e}': use \\' \\" \\\\ \\n \\t or \\uXXXX`,
          i,
          i + 2,
        );
    }
    i += length;
    chunkStart = i;
  }
  if (i >= n) {
    value += source.slice(chunkStart, n);
    error ??= syntaxError('Unterminated string', start, n);
    tokens.push({ kind: 'string', start, end: n, value, error });
    return n;
  }
  value += source.slice(chunkStart, i);
  tokens.push({ kind: 'string', start, end: i + 1, value, error });
  return i + 1;
}
