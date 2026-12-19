/**
 * State group commands for the States panel (07 § 7.5, 03 § 3.4) and *recording*: while a state
 * is pinned, prop edits become overrides of that state (`recordPropChanges`).
 *
 * Groups are addressed by their `sg_…` id (stable), states by name within the group.
 *
 * **Renames rewrite references.** `renameStateGroup` updates `state.<name>` reads in the
 * document's expressions (on the expr AST), `setState`/`cycleState` `group` arguments that act
 * on this document (no `target` in the document itself, or a `target` in any document that
 * reaches an instance/viewport of it) and the `group` filter of `stateEntered`/`stateExited`
 * triggers in the document. `renameState` updates the group's `initial`, `autoElse`,
 * `transitions[].from/to` and `auto[].state`, literal `setState` `state` arguments acting on the
 * group, `state` filters of the document's state triggers for that group (or without a `group`
 * filter when no other group has a state of that name), and string comparisons
 * `state.<group> == '<name>'` / `!=` in the document's expressions. Other string literals are
 * not rewritten (a binding computing a state name is left alone).
 *
 * **Removals.** `removeStateGroup` leaves references for validation to report, like removing a
 * node or param. `removeState` keeps the group consistent: `initial` moves to the first
 * remaining state, and an `autoElse`, transition rules and auto rules naming the removed state
 * are dropped. References from actions and triggers are left for validation.
 */
import { applyLeafEdits } from './draft-utils';
import { baseData, draftData, locate, type CommandWithResult, type PropChange } from './commands';
import {
  findLeafEdits,
  isExpressionKey,
  renameStateGroupInExpression,
  renameStateInExpression,
  type LeafEdit,
} from './expr-rewrite';
import { ID_PREFIX, generateUniqueId, isIdentifier, isValidId, uniqueName, type Rng } from './ids';
import { cloneJson, deepEqual, isJsonObject, toPointer, type JsonPath } from './json';
import { targetDocOf, walkActions, walkTriggers } from './logic-walk';
import { propDef } from './props-info';
import type { Command, DocId, DraftProject, JsonObject, JsonValue } from './types';

/** Which field of a node a state override sets (03 § 3.4). */
export type OverrideKey = { prop: string } | { param: string };

/**
 * A change to record into a pinned state: the shape `setProps` takes. `param: true` makes it a
 * param override of an instance/viewport3d node; without it, a name that is not a prop of such a
 * node but a param of its placed document is taken as a param. `value: undefined` removes the
 * override (the state stops overriding it).
 */
export interface RecordedChange extends PropChange {
  param?: boolean;
}

/** A state transition timing (`durationMs`, `easing`, `delayMs`; 03 § 3.4). */
export type StateTiming = Readonly<Record<string, JsonValue>>;

/** An automatic-group rule (03 § 3.4). */
export interface AutoRule {
  when: string;
  state: string;
}

const HOST_KINDS = new Set(['screen', 'component', 'scene3d']);
const TIMING_KEYS = new Set(['durationMs', 'easing', 'delayMs']);
const STATE_EVENTS = new Set(['stateEntered', 'stateExited']);

function str(v: unknown): string | undefined {
  return typeof v === 'string' ? v : undefined;
}

function checkHost(draft: DraftProject, docId: DocId): void {
  const doc = draft.base.getDoc(docId);
  if (doc === undefined) throw new Error(`No document "${docId}"`);
  if (!HOST_KINDS.has(doc.kind)) throw new Error(`A ${doc.kind} document has no state groups`);
}

function groupsOf(data: JsonObject): unknown[] {
  const groups = data['stateGroups'];
  return Array.isArray(groups) ? groups : [];
}

/** Index and object of a group (by id) in a document's data; throws if missing. */
function groupIn(data: JsonObject, groupId: string): { index: number; group: JsonObject } {
  const groups = groupsOf(data);
  const index = groups.findIndex((g) => isJsonObject(g) && g['id'] === groupId);
  const group = groups[index];
  if (index < 0 || !isJsonObject(group)) throw new Error(`No state group "${groupId}"`);
  return { index, group };
}

function statesOf(group: JsonObject): unknown[] {
  const states = group['states'];
  return Array.isArray(states) ? states : [];
}

function stateNames(group: JsonObject): string[] {
  return statesOf(group)
    .map((s) => (isJsonObject(s) ? str(s['name']) : undefined))
    .filter((n): n is string => n !== undefined);
}

function stateIn(group: JsonObject, name: string): { index: number; state: JsonObject } {
  const states = statesOf(group);
  const index = states.findIndex((s) => isJsonObject(s) && s['name'] === name);
  const state = states[index];
  if (index < 0 || !isJsonObject(state))
    throw new Error(`State group "${String(group['name'])}" has no state "${name}"`);
  return { index, state };
}

/** Base data, draft data and the group in both (same index). */
function groupViews(
  draft: DraftProject,
  docId: DocId,
  groupId: string,
): { base: JsonObject; doc: JsonObject; baseGroup: JsonObject; group: JsonObject; index: number } {
  checkHost(draft, docId);
  const base = baseData(draft, docId);
  const { index, group: baseGroup } = groupIn(base, groupId);
  const doc = draftData(draft, docId);
  const group = groupsOf(doc)[index] as JsonObject;
  return { base, doc, baseGroup, group, index };
}

function groupLabel(group: JsonObject): string {
  return str(group['name']) ?? 'state group';
}

function withCoalesce(cmd: Command, coalesceKey: string | undefined): Command {
  if (coalesceKey !== undefined) cmd.coalesceKey = coalesceKey;
  return cmd;
}

function checkTiming(timing: StateTiming): JsonObject {
  for (const k of Object.keys(timing))
    if (!TIMING_KEYS.has(k)) throw new Error(`Unknown transition field "${k}"`);
  return cloneJson(timing as JsonObject);
}

function checkStateName(name: string): void {
  if (typeof name !== 'string' || name === '') throw new Error('A state needs a non-empty name');
}

const clampIndex = (i: number | undefined, length: number): number =>
  i === undefined ? length : Math.max(0, Math.min(Math.trunc(i), length));

/** Collects leaf edits per document, ignoring repeated paths. */
class EditSet {
  private readonly byDoc = new Map<DocId, Map<string, LeafEdit>>();

  add(docId: DocId, path: JsonPath, value: string): void {
    let m = this.byDoc.get(docId);
    if (m === undefined) {
      m = new Map();
      this.byDoc.set(docId, m);
    }
    m.set(toPointer(path), { path, value });
  }

  addAll(docId: DocId, edits: readonly LeafEdit[]): void {
    for (const e of edits) this.add(docId, e.path, e.value);
  }

  apply(draft: DraftProject): void {
    for (const [docId, m] of this.byDoc) applyLeafEdits(draftData(draft, docId), [...m.values()]);
  }
}

/**
 * Calls `fn` for every `setState`/`cycleState` action in the project that acts on a group of
 * `docId`: without `target` in `docId` itself, or with a `target` reaching a placement of it.
 */
function eachStateAction(
  draft: DraftProject,
  docId: DocId,
  fn: (action: JsonObject, path: JsonPath, inDoc: DocId) => void,
): void {
  for (const doc of draft.base.listDocs()) {
    if (!HOST_KINDS.has(doc.kind)) continue;
    walkActions(doc.data, (a, path) => {
      if (a['action'] !== 'setState' && a['action'] !== 'cycleState') return;
      const target = str(a['target']);
      const reached = target === undefined ? doc.id : targetDocOf(draft.base, doc.id, target);
      if (reached === docId) fn(a, path, doc.id);
    });
  }
}

// ---- groups ----------------------------------------------------------------------------------

/**
 * Adds a state group (03 § 3.4) at `index` (default: last, i.e. highest priority). `name` must
 * be an identifier; a name another group has is auto-suffixed (`mode_2`). States default to
 * `["default"]`, `initial` to the first state. The result holds the new `sg_…` id and the name.
 */
export function addStateGroup(
  docId: DocId,
  name: string,
  opts: {
    states?: readonly string[];
    initial?: string;
    id?: string;
    rng?: Rng;
    index?: number;
  } = {},
): CommandWithResult<{ groupId: string; name: string }> {
  if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid state group name`);
  const states = [...(opts.states ?? ['default'])];
  if (states.length === 0) throw new Error('A state group needs at least one state');
  states.forEach(checkStateName);
  if (new Set(states).size !== states.length) throw new Error('State names must be unique');
  const initial = opts.initial ?? (states[0] as string);
  if (!states.includes(initial)) throw new Error(`No state "${initial}" to start in`);
  const result = { groupId: '', name: '' };
  return {
    label: `Add state group ${name}`,
    result,
    run(draft) {
      checkHost(draft, docId);
      const groups = groupsOf(baseData(draft, docId));
      const ids = new Set(groups.map((g) => (isJsonObject(g) ? g['id'] : undefined)));
      const names = new Set(groups.map((g) => (isJsonObject(g) ? g['name'] : undefined)));
      const id = opts.id ?? generateUniqueId(ID_PREFIX.stateGroup, (x) => ids.has(x), opts.rng);
      if (!isValidId(id, ID_PREFIX.stateGroup) || ids.has(id))
        throw new Error(`Invalid or used state group id "${id}"`);
      const unique = uniqueName(name, (x) => names.has(x));
      this.label = `Add state group ${unique}`;
      const doc = draftData(draft, docId);
      if (!Array.isArray(doc['stateGroups'])) doc['stateGroups'] = [];
      const list = doc['stateGroups'] as JsonValue[];
      list.splice(clampIndex(opts.index, list.length), 0, {
        id,
        name: unique,
        initial,
        states: states.map((s) => ({ name: s, overrides: [] })),
      });
      result.groupId = id;
      result.name = unique;
    },
  };
}

/**
 * Renames a state group and rewrites its references (see the module comment). Throws if another
 * group of the document has the name.
 */
export function renameStateGroup(docId: DocId, groupId: string, name: string): Command {
  if (!isIdentifier(name)) throw new Error(`"${name}" is not a valid state group name`);
  return {
    label: `Rename state group to ${name}`,
    run(draft) {
      const { base, baseGroup, index } = groupViews(draft, docId, groupId);
      const from = str(baseGroup['name']);
      if (from === undefined || from === name) return;
      if (groupsOf(base).some((g) => isJsonObject(g) && g['name'] === name))
        throw new Error(`State group "${name}" already exists`);
      this.label = `Rename state group ${from} to ${name}`;
      const edits = new EditSet();
      edits.add(docId, ['stateGroups', index, 'name'], name);
      edits.addAll(
        docId,
        findLeafEdits(base, (v, k) =>
          isExpressionKey(k) ? renameStateGroupInExpression(v, from, name) : undefined,
        ),
      );
      walkTriggers(base, ({ trigger, path }) => {
        if (STATE_EVENTS.has(String(trigger['on'])) && trigger['group'] === from)
          edits.add(docId, [...path, 'group'], name);
      });
      eachStateAction(draft, docId, (a, path, inDoc) => {
        if (a['group'] === from) edits.add(inDoc, [...path, 'group'], name);
      });
      edits.apply(draft);
    },
  };
}

/** Removes a state group. References to it are left for validation to report. */
export function removeStateGroup(docId: DocId, groupId: string): Command {
  return {
    label: 'Delete state group',
    run(draft) {
      const { doc, baseGroup, index } = groupViews(draft, docId, groupId);
      this.label = `Delete state group ${groupLabel(baseGroup)}`;
      const list = doc['stateGroups'] as JsonValue[];
      list.splice(index, 1);
      if (list.length === 0) delete doc['stateGroups'];
    },
  };
}

/**
 * Moves a group in the priority order (03 § 3.4: later groups win). `index` is an insertion
 * point in the current list (insert before the group now at that index; the length: last).
 */
export function moveStateGroup(docId: DocId, groupId: string, index: number): Command {
  return {
    label: 'Reorder state groups',
    run(draft) {
      const { base, doc, baseGroup, index: from } = groupViews(draft, docId, groupId);
      this.label = `Move state group ${groupLabel(baseGroup)}`;
      let to = clampIndex(index, groupsOf(base).length);
      if (to === from || to === from + 1) return;
      if (to > from) to--;
      const list = doc['stateGroups'] as JsonValue[];
      list.splice(from, 1);
      list.splice(to, 0, baseGroup);
    },
  };
}

// ---- states ----------------------------------------------------------------------------------

/**
 * Adds a state to a group at `index` (default: last; order matters for `cycleState`). With
 * `copyFrom`, the new state starts with a copy of that state's overrides.
 */
export function addState(
  docId: DocId,
  groupId: string,
  name: string,
  opts: { index?: number; copyFrom?: string } = {},
): Command {
  checkStateName(name);
  return {
    label: `Add state ${name}`,
    run(draft) {
      const { baseGroup, group } = groupViews(draft, docId, groupId);
      if (stateNames(baseGroup).includes(name))
        throw new Error(`State group "${groupLabel(baseGroup)}" already has a state "${name}"`);
      const overrides =
        opts.copyFrom === undefined
          ? []
          : cloneJson((stateIn(baseGroup, opts.copyFrom).state['overrides'] ?? []) as JsonValue[]);
      const states = group['states'] as JsonValue[];
      states.splice(clampIndex(opts.index, states.length), 0, { name, overrides });
    },
  };
}

/** Moves a state within its group (insertion point in the current list, like `moveStateGroup`). */
export function moveState(docId: DocId, groupId: string, name: string, index: number): Command {
  return {
    label: `Move state ${name}`,
    run(draft) {
      const { baseGroup, group } = groupViews(draft, docId, groupId);
      const { index: from, state } = stateIn(baseGroup, name);
      let to = clampIndex(index, statesOf(baseGroup).length);
      if (to === from || to === from + 1) return;
      if (to > from) to--;
      const states = group['states'] as JsonValue[];
      states.splice(from, 1);
      states.splice(to, 0, state);
    },
  };
}

/** Renames a state and rewrites its references (see the module comment). */
export function renameState(docId: DocId, groupId: string, from: string, to: string): Command {
  checkStateName(to);
  return {
    label: `Rename state ${from} to ${to}`,
    run(draft) {
      const { base, baseGroup, index: gi } = groupViews(draft, docId, groupId);
      const { index: si } = stateIn(baseGroup, from);
      if (from === to) return;
      if (stateNames(baseGroup).includes(to))
        throw new Error(`State group "${groupLabel(baseGroup)}" already has a state "${to}"`);
      const gname = str(baseGroup['name']) ?? '';
      const gp: JsonPath = ['stateGroups', gi];
      const edits = new EditSet();
      edits.add(docId, [...gp, 'states', si, 'name'], to);
      if (baseGroup['initial'] === from) edits.add(docId, [...gp, 'initial'], to);
      if (baseGroup['autoElse'] === from) edits.add(docId, [...gp, 'autoElse'], to);
      const rules = baseGroup['transitions'];
      if (Array.isArray(rules)) {
        rules.forEach((r, ri) => {
          if (!isJsonObject(r)) return;
          for (const k of ['from', 'to'])
            if (r[k] === from) edits.add(docId, [...gp, 'transitions', ri, k], to);
        });
      }
      const auto = baseGroup['auto'];
      if (Array.isArray(auto)) {
        auto.forEach((r, ri) => {
          if (isJsonObject(r) && r['state'] === from)
            edits.add(docId, [...gp, 'auto', ri, 'state'], to);
        });
      }
      const elsewhere = groupsOf(base).some(
        (g, i) => i !== gi && isJsonObject(g) && stateNames(g).includes(from),
      );
      walkTriggers(base, ({ trigger, path }) => {
        if (!STATE_EVENTS.has(String(trigger['on'])) || trigger['state'] !== from) return;
        const group = trigger['group'];
        if (group === gname || (group === undefined && !elsewhere))
          edits.add(docId, [...path, 'state'], to);
      });
      edits.addAll(
        docId,
        findLeafEdits(base, (v, k) =>
          isExpressionKey(k) ? renameStateInExpression(v, gname, from, to) : undefined,
        ),
      );
      eachStateAction(draft, docId, (a, path, inDoc) => {
        if (a['action'] === 'setState' && a['group'] === gname && a['state'] === from)
          edits.add(inDoc, [...path, 'state'], to);
      });
      edits.apply(draft);
    },
  };
}

/**
 * Removes a state (a group keeps at least one). `initial` moves to the first remaining state;
 * `autoElse`, transition rules and auto rules naming it are dropped. Actions and triggers that
 * name it are left for validation to report.
 */
export function removeState(docId: DocId, groupId: string, name: string): Command {
  return {
    label: `Delete state ${name}`,
    run(draft) {
      const { baseGroup, group } = groupViews(draft, docId, groupId);
      const { index } = stateIn(baseGroup, name);
      if (statesOf(baseGroup).length === 1)
        throw new Error('A state group needs at least one state');
      const states = group['states'] as JsonValue[];
      states.splice(index, 1);
      if (group['initial'] === name) {
        const first = states[0];
        group['initial'] = isJsonObject(first) ? String(first['name']) : '';
      }
      if (group['autoElse'] === name) delete group['autoElse'];
      for (const [key, field] of [
        ['transitions', ['from', 'to']],
        ['auto', ['state']],
      ] as const) {
        const list = group[key];
        if (!Array.isArray(list)) continue;
        for (let i = list.length - 1; i >= 0; i--) {
          const r = list[i];
          if (isJsonObject(r) && field.some((f) => r[f] === name)) list.splice(i, 1);
        }
        if (list.length === 0) delete group[key];
      }
    },
  };
}

/** Sets the state a group starts in (03 § 3.4 `initial`). */
export function setInitialState(docId: DocId, groupId: string, state: string): Command {
  return {
    label: `Set initial state to ${state}`,
    run(draft) {
      const { baseGroup, group } = groupViews(draft, docId, groupId);
      stateIn(baseGroup, state);
      if (group['initial'] !== state) group['initial'] = state;
    },
  };
}

/**
 * Sets the group's default transition (`{ durationMs?, easing?, delayMs? }`); `undefined`
 * removes it (instant changes). Pass a `coalesceKey` while a field keeps focus.
 */
export function setStateGroupTransition(
  docId: DocId,
  groupId: string,
  timing: StateTiming | undefined,
  opts: { coalesceKey?: string } = {},
): Command {
  const value = timing === undefined ? undefined : checkTiming(timing);
  return withCoalesce(
    {
      label: 'Change state transition',
      run(draft) {
        const { group } = groupViews(draft, docId, groupId);
        if (value === undefined) {
          if (Object.hasOwn(group, 'transition')) delete group['transition'];
        } else if (!deepEqual(group['transition'], value)) group['transition'] = cloneJson(value);
      },
    },
    opts.coalesceKey,
  );
}

/**
 * Sets the specific transition for `from` → `to` (state names or `"*"`; 03 § 3.4), or removes it
 * with `undefined`. An existing rule for the pair keeps its place unless `index` is given (the
 * first matching rule wins, so order matters); a new one goes to `index` (default: last).
 */
export function setStateTransitionRule(
  docId: DocId,
  groupId: string,
  from: string,
  to: string,
  timing: StateTiming | undefined,
  opts: { index?: number; coalesceKey?: string } = {},
): Command {
  const value = timing === undefined ? undefined : checkTiming(timing);
  return withCoalesce(
    {
      label:
        value === undefined
          ? `Remove transition ${from} → ${to}`
          : `Set transition ${from} → ${to}`,
      run(draft) {
        const { baseGroup, group } = groupViews(draft, docId, groupId);
        const names = stateNames(baseGroup);
        for (const s of [from, to])
          if (s !== '*' && !names.includes(s))
            throw new Error(`State group "${groupLabel(baseGroup)}" has no state "${s}"`);
        if (!Array.isArray(group['transitions'])) {
          if (value === undefined) return;
          group['transitions'] = [];
        }
        const list = group['transitions'] as JsonValue[];
        const i = list.findIndex((r) => isJsonObject(r) && r['from'] === from && r['to'] === to);
        if (value === undefined) {
          if (i >= 0) list.splice(i, 1);
          if (list.length === 0) delete group['transitions'];
          return;
        }
        const rule: JsonObject = { from, to, ...cloneJson(value) };
        let at = clampIndex(opts.index, list.length);
        if (i >= 0 && (opts.index === undefined || at === i || at === i + 1)) {
          if (!deepEqual(list[i], rule)) list[i] = rule;
          return;
        }
        if (i >= 0) {
          list.splice(i, 1);
          if (at > i) at--;
        }
        list.splice(at, 0, rule);
      },
    },
    opts.coalesceKey,
  );
}

/**
 * Replaces the automatic rules of a group (03 § 3.4): evaluated in order, the first truthy `when`
 * selects its state. An empty list makes the group manual again. Pass a `coalesceKey` while a
 * rule's expression is being typed.
 */
export function setAutoRules(
  docId: DocId,
  groupId: string,
  rules: readonly AutoRule[],
  opts: { coalesceKey?: string } = {},
): Command {
  for (const r of rules)
    if (typeof r.when !== 'string' || r.when === '')
      throw new Error('An auto rule needs a "when" expression');
  return withCoalesce(
    {
      label: 'Change auto rules',
      run(draft) {
        const { baseGroup, group } = groupViews(draft, docId, groupId);
        for (const r of rules) stateIn(baseGroup, r.state);
        const next: JsonObject[] = rules.map((r) => ({ when: r.when, state: r.state }));
        if (next.length === 0) {
          if (Object.hasOwn(group, 'auto')) delete group['auto'];
        } else if (!deepEqual(group['auto'], next)) group['auto'] = next;
      },
    },
    opts.coalesceKey,
  );
}

/**
 * Sets the state of an automatic group when no rule is truthy (`autoElse`); `undefined` removes
 * it (the group then falls back to `initial`).
 */
export function setAutoElse(docId: DocId, groupId: string, state: string | undefined): Command {
  return {
    label: state === undefined ? 'Remove auto fallback state' : `Set auto fallback to ${state}`,
    run(draft) {
      const { baseGroup, group } = groupViews(draft, docId, groupId);
      if (state === undefined) {
        if (Object.hasOwn(group, 'autoElse')) delete group['autoElse'];
        return;
      }
      stateIn(baseGroup, state);
      if (group['autoElse'] !== state) group['autoElse'] = state;
    },
  };
}

// ---- overrides (recording) -------------------------------------------------------------------

const keyField = (key: OverrideKey): 'prop' | 'param' => ('param' in key ? 'param' : 'prop');
const keyName = (key: OverrideKey): string => ('param' in key ? key.param : key.prop);

function isPlacing(node: JsonObject): boolean {
  return node['type'] === 'instance' || node['type'] === 'viewport3d';
}

/** Checks an override's target node and key against the base document. */
function checkOverrideTarget(base: JsonObject, target: string, key: OverrideKey): void {
  const node = locate(base, target).node;
  if (keyName(key) === '') throw new Error('An override needs a prop or param name');
  if ('param' in key && !isPlacing(node))
    throw new Error(
      `Param overrides need an instance or viewport3d node, not ${String(node['type'])}`,
    );
}

function overrideIndex(overrides: readonly unknown[], target: string, key: OverrideKey): number {
  const field = keyField(key);
  const name = keyName(key);
  return overrides.findIndex((o) => isJsonObject(o) && o['target'] === target && o[field] === name);
}

/** Upserts (or with `undefined` removes) one override in a draft state. */
function putOverride(
  state: JsonObject,
  target: string,
  key: OverrideKey,
  value: JsonValue | undefined,
): void {
  const list = Array.isArray(state['overrides']) ? state['overrides'] : undefined;
  const i = list === undefined ? -1 : overrideIndex(list, target, key);
  if (value === undefined) {
    if (list !== undefined && i >= 0) list.splice(i, 1);
    return;
  }
  if (list !== undefined && i >= 0) {
    const o = list[i] as JsonObject;
    if (!deepEqual(o['value'], value)) o['value'] = cloneJson(value);
    return;
  }
  const entry: JsonObject = { target, [keyField(key)]: keyName(key), value: cloneJson(value) };
  if (list === undefined) state['overrides'] = [entry];
  else list.push(entry);
}

/**
 * Sets what a state overrides on a node (03 § 3.4): `{ prop }` for a prop of the node, or
 * `{ param }` for a param of an `instance`/`viewport3d` node's placed document. An existing
 * override of the same target and key gets the new value; otherwise one is appended. Pass a
 * `coalesceKey` for continuous gestures.
 */
export function setStateOverride(
  docId: DocId,
  groupId: string,
  state: string,
  target: string,
  key: OverrideKey,
  value: JsonValue,
  opts: { coalesceKey?: string } = {},
): Command {
  return withCoalesce(
    {
      label: `Change ${keyName(key)} in state ${state}`,
      run(draft) {
        const { base, baseGroup, group } = groupViews(draft, docId, groupId);
        const { index } = stateIn(baseGroup, state);
        checkOverrideTarget(base, target, key);
        putOverride(statesOf(group)[index] as JsonObject, target, key, value);
      },
    },
    opts.coalesceKey,
  );
}

/** Removes a state's override of a node's prop or param; throws if there is none. */
export function removeStateOverride(
  docId: DocId,
  groupId: string,
  state: string,
  target: string,
  key: OverrideKey,
): Command {
  return {
    label: `Remove ${keyName(key)} override from state ${state}`,
    run(draft) {
      const { baseGroup, group } = groupViews(draft, docId, groupId);
      const { index, state: baseState } = stateIn(baseGroup, state);
      const list = Array.isArray(baseState['overrides']) ? baseState['overrides'] : [];
      if (overrideIndex(list, target, key) < 0)
        throw new Error(`State "${state}" does not override ${keyName(key)} of "${target}"`);
      putOverride(statesOf(group)[index] as JsonObject, target, key, undefined);
    },
  };
}

/**
 * *Recording* (07 § 7.5): applies prop edits made while `state` is pinned as overrides of that
 * state instead of authored values. Takes the changes `setProps` takes; see `RecordedChange` for
 * params and `undefined`. The editor routes its prop edits here while a state is pinned. Pass a
 * `coalesceKey` for continuous gestures, as with `setProps`.
 */
export function recordPropChanges(
  docId: DocId,
  groupId: string,
  state: string,
  changes: readonly RecordedChange[],
  opts: { coalesceKey?: string; label?: string } = {},
): Command {
  const names = [...new Set(changes.map((c) => c.prop))];
  return withCoalesce(
    {
      label:
        opts.label ??
        (names.length === 1
          ? `Change ${names[0] ?? ''} in state ${state}`
          : `Change props in state ${state}`),
      run(draft) {
        const { base, baseGroup, group } = groupViews(draft, docId, groupId);
        const { index } = stateIn(baseGroup, state);
        const draftState = statesOf(group)[index] as JsonObject;
        for (const c of changes) {
          const node = locate(base, c.nodeId).node;
          let key: OverrideKey = { prop: c.prop };
          if (c.param === true) key = { param: c.prop };
          else if (isPlacing(node) && propDef(String(node['type']), c.prop) === undefined) {
            const ref = str(node['component']) ?? str(node['scene']);
            const params = ref === undefined ? undefined : draft.base.getDoc(ref)?.data['params'];
            if (isJsonObject(params) && Object.hasOwn(params, c.prop)) key = { param: c.prop };
          }
          checkOverrideTarget(base, c.nodeId, key);
          putOverride(draftState, c.nodeId, key, c.value);
        }
      },
    },
    opts.coalesceKey,
  );
}
