/**
 * Expression checking for validation layer 4 (04 § 4.6, 06 § 6.8). Finds every expression of a
 * host document (`$bind` values in props, params, itemParams, overrides, keyframes, action
 * arguments and `$t` args; raw `when`, `auto[].when` and `itemKey` strings), builds a `CheckEnv`
 * for its scope (06 § 6.4) and expected type (06 § 6.6), and runs `@hmicraft/expr`.
 *
 * `compile` reports syntax, length, nesting, unknown functions and arity; when it succeeds,
 * `check` adds unknown names, impossible types and unassignable results. Diagnostics with the
 * code `expr.notImplemented` (the placeholder before expr landed) are never reported.
 */
import {
  check,
  compile,
  exprTypeOfProp,
  type CheckEnv,
  type CompileResult,
  type Diagnostic,
  type ExprType,
} from '@hmicraft/expr';
import { getNodeProps, props as propsFile, type PropertyType } from '@hmicraft/schema';
import type { ProjectContext } from './context';
import { isJsonObject, type JsonPath } from './json';
import { propDef } from './props-info';
import type { HostSummary, ParamSummary } from './references';
import { nodeIndex, walkNodes } from './tree';
import type { Doc, Problem } from './types';

/** The parts of `@hmicraft/expr` used by validation; replaceable in tests. */
export interface ExprApi {
  compile(source: string): CompileResult;
  check(source: string, env: CheckEnv): Diagnostic[];
}

/** The real expression language. */
export const EXPR_API: ExprApi = { compile, check };

/** Placeholder code of an unimplemented expr package: never reported. */
export const EXPR_NOT_IMPLEMENTED = 'expr.notImplemented';

/** Which context-dependent roots (06 § 6.4) are in scope at an expression site. */
export interface ExprScope {
  /** `self` and `parent`: node props (and overrides of them). */
  node: boolean;
  /** `self` only: triggers on a node. */
  self: boolean;
  /** `event`: trigger `when` and action arguments. */
  event: boolean;
  /** `item` and `index`: repeater `itemParams` and `itemKey`. */
  item: boolean;
}

/** One expression in a document. */
export interface ExprSite {
  source: string;
  /** Path of the expression string in the document. */
  at: JsonPath;
  scope: ExprScope;
  /** Type the result is assigned to, when known. */
  expected: ExprType | undefined;
}

/** A problem before `docId`, `path` and `nodeId` are filled in. */
export type ProblemDraft = Omit<Problem, 'path' | 'docId'> & { at: JsonPath };

const NONE: ExprScope = { node: false, self: false, event: false, item: false };
const PROPS: ExprScope = { ...NONE, node: true };
const ANY: ExprType = { kind: 'any' };
const NUMBER: ExprType = { kind: 'number' };
const STRING: ExprType = { kind: 'string' };
const OPEN_OBJECT: ExprType = { kind: 'object', fields: null };

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function isPropertyType(t: string | undefined): t is PropertyType {
  return t !== undefined && Object.hasOwn(propsFile.propertyTypes, t);
}

/** Expected type of a value assigned to a declared param (02 § 2.9 params use prop types). */
export function paramExprType(param: ParamSummary | undefined): ExprType | undefined {
  if (param === undefined || !isPropertyType(param.type)) return undefined;
  return param.values === undefined
    ? exprTypeOfProp(param.type)
    : exprTypeOfProp({ type: param.type, values: param.values });
}

function propExprType(nodeType: string | undefined, prop: string): ExprType | undefined {
  if (nodeType === undefined) return undefined;
  const def = propDef(nodeType, prop);
  return def === undefined ? undefined : exprTypeOfProp(def);
}

/** Collects the expression sites of a host document. */
export function collectExpressionSites(doc: Doc, ctx: ProjectContext): ExprSite[] {
  const data = doc.data;
  const sites: ExprSite[] = [];
  const nodes = nodeIndex(data);
  const own = ctx.index.hosts.get(doc.id);
  const hostOf = (id: unknown): HostSummary | undefined =>
    typeof id === 'string' ? ctx.index.hosts.get(id) : undefined;
  const nodeType = (target: unknown): string | undefined =>
    typeof target === 'string' ? str(nodes.get(target)?.node['type']) : undefined;

  const raw = (v: unknown, at: JsonPath, scope: ExprScope): void => {
    if (typeof v === 'string') sites.push({ source: v, at, scope, expected: undefined });
  };
  /** A value of any value kind (02 § 2.3): `$bind` is an expression; `$t` args may hold more. */
  const value = (
    v: unknown,
    at: JsonPath,
    scope: ExprScope,
    expected: ExprType | undefined,
  ): void => {
    if (!isJsonObject(v)) return;
    const bind = v['$bind'];
    if (typeof bind === 'string') {
      sites.push({ source: bind, at: [...at, '$bind'], scope, expected });
      return;
    }
    const args = v['$t'] !== undefined ? v['args'] : undefined;
    if (isJsonObject(args)) {
      for (const [k, a] of Object.entries(args)) value(a, [...at, 'args', k], scope, undefined);
    }
  };
  const paramValues = (
    v: unknown,
    at: JsonPath,
    scope: ExprScope,
    host: HostSummary | undefined,
  ): void => {
    if (!isJsonObject(v) || v['$bind'] !== undefined || v['$t'] !== undefined) return;
    for (const [k, p] of Object.entries(v))
      value(p, [...at, k], scope, paramExprType(host?.params.get(k)));
  };

  const actions = (list: unknown, at: JsonPath, scope: ExprScope): void => {
    if (!Array.isArray(list)) return;
    list.forEach((a, i) => {
      if (!isJsonObject(a)) return;
      const aat = [...at, i];
      const kind = a['action'];
      for (const [k, v] of Object.entries(a)) {
        if (k === 'action' || k === 'disabled') continue;
        if (kind === 'if' && k === 'when') raw(v, [...aat, k], scope);
        else if (kind === 'if' && (k === 'then' || k === 'else')) actions(v, [...aat, k], scope);
        else if (k === 'params') {
          const host =
            kind === 'navigate'
              ? hostOf(a['to'])
              : kind === 'openOverlay'
                ? hostOf(a['component'])
                : undefined;
          paramValues(v, [...aat, k], scope, host);
        } else if (k === 'args' && kind === 'emit') {
          paramValues(v, [...aat, k], scope, undefined);
        } else {
          const expected =
            kind === 'setProperty' && k === 'value'
              ? propExprType(nodeType(a['target']), str(a['prop']) ?? '')
              : undefined;
          value(v, [...aat, k], scope, expected);
        }
      }
    });
  };
  const triggers = (list: unknown, at: JsonPath, scope: ExprScope): void => {
    if (!Array.isArray(list)) return;
    list.forEach((t, i) => {
      if (!isJsonObject(t)) return;
      raw(t['when'], [...at, i, 'when'], scope);
      actions(t['do'], [...at, i, 'do'], scope);
    });
  };

  walkNodes(data, (node, loc) => {
    const type = str(node['type']);
    const at = loc.path;
    const props = node['props'];
    if (isJsonObject(props)) {
      for (const [k, v] of Object.entries(props))
        value(v, [...at, 'props', k], PROPS, propExprType(type, k));
    }
    if (type === 'instance' || type === 'viewport3d') {
      const placed = hostOf(type === 'instance' ? node['component'] : node['scene']);
      paramValues(node['params'], [...at, 'params'], PROPS, placed);
    }
    if (type === 'repeater') {
      const item = { ...PROPS, item: true };
      paramValues(node['itemParams'], [...at, 'itemParams'], item, hostOf(node['template']));
      raw(node['itemKey'], [...at, 'itemKey'], item);
    }
    triggers(node['triggers'], [...at, 'triggers'], { ...NONE, self: true, event: true });
  });

  triggers(data['triggers'], ['triggers'], { ...NONE, event: true });

  const params = data['params'];
  if (isJsonObject(params)) {
    for (const [name, decl] of Object.entries(params)) {
      if (!isJsonObject(decl)) continue;
      value(
        decl['default'],
        ['params', name, 'default'],
        NONE,
        paramExprType(own?.params.get(name)),
      );
    }
  }

  const groups = data['stateGroups'];
  if (Array.isArray(groups)) {
    groups.forEach((g, gi) => {
      if (!isJsonObject(g)) return;
      const gat = ['stateGroups', gi];
      if (Array.isArray(g['states'])) {
        g['states'].forEach((s, si) => {
          if (!isJsonObject(s) || !Array.isArray(s['overrides'])) return;
          s['overrides'].forEach((o, oi) => {
            if (!isJsonObject(o)) return;
            const oat = [...gat, 'states', si, 'overrides', oi, 'value'];
            const param = str(o['param']);
            if (param !== undefined) {
              const target = nodes.get(str(o['target']) ?? '')?.node;
              const placed = hostOf(target?.['component'] ?? target?.['scene']);
              value(o['value'], oat, NONE, paramExprType(placed?.params.get(param)));
            } else {
              value(
                o['value'],
                oat,
                PROPS,
                propExprType(nodeType(o['target']), str(o['prop']) ?? ''),
              );
            }
          });
        });
      }
      if (Array.isArray(g['auto'])) {
        g['auto'].forEach((r, ri) => {
          if (isJsonObject(r)) raw(r['when'], [...gat, 'auto', ri, 'when'], NONE);
        });
      }
    });
  }

  const animations = data['animations'];
  if (Array.isArray(animations)) {
    animations.forEach((an, ai) => {
      if (!isJsonObject(an) || !Array.isArray(an['tracks'])) return;
      an['tracks'].forEach((t, ti) => {
        if (!isJsonObject(t) || !Array.isArray(t['keys'])) return;
        const expected = propExprType(nodeType(t['target']), str(t['prop']) ?? '');
        t['keys'].forEach((k, ki) => {
          if (isJsonObject(k))
            value(k['v'], ['animations', ai, 'tracks', ti, 'keys', ki, 'v'], NONE, expected);
        });
      });
    });
  }
  const layers = data['animationLayers'];
  if (Array.isArray(layers)) {
    layers.forEach((l, li) => {
      if (isJsonObject(l)) value(l['weight'], ['animationLayers', li, 'weight'], NONE, NUMBER);
    });
  }
  return sites;
}

/** Read-only props that only exist while the prototype runs (02 § 2.7). */
const RUNTIME_PROPS = [
  'layoutWidth',
  'layoutHeight',
  'pressed',
  'hovered',
  'focused',
  'dragging',
  'scrollMaxX',
  'scrollMaxY',
  'currentScreen',
  'depth',
];

const nodeFields = new Map<string, ExprType>();

/**
 * What `nodes.<name>` has: the node type's props and the runtime ones, of any type. Another name
 * reads null at runtime, so the checker warns about it.
 */
function nodeFieldsType(type: string | undefined): ExprType {
  const props = type === undefined ? [] : getNodeProps(type);
  if (type === undefined || props.length === 0) return OPEN_OBJECT;
  let t = nodeFields.get(type);
  if (t === undefined) {
    const fields: Record<string, ExprType> = {};
    for (const name of [...props.map((p) => p.name), ...RUNTIME_PROPS]) fields[name] = ANY;
    t = { kind: 'object', fields };
    nodeFields.set(type, t);
  }
  return t;
}

/** Roots available everywhere in a host document (06 § 6.4). */
function baseRoots(doc: Doc, ctx: ProjectContext): Record<string, ExprType> {
  const own = ctx.index.hosts.get(doc.id);
  const params: Record<string, ExprType> = {};
  for (const [name, p] of own?.params ?? []) params[name] = paramExprType(p) ?? ANY;
  const nodes: Record<string, ExprType> = {};
  walkNodes(doc.data, (node) => {
    const name = node['name'];
    if (typeof name === 'string') nodes[name] = nodeFieldsType(str(node['type']));
  });
  const state: Record<string, ExprType> = {};
  for (const name of own?.groups.keys() ?? []) state[name] = STRING;
  return {
    data: ctx.dataType,
    param: { kind: 'object', fields: params },
    nodes: { kind: 'object', fields: nodes },
    state: { kind: 'object', fields: state },
    theme: STRING,
    locale: STRING,
    screen: { kind: 'object', fields: { width: NUMBER, height: NUMBER } },
    device: { kind: 'object', fields: { id: STRING, class: STRING } },
    time: { kind: 'object', fields: { now: NUMBER, ms: NUMBER } },
  };
}

function rootsFor(base: Record<string, ExprType>, scope: ExprScope): Record<string, ExprType> {
  if (!scope.node && !scope.self && !scope.event && !scope.item) return base;
  const roots = { ...base };
  if (scope.node || scope.self) roots['self'] = OPEN_OBJECT;
  if (scope.node) roots['parent'] = OPEN_OBJECT;
  if (scope.event) roots['event'] = ANY;
  if (scope.item) {
    roots['item'] = ANY;
    roots['index'] = NUMBER;
  }
  return roots;
}

function shorten(source: string): string {
  const oneLine = source.replace(/\s+/g, ' ');
  return oneLine.length > 60 ? `${oneLine.slice(0, 57)}…` : oneLine;
}

/** Layer-4 expression problems of a host document. */
export function checkExpressions(
  doc: Doc,
  ctx: ProjectContext,
  api: ExprApi = EXPR_API,
): ProblemDraft[] {
  const sites = collectExpressionSites(doc, ctx);
  if (sites.length === 0) return [];
  const base = baseRoots(doc, ctx);
  const out: ProblemDraft[] = [];
  for (const site of sites) {
    const report = (d: {
      code: string;
      message: string;
      start: number;
      end: number;
      severity: 'error' | 'warning';
    }): void => {
      if (d.code === EXPR_NOT_IMPLEMENTED) return;
      out.push({
        severity: d.severity,
        code: d.code,
        message: `${d.message} in "${shorten(site.source)}"`,
        at: site.at,
        exprRange: { start: d.start, end: d.end },
      });
    };
    const compiled = api.compile(site.source);
    if (!compiled.ok) {
      report({ ...compiled.error, severity: 'error' });
      continue;
    }
    const env: CheckEnv =
      site.expected === undefined
        ? { roots: rootsFor(base, site.scope) }
        : { roots: rootsFor(base, site.scope), expected: site.expected };
    for (const d of api.check(site.source, env)) report(d);
  }
  return out;
}
