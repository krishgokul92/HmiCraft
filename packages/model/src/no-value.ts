/**
 * What a design shows while no value comes in (05 § 5.2, § 5.9). In a car a signal or a recording
 * has no value until something sets it, and a field whose CAN message stopped has none either. A
 * binding that needs such a value shows its `fallback`, else the prop's default, and both can look
 * real: a lamp at full opacity, a whole circle, the number that was drawn. This module finds those
 * bindings and works out what says nothing wrong: `--` in a text, the start of the scale for a
 * needle or a bar, "off" for a lamp.
 */
import {
  coerce,
  compile,
  evaluate,
  formatMessage,
  isTruthy,
  parse,
  valueToString,
  type CompiledExpr,
  type EvalEnv,
  type ExprNode,
  type PropTypeSpec,
  type Value,
} from '@hmicraft/expr';
import type { ResolvedPropDef } from '@hmicraft/schema';
import { setDocField } from './commands';
import { READS_VALUES, buildContext, type ProjectContext } from './context';
import type { ProblemDraft } from './expressions';
import { deepEqual, isJsonObject, toPointer, type JsonPath } from './json';
import { propDef, typeInfo } from './props-info';
import { buildIndex, type DataFieldSummary, type ParamSummary } from './references';
import { roundNumber } from './serialize';
import { findNode, walkNodes } from './tree';
import type { Command, Doc, DocId, JsonObject, JsonValue, Problem, ProjectSnapshot } from './types';

/** Bindings that show something that looks real while they have no value. */
export const NO_VALUE_CODE = 'semantic.noFallback';

/**
 * What the values are that only come in from outside: as on the canvas, none at all, or a mix to
 * find a fallback with. `zero`: numbers are 0. `least`: the least they can be. `dashes`: texts as
 * dashes. `moved`: as `dashes`, with other numbers.
 */
type Mode = 'design' | 'none' | 'zero' | 'least' | 'dashes' | 'moved';
const MODES: readonly Mode[] = ['design', 'none', 'zero', 'least', 'dashes', 'moved'];

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** A value from outside in a mode, by the value the canvas shows. */
function incoming(mode: Mode, design: Value, min = 0): Value {
  if (mode === 'design') return design;
  if (mode === 'none') return null;
  if (typeof design === 'string' && (mode === 'dashes' || mode === 'moved'))
    return design.length === 1 ? '-' : '--';
  if (typeof design !== 'number' || mode === 'dashes') return design;
  if (mode === 'zero') return 0;
  if (mode === 'least') return min;
  // Whole numbers stay whole: they may pick from a list.
  return Number.isInteger(design)
    ? design + Math.ceil(Math.abs(design) * 0.37) + 1
    : design * 1.37 + 1;
}

/** The value the canvas shows for a field (05 § 5.16), roughly. */
function designOf(def: JsonObject): Value {
  if (def['designValue'] !== undefined) return def['designValue'];
  if (def['kind'] === 'value') return def['value'] ?? null;
  if (def['kind'] === 'signal') return ((num(def['min']) ?? 0) + (num(def['max']) ?? 1)) / 2;
  return def['type'] === undefined || def['type'] === 'number' ? 0 : '';
}

/** Some value for a param nobody gave one. */
function sampleOf({ type, values }: ParamSummary): Value {
  switch (type) {
    case 'number':
    case 'integer':
    case 'size':
      return 1;
    case 'boolean':
      return true;
    case 'color':
    case 'paint':
      return '#FFFFFFFF';
    case 'enum':
      return values?.[0] ?? '';
    case 'vec2':
      return [1, 1];
    case 'vec3':
      return [1, 1, 1];
    default:
      return type === 'text' || type === 'string' ? 'text' : null;
  }
}

/** A value of the document itself, not one that is worked out (02 § 2.3). */
function isPlain(v: unknown): v is JsonValue {
  return !isJsonObject(v) || !('$bind' in v || '$token' in v || '$t' in v);
}

interface Where {
  docId: DocId;
  /** The document, when it is at hand. */
  data?: JsonObject;
  node?: JsonObject;
  parent?: JsonObject | undefined;
}

/** The values of a project in each mode, and the params that can be left without one. */
class ProjectValues {
  private readonly data = {} as Record<Mode, Value>;
  private readonly compiled = new Map<string, CompiledExpr | null>();
  /** `nodes` of a document. */
  private readonly nodes = new WeakMap<JsonObject, Value>();
  /** `<document>/<param>` that some place binds to something that can have no value. */
  private readonly open = new Set<string>();
  /** Some field gets its value from outside only. */
  readonly any: boolean;

  constructor(private readonly ctx: ProjectContext) {
    let any = false;
    const fields = (
      defs: unknown,
      known: ReadonlyMap<string, DataFieldSummary> | undefined,
      mode: Mode,
    ): Value => {
      const out: Record<string, Value> = {};
      for (const [name, def] of Object.entries(isJsonObject(defs) ? defs : {})) {
        if (!isJsonObject(def)) continue;
        const field = known?.get(name);
        if (def['kind'] === 'object') {
          out[name] = fields(def['fields'], field?.fields, mode);
          continue;
        }
        const outside = def['kind'] !== 'value' || field?.canLimit !== undefined;
        any ||= outside;
        const design = designOf(def);
        out[name] = outside ? incoming(mode, design, num(def['min'])) : design;
      }
      return out;
    };
    for (const mode of MODES) {
      const sources: Record<string, Value> = {};
      for (const doc of ctx.dataDocs) {
        const name = str(doc.data['name']);
        if (name !== undefined && !Object.hasOwn(sources, name))
          sources[name] = fields(doc.data['fields'], ctx.index.dataSources.get(name), mode);
      }
      this.data[mode] = sources;
    }
    this.any = any;
    for (let more = any; more;) {
      more = false;
      for (const [docId, facts] of ctx.facts)
        for (const g of facts.given) {
          const key = `${g.host}/${g.param}`;
          if (this.open.has(key) || this.run(g.source, { docId }, 'design') === undefined) continue;
          const left = this.run(g.source, { docId }, 'none');
          if ((left === undefined ? (g.fallback ?? null) : left) !== null) continue;
          this.open.add(key);
          more = true;
        }
    }
  }

  /** The result of an expression at a place, or undefined when it is in error. */
  run(source: string, at: Where, mode: Mode): Value | undefined {
    let expr = this.compiled.get(source);
    if (expr === undefined) {
      const c = compile(source);
      expr = c.ok ? c.expr : null;
      this.compiled.set(source, expr);
    }
    const r = expr === null ? undefined : evaluate(expr, this.env(at, mode));
    return r?.ok === true ? r.value : undefined;
  }

  private env(at: Where, mode: Mode): EvalEnv {
    const { ctx } = this;
    const locale = ctx.defaultLocale ?? 'en-US';
    const root = (name: string): Value | undefined => {
      switch (name) {
        case 'data':
          return this.data[mode];
        case 'param':
          return this.params(at, mode);
        case 'state': {
          const states: Record<string, Value> = {};
          for (const [group, g] of ctx.index.hosts.get(at.docId)?.groups ?? [])
            states[group] = [...g.states][0] ?? '';
          return states;
        }
        case 'theme':
          return str(ctx.project?.['defaultTheme']) ?? ctx.themes[0] ?? '';
        case 'locale':
          return locale;
        case 'screen':
          return {
            width: num(ctx.activeProfile?.['width']) ?? 1280,
            height: num(ctx.activeProfile?.['height']) ?? 720,
          };
        case 'device':
          return { id: str(ctx.activeProfile?.['id']) ?? '', class: 'desktop' };
        case 'time':
          return { now: 0, ms: 0 };
        case 'self':
          return at.node && nodeValues(at.node);
        case 'parent':
          return at.parent && nodeValues(at.parent);
        case 'nodes':
          return at.data === undefined ? {} : this.nodesOf(at.data);
        default:
          return undefined;
      }
    };
    return {
      root,
      locale,
      random: () => 0.5,
      utcOffsetMinutes: () => 0,
      translate: (key, args) => {
        const table = ctx.strings.get(locale)?.data['strings'];
        const text = isJsonObject(table) ? table[key] : undefined;
        if (typeof text !== 'string') return key;
        const arg = (name: string): { value: Value } | undefined =>
          Object.hasOwn(args, name) ? { value: args[name] ?? null } : undefined;
        return formatMessage(text, locale, arg, (v) => valueToString(v as Value));
      },
    };
  }

  private nodesOf(doc: JsonObject): Value {
    let nodes = this.nodes.get(doc);
    if (nodes === undefined) {
      const byName: Record<string, Value> = {};
      walkNodes(doc, (n) => {
        if (typeof n['name'] === 'string') byName[n['name']] = nodeValues(n);
      });
      this.nodes.set(doc, (nodes = byName));
    }
    return nodes;
  }

  private params(at: Where, mode: Mode): Value {
    const decls = at.data?.['params'];
    const out: Record<string, Value> = {};
    for (const [name, p] of this.ctx.index.hosts.get(at.docId)?.params ?? []) {
      const decl = isJsonObject(decls) ? decls[name] : undefined;
      const own = isJsonObject(decl) ? decl['default'] : undefined;
      const design = isPlain(own) && own !== null && own !== undefined ? own : sampleOf(p);
      out[name] = this.open.has(`${at.docId}/${name}`) ? incoming(mode, design) : design;
    }
    return out;
  }
}

function nodeValues(node: JsonObject): Value {
  const out: Record<string, Value> = {};
  for (const [name, def] of typeInfo(str(node['type']) ?? '').props)
    out[name] = def.default as Value;
  const props = node['props'];
  for (const [name, v] of Object.entries(isJsonObject(props) ? props : {}))
    out[name] = isPlain(v) ? v : null;
  return { ...out, layoutWidth: 100, layoutHeight: 100 };
}

const memo = new WeakMap<ProjectContext, ProjectValues>();

function valuesOf(ctx: ProjectContext): ProjectValues {
  let v = memo.get(ctx);
  if (v === undefined) memo.set(ctx, (v = new ProjectValues(ctx)));
  return v;
}

// ---- a better fallback -----------------------------------------------------------------------

/**
 * Numbers in a text, with their sign. A digit behind a letter belongs to a name (`H2`). Only the
 * spaces that a language writes between thousands join two numbers, not the one of `Zone 2 120`.
 */
const NUMBERS = /(?<![\p{L}\d])[-−]?\d+(?:[.,]\d+|[\u00a0\u202f]\d{3}(?!\d))*/gu;

/** A text with dashes for its numbers: all of them, or those that are others in `moved`. */
function dashed(text: string, moved?: string): string {
  const numbers = text.match(NUMBERS) ?? [];
  const others = moved?.match(NUMBERS) ?? [];
  const some = others.length === numbers.length && numbers.some((n, i) => n !== others[i]);
  let i = 0;
  const out = text.replace(NUMBERS, (n) => (some && n === others[i++] ? n : '--'));
  // The parts of a time go together.
  return out.replace(/(?:--|\d+)(?::(?:--|\d+))+/g, (time) =>
    time.includes('--') ? time.replace(/\d+/g, '--') : time,
  );
}

/** What a value must be: the definition of a prop or a param. */
type Target = PropTypeSpec & { readonly min?: number; readonly max?: number };

interface Better {
  value: JsonValue;
  /** What the canvas shows. */
  design: JsonValue;
  /** False when nothing better than the drawn value was found. */
  sure: boolean;
}

/** `visible`, also of a part of a 3D model: hidden while it has no value (05 § 5.2). */
const isCondition = (prop: string): boolean => prop === 'visible' || prop.endsWith('.visible');

/**
 * The fallback for a binding, or undefined when it always has a value (or none on the canvas
 * either, so that nothing can be said).
 */
function better(
  values: ProjectValues,
  source: string,
  at: Where,
  prop: string,
  def: Target,
): Better | undefined {
  const run = (src: string, mode: Mode): Value | undefined => values.run(src, at, mode);
  const fit = (v: Value | undefined): JsonValue | undefined => {
    const c = v === undefined || v === null ? undefined : coerce(v, def);
    return c?.ok === true ? (c.value as JsonValue) : undefined;
  };
  const design = fit(run(source, 'design'));
  if (design === undefined || (run(source, 'none') ?? null) !== null) return undefined;
  if (def.type === 'boolean') return { value: false, design, sure: true };
  if (def.type === 'text') {
    const text = valueToString(run(source, 'dashes') ?? design);
    const moved = run(source, 'moved');
    let value = dashed(text, moved === undefined ? undefined : valueToString(moved));
    // Neither a number nor a text from outside: the expression picks one of its own.
    if (value === design) value = '--';
    if (value === '--' && valueToString(design as Value).length === 1) value = '-';
    return { value, design, sure: true };
  }
  const drawn: Better = { value: design, design, sure: false };
  const parsed = parse(source);
  if (!parsed.ok) return drawn;
  const part = (n: ExprNode): string => source.slice(n.start, n.end);
  // Of `test ? a : b`, what shows when the test is not met.
  let node = parsed.ast;
  let decided = false;
  while (node.type === 'Conditional') {
    const test = run(part(node.test), 'none') ?? null;
    decided ||= test === null;
    node = test !== null && isTruthy(test) ? node.consequent : node.alternate;
  }
  // The brightness of something: as drawn, neither dark nor full.
  if (!decided && prop.toLowerCase().endsWith('opacity')) return drawn;
  // An arc or a line that has no value is empty: it ends where it starts.
  const start = decided ? undefined : STARTS[prop];
  let value = fit(
    (start === undefined ? undefined : startOf(at.node, start)) ??
      scaleStart(node, (n) => run(part(n), 'design')) ??
      run(part(node), 'zero'),
  );
  // 0 can be far off the scale, and so lie on it again after a turn.
  if (typeof value === 'number' && /rotation|angle$/i.test(prop) && Math.abs(value) > 180)
    value = fit(run(part(node), 'least')) ?? value;
  if (value === undefined) return drawn;
  return {
    value: typeof value === 'number' ? inRange(value, def) : value,
    design,
    sure: decided || typeof value === 'number' || Array.isArray(value),
  };
}

/** Where the line of an arc or a path begins, by the prop that says where it ends. */
const STARTS: Readonly<Record<string, string>> = { endAngle: 'startAngle', trimEnd: 'trimStart' };

function startOf(node: JsonObject | undefined, prop: string): number | undefined {
  const props = node?.['props'];
  const own = isJsonObject(props) ? props[prop] : undefined;
  return num(own === undefined ? propDef(str(node?.['type']) ?? '', prop)?.default : own);
}

/** Where `mapRange(x, from, to, first, last)` stands for 0, or for the end of its range next to it. */
function scaleStart(
  node: ExprNode,
  valueOf: (n: ExprNode) => Value | undefined,
): number | undefined {
  if (node.type !== 'Call' || node.callee !== 'mapRange') return undefined;
  const [from, to, first, last] = node.args.slice(1, 5).map((n) => num(valueOf(n)));
  if (from === undefined || to === undefined || first === undefined || last === undefined)
    return undefined;
  const x = Math.min(Math.max(0, Math.min(from, to)), Math.max(from, to));
  return from === to ? first : first + ((x - from) / (to - from)) * (last - first);
}

function inRange(v: number, def: Target): number {
  const least = def.min ?? (def.type === 'size' ? 0 : -Infinity);
  const n = Math.min(Math.max(v, least), def.max ?? Infinity);
  return roundNumber(n, 3) + 0;
}

/**
 * What a binding should show while it has no value, for a prop of a node. Undefined when the
 * expression always has one. Without anything better it is the value the canvas shows.
 */
export function suggestFallback(
  snapshot: ProjectSnapshot,
  at: { docId: DocId; nodeId: string; prop: string },
  source: string,
): JsonValue | undefined {
  const place = placeOf(snapshot, at);
  const def = place && propDef(str(place.node['type']) ?? '', at.prop);
  if (place === undefined || def === undefined) return undefined;
  const values = valuesOf(contextOf(snapshot));
  return values.any ? better(values, source, place, at.prop, def)?.value : undefined;
}

/** Can an expression at a node be without a value? For what is passed on: a param, an arg. */
export function canLackValue(
  snapshot: ProjectSnapshot,
  at: { docId: DocId; nodeId: string },
  source: string,
): boolean {
  const place = placeOf(snapshot, at);
  if (place === undefined) return false;
  const values = valuesOf(contextOf(snapshot));
  if (!values.any || (values.run(source, place, 'design') ?? null) === null) return false;
  return (values.run(source, place, 'none') ?? null) === null;
}

function placeOf(snapshot: ProjectSnapshot, at: { docId: DocId; nodeId: string }) {
  const data = snapshot.getDoc(at.docId)?.data;
  const loc = data && findNode(data, at.nodeId);
  return loc && { docId: at.docId, data, node: loc.node, parent: loc.parent };
}

function contextOf(snapshot: ProjectSnapshot): ProjectContext {
  const docs = snapshot.listDocs();
  return buildContext(docs, buildIndex(docs));
}

// ---- the check -------------------------------------------------------------------------------

interface Gap {
  name: string;
  /** The prop, param or arg. */
  prop: string;
  at: JsonPath;
  /** What it shows without a value now, and what would be better (undefined: no fallback). */
  shows: JsonValue;
  value: JsonValue | undefined;
}

/**
 * Does the default of a prop say something? A place does not, nor does what a model brings along;
 * an empty text and a condition that is not met say nothing wrong.
 */
function defaultSpeaks(prop: string, def: ResolvedPropDef): boolean {
  if (def.type === 'text' || def.type.startsWith('vec') || (def.default ?? null) === null)
    return false;
  return prop !== 'x' && prop !== 'y' && !isCondition(prop);
}

/** Is a fallback the value that was drawn, or that value rounded to two digits or more? */
function looksDrawn(fallback: JsonValue, { design }: Better): boolean {
  if (typeof fallback === 'number' && typeof design === 'number')
    return [0, 1, 2, 3].some(
      (decimals) =>
        roundNumber(design, decimals) === fallback &&
        (design === fallback || Math.abs(design) * 10 ** decimals >= 10),
    );
  const text = typeof fallback === 'number' ? String(fallback) : fallback;
  if (typeof text === 'string' && typeof design === 'string' && /\d/.test(text))
    return dashed(text) === dashed(design);
  return fallback === true || deepEqual(fallback, design);
}

/** The bindings of a document that look as if they had a value while they have none. */
function gapsOf(doc: Doc, ctx: ProjectContext): Gap[] {
  const values = valuesOf(ctx);
  const out: Gap[] = [];
  if (!values.any) return out;
  walkNodes(doc.data, (node, loc) => {
    const type = str(node['type']);
    if (type === undefined) return;
    const where = { docId: doc.id, data: doc.data, node, parent: loc.parent };
    /** `own`: what a prop shows by itself. Undefined for a value that is passed on. */
    const look = (v: JsonValue, at: JsonPath, def: Target, own?: JsonValue): void => {
      const source = isJsonObject(v) ? v['$bind'] : undefined;
      if (!isJsonObject(v) || typeof source !== 'string' || !READS_VALUES.test(source)) return;
      const prop = String(at.at(-1));
      const fallback = v['fallback'];
      const shows = fallback ?? own ?? null;
      if (shows === null) return;
      const best = better(values, source, where, prop, def);
      if (best === undefined || !best.sure || deepEqual(shows, best.value)) return;
      if (fallback !== undefined && !looksDrawn(fallback, best)) return;
      const value = own === undefined ? undefined : best.value;
      out.push({ name: str(node['name']) ?? type, prop, at, shows, value });
    };
    for (const [prop, v] of entries(node['props'])) {
      const def = propDef(type, prop);
      if (def === undefined) continue;
      const at = [...loc.path, 'props', prop];
      look(v, at, def, defaultSpeaks(prop, def) ? (def.default as JsonValue) : null);
      // An arg of a translated text is `--` while it has no value (05 § 5.2).
      for (const [arg, a] of entries(isJsonObject(v) && '$t' in v ? v['args'] : undefined))
        look(a, [...at, 'args', arg], { type: 'text' });
    }
    // A component knows how it looks without a value, unless it is given one.
    const ref = str(node['component']) ?? str(node['template']) ?? str(node['scene']);
    const host = ref === undefined ? undefined : ctx.index.hosts.get(ref);
    for (const field of ['params', 'itemParams'])
      for (const [param, v] of entries(node[field])) {
        const p = host?.params.get(param);
        if (p?.type !== undefined) look(v, [...loc.path, field, param], p as Target);
      }
  });
  return out;
}

const entries = (v: unknown): [string, JsonValue][] => (isJsonObject(v) ? Object.entries(v) : []);

/** One warning per document (07 § 7.9). */
export function checkNoValue(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const gaps = gapsOf(doc, ctx);
  const first = gaps[0];
  if (first === undefined) return [];
  const names = gaps
    .slice(0, 3)
    .map((g) => `${g.name} (${g.prop}${g.shows === null ? '' : ` ${JSON.stringify(g.shows)}`})`);
  const more = gaps.length > 3 ? ` and ${gaps.length - 3} more` : '';
  return [
    {
      severity: 'warning',
      code: NO_VALUE_CODE,
      message:
        gaps.length === 1
          ? `While no value comes in, ${names[0]} looks as if it had one`
          : `While no value comes in, these look as if they had one: ${names.join(', ')}${more}`,
      at: first.at,
    },
  ];
}

/** *Set what N bindings show without a value*: fallbacks for all of a document's bindings at once. */
export function noValueFix(snapshot: ProjectSnapshot, problem: Problem): Command | null {
  const doc = problem.docId === undefined ? undefined : snapshot.getDoc(problem.docId);
  if (problem.code !== NO_VALUE_CODE || doc === undefined) return null;
  const gaps = gapsOf(doc, contextOf(snapshot));
  if (gaps.length === 0) return null;
  const edits = gaps.map((g) => setDocField(doc.id, toPointer([...g.at, 'fallback']), g.value));
  return {
    label:
      gaps.length === 1
        ? `Set what ${gaps[0]!.name} shows without a value`
        : `Set what ${gaps.length} bindings show without a value`,
    run: (draft) => {
      for (const e of edits) e.run(draft);
    },
  };
}
