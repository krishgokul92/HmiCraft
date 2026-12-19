/**
 * Edits made on the State map (07 § 7.22, stage 2). An arrow between two states of a manual
 * group is one ordinary trigger with one `setState` action; the map writes it in one of four
 * shapes, and reads those shapes back so the arrow stays editable:
 *
 * - **time**: `stateEntered` of the from-state, `wait`, then `if state.<group> == '<from>'`
 *   set the state (the check skips it when the state was left meanwhile);
 * - **pointer**: a pointer event (`click`, `press`, …) on a node;
 * - **data**: `dataChanged` of a data value (a document trigger);
 * - **event**: a custom event of an instance (its component sends it).
 *
 * The last three carry `when: "state.<group> == '<from>'"` when the arrow starts at a state,
 * nothing when it starts at any state. Any other trigger is the Triggers panel's to edit; the
 * map can still remove the one action an arrow stands for.
 */
import { baseData, draftData, locate, type CommandWithResult } from './commands';
import { isJsonObject, type JsonPath } from './json';
import { stateCondition, type MapTrigger } from './state-map';
import type { Command, DocId, DraftProject, JsonObject, JsonValue } from './types';

/** What makes an arrow happen. */
export type ArrowCause =
  | { kind: 'time'; ms: number }
  | { kind: 'pointer'; nodeId: string; event: string }
  | { kind: 'data'; path: string }
  | { kind: 'event'; nodeId: string; event: string };

/** An arrow between two states of a manual group, as the map writes it. */
export interface ArrowSpec {
  docId: DocId;
  group: string;
  /** The state it starts from; null: any state. */
  from: string | null;
  to: string;
  cause: ArrowCause;
}

/** Pointer events an arrow can wait for (03 § 3.1). */
export const ARROW_POINTER_EVENTS: readonly string[] = ['click', 'press', 'release', 'longPress'];

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** `state.<group> == '<state>'`, the condition of an arrow that starts at a state. */
export function stateTest(group: string, state: string): string {
  return `state.${group} == '${state.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function isSetState(a: unknown, group: string): a is JsonObject {
  return (
    isJsonObject(a) &&
    a['action'] === 'setState' &&
    a['group'] === group &&
    typeof a['state'] === 'string' &&
    (a['target'] === undefined || a['target'] === '') &&
    a['disabled'] !== true &&
    a['await'] === undefined
  );
}

/** The arrow a trigger is, when it has one of the map's shapes (see the module comment). */
export function arrowOf(t: MapTrigger, group: string): ArrowSpec | null {
  const data = t.data;
  const list = data['do'];
  if (!Array.isArray(list) || data['bubble'] !== undefined) return null;
  const when = str(data['when']);
  // Time: on entering the from-state, wait, then set the state if still there.
  if (
    t.on === 'stateEntered' &&
    t.nodeId === null &&
    t.group === group &&
    t.state !== undefined &&
    when === undefined &&
    list.length === 2
  ) {
    const [w, c] = list;
    if (
      isJsonObject(w) &&
      w['action'] === 'wait' &&
      typeof w['ms'] === 'number' &&
      w['disabled'] !== true &&
      isJsonObject(c) &&
      c['action'] === 'if' &&
      c['disabled'] !== true &&
      typeof c['when'] === 'string' &&
      stateCondition(c['when'], group) === t.state &&
      sameText(c['when'], stateTest(group, t.state)) &&
      Array.isArray(c['then']) &&
      c['then'].length === 1 &&
      isSetState(c['then'][0], group) &&
      (c['else'] === undefined || (Array.isArray(c['else']) && c['else'].length === 0))
    ) {
      return {
        docId: t.docId,
        group,
        from: t.state,
        to: (c['then'][0] as JsonObject)['state'] as string,
        cause: { kind: 'time', ms: w['ms'] },
      };
    }
    return null;
  }
  if (list.length !== 1 || !isSetState(list[0], group)) return null;
  const to = list[0]['state'] as string;
  let from: string | null = null;
  if (when !== undefined) {
    from = stateCondition(when, group);
    if (from === null || !sameText(when, stateTest(group, from))) return null;
  }
  let cause: ArrowCause;
  if (t.nodeId === null) {
    const path = str(data['path']);
    if (t.on !== 'dataChanged' || path === undefined) return null;
    cause = { kind: 'data', path };
  } else if (ARROW_POINTER_EVENTS.includes(t.on)) {
    cause = { kind: 'pointer', nodeId: t.nodeId, event: t.on };
  } else {
    cause = { kind: 'event', nodeId: t.nodeId, event: t.on };
  }
  return { docId: t.docId, group, from, to, cause };
}

function sameText(a: string, b: string): boolean {
  return a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
}

/** The trigger an arrow is written as, and the node it goes on (null: the document). */
export function arrowTrigger(spec: ArrowSpec): { nodeId: string | null; trigger: JsonObject } {
  const set: JsonObject = { action: 'setState', group: spec.group, state: spec.to };
  const when = spec.from === null ? {} : { when: stateTest(spec.group, spec.from) };
  const c = spec.cause;
  switch (c.kind) {
    case 'time': {
      if (spec.from === null) throw new Error('A time arrow starts at a state');
      return {
        nodeId: null,
        trigger: {
          on: 'stateEntered',
          group: spec.group,
          state: spec.from,
          do: [
            { action: 'wait', ms: Math.max(0, Math.round(c.ms)) },
            { action: 'if', when: stateTest(spec.group, spec.from), then: [set] },
          ],
        },
      };
    }
    case 'data':
      return { nodeId: null, trigger: { on: 'dataChanged', path: c.path, ...when, do: [set] } };
    case 'pointer':
    case 'event':
      return { nodeId: c.nodeId, trigger: { on: c.event, ...when, do: [set] } };
  }
}

/** The draft value at a path. */
function draftAt(root: JsonObject, path: JsonPath): unknown {
  let cur: unknown = root;
  for (const seg of path) {
    if (Array.isArray(cur)) cur = cur[Number(seg)];
    else if (isJsonObject(cur)) cur = cur[String(seg)];
    else return undefined;
  }
  return cur;
}

/** Removes the item at `path` (an array element); empty `triggers` lists go too. */
function removeAt(root: JsonObject, path: JsonPath): void {
  const parentPath = path.slice(0, -1);
  const list = draftAt(root, parentPath);
  const index = Number(path.at(-1));
  if (!Array.isArray(list) || !(index >= 0 && index < list.length))
    throw new Error('That item is no longer there');
  list.splice(index, 1);
  if (list.length === 0 && parentPath.at(-1) === 'triggers') {
    const owner = draftAt(root, parentPath.slice(0, -1));
    if (isJsonObject(owner)) delete owner['triggers'];
  }
}

/** Adds a trigger to a node (or the document), last. Returns its path. */
function pushTrigger(
  draft: DraftProject,
  docId: DocId,
  nodeId: string | null,
  trigger: JsonObject,
): JsonPath {
  const doc = draftData(draft, docId);
  let owner: JsonObject = doc;
  let base: JsonPath = [];
  if (nodeId !== null) {
    base = locate(baseData(draft, docId), nodeId).path;
    const node = draftAt(doc, base);
    if (!isJsonObject(node)) throw new Error(`No node "${nodeId}"`);
    owner = node;
  }
  if (!Array.isArray(owner['triggers'])) owner['triggers'] = [];
  const list = owner['triggers'] as JsonValue[];
  list.push(trigger);
  return [...base, 'triggers', list.length - 1];
}

/**
 * Replaces the arrow whose trigger is at `old` (in `old.docId`) with `next`; either may be null
 * (only add, only remove). One undo step.
 */
export function setArrow(
  old: { docId: DocId; at: JsonPath } | null,
  next: ArrowSpec | null,
  label?: string,
): CommandWithResult<{ at: JsonPath | null }> {
  const result: { at: JsonPath | null } = { at: null };
  return {
    label:
      label ??
      (next === null
        ? 'Delete arrow'
        : old === null
          ? `Add arrow to ${next.to}`
          : `Change arrow to ${next.to}`),
    result,
    run(draft) {
      if (old !== null) removeAt(draftData(draft, old.docId), old.at);
      if (next !== null) {
        const { nodeId, trigger } = arrowTrigger(next);
        result.at = pushTrigger(draft, next.docId, nodeId, trigger);
      }
    },
  };
}

/**
 * Removes the action an arrow or line stands for (at `at`, in `docId`). An `if` left with
 * nothing to do goes with it, and so does a trigger left with nothing but waits. One undo step.
 */
export function removeMapAction(docId: DocId, at: JsonPath, label = 'Delete arrow'): Command {
  return removeMapActions([{ docId, at }], label);
}

/** Compares paths so that later items come first (removing them leaves earlier paths valid). */
function laterFirst(a: JsonPath, b: JsonPath): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i]!;
    const y = b[i]!;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return y - x;
    return String(y).localeCompare(String(x));
  }
  return b.length - a.length;
}

/** `removeMapAction` for several actions, in one undo step. */
export function removeMapActions(
  items: readonly { docId: DocId; at: JsonPath }[],
  label = 'Delete arrow',
): Command {
  return {
    label,
    run(draft) {
      const seen = new Set<string>();
      const sorted = [...items]
        .filter((x) => {
          const k = `${x.docId}|${JSON.stringify(x.at)}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) =>
          a.docId === b.docId ? laterFirst(a.at, b.at) : a.docId.localeCompare(b.docId),
        );
      for (const { docId, at } of sorted) removeOne(draftData(draft, docId), at);
    },
  };
}

function removeOne(doc: JsonObject, at: JsonPath): void {
  removeAt(doc, at);
  // Walk up: empty `then` of an `if` with no `else`, then the trigger.
  let path = at.slice(0, -1);
  for (;;) {
    const last = path.at(-1);
    if (last === 'then' || last === 'else') {
      const ifPath = path.slice(0, -1);
      const a = draftAt(doc, ifPath);
      const empty = (v: unknown) => !Array.isArray(v) || v.length === 0;
      if (isJsonObject(a) && empty(a['then']) && empty(a['else'])) {
        removeAt(doc, ifPath);
        path = ifPath.slice(0, -1);
        continue;
      }
      return;
    }
    if (last === 'do') {
      const triggerPath = path.slice(0, -1);
      const list = draftAt(doc, path);
      const idle =
        Array.isArray(list) &&
        list.every((x) => isJsonObject(x) && (x['action'] === 'wait' || x['disabled'] === true));
      if (idle) removeAt(doc, triggerPath);
    }
    return;
  }
}

/** Removes a whole trigger (a state's on-enter actions, say). One undo step. */
export function removeTriggerAt(docId: DocId, at: JsonPath, label = 'Delete trigger'): Command {
  return {
    label,
    run(draft) {
      removeAt(draftData(draft, docId), at);
    },
  };
}

/**
 * Adds a document trigger. Used for "every state of this group writes its name to a data
 * value" and for "a data value changing sets a state". One undo step.
 */
export function addMapTrigger(
  docId: DocId,
  trigger: JsonObject,
  label: string,
): CommandWithResult<{ at: JsonPath | null }> {
  const result: { at: JsonPath | null } = { at: null };
  return {
    label,
    result,
    run(draft) {
      result.at = pushTrigger(draft, docId, null, trigger);
    },
  };
}
