/**
 * The state map (07 § 7.22, Docs/plans/state-map.md): the state machines of a project as a
 * graph, read from the documents as they are. Nothing here is saved.
 *
 * - **Groups** (03 § 3.4) with their states, automatic rules and default change time.
 * - **Triggers** that matter to states: the ones that set a state (`setState`, `cycleState`,
 *   also through a `target` into an instance or viewport), write a data value (`setData`) or open
 *   an overlay, and every `stateEntered`/`stateExited` trigger (a state's "on enter" actions).
 * - **Links** between them: a trigger sets a state, writes a value or opens an overlay; a rule,
 *   condition, `dataChanged` trigger or instance param reads a value.
 *
 * Two kinds of problem come from the whole picture: a state that nothing can reach, and two
 * documents that work out the same automatic rules from data values (info only: both may be
 * meant). `setState` on an automatic group is already a warning of the semantic checks; its link
 * is marked `ignored`.
 */
import { parse, type ExprNode } from '@hmicraft/expr';

import { isJsonObject, toPointer, type JsonPath } from './json';
import { targetDocOf, walkTriggers } from './logic-walk';
import { walkNodes } from './tree';
import type { Doc, DocId, JsonObject, JsonValue, Problem, ProjectSnapshot } from './types';

export const STATE_MAP_CODES = {
  unreachableState: 'stateMap.unreachableState',
  sameRules: 'stateMap.sameRules',
} as const;

/** Documents that hold state groups and triggers. */
const HOST_KINDS = new Set(['screen', 'component', 'scene3d']);

export interface MapState {
  name: string;
  /** Number of prop and param overrides the state has. */
  overrides: number;
}

export interface MapRule {
  when: string;
  state: string;
  /** Data paths the rule reads (`data.<source>.<field>`). */
  reads: readonly string[];
  /** Params the rule reads (components). */
  params: readonly string[];
  at: JsonPath;
}

export interface MapGroup {
  /** `docId#name`. */
  key: string;
  /** The group's `sg_…` id (what state commands take). */
  id: string;
  docId: DocId;
  name: string;
  /** Automatic: rules choose the state (03 § 3.4). */
  auto: boolean;
  initial: string;
  states: readonly MapState[];
  rules: readonly MapRule[];
  /** State when no rule is true (automatic groups): `autoElse`, else the initial state. */
  otherwise: string | undefined;
  /** The group's default change time, ms (0: the change is instant). */
  durationMs: number;
  at: JsonPath;
}

export interface MapTrigger {
  /** `docId:pointer`. */
  key: string;
  docId: DocId;
  nodeId: string | null;
  nodeName: string | null;
  on: string;
  /** What fires it, in short words: `swatch1 · click`, `enters warning`. */
  cause: string;
  /** `stateEntered`/`stateExited`: the group and (optional) state it listens to. */
  group?: string;
  state?: string;
  /** The trigger's action list. */
  actions: readonly JsonObject[];
  /** The trigger itself, as stored. */
  data: JsonObject;
  at: JsonPath;
}

export interface MapData {
  /** `data.<source>.<field>`. */
  path: string;
  source: string;
  field: string;
  /** The field's kind (`value`, `signal`, `sequence`, …), or `unknown` when not declared. */
  kind: string;
  /** Not a plain value: the Data panel simulates it. */
  simulated: boolean;
  type?: string;
  /** Design-time value, when the field has one. */
  value?: JsonValue;
}

export interface MapDoc {
  id: DocId;
  kind: string;
  name: string;
  path: string;
  groups: readonly MapGroup[];
  /** How many `instance`/`viewport3d` nodes place it. */
  uses: number;
  /** A component placed in two or more places (the map hides these unless asked). */
  shared: boolean;
}

interface LinkBase {
  id: string;
  /** Where the action or expression is, in the document of `site`. */
  at: JsonPath;
  site: DocId;
}

/** A trigger sets a state (`setState`), or steps through the states (`cycleState`). */
export interface StateLink extends LinkBase {
  kind: 'state';
  trigger: string;
  group: string;
  /** The state set; null when it comes from an expression or the action cycles. */
  state: string | null;
  /**
   * The state the change starts from, when the trigger only acts there: its condition says
   * `state.<group> == '<name>'`, or it is that state's own on-enter trigger. Null: any state.
   */
  from: string | null;
  cycle: boolean;
  /** Time the actions wait (`wait`) before this one, ms. */
  afterMs: number;
  /** The group is automatic: the engine ignores the action. */
  ignored: boolean;
}

/** A trigger writes a data value. */
export interface WriteLink extends LinkBase {
  kind: 'write';
  trigger: string;
  data: string;
  afterMs: number;
}

/** A trigger opens a component as an overlay. */
export interface OpenLink extends LinkBase {
  kind: 'open';
  trigger: string;
  doc: DocId;
}

/** A data value is read by a rule, a trigger condition or `dataChanged`, or an instance param. */
export interface ReadLink extends LinkBase {
  kind: 'read';
  data: string;
  what: 'rule' | 'condition' | 'dataChanged' | 'param';
  /** Rule and param reads: the group, and the rule's index. */
  group?: string;
  rule?: number;
  /** Condition and `dataChanged` reads: the trigger. */
  trigger?: string;
  /** Param reads: the param, through an instance in `site`. */
  param?: string;
}

export type MapLink = StateLink | WriteLink | OpenLink | ReadLink;

export interface StateMap {
  /** Host documents, sorted by path. */
  docs: readonly MapDoc[];
  groups: ReadonlyMap<string, MapGroup>;
  triggers: ReadonlyMap<string, MapTrigger>;
  /** Data values with at least one link, sorted by path. */
  data: readonly MapData[];
  links: readonly MapLink[];
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

// ---- expressions ---------------------------------------------------------------------------------

interface ExprRefs {
  data: readonly string[];
  params: readonly string[];
  ast: ExprNode | null;
}

const refsCache = new Map<string, ExprRefs>();
const EMPTY_REFS: ExprRefs = { data: [], params: [], ast: null };

/** The member chain `a.b.c` a node is, or null (an index or call breaks it). */
function chainOf(node: ExprNode): string[] | null {
  const out: string[] = [];
  let n: ExprNode = node;
  while (n.type === 'Member') {
    out.unshift(n.property);
    n = n.object;
  }
  if (n.type !== 'Identifier') return null;
  out.unshift(n.name);
  return out;
}

function children(n: ExprNode): ExprNode[] {
  switch (n.type) {
    case 'Member':
      return [n.object];
    case 'Index':
      return [n.object, n.index];
    case 'Call':
      return [...n.args];
    case 'Unary':
      return [n.operand];
    case 'Binary':
      return [n.left, n.right];
    case 'Conditional':
      return [n.test, n.consequent, n.alternate];
    case 'List':
      return [...n.items];
    case 'Object':
      return n.entries.map((e) => e.value);
    default:
      return [];
  }
}

/** Data paths (up to the field) and params an expression reads. Cached by source. */
export function expressionRefs(source: string): ExprRefs {
  const hit = refsCache.get(source);
  if (hit !== undefined) return hit;
  const parsed = parse(source);
  if (!parsed.ok) return EMPTY_REFS;
  const data = new Set<string>();
  const params = new Set<string>();
  const visit = (n: ExprNode): void => {
    if (n.type === 'Member') {
      const chain = chainOf(n);
      if (chain !== null) {
        if (chain[0] === 'data' && chain.length >= 2) data.add(chain.slice(0, 3).join('.'));
        else if (chain[0] === 'param' && chain[1] !== undefined) params.add(chain[1]);
        return;
      }
    }
    for (const c of children(n)) visit(c);
  };
  visit(parsed.ast);
  const refs: ExprRefs = { data: [...data], params: [...params], ast: parsed.ast };
  if (refsCache.size > 20_000) refsCache.clear();
  refsCache.set(source, refs);
  return refs;
}

/** The state `state.<group> == '<name>'` (also inside `&&`) asks for, or null. */
export function stateCondition(source: string, group: string): string | null {
  const ast = expressionRefs(source).ast;
  if (ast === null) return null;
  const find = (n: ExprNode): string | null => {
    if (n.type !== 'Binary') return null;
    if (n.operator === '&&') return find(n.left) ?? find(n.right);
    if (n.operator !== '==') return null;
    for (const [a, b] of [
      [n.left, n.right],
      [n.right, n.left],
    ] as const) {
      const chain = a.type === 'Member' ? chainOf(a) : null;
      if (chain?.length === 2 && chain[0] === 'state' && chain[1] === group) {
        if (b.type === 'StringLiteral') return b.value;
      }
    }
    return null;
  };
  return find(ast);
}

/** The expression of a bound value (`{ "$bind": "…" }`), or undefined. */
function boundExpr(v: unknown): string | undefined {
  return isJsonObject(v) ? str(v['$bind']) : undefined;
}

// ---- one document ---------------------------------------------------------------------------------

interface RawAction {
  action: JsonObject;
  at: JsonPath;
  /** `when` conditions on the way to the action (trigger, then `if` branches taken as true). */
  conds: readonly string[];
  afterMs: number;
}

interface RawTrigger {
  trigger: MapTrigger;
  actions: readonly RawAction[];
  when: string | undefined;
  /** `dataChanged`: the watched path. */
  watched: string | undefined;
}

interface ParamBinding {
  nodeId: string;
  placed: DocId;
  param: string;
  data: readonly string[];
  at: JsonPath;
}

interface DocFacts {
  groups: MapGroup[];
  triggers: RawTrigger[];
  bindings: ParamBinding[];
  /** Documents placed by the document's `instance`/`viewport3d` nodes (one per node). */
  places: DocId[];
}

const factsCache = new WeakMap<object, DocFacts>();

function groupsOf(doc: Doc): MapGroup[] {
  const list = doc.data['stateGroups'];
  if (!Array.isArray(list)) return [];
  const out: MapGroup[] = [];
  list.forEach((g, gi) => {
    if (!isJsonObject(g)) return;
    const name = str(g['name']);
    if (name === undefined) return;
    const states: MapState[] = [];
    const rawStates = g['states'];
    if (Array.isArray(rawStates)) {
      for (const s of rawStates) {
        if (!isJsonObject(s) || str(s['name']) === undefined) continue;
        const o = s['overrides'];
        states.push({ name: s['name'] as string, overrides: Array.isArray(o) ? o.length : 0 });
      }
    }
    const rules: MapRule[] = [];
    const auto = g['auto'];
    if (Array.isArray(auto)) {
      auto.forEach((r, ri) => {
        if (!isJsonObject(r)) return;
        const when = str(r['when']) ?? '';
        const refs = expressionRefs(when);
        rules.push({
          when,
          state: str(r['state']) ?? '',
          reads: refs.data,
          params: refs.params,
          at: ['stateGroups', gi, 'auto', ri],
        });
      });
    }
    const initial = str(g['initial']) ?? states[0]?.name ?? '';
    const transition = g['transition'];
    const duration = isJsonObject(transition) ? transition['durationMs'] : undefined;
    const isAuto = Array.isArray(auto) && auto.length > 0;
    out.push({
      key: `${doc.id}#${name}`,
      id: str(g['id']) ?? '',
      docId: doc.id,
      name,
      auto: isAuto,
      initial,
      states,
      rules,
      otherwise: isAuto ? (str(g['autoElse']) ?? initial) : undefined,
      durationMs: typeof duration === 'number' ? duration : 0,
      at: ['stateGroups', gi],
    });
  });
  return out;
}

/** Actions of a list and its `if` branches, with the conditions and waits before each. */
function collectActions(
  list: unknown,
  path: JsonPath,
  conds: readonly string[],
  waited: number,
  out: RawAction[],
): void {
  if (!Array.isArray(list)) return;
  let wait = waited;
  list.forEach((a, i) => {
    if (!isJsonObject(a) || a['disabled'] === true) return;
    const at = [...path, i];
    out.push({ action: a, at, conds, afterMs: wait });
    if (a['action'] === 'if') {
      const when = str(a['when']);
      collectActions(a['then'], [...at, 'then'], when ? [...conds, when] : conds, wait, out);
      collectActions(a['else'], [...at, 'else'], conds, wait, out);
    } else if (a['action'] === 'wait' && typeof a['ms'] === 'number') {
      wait += a['ms'];
    }
  });
}

function shortData(path: string | undefined): string {
  return path === undefined ? '?' : path.replace(/^data\./, '');
}

/** Short words for what fires a trigger. */
function causeOf(t: JsonObject, nodeName: string | null): string {
  const on = str(t['on']) ?? '?';
  switch (on) {
    case 'dataChanged':
      return `${shortData(str(t['path']))} changes`;
    case 'stateEntered':
      return `enters ${str(t['state']) ?? str(t['group']) ?? 'a state'}`;
    case 'stateExited':
      return `leaves ${str(t['state']) ?? str(t['group']) ?? 'a state'}`;
    case 'timer':
      return `timer ${str(t['timer']) ?? ''}`.trim();
    case 'keyDown':
    case 'keyUp':
      return `key ${str(t['key']) ?? ''}`.trim();
    case 'overlayClosed':
      return 'an overlay closes';
    case 'animationEnd':
      return `${str(t['animation']) ?? 'an animation'} ends`;
    default:
      return nodeName !== null ? `${nodeName} · ${on}` : on;
  }
}

/** What matters to the map in one document. Cached by the document's data. */
function factsOf(doc: Doc): DocFacts {
  const hit = factsCache.get(doc.data);
  if (hit !== undefined) return hit;
  const data = doc.data as JsonObject;
  const names = new Map<string, string>();
  const bindings: ParamBinding[] = [];
  const places: DocId[] = [];
  walkNodes(data, (node, loc) => {
    const id = str(node['id']);
    if (id === undefined) return;
    names.set(id, str(node['name']) ?? id);
    const placed =
      node['type'] === 'instance'
        ? str(node['component'])
        : node['type'] === 'viewport3d'
          ? str(node['scene'])
          : undefined;
    if (placed === undefined) return;
    places.push(placed);
    const params = node['params'];
    if (!isJsonObject(params)) return;
    for (const [param, v] of Object.entries(params)) {
      const expr = boundExpr(v);
      const reads = expr === undefined ? [] : expressionRefs(expr).data;
      if (reads.length > 0)
        bindings.push({
          nodeId: id,
          placed,
          param,
          data: reads,
          at: [...loc.path, 'params', param],
        });
    }
  });
  const triggers: RawTrigger[] = [];
  walkTriggers(data, ({ trigger, path, nodeId }) => {
    const actions: RawAction[] = [];
    const when = str(trigger['when']);
    collectActions(trigger['do'], [...path, 'do'], when ? [when] : [], 0, actions);
    const nodeName = nodeId === null ? null : (names.get(nodeId) ?? nodeId);
    const on = str(trigger['on']) ?? '';
    const list = trigger['do'];
    const t: MapTrigger = {
      key: `${doc.id}:${toPointer(path)}`,
      docId: doc.id,
      nodeId,
      nodeName,
      on,
      cause: causeOf(trigger, nodeName),
      ...(str(trigger['group']) !== undefined ? { group: trigger['group'] as string } : {}),
      ...(str(trigger['state']) !== undefined ? { state: trigger['state'] as string } : {}),
      actions: Array.isArray(list) ? list.filter(isJsonObject) : [],
      data: trigger,
      at: path,
    };
    triggers.push({ trigger: t, actions, when, watched: str(trigger['path']) });
  });
  const facts: DocFacts = { groups: groupsOf(doc), triggers, bindings, places };
  factsCache.set(doc.data, facts);
  return facts;
}

// ---- the project ------------------------------------------------------------------------------------

/** The state map of a project. */
export function buildStateMap(snapshot: ProjectSnapshot): StateMap {
  const hosts = snapshot.listDocs().filter((d) => HOST_KINDS.has(d.kind));
  const facts = new Map<DocId, DocFacts>(hosts.map((d) => [d.id, factsOf(d)]));
  const groups = new Map<string, MapGroup>();
  for (const f of facts.values()) for (const g of f.groups) groups.set(g.key, g);
  const uses = new Map<DocId, number>();
  for (const f of facts.values()) for (const p of f.places) uses.set(p, (uses.get(p) ?? 0) + 1);

  const links: MapLink[] = [];
  const triggers = new Map<string, MapTrigger>();
  /** Stable across rebuilds: the action or expression, and what it reaches. */
  const linkId = (kind: string, site: DocId, at: JsonPath, to: string): string =>
    `${kind}|${site}|${toPointer(at)}|${to}`;

  for (const doc of hosts) {
    const f = facts.get(doc.id)!;
    for (const raw of f.triggers) {
      const t = raw.trigger;
      const before = links.length;
      for (const { action: a, at, conds, afterMs } of raw.actions) {
        const kind = a['action'];
        if (kind === 'setState' || kind === 'cycleState') {
          const groupName = str(a['group']);
          const target = str(a['target']);
          const targetId =
            target === undefined || target === '' ? doc.id : targetDocOf(snapshot, doc.id, target);
          if (groupName === undefined || targetId === undefined) continue;
          const group = groups.get(`${targetId}#${groupName}`);
          if (group === undefined) continue;
          const cycle = kind === 'cycleState';
          let from: string | null = null;
          if (!cycle && targetId === doc.id) {
            for (const c of conds) from ??= stateCondition(c, groupName);
            if (from === null && t.on === 'stateEntered' && t.group === groupName)
              from = t.state ?? null;
          }
          links.push({
            kind: 'state',
            id: linkId('state', doc.id, at, group.key),
            site: doc.id,
            at,
            trigger: t.key,
            group: group.key,
            state: cycle ? null : (str(a['state']) ?? null),
            from,
            cycle,
            afterMs,
            ignored: group.auto,
          });
        } else if (kind === 'setData') {
          const path = str(a['path']);
          if (path === undefined || !path.startsWith('data.')) continue;
          links.push({
            kind: 'write',
            id: linkId('write', doc.id, at, path),
            site: doc.id,
            at,
            trigger: t.key,
            data: path.split('.').slice(0, 3).join('.'),
            afterMs,
          });
        } else if (kind === 'openOverlay') {
          const component = str(a['component']);
          if (component === undefined || snapshot.getDoc(component) === undefined) continue;
          links.push({
            kind: 'open',
            id: linkId('open', doc.id, at, component),
            site: doc.id,
            at,
            trigger: t.key,
            doc: component,
          });
        }
      }
      const acts = links.length > before;
      if (acts) {
        // What the trigger waits for, when it acts: a data change, or data in its conditions.
        const watched = raw.watched;
        if (t.on === 'dataChanged' && watched?.startsWith('data.')) {
          links.push({
            kind: 'read',
            id: linkId('read', doc.id, [...t.at, 'path'], watched),
            site: doc.id,
            at: [...t.at, 'path'],
            data: watched.split('.').slice(0, 3).join('.'),
            what: 'dataChanged',
            trigger: t.key,
          });
        }
        const conds = new Set<string>();
        if (raw.when !== undefined) conds.add(raw.when);
        for (const a of raw.actions) for (const c of a.conds) conds.add(c);
        const condData = new Set<string>();
        for (const c of conds) for (const d of expressionRefs(c).data) condData.add(d);
        {
          for (const d of condData) {
            links.push({
              kind: 'read',
              id: linkId('condition', doc.id, t.at, d),
              site: doc.id,
              at: t.at,
              data: d,
              what: 'condition',
              trigger: t.key,
            });
          }
        }
      }
      if (acts || t.on === 'stateEntered' || t.on === 'stateExited') triggers.set(t.key, t);
    }
    // Automatic rules that read data.
    for (const g of f.groups) {
      g.rules.forEach((r, ri) => {
        for (const d of r.reads) {
          links.push({
            kind: 'read',
            id: linkId('rule', doc.id, r.at, d),
            site: doc.id,
            at: r.at,
            data: d,
            what: 'rule',
            group: g.key,
            rule: ri,
          });
        }
      });
    }
    // Instance params bound to data, read by the component's automatic rules.
    for (const b of f.bindings) {
      const inner = facts.get(b.placed);
      if (inner === undefined) continue;
      for (const g of inner.groups) {
        const ri = g.rules.findIndex((r) => r.params.includes(b.param));
        if (ri < 0) continue;
        for (const d of b.data) {
          links.push({
            kind: 'read',
            id: linkId('param', doc.id, b.at, `${d}|${g.key}`),
            site: doc.id,
            at: b.at,
            data: d,
            what: 'param',
            group: g.key,
            rule: ri,
            param: b.param,
          });
        }
      }
    }
  }

  const docs: MapDoc[] = hosts.map((d) => {
    const n = uses.get(d.id) ?? 0;
    return {
      id: d.id,
      kind: d.kind,
      name: str(d.data['name']) ?? d.path,
      path: d.path,
      groups: facts.get(d.id)!.groups,
      uses: n,
      shared: d.kind === 'component' && n >= 2,
    };
  });

  const dataPaths = new Set<string>();
  for (const l of links) if (l.kind === 'write' || l.kind === 'read') dataPaths.add(l.data);
  const data = [...dataPaths].sort().map((p) => dataInfo(snapshot, p));
  return { docs, groups, triggers, data, links };
}

function dataInfo(snapshot: ProjectSnapshot, path: string): MapData {
  const [, source = '', field = ''] = path.split('.');
  const doc = snapshot.listDocs('data').find((d) => d.data['name'] === source);
  const fields = doc?.data['fields'];
  const def = isJsonObject(fields) ? fields[field] : undefined;
  if (!isJsonObject(def)) return { path, source, field, kind: 'unknown', simulated: false };
  const kind = str(def['kind']) ?? 'value';
  const value = def['value'] !== undefined ? def['value'] : def['designValue'];
  return {
    path,
    source,
    field,
    kind,
    simulated: kind !== 'value',
    ...(str(def['type']) !== undefined ? { type: def['type'] as string } : {}),
    ...(value !== undefined ? { value } : {}),
  };
}

// ---- problems ---------------------------------------------------------------------------------------

/** States nothing reaches, and automatic rules worked out twice (info, 07 § 7.22). */
export function stateMapProblems(map: StateMap): Problem[] {
  const out: Problem[] = [];
  const docName = new Map(map.docs.map((d) => [d.id, d.name]));
  const files = new Map(map.docs.map((d) => [d.id, d.path]));
  const fileOf = (id: string): { file?: string } => {
    const f = files.get(id);
    return f === undefined ? {} : { file: f };
  };
  const reached = new Map<string, Set<string> | 'all'>();
  for (const l of map.links) {
    if (l.kind !== 'state' || l.ignored) continue;
    if (l.cycle || l.state === null) reached.set(l.group, 'all');
    else {
      const r = reached.get(l.group);
      if (r === 'all') continue;
      if (r === undefined) reached.set(l.group, new Set([l.state]));
      else r.add(l.state);
    }
  }
  for (const g of map.groups.values()) {
    const r = reached.get(g.key);
    if (r === 'all') continue;
    const ok = new Set<string>(g.auto ? g.rules.map((x) => x.state) : (r ?? []));
    ok.add(g.auto ? (g.otherwise ?? g.initial) : g.initial);
    g.states.forEach((s, si) => {
      if (ok.has(s.name)) return;
      out.push({
        severity: 'info',
        code: STATE_MAP_CODES.unreachableState,
        message: g.auto
          ? `No rule of group "${g.name}" chooses state "${s.name}"`
          : `Nothing sets state "${s.name}" of group "${g.name}"`,
        docId: g.docId,
        path: toPointer([...g.at, 'states', si]),
        ...fileOf(g.docId),
      });
    });
  }
  // The same rules, from data values only, in two documents.
  const seen = new Map<string, MapGroup>();
  for (const d of map.docs) {
    for (const g of d.groups) {
      if (!g.auto) continue;
      const dataOnly = g.rules.every((r) => {
        const ast = expressionRefs(r.when).ast;
        return ast !== null && r.reads.length > 0 && onlyDataRoots(ast);
      });
      if (!dataOnly) continue;
      const sig = JSON.stringify([
        g.rules.map((r) => [r.when.replace(/\s+/g, ''), r.state]),
        g.otherwise,
      ]);
      const first = seen.get(sig);
      if (first === undefined) {
        seen.set(sig, g);
        continue;
      }
      if (first.docId === g.docId) continue;
      out.push({
        severity: 'info',
        code: STATE_MAP_CODES.sameRules,
        message: `Group "${g.name}" has the same rules as ${docName.get(first.docId) ?? first.docId} › ${first.name}`,
        docId: g.docId,
        path: toPointer([...g.at, 'auto']),
        ...fileOf(g.docId),
      });
    }
  }
  return out;
}

/** True if every root an expression reads is `data` (no params, nodes, states or `self`). */
function onlyDataRoots(ast: ExprNode): boolean {
  let ok = true;
  const visit = (n: ExprNode): void => {
    if (!ok) return;
    if (n.type === 'Identifier' && n.name !== 'data' && n.name !== 'PI') ok = false;
    for (const c of children(n)) visit(c);
  };
  visit(ast);
  return ok;
}
