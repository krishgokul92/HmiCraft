/**
 * Writes the cases that prove that the native expression engine gives the same results as
 * `@hmicraft/expr`: expressions with their compiled code, the environment they run in and what
 * the TypeScript engine makes of them. `native/proofs/expr/main.cpp` reads the file and repeats
 * every case. The random part has a fixed seed, so the file is always the same.
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx D:/HmiCraft/native/tools/expr-cases.mts
 *
 * `--random <n>` changes how many random expressions there are.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import type { PropertyType } from '../../packages/schema/src/index.ts';
import { EXPR_FUNCTIONS, ExprCodeBuilder } from '../../packages/deploy/src/index.ts';
import {
  FORMAT_LOCALES,
  FUNCTION_SIGNATURES,
  PLURAL_LANGUAGES,
  coerce,
  compile,
  evaluate,
  fnv1a32,
  formatMessage,
  mulberry32,
  parse,
  pluralCategory,
  randomDraw,
  resolveLocale,
  valueToString,
  type EvalEnv,
  type EvalResult,
  type ExprNode,
  type FunctionSignature,
  type ParamSpec,
  type PropTypeSpec,
  type Value,
} from '../../packages/expr/src/index.ts';
import { fixedParts, roundNumber } from '../../packages/expr/src/decimal.ts';
import { ENGINE_MATH, portableCalls, withPortableMath } from './expr-math.mts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'native', 'out', 'expr', 'cases.bin');
const FORMAT = 1;
const randomCount = Number(process.argv[process.argv.indexOf('--random') + 1]) || 16_000;
/** Per built-in function, besides the free ones. */
const FOCUSED_COUNT = 160;
const SEED = 0x48634578;

// ------------------------------------------------------------------ the file

class Writer {
  private data = Buffer.alloc(1 << 12);
  private size = 0;

  /** Makes room and returns where it starts. Call it first: it can replace `data`. */
  private room(more: number): number {
    while (this.size + more > this.data.length) {
      this.data = Buffer.concat([this.data, Buffer.alloc(this.data.length)]);
    }
    const at = this.size;
    this.size += more;
    return at;
  }
  u8(n: number): void {
    const at = this.room(1);
    this.data[at] = n;
  }
  u32(n: number): void {
    const at = this.room(4);
    this.data.writeUInt32LE(n >>> 0, at);
  }
  f64(n: number): void {
    const at = this.room(8);
    this.data.writeDoubleLE(n, at);
  }
  bytes(b: Uint8Array): void {
    this.u32(b.length);
    const at = this.room(b.length);
    this.data.set(b, at);
  }
  text(s: string): void {
    this.u32(s.length);
    const at = this.room(s.length * 2);
    this.data.write(s, at, 'utf16le');
  }
  value(v: Value): void {
    if (v === null) this.u8(0);
    else if (typeof v === 'boolean') this.u8(v ? 2 : 1);
    else if (typeof v === 'number') {
      this.u8(3);
      this.f64(v);
    } else if (typeof v === 'string') {
      this.u8(4);
      this.text(v);
    } else if (Array.isArray(v)) {
      this.u8(5);
      this.list(v as readonly Value[], (item) => this.value(item));
    } else {
      this.u8(6);
      this.list(Object.entries(v as Record<string, Value>), ([key, item]) => {
        this.text(key);
        this.value(item);
      });
    }
  }
  list<T>(items: readonly T[], write: (item: T) => void): void {
    this.u32(items.length);
    for (const item of items) write(item);
  }
  take(): Buffer {
    return this.data.subarray(0, this.size);
  }
}

// ------------------------------------------------------------------ environments

interface Environment {
  readonly label: string;
  readonly roots: Readonly<Record<string, Value>>;
  readonly locale: string;
  /** String table, and the locale whose plural rules it uses. */
  readonly strings: Readonly<Record<string, string>>;
  readonly stringsLocale: string;
  readonly seed: string;
  readonly owner: string;
  readonly site: string;
  /** Minutes ahead of UTC, in turn for about half a year each. */
  readonly offsets: readonly [number, number];
}

function utcOffset(env: Environment, ms: number): number {
  return Math.floor(ms / 15_778_800_000) % 2 === 0 ? env.offsets[0] : env.offsets[1];
}

function translate(env: Environment, key: string, args: Readonly<Record<string, Value>>): string {
  const template = Object.hasOwn(env.strings, key) ? env.strings[key] : undefined;
  if (template === undefined) return `⟦${key}⟧`;
  return formatMessage(
    template,
    env.stringsLocale,
    (name) => (Object.hasOwn(args, name) ? { value: args[name] } : undefined),
    (v) => valueToString(v as Value),
  );
}

function evalEnv(env: Environment, count: number, deps: string[]): EvalEnv {
  return {
    root: (name) => (Object.hasOwn(env.roots, name) ? env.roots[name] : undefined),
    onDependency: (path) => deps.push(path),
    translate: (key, args) => translate(env, key, args),
    locale: env.locale,
    random: (i) => randomDraw(env.seed, env.owner, env.site, i, count),
    utcOffsetMinutes: (ms) => utcOffset(env, ms),
  };
}

const STRINGS: Readonly<Record<string, string>> = {
  hello: 'Hello {name}!',
  tracks:
    '{n, plural, =0 {nothing} one {# track} few {# tracks (few)} many {# tracks (many)} other {# tracks}}',
  away: '{n, plural, offset:1 =0 {nobody} =1 {{name}} one {{name} and # more} other {{name} and # more}}',
  nested: '{a, plural, one {{b, plural, one {1 and 1 ({b})} other {1 and #}}} other {# and {b}}}',
  broken: '{n, plural, one {x} {name}',
  odd: 'a { b } {1} {missing} {x-y} # {name}',
  empty: '',
  größe: 'Größe: {n} – 😀 {name}',
};

const BASE = {
  strings: STRINGS,
  seed: '1',
  owner: 'scr_main/n_gauge',
  site: 'opacity',
  offsets: [60, 120] as const,
};

/** The data of the package's own tests. */
const SAMPLE_DATA: Value = {
  vehicle: { speed: 88.4, gear: 'D', rangeKm: 12345.6 },
  ev: { soc: 42 },
  media: {
    currentIndex: 1,
    current: null,
    tracks: [
      { title: 'One', favorite: false },
      { title: 'Two', favorite: true },
      { title: 'Three', favorite: false },
    ],
  },
  list: [10, 20, 30],
  'weird key': 1,
};

/**
 * Environments for the random expressions. They all have the paths of `PATHS` below, mostly with
 * values of the type that is named there.
 */
const RANDOM_ENVIRONMENTS: readonly Environment[] = [
  {
    ...BASE,
    label: 'plain',
    locale: 'en-US',
    stringsLocale: 'en-US',
    roots: typedRoots({
      a: 88.4,
      b: 3,
      c: -12.75,
      n: 2,
      s: 'Alpha',
      u: 'Grün 😀',
      key: 'b',
      yes: true,
      no: false,
      numbers: [4, 8.5, -15, 16, 23, 42],
      texts: ['One', 'Two', 'Three'],
      color: '#3366CC',
      list: [1, 'two', null, true, [5, 6], { v: 7 }],
      object: { a: 1, b: 'x', '2': 'two', '1': 'one' },
    }),
  },
  {
    ...BASE,
    label: 'german',
    locale: 'de-DE',
    stringsLocale: 'de-DE',
    seed: '2024-ä',
    offsets: [-210, 345],
    roots: typedRoots({
      a: 1234567.891,
      b: 0,
      c: -0.5,
      n: 1,
      s: 'Straße',
      u: 'ΌΣΟΣ ΑΣ',
      key: 'größe',
      yes: true,
      no: false,
      numbers: [0.1, 0.2, 0.3],
      texts: ['ä', 'ß', 'ŉ', ''],
      color: '#f80',
      list: [null, null],
      object: { größe: 1, 'a b': 2, __proto__x: 3, constructor: 4 },
    }),
  },
  {
    ...BASE,
    label: 'extreme numbers',
    locale: 'fr-FR',
    stringsLocale: 'fr-CA',
    offsets: [0, -720],
    roots: typedRoots({
      a: 1.7976931348623157e308,
      b: -0,
      c: NaN,
      n: 4294967296,
      s: '',
      u: '\ud83d',
      key: '0',
      yes: true,
      no: false,
      numbers: [5e-324, 1e21, -1e-7, 2 ** 53 + 2, Infinity, -Infinity, 0.1 + 0.2, 2.5, -2.5],
      texts: ['NaN', '\udc00', '\ud83d', 'a\u0000b'],
      color: '#00000000',
      list: [NaN, -0, 1e100],
      object: { '10': 1, '9': 2, '01': 3, '4294967294': 4, '4294967295': 5, '-1': 6 },
    }),
  },
  {
    ...BASE,
    label: 'nothing there',
    locale: 'ru-RU',
    stringsLocale: 'pl-PL',
    offsets: [180, 180],
    roots: {
      data: null,
      item: null,
      index: 0,
      self: {},
      locale: 'ru-RU',
      param: { v: null },
      time: { now: 0, ms: 0 },
    },
  },
  {
    ...BASE,
    label: 'wrong types',
    locale: 'ja-JP',
    stringsLocale: 'ar-EG',
    offsets: [540, 540],
    roots: typedRoots({
      a: '12',
      b: true,
      c: null,
      n: [1],
      s: 5,
      u: null,
      key: 1,
      yes: 'yes',
      no: 0,
      numbers: [1, '2', 3],
      texts: [1, 2],
      color: 'red',
      list: { '0': 'zero', length: 3 },
      object: [1, 2, 3],
    }),
  },
  ...['es-ES', 'it-IT', 'zh-CN', 'ko-KR', 'en-GB', 'pt_BR', 'xx', 'FR_fr', 'KO-kr'].map(
    (locale, i): Environment => ({
      ...BASE,
      label: `locale ${locale}`,
      locale,
      stringsLocale: ['lt', 'ga', 'cy', 'sl-SI', 'ro', 'pt-PT', 'lv', 'ru', 'he'][i] ?? 'en',
      owner: `scr_main/n_list[${i}]/n_row`,
      offsets: [i * 60 - 240, i * 60 - 180],
      roots: typedRoots({
        a: 12345.6789 * 10 ** (i - 2),
        b: i,
        c: -i * 1.5,
        n: i,
        s: `Text ${i}`,
        u: 'Ünïcödé İ ǅ ﬁ',
        key: 'a',
        yes: i % 2 === 0,
        no: i % 2 === 1,
        numbers: Array.from({ length: i }, (_, k) => k * 1.25),
        texts: ['α', 'ΒΣ', 'Σ'],
        color: `#${(i * 0x123456).toString(16).padStart(8, '0')}`,
        list: [i, String(i)],
        object: { a: { b: { c: i } } },
      }),
    }),
  ),
];

/** Roots with the same places for every environment. */
function typedRoots(v: Readonly<Record<string, Value>>): Record<string, Value> {
  const at = (key: string): Value => v[key] ?? null;
  return {
    data: {
      vehicle: { speed: at('a'), gear: at('s'), rangeKm: at('n') },
      numbers: at('numbers'),
      texts: at('texts'),
      mixed: at('list'),
      object: at('object'),
      rows: [
        { id: 0, title: at('u'), value: at('b'), on: at('yes') },
        { id: 1, title: at('s'), value: at('c'), on: at('no') },
        { id: 2, title: 'last', value: at('a'), on: null },
      ],
      color: at('color'),
      key: at('key'),
      'weird key': at('a'),
    },
    param: { v: at('c'), label: at('u'), color: at('color'), on: at('yes') },
    item: { title: at('u'), n: at('n') },
    index: at('b'),
    self: { opacity: 0.5, layoutWidth: at('a'), pressed: at('no') },
    parent: null,
    nodes: { box: { x: at('c'), layoutWidth: 400 } },
    state: { mode: 'sport' },
    theme: 'night',
    locale: 'x',
    screen: { width: 1920, height: 1080 },
    device: { id: 'dev', class: 'desktop' },
    time: {
      now: 1_700_000_000_000 + (typeof v['n'] === 'number' ? v['n'] * 86_400_000 : 0),
      ms: 12_345.5,
    },
    event: { x: at('c'), key: at('key') },
  };
}

// ------------------------------------------------------------------ random expressions

/** Small seeded generator (the one `random()` uses, as a sequence). */
let randomState = SEED;
function rnd(): number {
  randomState = (randomState + 0x9e3779b9) >>> 0;
  return mulberry32(randomState);
}
const int = (a: number, b: number): number => a + Math.floor(rnd() * (b - a + 1));
const chance = (p: number): boolean => rnd() < p;
const pick = <T,>(items: readonly T[]): T => items[int(0, items.length - 1)] as T;

type Kind =
  'number' | 'integer' | 'text' | 'boolean' | 'color' | 'numbers' | 'list' | 'object' | 'null';
const KINDS: readonly Kind[] = [
  'number',
  'integer',
  'text',
  'boolean',
  'color',
  'numbers',
  'list',
  'object',
  'null',
];

const PATHS: Readonly<Record<Kind, readonly string[]>> = {
  number: [
    'data.vehicle.speed',
    'data.vehicle.rangeKm',
    'param.v',
    'item.n',
    'index',
    'self.opacity',
    'self.layoutWidth',
    'nodes.box.x',
    'screen.width',
    'time.now',
    'time.ms',
    'event.x',
    'data.numbers[0]',
    'data.numbers[1 + 1]',
    'data.numbers[index]',
    'data.rows[index].value',
    "data.rows[1]['value']",
    "data['weird key']",
    'PI',
    'data.rows[data.rows[1].id].value',
    "data.object['2']",
  ],
  integer: ['index', 'data.rows[1].id', 'screen.height', 'item.n'],
  text: [
    'data.vehicle.gear',
    'param.label',
    'item.title',
    'state.mode',
    'theme',
    'locale',
    'device.class',
    'data.key',
    'event.key',
    'data.texts[0]',
    'data.texts[index]',
    'data.rows[index].title',
    'data.rows[0].title',
    "nodes['box'].name",
  ],
  boolean: ['param.on', 'self.pressed', 'data.rows[0].on', 'data.rows[index].on'],
  color: ['data.color', 'param.color'],
  numbers: ['data.numbers'],
  list: ['data.mixed', 'data.texts', 'data.rows', 'data.numbers', 'data.mixed[4]'],
  object: [
    'data.object',
    'data.rows[index]',
    'data.vehicle',
    'data',
    'self',
    'data.object[data.key]',
    'data[data.key]',
  ],
  null: [
    'parent',
    'data.missing',
    'data.missing.deep.er',
    'data.numbers[99]',
    'parent[index]',
    'nobody',
    'data.object.toString',
  ],
};

const TEXTS = [
  '',
  'a',
  'Hello',
  'abc def',
  'ÄÖÜ ß',
  'straße',
  'ΣΑΣ',
  'Σ',
  'ÀΣ.',
  '😀',
  'x😀y',
  '日本語',
  'e\u0301',
  '\ud83d',
  '\ude00',
  '0',
  '12',
  '-1.5',
  'true',
  'null',
  '#FF0000',
  '#12ab',
  '{0} and {1}',
  '{n}',
  'line\nbreak\ttab',
  'quote \' " \\',
  'İstanbul',
  'ǆ ﬁ ŉ',
  'A\u0345Σ',
  'key',
  'hello',
  'tracks',
  'away',
  'nested',
  'broken',
  'odd',
  'größe',
  '\u0000\u001f',
];

const PATTERNS = [
  'HH:mm',
  'h:mm A',
  'D. MMMM YYYY',
  'ddd, DD.MM.YYYY HH:mm:ss',
  'dddd MMM M H hh',
  'm:ss',
  'h:mm:ss',
  'hh mm ss h m s',
  'Yh',
  'mmm',
];

function quote(s: string): string {
  const q = chance(0.5) ? "'" : '"';
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    const code = s.charCodeAt(i);
    if (c === q || c === '\\') out += `\\${c}`;
    else if (c === '\n') out += '\\n';
    else if (c === '\t') out += '\\t';
    else if (code < 32 || (code >= 0xd800 && code <= 0xdfff && chance(0.5))) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else out += c;
  }
  return q + out + q;
}

function numberLiteral(): string {
  const text = ((): string => {
    switch (int(0, 9)) {
      case 0:
      case 1:
      case 2:
        return String(int(0, 20));
      case 3:
      case 4:
        return (rnd() * 100).toFixed(int(1, 4));
      case 5:
        return String(int(0, 100) * 15);
      case 6:
        return pick([
          '0',
          '0.5',
          '2.5',
          '1.005',
          '0.1',
          '0.0000001',
          '4.35',
          '1000000',
          '1234.5678',
        ]);
      case 7:
        return `${int(1, 999_999)}${'0'.repeat(int(0, 22))}`;
      case 8:
        return `0.${'0'.repeat(int(0, 12))}${int(1, 99_999)}`;
      default:
        return `${int(0, 1_000_000)}.${int(0, 1_000_000)}`;
    }
  })();
  return chance(0.2) ? `-${text}` : text;
}

/** An argument for a parameter of a built-in function. */
function argument(p: ParamSpec, depth: number): string {
  if (chance(0.06)) return gen(pick(KINDS), depth);
  switch (p.type) {
    case 'integer': {
      if (p.min !== undefined && chance(0.8))
        return String(int(Math.max(p.min, -25), Math.min(p.max ?? 25, 25)));
      return chance(0.8) ? String(int(-4, 8)) : gen('number', depth);
    }
    case 'number':
      return gen('number', depth);
    case 'boolean':
      return gen('boolean', depth);
    case 'string':
      if (p.name === 'pattern') return quote(pick(PATTERNS));
      return gen('text', depth);
    case 'color':
      return gen('color', depth);
    case 'list':
      return gen(chance(0.4) ? 'numbers' : 'list', depth);
    case 'numberList':
      return gen('numbers', depth);
    case 'object':
      return gen('object', depth);
    case 'numberOrList':
      return gen(chance(0.6) ? 'number' : 'numbers', depth);
    case 'stringOrList':
      return gen(chance(0.5) ? 'text' : 'list', depth);
    case 'container':
      return gen(chance(0.5) ? 'object' : chance(0.8) ? 'list' : 'null', depth);
    case 'any':
      return gen(pick(KINDS), depth);
  }
}

const SIGNATURES = new Map(FUNCTION_SIGNATURES.map((f) => [f.name, f]));

function call(f: FunctionSignature, depth: number): string {
  const args: string[] = [];
  for (const p of f.params) {
    if (p.rest) {
      for (let n = int(0, 3); n > 0; n--) args.push(argument(p, depth - 1));
    } else if (!p.optional || chance(0.6)) args.push(argument(p, depth - 1));
    else break;
  }
  const at = (i: number): string => args[i] ?? '0';
  // Arguments that fit together, which random ones hardly ever do.
  if (f.name === 'lerp' && chance(0.8)) {
    if (chance(0.5))
      return `lerp(${gen('number', depth - 1)}, ${gen('number', depth - 1)}, ${at(2)})`;
    const n = int(0, 3);
    const list = (): string =>
      `[${Array.from({ length: n }, () => gen('number', depth - 2)).join(', ')}]`;
    return `lerp(${list()}, ${list()}, ${at(2)})`;
  }
  if ((f.name === 'get' || f.name === 'has') && chance(0.8)) {
    const tail = args.length > 2 ? `, ${at(2)}` : '';
    if (chance(0.5))
      return `${f.name}(${gen('object', depth - 1)}, ${quote(pick(['a', 'b', '2', 'key', 'toString', 'title']))}${tail})`;
    return `${f.name}(${gen('list', depth - 1)}, ${int(-2, 4)}${tail})`;
  }
  if (f.name === 't' && chance(0.8)) {
    const key = quote(pick(Object.keys(STRINGS)));
    const n = chance(0.7) ? String(int(0, 30)) : gen(pick(['number', 'text', 'null']), depth - 1);
    return `t(${key}, {n: ${n}, name: ${gen('text', depth - 1)}, a: ${int(0, 3)}, b: ${int(0, 3)}})`;
  }
  if (f.name === 'format' && chance(0.8)) {
    args[0] = quote(
      pick([
        '{0}',
        '{1}-{0}',
        '{0}{0}{2}',
        'a{00}b',
        '{',
        '{}',
        '{0',
        '{99999999999999999999}',
        '{0} km {1}%',
      ]),
    );
  }
  if (f.name === 'formatTime' && chance(0.6)) {
    args[0] = String(Math.round((rnd() - 0.5) * 10 ** int(9, 16)));
  }
  if (f.name === 'formatDuration' && chance(0.6))
    args[0] = String(Math.round((rnd() - 0.2) * 10 ** int(3, 9)));
  if (['sin', 'cos', 'tan'].includes(f.name)) {
    if (chance(0.2)) args[0] = String(int(-24, 48) * 15);
    else if (chance(0.7)) args[0] = ((rnd() - 0.2) * 720).toFixed(int(0, 4));
  }
  return `${f.name}(${args.join(', ')})`;
}

/** Functions that usually give each kind. */
const GIVES: Readonly<Record<Kind, readonly string[]>> = {
  number: [
    'abs',
    'sign',
    'floor',
    'ceil',
    'trunc',
    'sqrt',
    'exp',
    'log',
    'round',
    'min',
    'max',
    'clamp',
    'pow',
    'sin',
    'cos',
    'tan',
    'atan2',
    'lerp',
    'mapRange',
    'smoothstep',
    'random',
    'sum',
    'avg',
    'len',
    'count',
    'get',
    'at',
  ],
  integer: ['len', 'count', 'indexOf', 'round', 'floor', 'sign'],
  text: [
    'str',
    'fixed',
    'formatNumber',
    'pad',
    'format',
    'upper',
    'lower',
    'substr',
    'join',
    't',
    'formatTime',
    'formatDuration',
    'typeOf',
    'first',
    'coalesce',
  ],
  boolean: ['contains', 'has'],
  color: ['rgba', 'mix', 'withAlpha', 'lighten', 'darken'],
  numbers: ['range', 'slice', 'lerp'],
  list: ['slice', 'range', 'coalesce'],
  object: ['first', 'at', 'get', 'last'],
  null: ['first', 'get'],
};

/** A random expression that mostly gives the kind asked for. */
function gen(kind: Kind, depth: number): string {
  if (chance(0.03)) return gen(pick(KINDS), depth);
  if (depth <= 0 || chance(0.15)) return leaf(kind);
  if (chance(0.35)) return pick(PATHS[kind]);
  const sub = (k: Kind): string => gen(k, depth - 1);
  if (chance(0.08)) return `(${sub('boolean')} ? ${sub(kind)} : ${sub(kind)})`;
  if (chance(0.05)) return `(${sub(chance(0.5) ? 'null' : kind)} ?? ${sub(kind)})`;
  if (chance(0.04)) return `[${sub(kind)}, ${sub(kind)}][${int(0, 2)}]`;
  if (chance(0.03)) return `{k: ${sub(kind)}, j: ${sub('null')}}${chance(0.5) ? '.k' : "['k']"}`;
  if (chance(0.03))
    return `data.${pick(['rows', 'mixed', 'numbers', 'object'])}[${sub(chance(0.7) ? 'integer' : 'text')}]`;
  if (kind === 'boolean' && chance(0.8)) {
    switch (int(0, 5)) {
      case 0:
        return `!${sub(pick(KINDS))}`;
      case 1:
        return `(${sub(pick(KINDS))} && ${sub(pick(KINDS))})`;
      case 2:
        return `(${sub(pick(KINDS))} || ${sub(pick(KINDS))})`;
      case 3: {
        const k = pick<Kind>(['number', 'integer', 'text', 'boolean', 'color', 'null']);
        return `(${sub(k)} ${pick(['==', '!='])} ${sub(chance(0.8) ? k : pick(KINDS))})`;
      }
      default: {
        const k = pick<Kind>(['number', 'text']);
        return `(${sub(k)} ${pick(['<', '<=', '>', '>='])} ${sub(k)})`;
      }
    }
  }
  if ((kind === 'number' || kind === 'integer') && chance(0.45)) {
    if (chance(0.12)) return `-${sub(kind)}`;
    return `(${sub(kind)} ${pick(['+', '-', '*', '/', '%'])} ${sub(kind)})`;
  }
  if (kind === 'text' && chance(0.3)) return `(${sub('text')} + ${sub(pick(KINDS))})`;
  if (kind === 'list' && chance(0.5))
    return `[${Array.from({ length: int(0, 4) }, () => sub(pick(KINDS))).join(', ')}]`;
  if (kind === 'numbers' && chance(0.5))
    return `[${Array.from({ length: int(0, 4) }, () => sub('number')).join(', ')}]`;
  if (kind === 'object' && chance(0.6)) {
    const keys = ['a', 'b', 'n', 'name', 'true', 'x1', '__proto__', 'constructor'].filter(() =>
      chance(0.35),
    );
    return `{${keys.map((k) => `${k}: ${sub(pick(KINDS))}`).join(', ')}}`;
  }
  return call(SIGNATURES.get(pick(GIVES[kind])) as FunctionSignature, depth);
}

function leaf(kind: Kind): string {
  if (chance(0.5)) return pick(PATHS[kind]);
  switch (kind) {
    case 'number':
      return numberLiteral();
    case 'integer':
      return String(int(-2, 12));
    case 'text':
      return quote(pick(TEXTS));
    case 'boolean':
      return pick(['true', 'false']);
    case 'color':
      return quote(
        pick(['#FF3B30FF', '#34c759', '#08f', '#F5C40080', '#000', '#FFFFFF', '#1234567']),
      );
    case 'numbers':
      return pick(['[1, 2, 3]', '[]', '[0.1, -2.5]', 'range(5)']);
    case 'list':
      return pick(["['a', 1, null]", '[]', "[[1], {a: 'x'}]", "['ä', 'b']"]);
    case 'object':
      return pick(['{}', "{a: 1, b: 'x'}", '{n: 3, name: "Ann"}']);
    case 'null':
      return 'null';
  }
}

// ------------------------------------------------------------------ expressions from the repository

/** Every string in the tests of `@hmicraft/expr` that is an expression. */
function expressionsOfTests(): string[] {
  const dir = join(ROOT, 'packages', 'expr', 'src');
  const found = new Set<string>();
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.test.ts'))) {
    const source = ts.createSourceFile(
      name,
      readFileSync(join(dir, name), 'utf8'),
      ts.ScriptTarget.Latest,
    );
    const visit = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node) && /\W/.test(node.text)) found.add(node.text);
      node.forEachChild(visit);
    };
    visit(source);
  }
  return [...found];
}

interface Fixture {
  readonly env: Environment;
  readonly sources: ReadonlySet<string>;
}

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The expressions of a project, with its data, texts, node names, states and parameters. */
function readFixture(dir: string, label: string): Fixture {
  const sources = new Set<string>();
  const data: Record<string, Value> = {};
  const strings: Record<string, string> = {};
  const nodes: Record<string, Value> = {};
  const state: Record<string, Value> = {};
  const param: Record<string, Value> = {};
  let locale = 'en-US';

  const fieldValue = (field: unknown): Value => {
    if (!isRecord(field)) return null;
    if (isRecord(field['fields'])) {
      return Object.fromEntries(
        Object.entries(field['fields']).map(([k, f]) => [k, fieldValue(f)]),
      );
    }
    return (field['designValue'] ?? field['value'] ?? field['min'] ?? null) as Value;
  };
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(visit);
    if (!isRecord(v)) return;
    for (const key of ['$bind', 'when', 'if', 'itemKey']) {
      if (typeof v[key] === 'string') sources.add(v[key]);
    }
    if (typeof v['name'] === 'string' && isRecord(v['props'])) {
      const props = Object.entries(v['props']).filter(([, p]) => !isRecord(p));
      nodes[v['name']] = {
        x: 0,
        y: 0,
        layoutWidth: 120,
        layoutHeight: 48,
        pressed: false,
        visible: true,
        ...(Object.fromEntries(props) as Record<string, Value>),
      };
    }
    if (isRecord(v['params'])) {
      for (const [k, p] of Object.entries(v['params'])) {
        param[k] = isRecord(p) ? ((p['default'] ?? null) as Value) : (p as Value);
      }
    }
    if (typeof v['initial'] === 'string' && typeof v['name'] === 'string')
      state[v['name']] = v['initial'];
    Object.values(v).forEach(visit);
  };
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const json: unknown = JSON.parse(readFileSync(join(entry.parentPath, entry.name), 'utf8'));
    if (entry.name.endsWith('.data.json') && isRecord(json))
      data[String(json['name'])] = fieldValue(json);
    if (entry.name.endsWith('.strings.json') && isRecord(json)) {
      Object.assign(strings, json['strings']);
      locale = String(json['locale']);
    }
    visit(json);
  }
  const first = Object.values(nodes)[0] ?? null;
  return {
    sources,
    env: {
      ...BASE,
      label,
      locale,
      strings,
      stringsLocale: locale,
      offsets: [0, 0],
      roots: {
        data,
        param,
        nodes,
        state,
        self: first,
        parent: first,
        theme: 'day',
        locale,
        item: { id: 'a', title: 'Item', v: 1, n: 2 },
        index: 1,
        screen: { width: 1000, height: 600 },
        device: { id: 'dev_target', class: 'desktop' },
        time: { now: 1_700_000_000_000, ms: 1234 },
        event: { x: 12, y: 34, value: 5, previous: 4, key: 'a', theme: 'night' },
      },
    },
  };
}

function readFixtures(): Fixture[] {
  const dir = join(ROOT, 'conformance');
  const fixtures = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => readFixture(join(dir, e.name), `conformance ${e.name}`));
  fixtures.push(readFixture(join(ROOT, 'samples', 'drive-demo'), 'drive demo'));
  fixtures.push(
    readFixture(join(ROOT, 'packages', 'std-library', 'components'), 'standard components'),
  );
  return fixtures.filter((f) => f.sources.size > 0);
}

// ------------------------------------------------------------------ hand-written expressions

const HAND_WRITTEN: readonly string[] = [
  // Order in which mistakes are reported.
  "rgba('r', 'g', 'b', 'a')",
  "rgba('r', 0, 0)",
  "mapRange(1, 'a', 'b', 0, 1, 2)",
  'mapRange(1, 2, 2, 0, 1, 2)',
  "lerp('a', 1, 'b')",
  'lerp(1, [1], 0.5)',
  'lerp([1], 1, 0.5)',
  'lerp([1], [1, 2], 0.5)',
  "lerp(['a'], [1, 2], 0.5)",
  "pad([1, 2], 3.5, '')",
  "pad(1, 3, '')",
  "pad(1, -1, '')",
  "mix('x', 'y', 'z')",
  "substr(1, 'a', 'b')",
  "formatNumber('a', 'b', 'c')",
  'formatNumber(1 / 3, 2, 1)',
  "formatTime('a', 1)",
  'formatTime(1, 1)',
  'formatTime(8640000000000001, "YYYY")',
  'formatTime(-8640000000000000, "YYYY-MM-DD HH:mm:ss ddd")',
  'formatTime(8640000000000000, "dddd D MMMM YYYY h A")',
  'formatTime(-62167219200001, "YYYY")',
  'formatDuration(1000000 * 1000000 * 1000000 * 1000000, "h:mm:ss")',
  'formatDuration(-999)',
  'formatDuration(-1000)',
  // Computed keys and their dependencies.
  'data.rows[index].value + data.rows[index + 1].value',
  'data.rows[data.numbers[0]].title',
  'data.missing[index].x[1 / 0]',
  'data.rows[1 / 0].x',
  'data.rows[index][data.key].x',
  'data.rows[0.5]',
  'data.rows[-1]',
  "data.rows['0']",
  'data.object[0]',
  "data.object['a b'].x",
  'data.vehicle[true]',
  'data[[1]]',
  'data[null]',
  'data.rows[null ?? 1].title',
  'data.rows[-0].title',
  'data.rows[9007199254740992]',
  'data.rows[index].title.length',
  'data.rows[nobody].title',
  'nobody[index]',
  'nobody.a.b',
  'data.rows[random() * 3 - random() * 3]',
  'data.rows[floor(random() * 3)].id',
  "data.numbers[len(t('hello')) - 12]",
  'parent.a.b.c.d',
  'parent[index][index].x',
  'data.numbers[0][0]',
  "data['vehicle']['speed']",
  "data[data.key + '']",
  '[1, 2, 3][index]',
  "{a: 1}['a']",
  '{a: 1}[data.key]',
  'null[1 / 0]',
  'data.rows[index].missing[1 / 0]',
  'PI.x',
  'PI[0]',
  // Laziness and truthiness.
  'true || 1 / 0',
  'false && 1 / 0',
  'null ?? 1 / 0',
  '1 ?? 1 / 0',
  'false ? 1 / 0 : 2',
  'coalesce(null, 1, 1 / 0)',
  'coalesce(null, null)',
  'coalesce(1 / 0)',
  "'' || 0 || null || []",
  '{} && [] && "a"',
  '!NaN',
  '!(0 * (1 / 3 - 1 / 3))',
  // Numbers.
  '0.1 + 0.2',
  '-0',
  '1 / -0.0000001',
  '5 % 3',
  '-5 % 3',
  '5 % -3',
  '5.5 % 2.1',
  '-4 % 2',
  'str(-4 % 2)',
  '1 / 0',
  '1 % 0',
  '100000000000000000000',
  '1000000000000000000000',
  '123456789012345678901234567890',
  '0.000001',
  '0.0000001',
  '-0.00000015',
  'str(0.1 + 0.7)',
  'str(4.35 * 100)',
  'str(1.1 * 1.1)',
  'round(1.005, 2)',
  'round(-1.005, 2)',
  'round(2.5)',
  'round(-2.5)',
  'round(0.49999999999999994)',
  'round(4503599627370497.5)',
  'round(1e3)',
  'round(1234.5678, -2)',
  'round(99.99, 1)',
  'round(5, -1)',
  'round(4, -1)',
  'round(0.000001234, 8)',
  'fixed(1.005, 2)',
  'fixed(-0.001, 2)',
  'fixed(999.999, 2)',
  'fixed(0.5, 0)',
  'fixed(123456789012345678901234567890, 3)',
  'fixed(0.000000000000000000015, 20)',
  'fixed(1, 20)',
  'formatNumber(999)',
  'formatNumber(1000)',
  'formatNumber(-1234567.891, 2)',
  'formatNumber(12345.6, 1, false)',
  'formatNumber(123456789012345678901234567890)',
  'formatNumber(0.999, 2)',
  // Text.
  "len('😀')",
  "substr('a😀b', 1, 1)",
  "substr('a😀b', 1, 1) + substr('a😀b', 2, 1)",
  "substr('a😀b', 1, 1) + 'x'",
  "str([substr('😀', 0, 1)])",
  'str([\'a\', {b: "\\u0001\\n"}])',
  "upper('ß ŉ ﬁ ǰ ΐ')",
  "lower('İ ΑΣ ΑΣΑ Σ ẞ')",
  "lower(upper('ǆ ᾳ ﬃ'))",
  "pad('😀', 5, 'ab')",
  "pad('x', 4, '😀')",
  "'ä' < 'z'",
  "'Z' < 'a'",
  "'a' < 'ab'",
  "'' < 'a'",
  "'😀' > '\uffff'",
  "contains('abc', '')",
  "contains('', '')",
  "contains('añb', 'ñ')",
  'contains([1, 2], 2)',
  'contains([null], null)',
  'contains([0], -0)',
  'contains([1], [1])',
  "join([], ',')",
  "join([1, null, true, [2], {a: 1}], '-')",
  "join(['a', 'ä'], ' – ')",
  "format('{0} {1} {2}', 1, null, [1])",
  "'a' + null + 1 + true + [1, 'b'] + {c: null}",
  "1 + 2 + 'a'",
  "'a' + 1 + 2",
  'null + 1',
  '[1] + 1',
  "[1] + ''",
  "'5' * 2",
  "'a' == 'a'",
  "'a' == 1",
  'null == null',
  'null == false',
  '[1] == [1]',
  "1 == '1'",
  '{} != null',
  "'x' < 1",
  'null < 1',
  'true < false',
  '-true',
  "-'1'",
  // Objects.
  'str({b: 1, a: 2})',
  '{constructor: 1}.constructor',
  '{}.constructor',
  '{__proto__: 1}.__proto__',
  "has({}, 'toString')",
  "get({a: null}, 'a', 5)",
  "get([1, 2], 5, 'd')",
  "get(null, 'x', 1)",
  "get(5, 'x')",
  'has(null, 1)',
  'has([1], 0.5)',
  "has([1], 'a')",
  'str(data.object)',
  'typeOf(data.object)',
  'typeOf(nobody)',
  'sum(range(100))',
  'avg([])',
  'avg([1, 2])',
  "sum([1, 'a'])",
  'sum([])',
  'slice(range(10), -3)',
  'slice(range(10), 2, -2)',
  'slice(range(10), 5, 2)',
  'slice(range(3), 0.5)',
  'at(range(3), -1)',
  'at(range(3), 3)',
  'at(range(3), 1.5)',
  'range(10001)',
  'range(-1)',
  'range(2.5)',
  'range(0)',
  'last([])',
  'first([])',
  'indexOf([1, 2, 3], 3)',
  "indexOf(['a'], 'b')",
  'indexOf([[1]], [1])',
  'len(range(10000))',
  "len(pad('x', 10000))",
  'count("abc")',
  'first({})',
  // Colors.
  "mix('#FF0000', '#0000FF', 0.5)",
  "mix('#F00', '#00F', -1)",
  "mix('#F00', '#00F', 2)",
  "mix('#F00', '#00F8', 0.25)",
  "lighten('#336699', 0.1)",
  "darken('#336699', 0.1)",
  "lighten('#336699', 0)",
  "lighten('#000', 2)",
  "darken('#FFF', 2)",
  "withAlpha('#123', 0.5)",
  "withAlpha('#123', 5)",
  'rgba(255, 127.5, 0.4, 0.5)',
  'rgba(-5, 300, 12)',
  "mix('#GGG', '#000', 0)",
  // Texts of the project.
  "t('hello', {name: 'Ann'})",
  "t('hello')",
  "t('none')",
  "t('tracks', {n: 0})",
  "t('tracks', {n: 1})",
  "t('tracks', {n: 2})",
  "t('tracks', {n: 5})",
  "t('tracks', {n: 1.5})",
  "t('tracks', {n: '3'})",
  "t('tracks', {n: 'x'})",
  "t('tracks', {})",
  "t('away', {n: 3, name: 'Bo'})",
  "t('broken', {n: 1, name: 'x'})",
  "t('größe', {n: 1.5, name: 'Z'})",
  't(5)',
  "t('hello', [1])",
  'random()',
  '[random(), random(), random()]',
  'random() < 2 ? random() : 0',
  '[sin(0), sin(30), sin(45), sin(90), sin(180), sin(-30), cos(60), cos(45), cos(90), tan(45), tan(90), tan(-90)]',
  'sin(12.5)',
  'cos(77)',
  'tan(60)',
  'atan2(1, 1)',
  'atan2(0, -1)',
  'atan2(-0, -1)',
  'exp(1)',
  'log(0)',
  'log(-1)',
  'sqrt(-1)',
  'pow(2, 10)',
  'pow(2, 0.5)',
  'pow(0, -1)',
  'pow(-8, 1 / 3)',
  'pow(1.1, 2.4)',
  'exp(1000)',
  'exp(-1000)',
  'clamp(5, 3, 1)',
  'clamp(2, 1, 3)',
  'min(1, 0 / 5 * -1)',
  'max(-0, 0)',
  'smoothstep(0, 1, 0.3)',
  'smoothstep(1, 1, 1)',
];

// ------------------------------------------------------------------ cases

const GROUPS = ['hand-written', 'tests of @hmicraft/expr', 'projects', 'random'] as const;

interface Case {
  readonly source: string;
  readonly group: number;
  readonly env: number;
  readonly count: number;
}

/** Larger results only make the file large. */
const MAX_RESULT = 20_000;

function outcome(source: string, env: EvalEnv): EvalResult {
  const compiled = compile(source);
  if (!compiled.ok) throw new Error(`${source}: ${compiled.error.message}`);
  return evaluate(compiled.expr, env);
}

function writeOutcome(w: Writer, r: EvalResult): void {
  w.u8(r.ok ? 1 : 0);
  if (r.ok) w.value(r.value);
  else {
    w.text(r.error.code);
    w.u32(r.error.start);
    w.u32(r.error.end);
  }
}

/** Functions and operators of an expression, for the summary. */
function featuresOf(node: ExprNode, into: Set<string>): void {
  switch (node.type) {
    case 'Call':
      into.add(`${node.callee}()`);
      node.args.forEach((a) => featuresOf(a, into));
      break;
    case 'Unary':
      into.add(node.operator === '-' ? 'negation' : node.operator);
      featuresOf(node.operand, into);
      break;
    case 'Binary':
      into.add(node.operator);
      featuresOf(node.left, into);
      featuresOf(node.right, into);
      break;
    case 'Conditional':
      into.add('?:');
      [node.test, node.consequent, node.alternate].forEach((n) => featuresOf(n, into));
      break;
    case 'Member':
      into.add('.name');
      featuresOf(node.object, into);
      break;
    case 'Index':
      into.add('[index]');
      featuresOf(node.object, into);
      featuresOf(node.index, into);
      break;
    case 'List':
      into.add('[list]');
      node.items.forEach((n) => featuresOf(n, into));
      break;
    case 'Object':
      into.add('{object}');
      node.entries.forEach((e) => featuresOf(e.value, into));
      break;
    default:
  }
}

const environments: Environment[] = [
  {
    ...BASE,
    label: 'tests',
    locale: 'en-US',
    stringsLocale: 'en-US',
    roots: { data: SAMPLE_DATA, locale: 'en-US' },
  },
  ...RANDOM_ENVIRONMENTS,
];
const FIRST_RANDOM = 1;

const cases: Case[] = [];
const rejected = new Map<string, number>();
function addCase(source: string, group: number, env: number): void {
  const compiled = compile(source);
  if (compiled.ok) {
    cases.push({ source, group, env, count: cases.length % 5 });
    return;
  }
  // The deploy tool must refuse what the editor refuses, for the same reason.
  const added = new ExprCodeBuilder().add(source);
  if (added.ok || JSON.stringify(added.error) !== JSON.stringify(compiled.error)) {
    throw new Error(`The compilers disagree about ${source}`);
  }
  rejected.set(compiled.error.code, (rejected.get(compiled.error.code) ?? 0) + 1);
}

for (const source of HAND_WRITTEN) {
  for (let i = 0; i < 6; i++) addCase(source, 0, i);
}
for (const source of expressionsOfTests()) {
  for (let i = 0; i < 3; i++) addCase(source, 1, i);
}
for (const fixture of readFixtures()) {
  environments.push(fixture.env);
  for (const source of fixture.sources) addCase(source, 2, environments.length - 1);
}
const randomEnv = (): number => FIRST_RANDOM + int(0, RANDOM_ENVIRONMENTS.length - 1);
for (const f of FUNCTION_SIGNATURES) {
  for (let i = 0; i < FOCUSED_COUNT; i++) addCase(call(f, int(1, 3)), 3, randomEnv());
}
for (let i = 0; i < randomCount; i++) {
  const source = gen(pick(KINDS), int(2, 5));
  if (source.length <= 4096) addCase(source, 3, randomEnv());
}

const features: string[] = [];
const w = new Writer();
const w2 = new Writer();
const shared = new ExprCodeBuilder();
let written = 0;
const sources = new Set<string>();
let failed = 0;
let mathDiffers = 0;
for (const c of cases) {
  const env = environments[c.env] as Environment;
  const deps: string[] = [];
  const result = outcome(c.source, evalEnv(env, c.count, deps));
  const portable = withPortableMath(() => outcome(c.source, evalEnv(env, c.count, [])));
  const size = new Writer();
  writeOutcome(size, result);
  if (size.take().length > MAX_RESULT) continue;
  const same = new Writer();
  writeOutcome(same, portable);
  const differs = !size.take().equals(same.take());

  const parsed = parse(c.source);
  if (!parsed.ok) throw new Error('compiled but not parsed');
  const used = new Set<string>();
  featuresOf(parsed.ast, used);
  const alone = new ExprCodeBuilder({ fold: false });
  if (!alone.add(c.source).ok || !shared.add(c.source).ok)
    throw new Error(`No code for ${c.source}`);

  w2.text(c.source);
  w2.u8(c.group);
  w2.u32(c.env);
  w2.u32(c.count);
  w2.list([...used], (name) => {
    if (!features.includes(name)) features.push(name);
    w2.u32(features.indexOf(name));
  });
  w2.bytes(alone.build());
  writeOutcome(w2, result);
  w2.u8(differs ? 1 : 0);
  if (differs) writeOutcome(w2, portable);
  w2.list(deps, (path) => w2.text(path));
  written++;
  sources.add(c.source);
  if (!result.ok) failed++;
  if (differs) mathDiffers++;
}

w.text('HmiCraft expression cases');
w.u32(FORMAT);
w.list(EXPR_FUNCTIONS, (name) => {
  const f = SIGNATURES.get(name) as FunctionSignature;
  w.text(name);
  w.u32(f.minArgs);
  w.u32(Math.min(f.maxArgs, 0xffff));
});
w.list(environments, (env) => {
  w.text(env.label);
  w.value(env.roots);
  w.text(env.locale);
  w.value(env.strings);
  w.text(env.stringsLocale);
  w.text(env.seed);
  w.text(env.owner);
  w.text(env.site);
  w.f64(env.offsets[0]);
  w.f64(env.offsets[1]);
});
w.list(GROUPS, (name) => w.text(name));
w.list(features, (name) => w.text(name));
w.bytes(shared.build());
w.u32(written);
const caseBytes = w2.take();

// ------------------------------------------------------------------ functions on their own

const rest = new Writer();

/** Numbers of every size, and the ones that are hard to write or round. */
function anyNumber(): number {
  switch (int(0, 7)) {
    case 0:
      return pick([
        0,
        -0,
        NaN,
        Infinity,
        -Infinity,
        5e-324,
        2.2250738585072014e-308,
        1.7976931348623157e308,
        1,
        -1,
      ]);
    case 1:
      return int(-1000, 1000);
    case 2:
      return int(-100_000, 100_000) / 10 ** int(1, 5);
    case 3:
      return (rnd() - 0.5) * 10 ** int(-10, 25);
    case 4:
      return 2 ** int(-1074, 1023);
    case 5:
      return Number(`${int(1, 99_999)}e${int(-320, 300)}`);
    default: {
      const bits = new DataView(new ArrayBuffer(8));
      bits.setUint32(0, Math.floor(rnd() * 2 ** 32));
      bits.setUint32(4, Math.floor(rnd() * 2 ** 32));
      return bits.getFloat64(0);
    }
  }
}
const numbers = Array.from({ length: 100_000 }, anyNumber);

// Numbers as text.
rest.list(numbers, (x) => {
  rest.f64(x);
  rest.text(valueToString(x));
});
// Rounding.
rest.list(numbers, (x) => {
  const places = int(-20, 20);
  rest.f64(x);
  rest.f64(places);
  rest.f64(roundNumber(x, places));
  const finite = Number.isFinite(x) ? x : 1;
  const parts = fixedParts(finite, Math.abs(places));
  rest.f64(finite);
  rest.text(`${parts.negative ? '-' : ''}${parts.int}.${parts.frac}`);
});

// Functions whose last digit depends on the math library.
const MATH: readonly [string, (x: number, y: number) => number, () => [number, number]][] = [
  ['sin', (x) => ENGINE_MATH.sin(x), () => [(rnd() - 0.5) * 10 ** int(-3, 22), 0]],
  ['cos', (x) => ENGINE_MATH.cos(x), () => [(rnd() - 0.5) * 10 ** int(-3, 22), 0]],
  ['sin 0 to 90 degrees', (x) => ENGINE_MATH.sin(x), () => [rnd() * 90 * (Math.PI / 180), 0]],
  ['cos 0 to 90 degrees', (x) => ENGINE_MATH.cos(x), () => [rnd() * 90 * (Math.PI / 180), 0]],
  [
    'tan 0 to 90 degrees',
    (x) => ENGINE_MATH.sin(x) / ENGINE_MATH.cos(x),
    () => [rnd() * 90 * (Math.PI / 180), 0],
  ],
  ['atan', (x) => Math.atan(x), () => [(rnd() - 0.5) * 10 ** int(-3, 5), 0]],
  [
    'atan2',
    (y, x) => Math.atan2(y, x),
    () => [(rnd() - 0.5) * 10 ** int(-2, 3), (rnd() - 0.5) * 10 ** int(-2, 3)],
  ],
  ['exp', (x) => Math.exp(x), () => [(rnd() - 0.5) * 10 ** int(-3, 3), 0]],
  ['log', (x) => Math.log(x), () => [rnd() * 10 ** int(-300, 300), 0]],
  [
    'pow',
    (x, y) => Math.pow(x, y),
    () => [rnd() * 10 ** int(-3, 3), (rnd() - 0.5) * 10 ** int(-1, 2)],
  ],
  ['cbrt', (x) => Math.cbrt(x), () => [(rnd() - 0.5) * 10 ** int(-300, 300), 0]],
];
rest.list(MATH, ([name, f, args]) => {
  rest.text(name);
  const inputs: [number, number][] = [];
  // Every pair of special numbers, then ordinary ones.
  const special = [
    0,
    -0,
    1,
    -1,
    0.5,
    2,
    -2,
    3,
    NaN,
    Infinity,
    -Infinity,
    5e-324,
    1e-300,
    1e300,
    -1e300,
    709.8,
    -745.2,
  ];
  for (const x of special) for (const y of special) inputs.push([x, y]);
  for (let i = 0; i < 20_000; i++) inputs.push([anyNumber(), anyNumber()]);
  for (let i = 0; i < 200_000; i++) inputs.push(args());
  const usable = name.includes('degrees')
    ? inputs.filter(([x]) => x >= 0 && x < Math.PI / 2)
    : inputs;
  rest.list(usable, ([x, y]) => {
    rest.f64(x);
    rest.f64(y);
    rest.f64(f(x, y));
  });
});

// Upper and lower case: all characters that have one, and texts with sigmas.
const caseTexts: string[] = [];
for (let block = 0; block < 0x20000; block += 0x400) {
  // Separated by commas, so that no sigma is at the end of a word by accident.
  caseTexts.push(
    Array.from({ length: 0x400 }, (_, i) => String.fromCodePoint(block + i)).join('1,'),
  );
}
const CASE_PARTS = [
  'Σ',
  'Σ',
  'σ',
  'a',
  'B',
  '.',
  "'",
  ' ',
  '\u0345',
  '\u0301',
  'ʰ',
  '\u{1d400}',
  '1',
  'Α',
  'İ',
  '\ud83d',
  '\u{e0001}',
  'ß',
];
for (let i = 0; i < 20_000; i++) {
  caseTexts.push(Array.from({ length: int(1, 8) }, () => pick(CASE_PARTS)).join(''));
}
rest.list(caseTexts, (s) => {
  rest.text(s);
  rest.text(s.toUpperCase());
  rest.text(s.toLowerCase());
});

// Hashes and draws.
const anyText = (): string => Array.from({ length: int(0, 5) }, () => pick(TEXTS)).join('');
rest.list(Array.from({ length: 5000 }, anyText), (s) => {
  const seed = Math.floor(rnd() * 2 ** 32);
  const [owner, site, index, count] = [anyText(), anyText(), int(0, 9), int(0, 1_000_000)];
  rest.text(s);
  rest.u32(fnv1a32(s));
  rest.u32(seed);
  rest.f64(mulberry32(seed));
  rest.text(owner);
  rest.text(site);
  rest.u32(index);
  rest.u32(count);
  rest.f64(randomDraw(s, owner, site, index, count));
});

// Locales.
const tags = [
  ...FORMAT_LOCALES.map((l) => l.tag),
  ...FORMAT_LOCALES.map((l) => l.tag.toUpperCase()),
];
tags.push(
  '',
  'de',
  'de_DE',
  'DE_at',
  'en-AU',
  'zh-Hant-TW',
  'zh_CN',
  'en_gb',
  'en_GB_x',
  'x',
  'EN',
  '\u212ao-KR',
  'İt',
  'pt',
  '-',
  'ä',
);
rest.list(tags, (tag) => {
  rest.text(tag);
  rest.text(resolveLocale(tag).tag);
});

// Plural rules.
const PLURAL_NUMBERS = [
  ...Array.from({ length: 130 }, (_, i) => i),
  200,
  211,
  1000,
  1001,
  2000,
  20_000,
  40_000,
  60_000,
  100_000,
  120_000,
  1_000_000,
  1_100_000,
  2_000_000,
  1e15,
  1e21,
  1e300,
  0.1,
  0.5,
  1.1,
  1.5,
  2.1,
  0.01,
  1.11,
  1.12,
  1.21,
  10.01,
  100.31,
  0.001,
  1e-7,
  1.0000001,
  -1,
  -2,
  -1.5,
  -0,
  NaN,
  Infinity,
];
const languages = [
  ...PLURAL_LANGUAGES,
  'pt-PT',
  'PT_pt',
  'pt-BR',
  'xx',
  '',
  'DE-at',
  'zh',
  'sr_Latn_RS',
];
const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];
rest.list(languages, (tag) => {
  rest.text(tag);
  rest.list(PLURAL_NUMBERS, (x) => {
    rest.f64(x);
    rest.u8(CATEGORIES.indexOf(pluralCategory(tag, x)));
  });
});

// Messages: the ones above and others made from pieces, most of them broken somewhere.
const MESSAGE_PARTS = [
  '{n}',
  '{name}',
  '{',
  '}',
  '#',
  ',',
  ' ',
  'text',
  '{n, plural,',
  '{ n ,\u00a0plural , ',
  'one {',
  'other {',
  '=1 {',
  '=0{',
  'few {',
  '}',
  '}}',
  '}',
  'offset:1 ',
  'offset: -2.5e0',
  '=1.50 {',
  '=-1 {',
  'äöü',
  '😀',
  '{n, plural, one {#} other {# {name}}}',
  '{missing}',
  '{x, plural, other {#}}',
];
const messages = Object.values(STRINGS);
for (let i = 0; i < 20_000; i++)
  messages.push(Array.from({ length: int(1, 9) }, () => pick(MESSAGE_PARTS)).join(''));
for (let i = 0; i < 5000; i++) {
  const cases = ['zero', 'one', 'two', 'few', 'many', '=0', '=1', '=2.5', '=-1', '= 1'].filter(() =>
    chance(0.3),
  );
  if (chance(0.95)) cases.splice(int(0, cases.length), 0, 'other');
  const body = (): string =>
    Array.from({ length: int(0, 3) }, () =>
      pick(['#', '{n}', '{name}', '{x}', 'a', '{b', 'c}', ' ']),
    ).join('');
  messages.push(
    `${pick(TEXTS)}{n, plural,${chance(0.3) ? ' offset:1' : ''} ${cases.map((c) => `${c} {${body()}}`).join(' ')}}`,
  );
}
const ARG_VALUES: readonly Value[] = [
  0,
  1,
  2,
  3,
  5,
  11,
  21,
  1.5,
  2.5,
  -1,
  1e21,
  NaN,
  Infinity,
  '1',
  ' 2 ',
  '2.5',
  '1e0',
  '1.',
  '.5',
  '-',
  'x',
  '',
  null,
  true,
  [1],
  { a: 1 },
];
rest.list(messages, (message) => {
  const args: Record<string, Value> = { name: pick(TEXTS) };
  if (chance(0.95)) args['n'] = pick(ARG_VALUES);
  const locale = pick(languages);
  rest.text(message);
  rest.text(locale);
  rest.value(args);
  rest.text(
    formatMessage(
      message,
      locale,
      (name) => (Object.hasOwn(args, name) ? { value: args[name] } : undefined),
      (v) => valueToString(v as Value),
    ),
  );
});

// Assigning results to properties.
const PROP_TYPES: readonly PropertyType[] = [
  'number',
  'integer',
  'boolean',
  'string',
  'text',
  'color',
  'paint',
  'vec2',
  'vec3',
  'corners',
  'insets',
  'size',
  'enum',
  'assetRef',
  'docRef',
  'list',
  'object',
];
const DOC_KINDS = [undefined, 'screen', 'component', 'scene3d'] as const;
const stop = (at: Value, color: Value): Value => ({ at, color });
const COERCE_VALUES: readonly Value[] = [
  null,
  true,
  false,
  0,
  -0,
  1.5,
  2.5,
  -2.5,
  NaN,
  Infinity,
  '',
  'hug',
  'fill',
  'a',
  'b',
  'ä',
  '#f00',
  '#FF3b30',
  '#ff3b3080',
  '#ff3b308',
  'red',
  'ast_abc',
  'ast_',
  `ast_${'a'.repeat(32)}`,
  `ast_${'a'.repeat(33)}`,
  'ast_a-b',
  'scr_1',
  'cmp_1',
  's3d_1',
  'scr_',
  'ascr_1',
  'scr_1\n',
  'scr_ä',
  [],
  [1, 2],
  [1, 2, 3],
  [1, 2, 3, 4],
  [1, '2'],
  [1, NaN],
  [1, -0],
  [[1, 2]],
  {},
  { a: 1 },
  { type: 'linear', angle: 90, stops: [stop(0, '#f00'), stop(1, '#00F')] },
  { stops: [stop(0, '#f00'), stop(1, '#00F')], type: 'linear' },
  { type: 'linear', angle: 'x', stops: [stop(0, '#f00'), stop(1, '#00F')] },
  { type: 'linear', angle: null, stops: [stop(0, '#f00'), stop(1, '#00F')] },
  { type: 'linear', center: [0, 0], stops: [stop(0, '#f00'), stop(1, '#00F')] },
  {
    type: 'radial',
    center: [0.5, 0.5],
    radius: 1,
    stops: [stop(0, '#f00'), stop(0.5, '#0f0'), stop(1, '#00F')],
  },
  { type: 'radial', center: [0.5], radius: 1, stops: [stop(0, '#f00'), stop(1, '#00F')] },
  { type: 'radial', radius: -1, stops: [stop(0, '#f00'), stop(1, '#00F')] },
  { type: 'conic', startAngle: 45, center: [0, 1], stops: [stop(0, '#f00'), stop(1, '#00F')] },
  { type: 'conic', startAngle: NaN, stops: [stop(0, '#f00'), stop(1, '#00F')] },
  { type: 'linear', stops: [stop(0, '#f00')] },
  { type: 'linear', stops: [stop(0, '#f00'), stop(2, '#00F')] },
  { type: 'linear', stops: [stop(0, '#f00'), stop(1, 'red')] },
  { type: 'linear', stops: [stop(0, '#f00'), stop(null, '#00F')] },
  { type: 'linear', stops: [{ color: '#f00', at: 0 }, stop(1, '#00F')] },
  { type: 'linear', stops: [{ at: 0 }, stop(1, '#00F')] },
  { type: 'linear', stops: [{ at: 0, color: '#f00', x: 1 }, stop(1, '#00F')] },
  { type: 'linear', stops: 5 },
  { type: 'linear' },
  { type: 5 },
];
const coerceCases: { value: Value; spec: PropTypeSpec }[] = [];
for (const value of COERCE_VALUES) {
  for (const type of PROP_TYPES) {
    for (const nullable of [false, true]) {
      if (type === 'docRef') {
        for (const docKind of DOC_KINDS)
          coerceCases.push({ value, spec: { type, nullable, ...(docKind ? { docKind } : {}) } });
      } else if (type === 'enum') {
        coerceCases.push(
          { value, spec: { type, nullable } },
          { value, spec: { type, nullable, values: ['a', 'ä', 'hug'] } },
        );
      } else coerceCases.push({ value, spec: { type, nullable } });
    }
  }
}
rest.list(coerceCases, ({ value, spec }) => {
  rest.value(value);
  rest.u8(PROP_TYPES.indexOf(spec.type));
  rest.u8(spec.nullable === true ? 1 : 0);
  rest.u8(DOC_KINDS.indexOf(spec.docKind));
  rest.value(spec.values ?? null);
  const r = coerce(value, spec);
  rest.u8(r.ok ? 1 : 0);
  if (r.ok) rest.value(r.value);
});

// ------------------------------------------------------------------ speed

/** The typical bindings of `packages/expr/src/perf.test.ts`, and some that make text or colors. */
const BENCH = [
  'mapRange(data.vehicle.speed, 0, 240, -135, 135, true)',
  'data.vehicle.speed > 120 && data.vehicle.gear != "R"',
  'index == data.media.currentIndex',
  'clamp(round(data.ev.soc), 0, 100) / 100',
  'mapRange(nodes.track.value, 0, 100, 0, nodes.track.layoutWidth - self.layoutWidth)',
  'self.pressed ? 0.6 : 1',
  'data.ev.soc < 20 ? "#FF3B30FF" : "#34C759FF"',
  'data.media.current.title ?? "-"',
  'data.media.tracks[index].title',
  'sin(data.vehicle.speed) * 40',
  'fixed(data.vehicle.speed, 0)',
  "format('{0} km', formatNumber(data.vehicle.rangeKm))",
  "formatTime(time.now, 'HH:mm')",
  "mix('#F5C400FF', '#34C759FF', data.ev.soc / 100)",
  "t('tracks', {n: count(data.media.tracks)})",
];
const benchEnv: Environment = {
  ...BASE,
  label: 'bench',
  locale: 'en-US',
  stringsLocale: 'en-US',
  roots: {
    data: {
      vehicle: { speed: 88, gear: 'D', rangeKm: 12_345.6 },
      ev: { soc: 42 },
      media: {
        currentIndex: 1,
        current: null,
        tracks: [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }],
      },
    },
    index: 1,
    nodes: { track: { value: 25, layoutWidth: 400 } },
    self: { layoutWidth: 40, pressed: false },
    time: { now: 1_700_000_000_000, ms: 0 },
  },
};

/** Nanoseconds for one evaluation: the best of several rounds. */
function measure(source: string): number {
  const compiled = compile(source);
  if (!compiled.ok) throw new Error(source);
  let reads = 0;
  const env: EvalEnv = {
    root: (name) => benchEnv.roots[name],
    onDependency: () => {
      reads++;
    },
    translate: (key, args) => translate(benchEnv, key, args),
    locale: benchEnv.locale,
    random: () => 0.5,
    utcOffsetMinutes: () => 60,
  };
  const rounds = 20_000;
  let best = Infinity;
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    for (let k = 0; k < rounds; k++) evaluate(compiled.expr, env);
    best = Math.min(best, performance.now() - start);
  }
  if (reads === 0) throw new Error('nothing was read');
  return (best * 1e6) / rounds;
}

rest.value(benchEnv.roots);
rest.value(benchEnv.strings);
rest.list(BENCH, (source) => {
  rest.text(source);
  rest.f64(measure(source));
  const b = new ExprCodeBuilder();
  b.add(source);
  rest.bytes(b.build());
});

mkdirSync(dirname(OUT), { recursive: true });
const file = Buffer.concat([w.take(), caseBytes, rest.take()]);
writeFileSync(OUT, file);
const unused = FUNCTION_SIGNATURES.filter((f) => !features.includes(`${f.name}()`));
if (unused.length > 0) throw new Error(`No case calls ${unused.map((f) => f.name).join(', ')}`);
console.log(
  `${written} cases (${failed} of them end with an error) with ${sources.size} different ` +
    `expressions in ${environments.length} environments, ` +
    `${(file.length / 1e6).toFixed(1)} MB: ${OUT}`,
);
console.log(
  `V8's sine, cosine and power differ from the portable ones in ${portableCalls.different} of ` +
    `${portableCalls.all} calls, which changes the result of ${mathDiffers} cases.`,
);
console.log(
  `Not compiled, for the same reason by both: ${JSON.stringify(Object.fromEntries(rejected))}`,
);
