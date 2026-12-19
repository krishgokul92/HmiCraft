/**
 * Edits made on the State map (07 § 7.22, stage 2). Each is one undo step, through the editor
 * controller (`StateMapActions`): the same state commands the States panel uses, and the map's
 * own arrow commands (`@hmicraft/model` state-map-commands).
 */
import {
  addMapTrigger,
  addState,
  addStateGroup,
  arrowOf,
  removeMapActions,
  removeTriggerAt,
  setArrow,
  toPointer,
  type ArrowSpec,
  type JsonObject,
  type MapGroup,
  type MapLink,
  type MapTrigger,
  type ProjectStore,
  type StateLink,
  type StateMap,
} from '@hmicraft/model';

import type { TriggerSources } from '../panels/TriggersPanel';
import { useEditor } from '../state/editor-store';
import type { ExprServices } from '../ui/ExprInput';
import { useStateMap, type MapSel } from './map-store';
import type { MapScene } from './model';

/** What the map needs from the editor controller. */
export interface StateMapActions {
  runMapEdit(make: () => Parameters<ProjectStore['apply']>[0]): boolean;
  readMapPlaces(): Promise<unknown>;
  writeMapPlaces(data: unknown): void;
  renameState(docId: string, groupId: string, from: string, to: string): void;
  renameStateGroup(docId: string, groupId: string, name: string): void;
  removeState(docId: string, groupId: string, name: string): void;
  removeStateGroup(docId: string, groupId: string): void;
  setInitialState(docId: string, groupId: string, name: string): void;
  setAutoRules(
    docId: string,
    groupId: string,
    rules: readonly { when: string; state: string }[],
    typing?: boolean,
  ): void;
  setAutoElse(docId: string, groupId: string, state: string | undefined): void;
  setGroupDuration(docId: string, groupId: string, durationMs: number | undefined): void;
  exprServices(docId: string, event: string): ExprServices;
  triggerSources(): TriggerSources;
  componentEvents(componentId: string): string[];
}

const ui = () => useStateMap.getState();
const toast = (text: string) => useEditor.getState().toast(text);

/** The actions, unless the project is read only. */
export function editor(): StateMapActions | null {
  const a = ui().actions;
  const store = useEditor.getState().session?.store;
  return a !== null && store !== undefined && !store.readOnly ? a : null;
}

const select = (s: MapSel | null) => ui().select(s);

/** Arrow ids of the "This document" scene (scene.ts). */
export const arcId = (group: string, from: string, to: string) => `a:${group}:${from}>${to}`;
export const stubId = (group: string, to: string) => `n:${group}:${to}`;

/** `state1`, `state2`, … not taken in the group. */
export function freeStateName(g: MapGroup): string {
  const taken = new Set(g.states.map((s) => s.name));
  let n = g.states.length + 1;
  while (taken.has(`state${n}`)) n++;
  return `state${n}`;
}

// ---- groups and states -------------------------------------------------------------------------

/** A new manual group with two states, named in place. */
export function addGroup(docId: string): void {
  const a = editor();
  if (!a) return;
  const cmd = addStateGroup(docId, 'group', { states: ['normal', 'active'], initial: 'normal' });
  if (!a.runMapEdit(() => cmd)) return;
  const key = `${docId}#${cmd.result.name}`;
  select({ kind: 'group', group: key });
  ui().setRename({ group: key });
}

/** A new state with a free name, named in place. */
export function addStateTo(g: MapGroup): void {
  const a = editor();
  if (!a) return;
  const name = freeStateName(g);
  if (!a.runMapEdit(() => addState(g.docId, g.id, name))) return;
  select({ kind: 'state', group: g.key, state: name });
  ui().setRename({ group: g.key, state: name });
}

/** Renames a group or state named in place; an unchanged or empty name keeps the old one. */
export function commitRename(g: MapGroup, state: string | undefined, name: string): void {
  ui().setRename(null);
  const a = editor();
  const next = name.trim();
  if (!a || next === '' || next === (state ?? g.name)) return;
  if (state === undefined) {
    a.renameStateGroup(g.docId, g.id, next);
    select({ kind: 'group', group: `${g.docId}#${next}` });
  } else {
    a.renameState(g.docId, g.id, state, next);
    select({ kind: 'state', group: g.key, state: next });
  }
}

// ---- arrows ----------------------------------------------------------------------------------------

/** A link of an arrow, with its trigger and, when the map can edit it, its shape. */
export interface ArrowItem {
  link: StateLink;
  trigger: MapTrigger | undefined;
  spec: ArrowSpec | null;
}

export function arrowItems(map: StateMap, links: readonly MapLink[]): ArrowItem[] {
  return links.flatMap((l): ArrowItem[] => {
    if (l.kind !== 'state') return [];
    const trigger = map.triggers.get(l.trigger);
    const g = map.groups.get(l.group);
    const spec =
      trigger !== undefined && g !== undefined && l.site === g.docId && !l.cycle
        ? arrowOf(trigger, g.name)
        : null;
    return [{ link: l, trigger, spec }];
  });
}

/** Draws an arrow from one state to another: after 1 s at first; the Inspector changes that. */
export function drawArrow(g: MapGroup, from: string, to: string): void {
  const a = editor();
  if (!a || from === to) return;
  const spec: ArrowSpec = {
    docId: g.docId,
    group: g.name,
    from,
    to,
    cause: { kind: 'time', ms: 1000 },
  };
  if (!a.runMapEdit(() => setArrow(null, spec))) return;
  select({ kind: 'edge', edge: arcId(g.key, from, to) });
}

/** Rewrites an arrow the map can edit. */
export function changeArrow(item: ArrowItem, next: ArrowSpec): void {
  const a = editor();
  const t = item.trigger;
  if (!a || !t) return;
  if (next.cause.kind === 'time' && next.from === null) return;
  if (!a.runMapEdit(() => setArrow({ docId: t.docId, at: t.at }, next))) return;
  const key = `${next.docId}#${next.group}`;
  select({
    kind: 'edge',
    edge: next.from === null ? stubId(key, next.to) : arcId(key, next.from, next.to),
  });
}

// ---- rules -----------------------------------------------------------------------------------------

const rulesOf = (g: MapGroup) => g.rules.map((r) => ({ when: r.when, state: r.state }));

/** A new rule at the end (false until written), its condition ready to type. */
export function addRule(g: MapGroup): void {
  const a = editor();
  if (!a) return;
  const state = g.states.find((s) => s.name !== (g.otherwise ?? g.initial))?.name ?? g.initial;
  a.setAutoRules(g.docId, g.id, [...rulesOf(g), { when: 'false', state }], false);
  select({ kind: 'rule', group: g.key, index: g.rules.length });
  ui().setFocusRule(true);
}

/** Changes a rule's condition (typing: one undo step) or state. */
export function setRule(
  g: MapGroup,
  index: number,
  patch: { when?: string; state?: string },
  typing = false,
): void {
  const a = editor();
  if (!a) return;
  if (index < 0) {
    if (patch.state !== undefined) a.setAutoElse(g.docId, g.id, patch.state);
    return;
  }
  a.setAutoRules(
    g.docId,
    g.id,
    rulesOf(g).map((r, i) => (i === index ? { ...r, ...patch } : r)),
    typing,
  );
}

/** Moves a rule to `to` (the first true rule wins). */
export function moveRule(g: MapGroup, from: number, to: number): void {
  const a = editor();
  if (!a || from === to || to < 0 || to >= g.rules.length) return;
  const list = rulesOf(g);
  const [r] = list.splice(from, 1);
  list.splice(to, 0, r!);
  a.setAutoRules(g.docId, g.id, list, false);
  select({ kind: 'rule', group: g.key, index: to });
}

// ---- across documents --------------------------------------------------------------------------

/** Every state of the group writes its name to the data value (on enter). */
export function shareState(map: StateMap, g: MapGroup, path: string): void {
  const a = editor();
  if (!a) return;
  const d = map.data.find((x) => x.path === path);
  if (d?.type !== undefined && d.type !== 'string') {
    toast(`${path} holds ${d.type} values; a state's name is text.`);
    return;
  }
  const trigger: JsonObject = {
    on: 'stateEntered',
    group: g.name,
    do: [{ action: 'setData', path, value: { $bind: 'event.state', fallback: g.initial } }],
  };
  const cmd = addMapTrigger(g.docId, trigger, `${g.name} writes its state to ${path}`);
  if (!a.runMapEdit(() => cmd)) return;
  if (cmd.result.at) select({ kind: 'trigger', trigger: `${g.docId}:${toPointer(cmd.result.at)}` });
}

/** The literal a rule compares a value with: its current value. */
function literal(v: unknown): string {
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return "''";
}

/**
 * The group reacts to a data value: an automatic group gets a rule comparing it; a manual one a
 * trigger that sets a state when the value changes.
 */
export function readData(map: StateMap, path: string, g: MapGroup): void {
  const a = editor();
  if (!a) return;
  const state = g.states.find((s) => s.name !== (g.otherwise ?? g.initial))?.name ?? g.initial;
  if (g.auto) {
    const value = map.data.find((x) => x.path === path)?.value;
    a.setAutoRules(
      g.docId,
      g.id,
      [...rulesOf(g), { when: `${path} == ${literal(value)}`, state }],
      false,
    );
    select({ kind: 'rule', group: g.key, index: g.rules.length });
    ui().setFocusRule(true);
    return;
  }
  const trigger: JsonObject = {
    on: 'dataChanged',
    path,
    do: [{ action: 'setState', group: g.name, state }],
  };
  if (a.runMapEdit(() => addMapTrigger(g.docId, trigger, `Set ${g.name} when ${path} changes`)))
    select({ kind: 'group', group: g.key });
}

// ---- deleting -------------------------------------------------------------------------------------

/** Deletes what is selected on the map (Delete key). */
export function deleteSelected(map: StateMap, scene: MapScene | null): void {
  const a = editor();
  const sel = ui().selected;
  if (!a || sel === null) return;
  const done = () => select(null);
  switch (sel.kind) {
    case 'group': {
      const g = map.groups.get(sel.group);
      if (g) {
        a.removeStateGroup(g.docId, g.id);
        done();
      }
      return;
    }
    case 'state': {
      const g = map.groups.get(sel.group);
      if (!g) return;
      if (g.states.length <= 1) {
        toast('A group keeps at least one state; delete the group instead.');
        return;
      }
      a.removeState(g.docId, g.id, sel.state);
      done();
      return;
    }
    case 'rule': {
      const g = map.groups.get(sel.group);
      if (!g || sel.index < 0) return;
      a.setAutoRules(
        g.docId,
        g.id,
        rulesOf(g).filter((_, i) => i !== sel.index),
        false,
      );
      done();
      return;
    }
    case 'trigger': {
      const t = map.triggers.get(sel.trigger);
      if (t && a.runMapEdit(() => removeTriggerAt(t.docId, t.at, `Delete ${t.cause}`))) done();
      return;
    }
    case 'edge': {
      const links = edgeLinks(scene, sel.edge).filter((l) => l.kind !== 'read');
      if (links.length === 0) {
        toast('This line comes from a rule or a condition: change that to remove it.');
        return;
      }
      if (links.some((l) => l.kind === 'state' && l.cycle))
        toast('That arrow steps through every state: all its arrows are gone.');
      const items = links.map((l) => ({ docId: l.site, at: l.at }));
      if (
        a.runMapEdit(() =>
          removeMapActions(items, links.length > 1 ? 'Delete arrows' : 'Delete arrow'),
        )
      )
        done();
      return;
    }
    default:
      return;
  }
}

/** The links behind a selected arrow or line. */
export function edgeLinks(scene: MapScene | null, edge: string): readonly MapLink[] {
  if (scene === null) return [];
  if (scene.scope === 'project') return scene.scene.edges.find((e) => e.id === edge)?.links ?? [];
  for (const f of scene.scene?.frames ?? []) {
    const a = f.arcs.find((x) => x.id === edge);
    if (a) return a.links;
    const s = f.stubs.find((x) => x.id === edge);
    if (s) return s.links;
  }
  return [];
}
