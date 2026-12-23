/** Small helpers for commands that edit maps and leaves of document drafts. */
import { isJsonObject, type JsonPath } from './json';
import type { LeafEdit } from './expr-rewrite';
import { walkNodes } from './tree';
import type { JsonObject, JsonValue } from './types';

/** The value at a path of a draft (or any JSON value), or undefined. */
export function valueAt(root: unknown, path: JsonPath): unknown {
  let cur: unknown = root;
  for (const seg of path) {
    if (Array.isArray(cur)) cur = cur[Number(seg)];
    else if (isJsonObject(cur))
      cur = Object.hasOwn(cur, String(seg)) ? cur[String(seg)] : undefined;
    else return undefined;
  }
  return cur;
}

/** Sets a value at an existing path of a draft. */
export function setAt(root: JsonObject, path: JsonPath, value: JsonValue): void {
  const parent = valueAt(root, path.slice(0, -1));
  const key = path[path.length - 1];
  if (key === undefined) throw new Error('Cannot set the document root');
  if (Array.isArray(parent)) parent[Number(key)] = value;
  else if (isJsonObject(parent)) parent[String(key)] = value;
  else throw new Error(`No container at /${path.slice(0, -1).join('/')}`);
}

/** Applies string-leaf edits (paths of the base document, which must match the draft). */
export function applyLeafEdits(root: JsonObject, edits: readonly LeafEdit[]): void {
  for (const e of edits) setAt(root, e.path, e.value);
}

/** Renames a key of a draft map in place, keeping its position (map order is saved, 04 § 4.4). */
export function renameKeyInPlace(map: JsonObject, from: string, to: string): void {
  if (!Object.hasOwn(map, from) || from === to) return;
  const entries = Object.entries(map);
  for (const [k] of entries) delete map[k];
  for (const [k, v] of entries) map[k === from ? to : k] = v;
}

/** True for an override or a track of one of `nodeIds`, of any prop or of one of `props`. */
function records(
  entry: unknown,
  nodeIds: ReadonlySet<string>,
  props: readonly string[] | undefined,
): boolean {
  if (!isJsonObject(entry)) return false;
  const { target, prop } = entry;
  return (
    typeof target === 'string' &&
    nodeIds.has(target) &&
    (props === undefined || props.includes(String(prop)))
  );
}

function dropRecords(
  list: unknown,
  nodeIds: ReadonlySet<string>,
  props: readonly string[] | undefined,
): void {
  if (!Array.isArray(list)) return;
  for (let i = list.length - 1; i >= 0; i--)
    if (records(list[i], nodeIds, props)) list.splice(i, 1);
}

/**
 * Removes the state overrides whose `target` is one of `nodeIds` (03 § 3.4: overrides target
 * nodes of their document), or only those of some `props`, reading the base document and splicing
 * its draft. States left without overrides keep an empty list.
 */
export function removeOverridesTargeting(
  base: JsonObject,
  doc: JsonObject,
  nodeIds: ReadonlySet<string>,
  props?: readonly string[],
): void {
  const groups = base['stateGroups'];
  if (!Array.isArray(groups) || nodeIds.size === 0) return;
  groups.forEach((group, gi) => {
    const states = isJsonObject(group) ? group['states'] : undefined;
    if (!Array.isArray(states)) return;
    states.forEach((state, si) => {
      const overrides = isJsonObject(state) ? state['overrides'] : undefined;
      if (!Array.isArray(overrides)) return;
      if (overrides.some((o) => records(o, nodeIds, props)))
        dropRecords(valueAt(doc, ['stateGroups', gi, 'states', si, 'overrides']), nodeIds, props);
    });
  });
}

/**
 * Takes away the `guide` of nodes whose guide is one of `nodeIds` (02 § 2.6.1), in the draft:
 * they go back to their own place.
 */
export function removeGuidesTo(
  base: JsonObject,
  doc: JsonObject,
  nodeIds: ReadonlySet<string>,
): void {
  const followers = new Set<string>();
  walkNodes(base, (node) => {
    const guide = isJsonObject(node['props']) ? node['props']['guide'] : undefined;
    const id = node['id'];
    if (
      typeof guide === 'string' &&
      nodeIds.has(guide) &&
      typeof id === 'string' &&
      !nodeIds.has(id)
    )
      followers.add(id);
  });
  if (followers.size === 0) return;
  walkNodes(doc, (node) => {
    if (followers.has(String(node['id'])) && isJsonObject(node['props']))
      delete node['props']['guide'];
  });
}

/**
 * Removes the animation tracks whose `target` is one of `nodeIds` (03 § 3.5: tracks target nodes
 * of their document), or only those of some `props`, reading the base document and splicing its
 * draft. Animations left without tracks stay.
 */
export function removeTracksTargeting(
  base: JsonObject,
  doc: JsonObject,
  nodeIds: ReadonlySet<string>,
  props?: readonly string[],
): void {
  const list = base['animations'];
  if (!Array.isArray(list) || nodeIds.size === 0) return;
  list.forEach((an, ai) => {
    const tracks = isJsonObject(an) ? an['tracks'] : undefined;
    if (!Array.isArray(tracks)) return;
    if (tracks.some((t) => records(t, nodeIds, props)))
      dropRecords(valueAt(doc, ['animations', ai, 'tracks']), nodeIds, props);
  });
}
