/**
 * Trigger and action commands for the Triggers panel (07 § 7.7, 03 § 3.2–3.3).
 *
 * **Addressing.** A trigger is addressed by `{ docId, nodeId, trigger }`: the host document, the
 * node whose `triggers` hold it (`null` for the document-level `triggers` array) and its index
 * in that array. An action is addressed by the trigger plus an `ActionPath` from the trigger's
 * `do` list: `[2]` is `do[2]`; `[2, 'then', 0]` is the first action of `do[2].then` (an `if`);
 * `[2, 'else', 1]` the second of its `else`. Indexes are positions in the document as it is when
 * the command runs (the editor builds commands from the current snapshot), the same way node
 * commands use node locations. Node ids are stable; indexes shift only through these commands.
 *
 * Moves take the destination as an insertion point in the lists as they are *before* the move
 * (insert before the item now at that index; the list length appends), like `moveNodes`.
 *
 * Commands throw (changing nothing) for a missing document, node, trigger or action, a trigger
 * without an identifier `on`, or an unknown action kind. Argument values are not checked here:
 * validation reports them (03 § 3.3, 04 § 4.6).
 */
import { at, baseData, draftData, locate, type CommandWithResult } from './commands';
import { isIdentifier } from './ids';
import { cloneJson, deepEqual, isJsonObject } from './json';
import { ACTION_KINDS, TRIGGER_FILTERS, filtersOf } from './trigger-events';
import type { Command, DocId, DraftProject, JsonObject, JsonValue } from './types';

/** A trigger: its host document, its node (`null`: document-level triggers) and its index. */
export interface TriggerAddress {
  docId: DocId;
  nodeId: string | null;
  trigger: number;
}

/**
 * Path from a trigger's `do` list to an action: `[i]` is `do[i]`; `[i, 'then', j]` and
 * `[i, 'else', j]` go into the branches of the `if` action `do[i]`, and so on.
 */
export type ActionPath = readonly (number | 'then' | 'else')[];

/** An action: its trigger plus the path to it. */
export interface ActionAddress extends TriggerAddress {
  path: ActionPath;
}

/** Field changes: `undefined` removes a field. */
export type FieldChanges = Readonly<Record<string, JsonValue | undefined>>;

const HOST_KINDS = new Set(['screen', 'component', 'scene3d']);

// ---- shared helpers --------------------------------------------------------------------------

function checkHost(draft: DraftProject, docId: DocId): void {
  const doc = draft.base.getDoc(docId);
  if (doc === undefined) throw new Error(`No document "${docId}"`);
  if (!HOST_KINDS.has(doc.kind)) throw new Error(`A ${doc.kind} document has no triggers`);
}

/** The object holding a `triggers` array: a node, or the document. Base and draft views. */
function holders(
  draft: DraftProject,
  docId: DocId,
  nodeId: string | null,
): { base: JsonObject; draft: JsonObject } {
  checkHost(draft, docId);
  const base = baseData(draft, docId);
  const doc = draftData(draft, docId);
  if (nodeId === null) return { base, draft: doc };
  const loc = locate(base, nodeId);
  return { base: loc.node, draft: at(doc, loc.path) };
}

function triggersOf(holder: JsonObject): JsonValue[] {
  const list = holder['triggers'];
  return Array.isArray(list) ? list : [];
}

function triggerAt(holder: JsonObject, index: number): JsonObject {
  const t = triggersOf(holder)[index];
  if (!isJsonObject(t)) throw new Error(`No trigger ${index}`);
  return t;
}

/** Removes an empty `triggers` array (the serializer omits it anyway; keeps data tidy). */
function tidyTriggers(holder: JsonObject): void {
  const list = holder['triggers'];
  if (Array.isArray(list) && list.length === 0) delete holder['triggers'];
}

function triggerName(t: JsonObject): string {
  return typeof t['on'] === 'string' ? t['on'] : 'event';
}

function actionName(a: unknown): string {
  return isJsonObject(a) && typeof a['action'] === 'string' ? a['action'] : 'action';
}

/** A checked copy of an action: known kind; `if` gets a `then` list; nested lists checked. */
function normalizeAction(value: JsonObject): JsonObject {
  const kind = value['action'];
  if (typeof kind !== 'string' || !ACTION_KINDS.has(kind))
    throw new Error(`Unknown action "${String(kind)}"`);
  const a = cloneJson(value);
  if (a['disabled'] === false) delete a['disabled'];
  if (kind === 'if') {
    if (a['then'] === undefined) a['then'] = [];
    for (const branch of ['then', 'else']) {
      const list = a[branch];
      if (list === undefined) continue;
      if (!Array.isArray(list)) throw new Error(`"${branch}" must be a list of actions`);
      a[branch] = list.map((x) => {
        if (!isJsonObject(x)) throw new Error('An action must be an object');
        return normalizeAction(x);
      });
    }
  }
  return a;
}

/** A checked copy of a trigger: identifier `on`, a `do` list (created if missing). */
function normalizeTrigger(value: JsonObject): JsonObject {
  const on = value['on'];
  if (typeof on !== 'string' || !isIdentifier(on))
    throw new Error(`"${String(on)}" is not a valid event name`);
  const t = cloneJson(value);
  const list = t['do'] ?? [];
  if (!Array.isArray(list)) throw new Error('"do" must be a list of actions');
  t['do'] = list.map((x) => {
    if (!isJsonObject(x)) throw new Error('An action must be an object');
    return normalizeAction(x);
  });
  if (t['bubble'] === false) delete t['bubble'];
  return t;
}

/** `[i, 'then', j, …, k]` → the list path `[i, 'then', j, …]` and the final index `k`. */
function splitPath(path: ActionPath): { list: ActionPath; index: number } {
  const index = path[path.length - 1];
  if (typeof index !== 'number' || path.length % 2 === 0)
    throw new Error(`Bad action path [${path.join(', ')}]`);
  for (let i = 0; i < path.length; i++) {
    const seg = path[i];
    const ok = i % 2 === 0 ? typeof seg === 'number' : seg === 'then' || seg === 'else';
    if (!ok) throw new Error(`Bad action path [${path.join(', ')}]`);
  }
  return { list: path.slice(0, -1), index };
}

/**
 * The action list at `listPath` inside a trigger: `[]` is `do`, `[i, 'then']` the `then` of the
 * `if` at `do[i]`. With `create`, a missing `else` list is created.
 */
function listAt(trigger: JsonObject, listPath: ActionPath, create: boolean): JsonValue[] {
  let list = trigger['do'];
  if (!Array.isArray(list)) throw new Error('The trigger has no action list');
  for (let i = 0; i < listPath.length; i += 2) {
    const action = list[Number(listPath[i])];
    const branch = String(listPath[i + 1]);
    if (!isJsonObject(action) || action['action'] !== 'if')
      throw new Error(`No "if" action at [${listPath.slice(0, i + 1).join(', ')}]`);
    let next = action[branch];
    if (!Array.isArray(next)) {
      if (!create) throw new Error(`The "if" action has no "${branch}" list`);
      action[branch] = [];
      next = action[branch];
    }
    list = next as JsonValue[];
  }
  return list;
}

/** The action at a path of a trigger; throws if missing. */
function actionAt(trigger: JsonObject, path: ActionPath): JsonObject {
  const { list, index } = splitPath(path);
  const a = listAt(trigger, list, false)[index];
  if (!isJsonObject(a)) throw new Error(`No action at [${path.join(', ')}]`);
  return a;
}

/** Drops an `else` list that became empty (`then` and `do` are required and stay). */
function tidyElse(trigger: JsonObject, listPath: ActionPath): void {
  if (listPath[listPath.length - 1] !== 'else') return;
  const owner = actionAt(trigger, listPath.slice(0, -1));
  const list = owner['else'];
  if (Array.isArray(list) && list.length === 0) delete owner['else'];
}

function applyChanges(target: JsonObject, changes: FieldChanges): void {
  for (const [k, v] of Object.entries(changes)) {
    if (v === undefined) {
      if (Object.hasOwn(target, k)) delete target[k];
    } else if (!Object.hasOwn(target, k) || !deepEqual(target[k], v)) target[k] = cloneJson(v);
  }
}

function withCoalesce(cmd: Command, coalesceKey: string | undefined): Command {
  if (coalesceKey !== undefined) cmd.coalesceKey = coalesceKey;
  return cmd;
}

const clampIndex = (i: number | undefined, length: number): number =>
  i === undefined ? length : Math.max(0, Math.min(Math.trunc(i), length));

// ---- triggers --------------------------------------------------------------------------------

/**
 * Adds a trigger (`{ on, when?, filters…, do?, bubble? }`, 03 § 3.2) to a node, or to the
 * document's triggers when `nodeId` is null, at `index` (default: last). A missing `do` becomes
 * an empty list. The result holds the index it got.
 */
export function addTrigger(
  docId: DocId,
  nodeId: string | null,
  trigger: JsonObject,
  index?: number,
): CommandWithResult<{ index: number }> {
  const t = normalizeTrigger(trigger);
  const result = { index: -1 };
  return {
    label: `Add ${triggerName(t)} trigger`,
    result,
    run(draft) {
      const { draft: holder } = holders(draft, docId, nodeId);
      if (!Array.isArray(holder['triggers'])) holder['triggers'] = [];
      const list = holder['triggers'] as JsonValue[];
      const i = clampIndex(index, list.length);
      list.splice(i, 0, cloneJson(t));
      result.index = i;
    },
  };
}

/**
 * Changes fields of a trigger: `on`, `when`, `bubble`, the filters (`path`, `key`, `group`,
 * `state`, `timer`, `animation`) or `do`; `undefined` removes a field and `bubble: false` is
 * stored as no `bubble` (the default). Changing `on` drops the filters the new event does not
 * take (03 § 3.2), unless `changes` sets them. Pass a `coalesceKey` while a field keeps focus.
 */
export function updateTrigger(
  ref: TriggerAddress,
  changes: FieldChanges,
  opts: { coalesceKey?: string } = {},
): Command {
  const on = changes['on'];
  if (Object.hasOwn(changes, 'on') && (typeof on !== 'string' || !isIdentifier(on)))
    throw new Error(`"${String(on)}" is not a valid event name`);
  const list = changes['do'];
  if (Object.hasOwn(changes, 'do') && !Array.isArray(list))
    throw new Error('"do" must be a list of actions');
  return withCoalesce(
    {
      label: 'Change trigger',
      run(draft) {
        const { draft: holder } = holders(draft, ref.docId, ref.nodeId);
        const t = triggerAt(holder, ref.trigger);
        const before = triggerName(t);
        this.label = `Change ${before} trigger`;
        const next: Record<string, JsonValue | undefined> = { ...changes };
        if (Array.isArray(list)) {
          next['do'] = list.map((x) => {
            if (!isJsonObject(x)) throw new Error('An action must be an object');
            return normalizeAction(x);
          });
        }
        if (next['bubble'] === false) next['bubble'] = undefined;
        if (typeof on === 'string' && on !== before) {
          const keep = new Set(filtersOf(on));
          for (const f of TRIGGER_FILTERS)
            if (!keep.has(f) && !Object.hasOwn(changes, f)) next[f] = undefined;
        }
        applyChanges(t, next);
      },
    },
    opts.coalesceKey,
  );
}

/** Removes a trigger and its actions. */
export function removeTrigger(ref: TriggerAddress): Command {
  return {
    label: 'Delete trigger',
    run(draft) {
      const { draft: holder } = holders(draft, ref.docId, ref.nodeId);
      const t = triggerAt(holder, ref.trigger);
      this.label = `Delete ${triggerName(t)} trigger`;
      triggersOf(holder).splice(ref.trigger, 1);
      tidyTriggers(holder);
    },
  };
}

/**
 * Moves a trigger within its list, or to another node's triggers or the document's (`nodeId`
 * null), in the same document. `to.index` is an insertion point in the destination list as it
 * is before the move (default: last).
 */
export function moveTrigger(
  from: TriggerAddress,
  to: { nodeId: string | null; index?: number },
): Command {
  return {
    label: 'Move trigger',
    run(draft) {
      const src = holders(draft, from.docId, from.nodeId);
      const value = triggerAt(src.base, from.trigger);
      this.label = `Move ${triggerName(value)} trigger`;
      const same = to.nodeId === from.nodeId;
      const dst = same ? src : holders(draft, from.docId, to.nodeId);
      const length = triggersOf(dst.base).length;
      let i = clampIndex(to.index, length);
      if (same) {
        if (i === from.trigger || i === from.trigger + 1) return;
        if (i > from.trigger) i--;
      }
      triggersOf(src.draft).splice(from.trigger, 1);
      if (!Array.isArray(dst.draft['triggers'])) dst.draft['triggers'] = [];
      (dst.draft['triggers'] as JsonValue[]).splice(i, 0, value);
      if (!same) tidyTriggers(src.draft);
    },
  };
}

// ---- actions ---------------------------------------------------------------------------------

/** Base and draft views of an action's trigger. */
function triggerViews(
  draft: DraftProject,
  a: TriggerAddress,
): { base: JsonObject; draft: JsonObject } {
  const h = holders(draft, a.docId, a.nodeId);
  return { base: triggerAt(h.base, a.trigger), draft: triggerAt(h.draft, a.trigger) };
}

/**
 * Inserts an action (`{ action, …args }`, 03 § 3.3) at `at.path`: `[i]` inserts into `do` before
 * index `i` (the list length appends); `[i, 'else', 0]` inserts at the start of the `else` list
 * of the `if` at `do[i]`, creating the list if needed. An `if` without `then` gets an empty one.
 */
export function insertAction(ref: ActionAddress, action: JsonObject): Command {
  const a = normalizeAction(action);
  const { list: listPath, index } = splitPath(ref.path);
  return {
    label: `Add ${actionName(a)} action`,
    run(draft) {
      const { draft: t } = triggerViews(draft, ref);
      const list = listAt(t, listPath, true);
      if (index < 0 || index > list.length) throw new Error(`Bad action index ${index}`);
      list.splice(index, 0, cloneJson(a));
    },
  };
}

/**
 * Changes arguments of an action; `undefined` removes one and `disabled: false` is stored as no
 * `disabled`. The kind (`action`) cannot change this way: use `replaceAction`. Pass a
 * `coalesceKey` while a field keeps focus.
 */
export function updateAction(
  ref: ActionAddress,
  changes: FieldChanges,
  opts: { coalesceKey?: string } = {},
): Command {
  if (Object.hasOwn(changes, 'action'))
    throw new Error('Use replaceAction to change the kind of an action');
  splitPath(ref.path);
  const next: Record<string, JsonValue | undefined> = { ...changes };
  if (next['disabled'] === false) next['disabled'] = undefined;
  for (const branch of ['then', 'else']) {
    const list = next[branch];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new Error(`"${branch}" must be a list of actions`);
    next[branch] = list.map((x) => {
      if (!isJsonObject(x)) throw new Error('An action must be an object');
      return normalizeAction(x);
    });
  }
  return withCoalesce(
    {
      label: 'Change action',
      run(draft) {
        const { draft: t } = triggerViews(draft, ref);
        const a = actionAt(t, ref.path);
        this.label = `Change ${actionName(a)} action`;
        if (a['action'] === 'if' && Object.hasOwn(next, 'then') && next['then'] === undefined)
          throw new Error('An "if" action needs a "then" list');
        applyChanges(a, next);
      },
    },
    opts.coalesceKey,
  );
}

/** Replaces an action with another one (e.g. a different kind), keeping its place. */
export function replaceAction(
  ref: ActionAddress,
  action: JsonObject,
  opts: { coalesceKey?: string } = {},
): Command {
  const a = normalizeAction(action);
  const { list: listPath, index } = splitPath(ref.path);
  return withCoalesce(
    {
      label: `Change to ${actionName(a)} action`,
      run(draft) {
        const { draft: t } = triggerViews(draft, ref);
        const list = listAt(t, listPath, false);
        const current = list[index];
        if (!isJsonObject(current)) throw new Error(`No action at [${ref.path.join(', ')}]`);
        if (!deepEqual(current, a)) list[index] = cloneJson(a);
      },
    },
    opts.coalesceKey,
  );
}

/** Removes an action (an `if` with its branches). An `else` list that becomes empty is removed. */
export function removeAction(ref: ActionAddress): Command {
  const { list: listPath, index } = splitPath(ref.path);
  return {
    label: 'Delete action',
    run(draft) {
      const { draft: t } = triggerViews(draft, ref);
      const a = actionAt(t, ref.path);
      this.label = `Delete ${actionName(a)} action`;
      listAt(t, listPath, false).splice(index, 1);
      tidyElse(t, listPath);
    },
  };
}

/** Inserts a copy of an action right after it (07 § 7.7 "duplicated"). */
export function duplicateAction(ref: ActionAddress): Command {
  const { list: listPath, index } = splitPath(ref.path);
  return {
    label: 'Duplicate action',
    run(draft) {
      const { base, draft: t } = triggerViews(draft, ref);
      const a = actionAt(base, ref.path);
      this.label = `Duplicate ${actionName(a)} action`;
      listAt(t, listPath, false).splice(index + 1, 0, cloneJson(a));
    },
  };
}

/**
 * Switches an action off (`"disabled": true`, skipped at runtime, 03 § 3.3) or back on (the
 * field is removed).
 */
export function setActionDisabled(ref: ActionAddress, disabled: boolean): Command {
  splitPath(ref.path);
  return {
    label: disabled ? 'Disable action' : 'Enable action',
    run(draft) {
      const { draft: t } = triggerViews(draft, ref);
      const a = actionAt(t, ref.path);
      this.label = `${disabled ? 'Disable' : 'Enable'} ${actionName(a)} action`;
      if (disabled) {
        if (a['disabled'] !== true) a['disabled'] = true;
      } else if (Object.hasOwn(a, 'disabled')) delete a['disabled'];
    },
  };
}

const sameTrigger = (a: TriggerAddress, b: TriggerAddress): boolean =>
  a.docId === b.docId && a.nodeId === b.nodeId && a.trigger === b.trigger;

/**
 * Moves an action within its trigger (also into or out of `if` branches) or to another trigger
 * of the same document. `to.path` is an insertion point as the lists are before the move (insert
 * before the action now at that path; a list's length appends). An `if` cannot move into its
 * own branches. An `else` list that becomes empty is removed; a missing one is created.
 */
export function moveAction(from: ActionAddress, to: ActionAddress): Command {
  if (from.docId !== to.docId) throw new Error('Actions move within one document');
  const src = splitPath(from.path);
  splitPath(to.path);
  return {
    label: 'Move action',
    run(draft) {
      const source = triggerViews(draft, from);
      const value = actionAt(source.base, from.path);
      this.label = `Move ${actionName(value)} action`;
      const same = sameTrigger(from, to);
      const target = same ? source : triggerViews(draft, to);
      const destPath = [...to.path];
      if (same) {
        const n = from.path.length;
        const prefix = from.path.slice(0, -1);
        if (destPath.length > n && from.path.every((seg, i) => destPath[i] === seg))
          throw new Error('An action cannot move into itself');
        const sharesList = destPath.length >= n && prefix.every((seg, i) => destPath[i] === seg);
        const di = destPath[n - 1];
        if (sharesList && typeof di === 'number') {
          if (destPath.length === n && (di === src.index || di === src.index + 1)) return;
          if (di > src.index) destPath[n - 1] = di - 1;
        }
      }
      listAt(source.draft, src.list, false).splice(src.index, 1);
      // Before inserting, so the path of the emptied list's owner is still valid.
      tidyElse(source.draft, src.list);
      const dest = splitPath(destPath);
      const list = listAt(target.draft, dest.list, true);
      if (dest.index < 0 || dest.index > list.length)
        throw new Error(`Bad action index ${dest.index}`);
      list.splice(dest.index, 0, value);
    },
  };
}
