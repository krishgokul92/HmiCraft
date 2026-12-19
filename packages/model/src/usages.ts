/**
 * Where a design token is used (07 § 7.16: "A filter shows where a token is used"). Lists every
 * `{"$token": name}` in the project, which are the places `renameToken` rewrites: props
 * (gradient stops included), param values, state overrides, keyframes, action arguments, `$t`
 * args, param defaults and alias tokens.
 */
import { comparePointers, getAtPath, isJsonObject, toPointer, type JsonPath } from './json';
import { findNode } from './tree';
import type { Doc, DocId, JsonObject, ProjectSnapshot } from './types';

/** Where a token reference sits. */
export type TokenUsageKind =
  'prop' | 'param' | 'override' | 'keyframe' | 'token' | 'action' | 'other';

/** One `$token` reference to a token. */
export interface TokenUsage {
  docId: DocId;
  /** JSON Pointer of the `$token` string, like the path of a `ref.unknownToken` problem. */
  path: string;
  /**
   * - `prop`: a node prop (`/root/…/props/<prop>`);
   * - `param`: a value passed to a param (instance or viewport `params`, repeater `itemParams`)
   *   or a param's `default`;
   * - `override`: a state override's value; `keyframe`: an animation key's value;
   * - `token`: an alias token in `themes/tokens.json`;
   * - `action`: an action argument in a trigger (any action, nested `if` branches included);
   * - `other`: anywhere else.
   */
  kind: TokenUsageKind;
  /**
   * The node the value belongs to: the node holding it, or the target of an override or an
   * animation track (the first segment of a node path such as `n_inst/n_inner`) when it is a
   * node of this document.
   */
  nodeId?: string;
  /**
   * Short description, relative to the document: `valueArc.color`, `viewport.params.paint`,
   * `params.tint.default`, `speedMode.warning: valueArc.color`, `intro: gauge.opacity at 900 ms`,
   * `themeButton on activated: setProperty.value`, `on keyDown: emit.args.color`,
   * `color.accent`, `color.surface (night)`; a JSON Pointer for `other`. ` ($t arg <name>)` is
   * appended when the reference is an arg of a `$t` value.
   */
  label: string;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function isHostKind(kind: string): boolean {
  return kind === 'screen' || kind === 'component' || kind === 'scene3d';
}

function isNodeLike(v: unknown): v is JsonObject {
  return (
    isJsonObject(v) &&
    typeof v['id'] === 'string' &&
    v['id'].startsWith('n_') &&
    typeof v['type'] === 'string'
  );
}

function nodeName(node: JsonObject): string {
  return str(node['name']) ?? str(node['id']) ?? '?';
}

/** Paths of the objects `{"$token": name, …}` in a document, in document order. */
function findRefs(data: JsonObject, name: string): JsonPath[] {
  const out: JsonPath[] = [];
  const visit = (v: unknown, path: (string | number)[]): void => {
    if (Array.isArray(v)) {
      v.forEach((x, i) => visit(x, [...path, i]));
      return;
    }
    if (!isJsonObject(v)) return;
    if (v['$token'] === name) out.push(path);
    for (const [k, x] of Object.entries(v))
      if (typeof x === 'object' && x !== null) visit(x, [...path, k]);
  };
  visit(data, []);
  return out;
}

/** ` ($t arg <name>)` when the innermost value kind around `at` is a `$t` arg. */
function tArgSuffix(data: JsonObject, at: JsonPath): string {
  let suffix = '';
  for (let j = 0; j + 1 < at.length; j++) {
    if (at[j] !== 'args') continue;
    const holder = getAtPath(data, at.slice(0, j));
    if (isJsonObject(holder) && holder['$t'] !== undefined)
      suffix = ` ($t arg ${String(at[j + 1])})`;
  }
  return suffix;
}

/** Label of the target of an override or track, and its node id when it is a node here. */
function targetOf(data: JsonObject, target: unknown): { label: string; nodeId?: string } {
  if (typeof target !== 'string') return { label: '?' };
  const segs = target.split('/');
  const first = findNode(data, segs[0] ?? '');
  if (first === undefined) return { label: target };
  return {
    label: segs.length === 1 ? nodeName(first.node) : target,
    nodeId: segs[0] ?? target,
  };
}

/** `on <event>: <action>.<field>` for a path below a `triggers` list of `owner`. */
function actionLabel(owner: JsonObject, rest: JsonPath): string {
  const trigger = getAtPath(owner, rest.slice(0, 2));
  const on = (isJsonObject(trigger) ? str(trigger['on']) : undefined) ?? '?';
  let end = -1;
  for (let i = 2; i + 1 < rest.length; i++) {
    const seg = rest[i];
    if ((seg === 'do' || seg === 'then' || seg === 'else') && typeof rest[i + 1] === 'number')
      end = i + 2;
  }
  if (end < 0) return `on ${on}`;
  const action = getAtPath(owner, rest.slice(0, end));
  const name = (isJsonObject(action) ? str(action['action']) : undefined) ?? '?';
  const field = rest[end];
  const sub = rest[end + 1];
  if (field === undefined) return `on ${on}: ${name}`;
  const fieldLabel =
    (field === 'params' || field === 'args') && sub !== undefined
      ? `${field}.${String(sub)}`
      : String(field);
  return `on ${on}: ${name}.${fieldLabel}`;
}

type Described = Omit<TokenUsage, 'docId' | 'path'>;

function withNode(d: Described, nodeId: string | undefined): Described {
  if (nodeId !== undefined) d.nodeId = nodeId;
  return d;
}

/** Kind, node and label of the reference whose value object is at `at`. */
function describe(doc: Doc, at: JsonPath): Described {
  const data = doc.data;
  const t = tArgSuffix(data, at);
  if (doc.kind === 'tokens') {
    if (at[0] !== 'tokens' || typeof at[1] !== 'string')
      return { kind: 'other', label: toPointer(at) };
    const theme = at[2] === 'values' && at[3] !== undefined ? ` (${String(at[3])})` : '';
    return { kind: 'token', label: `${at[1]}${theme}${t}` };
  }
  if (!isHostKind(doc.kind)) return { kind: 'other', label: toPointer(at) };

  // The innermost node on the path, if any.
  let node: JsonObject | undefined;
  let depth = -1;
  let cur: unknown = data;
  for (let i = 0; i < at.length; i++) {
    const seg = at[i] ?? '';
    cur = Array.isArray(cur) ? cur[Number(seg)] : isJsonObject(cur) ? cur[String(seg)] : undefined;
    if (isNodeLike(cur)) {
      node = cur;
      depth = i;
    }
  }
  if (node !== undefined) {
    const owner = nodeName(node);
    const id = str(node['id']);
    const rest = at.slice(depth + 1);
    const field = rest[0];
    if (field === 'props')
      return withNode({ kind: 'prop', label: `${owner}.${String(rest[1])}${t}` }, id);
    if (field === 'params' || field === 'itemParams')
      return withNode({ kind: 'param', label: `${owner}.${field}.${String(rest[1])}${t}` }, id);
    if (field === 'triggers')
      return withNode({ kind: 'action', label: `${owner} ${actionLabel(node, rest)}${t}` }, id);
    return withNode({ kind: 'other', label: `${owner}: ${toPointer(rest)}` }, id);
  }

  if (at[0] === 'stateGroups' && at[2] === 'states' && at[4] === 'overrides') {
    const group = getAtPath(data, at.slice(0, 2));
    const state = getAtPath(data, at.slice(0, 4));
    const override = getAtPath(data, at.slice(0, 6));
    if (isJsonObject(group) && isJsonObject(state) && isJsonObject(override)) {
      const target = targetOf(data, override['target']);
      const what = str(override['prop']) ?? str(override['param']) ?? '?';
      const label = `${str(group['name']) ?? '?'}.${str(state['name']) ?? '?'}: ${target.label}.${what}${t}`;
      return withNode({ kind: 'override', label }, target.nodeId);
    }
  }
  if (at[0] === 'animations' && at[2] === 'tracks' && at[4] === 'keys') {
    const animation = getAtPath(data, at.slice(0, 2));
    const track = getAtPath(data, at.slice(0, 4));
    const key = getAtPath(data, at.slice(0, 6));
    if (isJsonObject(animation) && isJsonObject(track) && isJsonObject(key)) {
      const target = targetOf(data, track['target']);
      const time = typeof key['t'] === 'number' ? ` at ${key['t']} ms` : '';
      const label = `${str(animation['name']) ?? '?'}: ${target.label}.${str(track['prop']) ?? '?'}${time}${t}`;
      return withNode({ kind: 'keyframe', label }, target.nodeId);
    }
  }
  if (at[0] === 'triggers') return { kind: 'action', label: `${actionLabel(data, at)}${t}` };
  if (at[0] === 'params' && at[1] !== undefined)
    return { kind: 'param', label: `params.${String(at[1])}.default${t}` };
  return { kind: 'other', label: toPointer(at) };
}

/**
 * Every reference to the token `name` (07 § 7.16): `{"$token": name}` values anywhere in the
 * project, directly or as a `$t` arg, alias tokens in `themes/tokens.json` included. Sorted by
 * document path, then by JSON Pointer (numeric-aware); deterministic. Empty for an unused or
 * unknown token.
 */
export function tokenUsages(snapshot: ProjectSnapshot, name: string): TokenUsage[] {
  const out: TokenUsage[] = [];
  for (const doc of snapshot.listDocs()) {
    const usages = findRefs(doc.data, name).map((at): TokenUsage => ({
      docId: doc.id,
      path: toPointer([...at, '$token']),
      ...describe(doc, at),
    }));
    out.push(...usages.sort((a, b) => comparePointers(a.path, b.path)));
  }
  return out;
}
