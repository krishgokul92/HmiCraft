/**
 * Editor services for expression fields (06 § 6.8 "Autocomplete offers scope roots, data paths,
 * params, node names, state groups, function names with their signatures, and string keys
 * inside t('…')"): `complete` and `signatureHelp`.
 *
 * Both work on half-typed, invalid source. They never parse the whole expression: they tokenize
 * it (the lexer never stops), look at the tokens just before the cursor, and parse only the
 * postfix chain left of a `.`, `[`, `==` or `!=` (e.g. `data.media.tracks[index]`,
 * `first(data.media.tracks)`) to infer its type with the checker.
 */
import type {
  CompletionEnv,
  CompletionItem,
  CompletionKind,
  CompletionResult,
  ExprType,
  SignatureHelp,
  SignatureParameter,
} from './api';
import { BUILTINS, FUNCTION_SIGNATURES, paramLabel } from './builtins';
import { inferType } from './checker';
import { civilFromMs, formatCivil, formatDurationMs } from './datetime';
import { FIELD_DOCS, ROOT_DOCS } from './events';
import { tokenize, type Token } from './lexer';
import { resolveLocale } from './locales';
import { parse } from './parser';
import { quoteString } from './printer';
import { stringValues, typeDetail } from './types';

// ------------------------------------------------------------------ tokens

function isWord(t: Token | undefined): boolean {
  return t !== undefined && (t.kind === 'identifier' || t.kind === 'keyword');
}

function isPunct(t: Token | undefined, ch: string): boolean {
  return t !== undefined && t.kind === 'punctuation' && t.value === ch;
}

function isOp(t: Token | undefined, ...ops: string[]): boolean {
  return t !== undefined && t.kind === 'operator' && ops.includes(String(t.value));
}

/** True when `t` can end an operand (so an operator or postfix may follow). */
function endsOperand(t: Token | undefined): boolean {
  if (t === undefined) return false;
  switch (t.kind) {
    case 'identifier':
    case 'keyword':
    case 'number':
    case 'string':
      return true;
    case 'punctuation':
      return t.value === ')' || t.value === ']' || t.value === '}';
    default:
      return false;
  }
}

/** A string token that has its closing quote (an escaped final quote does not count). */
function isTerminated(source: string, t: Token): boolean {
  if (t.end - t.start < 2) return false;
  const quote = source[t.start];
  if (source[t.end - 1] !== quote) return false;
  let backslashes = 0;
  for (let i = t.end - 2; i > t.start && source[i] === '\\'; i--) backslashes++;
  return backslashes % 2 === 0;
}

const OPENERS: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };

interface Open {
  /** Index of the opening token. */
  readonly index: number;
  readonly char: string;
  /** Commas directly inside, before the cursor. */
  commas: number;
}

/** Brackets still open after `tokens[0..end)`, innermost last. Tolerates stray closers. */
function openBrackets(tokens: readonly Token[], end: number): Open[] {
  const stack: Open[] = [];
  for (let i = 0; i < end; i++) {
    const t = tokens[i];
    if (t === undefined || t.kind !== 'punctuation') continue;
    const ch = String(t.value);
    if (ch === '(' || ch === '[' || ch === '{') {
      stack.push({ index: i, char: ch, commas: 0 });
    } else if (ch === ',') {
      const top = stack[stack.length - 1];
      if (top !== undefined) top.commas++;
    } else {
      const opener = OPENERS[ch];
      let k = stack.length - 1;
      while (k >= 0 && stack[k]?.char !== opener) k--;
      if (k >= 0) stack.length = k;
    }
  }
  return stack;
}

/** Index of the opener matching the closer at `close`, or -1. */
function matchBackward(tokens: readonly Token[], close: number): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    const t = tokens[i];
    if (t === undefined || t.kind !== 'punctuation') continue;
    if (t.value === ')' || t.value === ']' || t.value === '}') depth++;
    else if (t.value === '(' || t.value === '[' || t.value === '{') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Start index of the postfix chain (06 § 6.1 Postfix) that ends with `tokens[last]`, e.g. the
 * `data` of `data.media.tracks[index]` or the `first` of `first(list)`. Null if `tokens[last]`
 * cannot end an operand.
 */
function chainStart(tokens: readonly Token[], last: number): number | null {
  let k = last;
  for (;;) {
    const t = tokens[k];
    if (t === undefined) return null;
    if (isWord(t)) {
      if (isPunct(tokens[k - 1], '.') && k >= 2) {
        k -= 2;
        continue;
      }
      return k;
    }
    if (isPunct(t, ')')) {
      const open = matchBackward(tokens, k);
      if (open < 0) return null;
      return tokens[open - 1]?.kind === 'identifier' ? open - 1 : open;
    }
    if (isPunct(t, ']')) {
      const open = matchBackward(tokens, k);
      if (open < 0) return null;
      if (endsOperand(tokens[open - 1])) {
        k = open - 1;
        continue;
      }
      return open;
    }
    if (isPunct(t, '}')) {
      const open = matchBackward(tokens, k);
      return open < 0 ? null : open;
    }
    if (t.kind === 'string' || t.kind === 'number') return k;
    return null;
  }
}

/** Static type of `source[start, end)`, or null when it does not parse. */
function typeOfSlice(
  source: string,
  start: number,
  end: number,
  env: CompletionEnv,
): ExprType | null {
  const parsed = parse(source.slice(start, end));
  return parsed.ok ? inferType(parsed.ast, env) : null;
}

/** Type of the chain ending at `tokens[last]` (which ends before `end`), or null. */
function chainType(
  source: string,
  tokens: readonly Token[],
  last: number,
  env: CompletionEnv,
): { type: ExprType; text: string } | null {
  const start = chainStart(tokens, last);
  const first = start === null ? undefined : tokens[start];
  const end = tokens[last];
  if (first === undefined || end === undefined) return null;
  const type = typeOfSlice(source, first.start, end.end, env);
  return type === null ? null : { type, text: source.slice(first.start, end.end) };
}

// ------------------------------------------------------------------ ranking

function isUpper(c: string | undefined): boolean {
  return c !== undefined && c >= 'A' && c <= 'Z';
}

/**
 * How well `label` matches what was typed: 0 prefix, 1 prefix ignoring case, 2 at a word start
 * (after `.`, `_`, or a camelCase hump), 3 substring, 4 fuzzy (subsequence); -1 no match.
 */
export function matchRank(label: string, typed: string): number {
  if (typed === '' || label.startsWith(typed)) return 0;
  const l = label.toLowerCase();
  const p = typed.toLowerCase();
  if (l.startsWith(p)) return 1;
  for (let i = 1; i < label.length; i++) {
    const before = label[i - 1];
    const boundary =
      before === '.' ||
      before === '_' ||
      before === '-' ||
      before === ' ' ||
      (isUpper(label[i]) && !isUpper(before));
    if (boundary && l.startsWith(p, i)) return 2;
  }
  if (l.includes(p)) return 3;
  let k = 0;
  for (let i = 0; i < l.length && k < p.length; i++) if (l[i] === p[k]) k++;
  return k === p.length ? 4 : -1;
}

interface Candidate {
  readonly item: Omit<CompletionItem, 'sortText'>;
  /** Text matched against what was typed (the bare value for quoted strings). */
  readonly match: string;
  /** Group order at equal match quality: values, names, functions, keywords. */
  readonly category: number;
}

function item(
  label: string,
  kind: CompletionKind,
  extra: { detail?: string | undefined; insertText?: string | undefined; doc?: string | undefined },
): Omit<CompletionItem, 'sortText'> {
  const out: { -readonly [K in keyof CompletionItem]?: CompletionItem[K] } = { label, kind };
  if (extra.detail !== undefined) out.detail = extra.detail;
  if (extra.insertText !== undefined && extra.insertText !== label)
    out.insertText = extra.insertText;
  if (extra.doc !== undefined) out.documentation = extra.doc;
  return out as Omit<CompletionItem, 'sortText'>;
}

function result(
  from: number,
  to: number,
  typed: string,
  candidates: readonly Candidate[],
): CompletionResult {
  const scored: { c: Candidate; rank: number; order: number }[] = [];
  candidates.forEach((c, order) => {
    const rank = matchRank(c.match, typed);
    if (rank >= 0) scored.push({ c, rank, order });
  });
  scored.sort((a, b) => a.rank - b.rank || a.c.category - b.c.category || a.order - b.order);
  const seen = new Set<string>();
  const items: CompletionItem[] = [];
  for (const s of scored) {
    const key = `${s.c.item.kind}\u0000${s.c.item.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ ...s.c.item, sortText: String(items.length).padStart(4, '0') });
  }
  return { from, to, items };
}

function byName(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

// ------------------------------------------------------------------ value suggestions

/** A string the context suggests (a state name, a string key, an object key…). */
interface Suggested {
  readonly value: string;
  readonly kind: CompletionKind;
  readonly detail?: string;
  readonly doc?: string;
}

/** Sample instant for pattern previews: Thursday 10 Dec 2026, 14:05:09. */
const SAMPLE_TIME = civilFromMs(Date.UTC(2026, 11, 10, 14, 5, 9));
const SAMPLE_DURATION_MS = 3_725_000;

const TIME_PATTERNS = [
  'HH:mm',
  'HH:mm:ss',
  'h:mm A',
  'h:mm:ss A',
  'ddd D MMM',
  'dddd, D MMMM YYYY',
  'D MMM YYYY',
  'DD.MM.YYYY',
  'MM/DD/YYYY',
  'YYYY-MM-DD',
];
const DURATION_PATTERNS = ['m:ss', 'mm:ss', 'h:mm:ss', 'hh:mm:ss'];

function timePatterns(): Suggested[] {
  const en = resolveLocale('en-US');
  return TIME_PATTERNS.map((p) => ({
    value: p,
    kind: 'string',
    detail: `e.g. ${formatCivil(SAMPLE_TIME, p, en)}`,
    doc: 'formatTime tokens: HH H hh h mm ss A D DD ddd dddd M MM MMM MMMM YYYY.',
  }));
}

function durationPatterns(): Suggested[] {
  return DURATION_PATTERNS.map((p) => ({
    value: p,
    kind: 'string',
    detail: `e.g. ${formatDurationMs(SAMPLE_DURATION_MS, p)}`,
    doc: 'formatDuration tokens: h hh m mm s ss. The largest unit carries the total.',
  }));
}

function valuesOf(type: ExprType | undefined | null, kind: CompletionKind = 'string'): Suggested[] {
  if (type === undefined || type === null) return [];
  return (stringValues(type) ?? []).map((value) => ({ value, kind }));
}

function fieldsOf(type: ExprType | null): Suggested[] {
  if (type === null || type.kind !== 'object' || type.fields === null) return [];
  const fields = type.fields;
  return Object.keys(fields)
    .sort(byName)
    .map((value) => ({
      value,
      kind: 'field' as const,
      detail: typeDetail(fields[value] ?? { kind: 'any' }),
    }));
}

function stringKeys(env: CompletionEnv): Suggested[] {
  const strings = env.strings;
  if (strings === undefined) return [];
  return Object.keys(strings)
    .sort(byName)
    .map((value) => ({ value, kind: 'string', detail: strings[value] ?? '' }));
}

/** The callee of the call whose `(` is `tokens[open]`, or null for a grouping parenthesis. */
function calleeAt(tokens: readonly Token[], open: number): string | null {
  const t = tokens[open - 1];
  return isPunct(tokens[open], '(') && t?.kind === 'identifier' ? String(t.value) : null;
}

/** End offset of the first argument of the call opened at `tokens[open]`, or -1. */
function firstArgEnd(tokens: readonly Token[], open: number, limit: number): number {
  let depth = 0;
  for (let i = open + 1; i < limit; i++) {
    const t = tokens[i];
    if (t === undefined) break;
    if (t.kind !== 'punctuation') continue;
    if (t.value === '(' || t.value === '[' || t.value === '{') depth++;
    else if (t.value === ')' || t.value === ']' || t.value === '}') depth--;
    else if (t.value === ',' && depth === 0) return t.start;
  }
  return -1;
}

/**
 * Strings that fit where a value starts after `tokens[prev]` (the token before the cursor's
 * word or string): the values of the left side of `==`/`!=`, string keys for `t(`, format
 * patterns, object keys for `x[` and `get(x, `, and the expected enum values in result position.
 */
function suggestedValues(
  source: string,
  tokens: readonly Token[],
  prev: number,
  env: CompletionEnv,
): Suggested[] {
  const p = tokens[prev];
  if (isOp(p, '==', '!=')) {
    const left = chainType(source, tokens, prev - 1, env);
    return left === null
      ? []
      : valuesOf(left.type, left.text.startsWith('state.') ? 'state' : 'string');
  }
  if (isPunct(p, '[') && endsOperand(tokens[prev - 1])) {
    return fieldsOf(chainType(source, tokens, prev - 1, env)?.type ?? null);
  }
  const stack = openBrackets(tokens, prev + 1);
  const top = stack[stack.length - 1];
  if (top !== undefined && (isPunct(p, '(') || isPunct(p, ','))) {
    const callee = calleeAt(tokens, top.index);
    const arg = top.commas;
    if (callee === 't' && arg === 0) return stringKeys(env);
    if (callee === 'formatTime' && arg === 1) return timePatterns();
    if (callee === 'formatDuration' && arg === 1) return durationPatterns();
    if ((callee === 'get' || callee === 'has') && arg === 1) {
      const open = tokens[top.index];
      const end = firstArgEnd(tokens, top.index, prev + 1);
      if (open === undefined || end < 0) return [];
      return fieldsOf(typeOfSlice(source, open.end, end, env));
    }
    return [];
  }
  if (stack.length === 0 && (p === undefined || isOp(p, '?', ':', '??'))) {
    return valuesOf(env.expected);
  }
  return [];
}

/** Escapes `value` for the inside of a string written with `quote` (06 § 6.1 escapes). */
function escapeFor(value: string, quote: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i] ?? '';
    const c = value.charCodeAt(i);
    if (ch === quote || ch === '\\') out += `\\${ch}`;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\t') out += '\\t';
    else if (c < 0x20 || c === 0x7f) out += `\\u${c.toString(16).toUpperCase().padStart(4, '0')}`;
    else out += ch;
  }
  return out;
}

// ------------------------------------------------------------------ complete

const EMPTY: readonly Candidate[] = [];

const ROOT_FIELD_KINDS: Readonly<Record<string, CompletionKind>> = {
  param: 'param',
  state: 'state',
  event: 'event',
  nodes: 'node',
};

/**
 * Completions at `offset` in `source` (06 § 6.8). Works on incomplete source: `data.veh`,
 * `formatNumber(data.`, `state.mode == '`, `x > ` or `t('med`. Offers, by position:
 *
 * - at the start of an operand: the roots in `env.roots`, `PI`, the built-in functions (with
 *   signatures; `insertText` adds `(`) and `true`/`false`/`null`; after `==`/`!=`, the known
 *   values of the left side first (quoted); in result position, the values of an enum
 *   `env.expected` first; inside `t(`, the string keys (quoted);
 * - after `.`: the fields of the left side's type (data paths, params, state groups, node
 *   names, event payload fields);
 * - inside a string: string keys for `t('…')`, the left side's values after `==`/`!=`, object
 *   keys for `x['…']`, `get(x, '…')` and `has(x, '…')`, patterns for `formatTime` and
 *   `formatDuration`, enum values in result position; an unterminated string gets its closing
 *   quote;
 * - in the args object of `t('key', { … })`: the `{name}` placeholders of the key's text.
 *
 * After a complete operand (where an operator is expected) and inside numbers there is nothing.
 */
export function complete(source: string, offset: number, env: CompletionEnv): CompletionResult {
  const at = Math.min(Math.max(Math.trunc(offset) || 0, 0), source.length);
  const tokens = tokenize(source);
  tokens.pop(); // eof
  let count = 0; // tokens starting before the cursor
  let cur: Token | undefined;
  for (const t of tokens) {
    if (t.start >= at) break;
    count++;
    if (at > t.end) continue;
    if (t.kind === 'number') return { from: at, to: at, items: [] };
    if (isWord(t) || (t.kind === 'string' && (at < t.end || !isTerminated(source, t)))) cur = t;
  }
  const curIndex = cur === undefined ? -1 : count - 1;
  const prev = (cur === undefined ? count : curIndex) - 1;

  if (cur !== undefined && cur.kind === 'string') {
    return completeInString(source, tokens, curIndex, cur, at, env);
  }

  const from = cur?.start ?? at;
  const to = cur?.end ?? at;
  const typed = source.slice(from, at);
  const p = tokens[prev];

  if (isPunct(p, '.')) {
    return result(from, to, typed, memberCandidates(source, tokens, prev, env));
  }
  if (endsOperand(p)) return result(from, to, typed, EMPTY);

  const stack = openBrackets(tokens, prev + 1);
  const top = stack[stack.length - 1];
  if (top?.char === '{' && (isPunct(p, '{') || isPunct(p, ','))) {
    return result(from, to, typed, placeholderCandidates(source, tokens, stack, curIndex, env));
  }

  const candidates: Candidate[] = suggestedValues(source, tokens, prev, env).map((s) => ({
    item: item(quoteString(s.value), s.kind, { detail: s.detail, doc: s.doc }),
    match: s.value,
    category: 0,
  }));
  candidates.push(...scopeCandidates(source, to, env));
  return result(from, to, typed, candidates);
}

/** Roots, `PI`, functions and keywords. */
function scopeCandidates(source: string, to: number, env: CompletionEnv): Candidate[] {
  const out: Candidate[] = [];
  const roots = Object.keys(env.roots);
  roots.push('PI');
  for (const name of roots.sort(byName)) {
    const type = name === 'PI' ? null : env.roots[name];
    const kind: CompletionKind =
      name === 'PI' ? 'constant' : name === 'item' || name === 'index' ? 'item' : 'root';
    out.push({
      item: item(name, kind, {
        detail: type === null ? 'number' : typeDetail(type ?? { kind: 'any' }),
        doc: ROOT_DOCS[name],
      }),
      match: name,
      category: 1,
    });
  }
  const callFollows = /^\s*\(/.test(source.slice(to));
  for (const sig of FUNCTION_SIGNATURES) {
    out.push({
      item: item(sig.name, 'function', {
        detail: sig.label,
        insertText: callFollows ? sig.name : sig.maxArgs === 0 ? `${sig.name}()` : `${sig.name}(`,
        doc: sig.doc,
      }),
      match: sig.name,
      category: 2,
    });
  }
  for (const [kw, detail] of [
    ['true', 'boolean'],
    ['false', 'boolean'],
    ['null', 'null'],
  ] as const) {
    out.push({ item: item(kw, 'keyword', { detail }), match: kw, category: 3 });
  }
  return out;
}

/** Fields of the chain left of the `.` at `tokens[dot]`. */
function memberCandidates(
  source: string,
  tokens: readonly Token[],
  dot: number,
  env: CompletionEnv,
): Candidate[] {
  const base = chainType(source, tokens, dot - 1, env);
  if (base === null || base.type.kind !== 'object' || base.type.fields === null) return [];
  const fields = base.type.fields;
  const root = IDENTIFIER.test(base.text) ? base.text : null;
  const kind: CompletionKind = (root !== null ? ROOT_FIELD_KINDS[root] : undefined) ?? 'field';
  return Object.keys(fields)
    .filter((name) => IDENTIFIER.test(name))
    .sort(byName)
    .map((name) => ({
      item: item(name, kind, {
        detail: typeDetail(fields[name] ?? { kind: 'any' }),
        doc: root !== null ? FIELD_DOCS[`${root}.${name}`] : undefined,
      }),
      match: name,
      category: 1,
    }));
}

/** Placeholder names for the args object of `t('key', { … })`, minus the keys already written. */
function placeholderCandidates(
  source: string,
  tokens: readonly Token[],
  stack: readonly Open[],
  curIndex: number,
  env: CompletionEnv,
): Candidate[] {
  const object = stack[stack.length - 1];
  const call = stack[stack.length - 2];
  if (object === undefined || call === undefined || env.strings === undefined) return [];
  if (calleeAt(tokens, call.index) !== 't' || call.commas !== 1) return [];
  if (!isPunct(tokens[object.index - 1], ',')) return [];
  const keyToken = tokens[call.index + 1];
  if (keyToken?.kind !== 'string' || !isPunct(tokens[call.index + 2], ',')) return [];
  const key = String(keyToken.value);
  const text = Object.hasOwn(env.strings, key) ? env.strings[key] : undefined;
  if (text === undefined) return [];
  const written = new Set<string>();
  let depth = 0;
  for (let i = object.index + 1; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === undefined) break;
    if (t.kind === 'punctuation') {
      if (t.value === '(' || t.value === '[' || t.value === '{') depth++;
      else if (t.value === ')' || t.value === ']' || t.value === '}') {
        if (depth === 0) break;
        depth--;
      }
    } else if (depth === 0 && i !== curIndex && isWord(t) && isOp(tokens[i + 1], ':')) {
      written.add(String(t.value));
    }
  }
  const names: string[] = [];
  for (const m of text.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
    const name = m[1];
    if (name !== undefined && !names.includes(name) && !written.has(name)) names.push(name);
  }
  return names.map((name) => ({
    item: item(name, 'field', {
      detail: `placeholder of '${key}'`,
      insertText: `${name}: `,
      doc: text,
    }),
    match: name,
    category: 0,
  }));
}

/** Completions inside the string literal `tokens[index]`. */
function completeInString(
  source: string,
  tokens: readonly Token[],
  index: number,
  token: Token,
  at: number,
  env: CompletionEnv,
): CompletionResult {
  const quote = source[token.start] ?? "'";
  const terminated = isTerminated(source, token);
  const from = token.start + 1;
  const to = terminated ? token.end - 1 : at;
  const typed = source.slice(from, at);
  const close = terminated ? '' : quote;
  const candidates = suggestedValues(source, tokens, index - 1, env).map((s) => ({
    item: item(s.value, s.kind, {
      detail: s.detail,
      insertText: escapeFor(s.value, quote) + close,
      doc: s.doc,
    }),
    match: s.value,
    category: 0,
  }));
  return result(from, to, typed, candidates);
}

// ------------------------------------------------------------------ signature help

/**
 * The built-in function whose argument list contains `offset` (the innermost call; grouping
 * parentheses, lists and objects inside the call are looked through), with the index of the
 * argument at the cursor. Null outside a call, or in a call to an unknown function.
 */
export function signatureHelp(source: string, offset: number): SignatureHelp | null {
  const at = Math.min(Math.max(Math.trunc(offset) || 0, 0), source.length);
  const tokens = tokenize(source);
  let count = 0;
  while (count < tokens.length && (tokens[count]?.start ?? Infinity) < at) count++;
  const stack = openBrackets(tokens, count);
  for (let k = stack.length - 1; k >= 0; k--) {
    const open = stack[k];
    if (open === undefined || open.char !== '(') continue;
    const callee = calleeAt(tokens, open.index);
    if (callee === null) continue;
    const def = BUILTINS.get(callee);
    if (def === undefined) return null;
    const parameters: SignatureParameter[] = [];
    let start = def.name.length + 1;
    for (const p of def.params) {
      const label = paramLabel(p);
      parameters.push({ label, start, end: start + label.length });
      start += label.length + 2;
    }
    const last = def.params[def.params.length - 1];
    const activeParam =
      last?.rest === true && open.commas >= def.params.length ? def.params.length - 1 : open.commas;
    return {
      name: def.name,
      signature: def.label,
      parameters,
      activeParam,
      documentation: def.doc,
    };
  }
  return null;
}
