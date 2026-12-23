/**
 * Rewrites inside expressions, on the `@hmicraft/expr` AST: renaming a param (`param.<name>`,
 * `param['<name>']`), a translation key (`t('<key>', …)`), a state group (`state.<name>`), a
 * state compared with a literal (`state.<group> == '<name>'`) or a data path segment
 * (`data.<source>.<field>…`). Only the renamed ranges change; the rest of the source keeps its
 * formatting. Unparseable expressions are left alone.
 */
import { parse, type ExprNode } from '@hmicraft/expr';
import { isJsonObject, type JsonPath } from './json';
import type { JsonObject } from './types';

/** Calls `fn` for every node of an AST, parents first. */
export function visitExpr(node: ExprNode, fn: (node: ExprNode) => void): void {
  fn(node);
  switch (node.type) {
    case 'Member':
      visitExpr(node.object, fn);
      break;
    case 'Index':
      visitExpr(node.object, fn);
      visitExpr(node.index, fn);
      break;
    case 'Call':
      for (const a of node.args) visitExpr(a, fn);
      break;
    case 'Unary':
      visitExpr(node.operand, fn);
      break;
    case 'Binary':
      visitExpr(node.left, fn);
      visitExpr(node.right, fn);
      break;
    case 'Conditional':
      visitExpr(node.test, fn);
      visitExpr(node.consequent, fn);
      visitExpr(node.alternate, fn);
      break;
    case 'List':
      for (const i of node.items) visitExpr(i, fn);
      break;
    case 'Object':
      for (const e of node.entries) visitExpr(e.value, fn);
      break;
    default:
      break;
  }
}

interface TextEdit {
  start: number;
  end: number;
  text: string;
}

function applyEdits(source: string, edits: TextEdit[]): string {
  let out = source;
  for (const e of [...edits].sort((x, y) => y.start - x.start))
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

/** A string literal with the same quote character as the one it replaces. */
function quoted(source: string, start: number, value: string): string {
  const q = source[start] === '"' ? '"' : "'";
  return `${q}${value}${q}`;
}

function rewrite(
  source: string,
  find: (node: ExprNode, edits: TextEdit[]) => void,
): string | undefined {
  const parsed = parse(source);
  if (!parsed.ok) return undefined;
  const edits: TextEdit[] = [];
  visitExpr(parsed.ast, (n) => find(n, edits));
  return edits.length === 0 ? undefined : applyEdits(source, edits);
}

/** A string literal for `value`, escaped, with the quote character of the one it replaces. */
function quotedEscaped(source: string, start: number, value: string): string {
  const q = source[start] === '"' ? '"' : "'";
  const body = value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t')
    .split(q)
    .join(`\\${q}`);
  return `${q}${body}${q}`;
}

/** One step of an access chain: `.name` or `['name']`, with the range to replace. */
interface ChainStep {
  name: string;
  start: number;
  end: number;
  /** `['name']`: the replacement must be a quoted string. */
  quoted: boolean;
}

/**
 * `root.a['b'].c` as `{ root: 'root', steps: [a, b, c] }`: Member accesses and Index accesses
 * with a string literal, down to an Identifier. Undefined for anything else (calls, numeric
 * indexes).
 */
function accessChain(node: ExprNode): { root: string; steps: ChainStep[] } | undefined {
  const steps: ChainStep[] = [];
  let cur: ExprNode = node;
  for (;;) {
    if (cur.type === 'Member') {
      steps.push({ name: cur.property, start: cur.propertyStart, end: cur.end, quoted: false });
      cur = cur.object;
    } else if (cur.type === 'Index' && cur.index.type === 'StringLiteral') {
      steps.push({
        name: cur.index.value,
        start: cur.index.start,
        end: cur.index.end,
        quoted: true,
      });
      cur = cur.object;
    } else if (cur.type === 'Identifier') {
      return { root: cur.name, steps: steps.reverse() };
    } else return undefined;
  }
}

function stepEdit(source: string, step: ChainStep, to: string): TextEdit {
  return {
    start: step.start,
    end: step.end,
    text: step.quoted ? quotedEscaped(source, step.start, to) : to,
  };
}

/** Renames `<root>.<name>` and `<root>['<name>']` by a map of old to new names. */
function renameRootMember(
  source: string,
  root: string,
  names: ReadonlyMap<string, string>,
): string | undefined {
  return rewrite(source, (n, edits) => {
    if (n.type !== 'Member' && n.type !== 'Index') return;
    const chain = accessChain(n);
    if (chain?.root !== root || chain.steps.length !== 1) return;
    const step = chain.steps[0] as ChainStep;
    const to = names.get(step.name);
    if (to !== undefined && to !== step.name) edits.push(stepEdit(source, step, to));
  });
}

/**
 * Renames reads of `param.<from>` (and `param['<from>']`) to `<to>`. Returns the new source, or
 * undefined if nothing changed or the expression does not parse.
 */
export function renameParamInExpression(
  source: string,
  from: string,
  to: string,
): string | undefined {
  return renameRootMember(source, 'param', new Map([[from, to]]));
}

/**
 * Renames reads of a state group, `state.<from>` (and `state['<from>']`), to `<to>` (06 § 6.4).
 * Returns the new source, or undefined if nothing changed or the expression does not parse.
 */
export function renameStateGroupInExpression(
  source: string,
  from: string,
  to: string,
): string | undefined {
  return renameRootMember(source, 'state', new Map([[from, to]]));
}

/**
 * Renames reads of a node by name, `nodes.<from>` (and `nodes['<from>']`), to `<to>` (06 § 6.4).
 * Longer chains keep their tail (`nodes.knob.layoutWidth`). Returns the new source, or undefined
 * if nothing changed or the expression does not parse.
 */
export function renameNodeInExpression(
  source: string,
  from: string,
  to: string,
): string | undefined {
  return renameNodesInExpression(source, new Map([[from, to]]));
}

/** The same for several nodes at once, by a map of old to new names. */
export function renameNodesInExpression(
  source: string,
  names: ReadonlyMap<string, string>,
): string | undefined {
  return renameRootMember(source, 'nodes', names);
}

/**
 * Renames a state of group `group` where an expression compares the group's current state with
 * a string literal: `state.<group> == '<from>'` and `!=`, either side. Other literals that
 * happen to hold the state name (e.g. a `setState` binding's result) are not changed. Returns
 * the new source, or undefined if nothing changed or the expression does not parse.
 */
export function renameStateInExpression(
  source: string,
  group: string,
  from: string,
  to: string,
): string | undefined {
  const isGroupRead = (n: ExprNode): boolean => {
    if (n.type !== 'Member' && n.type !== 'Index') return false;
    const chain = accessChain(n);
    return chain?.root === 'state' && chain.steps.length === 1 && chain.steps[0]?.name === group;
  };
  return rewrite(source, (n, edits) => {
    if (n.type !== 'Binary' || (n.operator !== '==' && n.operator !== '!=')) return;
    for (const [read, lit] of [
      [n.left, n.right],
      [n.right, n.left],
    ] as const) {
      if (isGroupRead(read) && lit.type === 'StringLiteral' && lit.value === from)
        edits.push({ start: lit.start, end: lit.end, text: quotedEscaped(source, lit.start, to) });
    }
  });
}

/**
 * Renames the last segment of a data path in an expression: with `path` `['vehicle', 'speed']`,
 * `data.vehicle.speed` (also with `['…']` steps, and inside longer chains such as
 * `data.vehicle.speed.x`) becomes `data.vehicle.<to>`. A one-segment path renames the data
 * source. Returns the new source, or undefined if nothing changed or the expression does not
 * parse.
 */
export function renameDataPathInExpression(
  source: string,
  path: readonly string[],
  to: string,
): string | undefined {
  if (path.length === 0) return undefined;
  return rewrite(source, (n, edits) => {
    if (n.type !== 'Member' && n.type !== 'Index') return;
    const chain = accessChain(n);
    if (chain?.root !== 'data' || chain.steps.length !== path.length) return;
    if (!chain.steps.every((s, i) => s.name === path[i])) return;
    const last = chain.steps[chain.steps.length - 1];
    if (last !== undefined) edits.push(stepEdit(source, last, to));
  });
}

/**
 * The same rename in a data path string (`setData.path`, a `dataChanged` `path` filter):
 * `data.vehicle.speed` and paths below it. Undefined if the path does not start with `path`.
 */
export function renameDataPathString(
  value: string,
  path: readonly string[],
  to: string,
): string | undefined {
  const segs = value.split('.');
  if (segs[0] !== 'data' || segs.length < path.length + 1 || path.length === 0) return undefined;
  for (let i = 0; i < path.length; i++) if (segs[i + 1] !== path[i]) return undefined;
  segs[path.length] = to;
  const next = segs.join('.');
  return next === value ? undefined : next;
}

/**
 * Renames the key of `t('<from>', …)` calls to `<to>`. Returns the new source, or undefined if
 * nothing changed or the expression does not parse.
 */
export function renameStringKeyInExpression(
  source: string,
  from: string,
  to: string,
): string | undefined {
  return rewrite(source, (n, edits) => {
    if (n.type !== 'Call' || n.callee !== 't') return;
    const key = n.args[0];
    if (key?.type === 'StringLiteral' && key.value === from)
      edits.push({ start: key.start, end: key.end, text: quoted(source, key.start, to) });
  });
}

/** Keys whose string values are expressions in host documents (06: `$bind`, `when`, `itemKey`). */
export function isExpressionKey(key: string): boolean {
  return key === '$bind' || key === 'when' || key === 'itemKey';
}

/** A string leaf to replace: its path in the document and the new value. */
export interface LeafEdit {
  path: JsonPath;
  value: string;
}

/**
 * Finds string members of objects anywhere in a document for which `fn` returns a new value.
 * `fn` receives the string, its key and the object holding it.
 */
export function findLeafEdits(
  data: JsonObject,
  fn: (value: string, key: string, holder: JsonObject) => string | undefined,
): LeafEdit[] {
  const out: LeafEdit[] = [];
  const visit = (v: unknown, path: (string | number)[]): void => {
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        if (typeof x === 'object' && x !== null) visit(x, [...path, i]);
      });
      return;
    }
    if (!isJsonObject(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string') {
        const next = fn(x, k, v);
        if (next !== undefined && next !== x) out.push({ path: [...path, k], value: next });
      } else if (typeof x === 'object' && x !== null) visit(x, [...path, k]);
    }
  };
  visit(data, []);
  return out;
}
