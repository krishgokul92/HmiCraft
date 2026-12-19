/**
 * Which events can reach a trigger (03 § 3.1–3.2), for validation and the Triggers panel's event
 * list (07 § 7.7: "only valid events for the node, plus custom events of the instanced
 * component").
 *
 * Node events start at a node and bubble up, crossing out of instances, repeaters, viewports and
 * navigator nodes. So a node's triggers can receive pointer events (any 2D node is implicitly
 * pressable once it has a pointer trigger), the behavior events of the node and its descendants
 * (`nodeRaises`), and the custom events of the documents placed in its subtree (declared by the
 * placed component or scene, or bubbling out of documents placed inside those). A navigator node can
 * show any screen, so below one anything may arrive. Document events reach only the document's
 * own `triggers`; page events only screens.
 */
import { animationNamesOf } from './animation-commands';
import { isJsonObject } from './json';
import { walkActions } from './logic-walk';
import { buildIndex, type ProjectIndex } from './references';
import { findNode, walkSubtree } from './tree';
import {
  ANY_SOURCE,
  TRIGGER_EVENTS,
  nodeRaises,
  type TriggerEventInfo,
  type TriggerFilter,
} from './trigger-events';
import type { DocId, JsonObject, ProjectSnapshot } from './types';

/** What can bubble to a node. */
export interface EventReach {
  /** Behavior sources (`nodeRaises`), and `any` below a navigator node. */
  readonly sources: ReadonlySet<string>;
  /** Custom event names, in discovery order. */
  readonly custom: ReadonlySet<string>;
}

interface MutableReach {
  sources: Set<string>;
  custom: Set<string>;
}

function merge(into: MutableReach, from: EventReach): void {
  for (const s of from.sources) into.sources.add(s);
  for (const c of from.custom) into.custom.add(c);
}

function placedRef(node: JsonObject): string | undefined {
  const ref =
    node['type'] === 'instance'
      ? node['component']
      : node['type'] === 'viewport3d'
        ? node['scene']
        : node['type'] === 'repeater'
          ? node['template']
          : undefined;
  return typeof ref === 'string' ? ref : undefined;
}

/** Event reachability over a project index, memoized per placed document. */
export class EventReachability {
  private readonly memo = new Map<string, EventReach>();

  constructor(private readonly index: ProjectIndex) {}

  /** Everything that comes out of a placement of `ref` (its declared events included). */
  placed(ref: string, stack: ReadonlySet<string> = new Set()): EventReach {
    const cached = this.memo.get(ref);
    if (cached !== undefined) return cached;
    const host = this.index.hosts.get(ref);
    const reach: MutableReach = { sources: new Set(), custom: new Set() };
    if (host === undefined || stack.has(ref)) return reach;
    for (const s of host.raises) reach.sources.add(s);
    for (const e of host.events.keys()) reach.custom.add(e);
    const inner = new Set(stack).add(ref);
    for (const n of host.nodes.values())
      if (n.ref !== undefined) merge(reach, this.placed(n.ref, inner));
    if (stack.size === 0) this.memo.set(ref, reach);
    return reach;
  }

  /** What can bubble to `node` from itself and its subtree in its own document. */
  subtree(node: JsonObject): EventReach {
    const reach: MutableReach = { sources: new Set(), custom: new Set() };
    walkSubtree(node, (n) => {
      for (const r of nodeRaises(n)) reach.sources.add(r);
      const ref = placedRef(n);
      if (ref !== undefined) merge(reach, this.placed(ref));
    });
    return reach;
  }
}

/** True if a built-in node event can reach a node with this reach. */
export function nodeEventReaches(info: TriggerEventInfo, reach: EventReach): boolean {
  return (
    info.source === 'pointer' ||
    reach.sources.has(ANY_SOURCE) ||
    (info.source !== undefined && reach.sources.has(info.source))
  );
}

/** One entry of the Triggers panel's event dropdown. */
export interface TriggerEventChoice {
  name: string;
  /** Declared by a placed component or scene (not a built-in event). */
  custom: boolean;
  /** The filters the event takes. */
  filters: readonly TriggerFilter[];
}

/**
 * The events a trigger can listen to (07 § 7.7): on a node (`nodeId`), the pointer events, the
 * behavior events that can bubble to it and the custom events of the documents placed in its
 * subtree; at document level (`nodeId` null), the document events of the document's kind.
 * Built-in events come in 03 § 3.1 order, then custom ones. Empty for a missing document or
 * node, or a document without triggers.
 */
export function triggerEventsFor(
  snapshot: ProjectSnapshot,
  docId: DocId,
  nodeId: string | null,
): TriggerEventChoice[] {
  const doc = snapshot.getDoc(docId);
  if (
    doc === undefined ||
    (doc.kind !== 'screen' && doc.kind !== 'component' && doc.kind !== 'scene3d')
  )
    return [];
  const builtIn = (info: TriggerEventInfo): TriggerEventChoice => ({
    name: info.name,
    custom: false,
    filters: info.filters,
  });
  if (nodeId === null) {
    return [...TRIGGER_EVENTS.values()]
      .filter(
        (e) =>
          e.scope === 'document' && (e.docKinds === undefined || e.docKinds.includes(doc.kind)),
      )
      .map(builtIn);
  }
  const node = findNode(doc.data, nodeId)?.node;
  if (node === undefined) return [];
  const reach = new EventReachability(buildIndex(snapshot.listDocs())).subtree(node);
  return [
    ...[...TRIGGER_EVENTS.values()]
      .filter((e) => e.scope === 'node' && nodeEventReaches(e, reach))
      .map(builtIn),
    ...[...reach.custom]
      .filter((name) => !TRIGGER_EVENTS.has(name))
      .map((name) => ({ name, custom: true, filters: [] })),
  ];
}

/**
 * The values the Triggers panel can offer for a trigger filter (07 § 7.7), in declaration order:
 * `animation` (animationEnd), the document's animation names; `group`, its state group names;
 * `state`, the states of `opts.group`, or of every group without one; `timer`, the timer names
 * its `startTimer` actions use (timers fire in the document that started them). Empty for `path`
 * and `key` (free input), and for a missing document or one without triggers.
 */
export function triggerFilterChoices(
  snapshot: ProjectSnapshot,
  docId: DocId,
  filter: TriggerFilter,
  opts: { group?: string } = {},
): string[] {
  const doc = snapshot.getDoc(docId);
  if (
    doc === undefined ||
    (doc.kind !== 'screen' && doc.kind !== 'component' && doc.kind !== 'scene3d')
  )
    return [];
  const out = new Set<string>();
  const add = (v: unknown): void => {
    if (typeof v === 'string' && v !== '') out.add(v);
  };
  const groups = Array.isArray(doc.data['stateGroups']) ? doc.data['stateGroups'] : [];
  switch (filter) {
    case 'animation':
      return animationNamesOf(snapshot, docId);
    case 'group':
      for (const g of groups) if (isJsonObject(g)) add(g['name']);
      break;
    case 'state':
      for (const g of groups) {
        if (!isJsonObject(g) || (opts.group !== undefined && g['name'] !== opts.group)) continue;
        const states = Array.isArray(g['states']) ? g['states'] : [];
        for (const st of states) if (isJsonObject(st)) add(st['name']);
      }
      break;
    case 'timer':
      walkActions(doc.data, (a) => {
        if (a['action'] === 'startTimer') add(a['name']);
      });
      break;
    default:
      break;
  }
  return [...out];
}
