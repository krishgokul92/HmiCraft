/**
 * Command library (09 § 9.3). Each function returns a `Command` with an undo-history label
 * (07 § 7.17). Commands read node locations from `draft.base` (immutable, indexed) and mutate
 * only along the needed paths, so their cost does not grow with the document size.
 *
 * Layout lives in runtime-core: commands that change a node's parent (move, group, ungroup) take
 * the new positions from the caller.
 */
import {
  cloneJson,
  comparePaths,
  deepEqual,
  isJsonObject,
  isPathPrefix,
  parsePointer,
} from './json';
import {
  ID_PREFIX,
  docIdPrefix,
  generateUniqueId,
  isIdentifier,
  isValidId,
  uniqueName,
  type Rng,
} from './ids';
import { getNodeTypeDef } from '@hmicraft/schema';
import {
  applyLeafEdits,
  removeGuidesTo,
  removeOverridesTargeting,
  removeTracksTargeting,
  setAt,
} from './draft-utils';
import { isExpressionKey, renameNodesInExpression } from './expr-rewrite';
import { nodeRenameEdits } from './node-rename';
import { KIND_SUFFIX, docIdOf, normalizeRelPath } from './paths';
import { typeInfo } from './props-info';
import { inFlow, pack, unpack, withEdits, withValues, type Boxes, type Regrouped } from './regroup';
import { pathTaken } from './snapshot';
import {
  IDENTITY_MATRIX,
  invertAffine,
  literalMatrix,
  multiplyMatrices,
  reparentProps,
  type Mat4,
} from './transform3d';
import {
  childrenOf,
  collectNodeIds,
  collectNodeNames,
  findNode,
  walkSubtree,
  type NodeLocation,
  type NodePath,
} from './tree';
import type { Command, DocId, DocKind, DraftProject, JsonObject, JsonValue } from './types';

/** A command that also reports what it created (filled in when the store runs it). */
export interface CommandWithResult<R> extends Command {
  readonly result: R;
}

/** A position in the parent's coordinate space. */
export interface Position {
  x: number;
  y: number;
}

/** One prop change of `setProps`. `value: undefined` removes the prop (back to its default). */
export interface PropChange {
  nodeId: string;
  prop: string;
  value: JsonValue | undefined;
}

/** Editor-only node flags (04 § 4.1). `false`/`null` removes a flag. */
export interface EditorFlags {
  locked?: boolean;
  hidden?: boolean;
  color?: string | null;
}

const KIND_LABEL: Readonly<Record<DocKind, string>> = {
  project: 'project',
  screen: 'screen',
  component: 'component',
  scene3d: '3D scene',
  tokens: 'tokens',
  strings: 'strings',
  data: 'data source',
  asset: 'asset',
};

// ---- helpers -----------------------------------------------------------------------------------

/** Base (pre-command) data of a document; throws if missing. */
export function baseData(draft: DraftProject, docId: DocId): JsonObject {
  const doc = draft.base.getDoc(docId);
  if (doc === undefined) throw new Error(`No document "${docId}"`);
  return doc.data;
}

/** Draft data of a document; throws if missing. */
export function draftData(draft: DraftProject, docId: DocId): JsonObject {
  const d = draft.doc(docId);
  if (d === undefined) throw new Error(`No document "${docId}"`);
  return d;
}

/** Location of a node; throws if missing. */
export function locate(base: JsonObject, nodeId: string): NodeLocation {
  const loc = findNode(base, nodeId);
  if (loc === undefined) throw new Error(`No node "${nodeId}"`);
  return loc;
}

/** The draft object at a path. */
export function at(root: JsonObject, path: NodePath): JsonObject {
  let cur: unknown = root;
  for (const seg of path) {
    if (Array.isArray(cur)) cur = cur[Number(seg)];
    else if (isJsonObject(cur)) cur = cur[String(seg)];
    else cur = undefined;
  }
  if (!isJsonObject(cur)) throw new Error(`No node at /${path.join('/')}`);
  return cur;
}

/** Path of a node's parent node. */
export function parentPath(loc: NodeLocation): NodePath {
  return loc.path.slice(0, -2);
}

/** The `children` array of a draft node, created if missing. */
export function ensureChildren(node: JsonObject): JsonValue[] {
  const children = node['children'];
  if (Array.isArray(children)) return children;
  const created: JsonValue[] = [];
  node['children'] = created;
  return node['children'] as JsonValue[];
}

/** Removes nodes (by base location) from the draft, deepest/last first. Empty `children` go. */
export function removeLocations(doc: JsonObject, locs: readonly NodeLocation[]): void {
  const sorted = [...locs].sort((a, b) => comparePaths(b.path, a.path));
  for (const loc of sorted) {
    const parent = at(doc, parentPath(loc));
    const children = parent['children'];
    if (!Array.isArray(children)) continue;
    children.splice(loc.index, 1);
    if (children.length === 0) delete parent['children'];
  }
}

/** Adjusts a node path (in place) for the removal of the node at `removed`. */
export function adjustForRemoval(path: (string | number)[], removed: NodePath): void {
  const n = removed.length;
  if (path.length < n) return;
  for (let k = 0; k < n - 1; k++) if (path[k] !== removed[k]) return;
  const idx = path[n - 1];
  const r = removed[n - 1];
  if (typeof idx === 'number' && typeof r === 'number' && idx > r) path[n - 1] = idx - 1;
}

/** Keeps only locations that are not inside another one of the set; tree order. */
function topLevel(locs: readonly NodeLocation[]): NodeLocation[] {
  const sorted = [...locs].sort((a, b) => comparePaths(a.path, b.path));
  return sorted.filter((l) => !sorted.some((o) => o !== l && isPathPrefix(o.path, l.path)));
}

/** Locations of distinct, top-level nodes (tree order); the root only with `allowRoot`. */
export function locateAll(
  base: JsonObject,
  nodeIds: readonly string[],
  allowRoot = false,
): NodeLocation[] {
  const locs = [...new Set(nodeIds)].map((id) => locate(base, id));
  if (!allowRoot && locs.some((l) => l.parent === undefined))
    throw new Error('The root node cannot be changed this way');
  return topLevel(locs);
}

function is3d(node: JsonObject): boolean {
  return typeInfo(String(node['type'])).dimension === '3d';
}

/** Nodes from the document root down to the node at `path`, inclusive. */
function nodesAlong(base: JsonObject, path: NodePath): JsonObject[] {
  const out: JsonObject[] = [];
  let cur: unknown = base;
  for (const seg of path) {
    cur = Array.isArray(cur) ? cur[Number(seg)] : isJsonObject(cur) ? cur[String(seg)] : undefined;
    if (isJsonObject(cur)) out.push(cur);
  }
  return out;
}

/** Product of the literal transforms of 3D nodes, outermost first; null if one is not literal. */
function chainMatrix(nodes: readonly JsonObject[]): Mat4 | null {
  let m: Mat4 = [...IDENTITY_MATRIX];
  for (const n of nodes) {
    const local = literalMatrix(n['props']);
    if (local === null) return null;
    m = multiplyMatrices(m, local);
  }
  return m;
}

/**
 * The matrix from the space of the node at `fromPath` to the space of the node at `toPath` (both
 * 3D containers of one scene): the transforms below their common ancestor, undone on the `to`
 * side. Null when one of those transforms is bound or a token, or singular.
 */
function spaceDelta(base: JsonObject, fromPath: NodePath, toPath: NodePath): Mat4 | null {
  const from = nodesAlong(base, fromPath);
  const to = nodesAlong(base, toPath);
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common++;
  const oldSpace = chainMatrix(from.slice(common));
  const newSpace = chainMatrix(to.slice(common));
  const inverse = newSpace === null ? null : invertAffine(newSpace);
  return oldSpace === null || inverse === null ? null : multiplyMatrices(inverse, oldSpace);
}

/** A node value with other props (shares everything else); `undefined` removes `props`. */
function withProps(node: JsonObject, props: JsonObject | undefined): JsonObject {
  if (props === node['props']) return node;
  const out: JsonObject = { ...node };
  if (props === undefined) delete out['props'];
  else out['props'] = props;
  return out;
}

/**
 * A 3D node moved from the parent at `fromPath` into the parent at `toPath`, keeping its world
 * transform (transform3d.ts, reparenting rule). Unchanged when the spaces cannot be related.
 */
function keepWorldTransform(
  base: JsonObject,
  node: JsonObject,
  fromPath: NodePath,
  toPath: NodePath,
): JsonObject {
  const delta = spaceDelta(base, fromPath, toPath);
  return delta === null ? node : withProps(node, reparentProps(node['props'], delta));
}

/**
 * A node value with `props.x`/`props.y` set; shares everything else with `node`. 3D nodes are
 * returned unchanged: their transform is relative to the parent and has no x/y.
 */
function withPosition(node: JsonObject, pos: Position | undefined): JsonObject {
  if (pos === undefined || is3d(node)) return node;
  const props = isJsonObject(node['props']) ? node['props'] : {};
  return { ...node, props: { ...props, x: pos.x, y: pos.y } };
}

export function nodeLabel(node: JsonObject): string {
  const name = node['name'];
  return typeof name === 'string' ? name : String(node['type'] ?? 'node');
}

function countLabel(verb: string, locs: readonly { node: JsonObject }[]): string {
  const first = locs[0];
  return locs.length === 1 && first !== undefined
    ? `${verb} ${nodeLabel(first.node)}`
    : `${verb} ${locs.length} nodes`;
}

/** New ids and names of copied nodes, by their old ones. */
interface Copied {
  readonly ids: ReadonlyMap<string, string>;
  readonly names: ReadonlyMap<string, string>;
}

/** Rewrites references to nodes that were copied: `target`, `host`, `guide` and `nodes.<name>`. */
function remapRefs(value: JsonValue, to: Copied): JsonValue {
  if (Array.isArray(value)) return value.map((v) => remapRefs(v, to));
  if (!isJsonObject(value)) return value;
  const out: JsonObject = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v !== 'string') out[k] = remapRefs(v, to);
    else if (k === 'target' || k === 'host') {
      const [first = '', ...rest] = v.split('/');
      out[k] = [to.ids.get(first) ?? first, ...rest].join('/');
    } else if (k === 'guide') out[k] = to.ids.get(v) ?? v;
    else out[k] = (isExpressionKey(k) && renameNodesInExpression(v, to.names)) || v;
  }
  return out;
}

/** Deep copies of nodes with ids and names that are not taken; both sets are updated. */
function renewed(
  nodes: readonly JsonObject[],
  takenIds: Set<string>,
  takenNames: Set<string>,
  rng: Rng | undefined,
): { copies: JsonObject[]; to: Copied } {
  const ids = new Map<string, string>();
  const names = new Map<string, string>();
  const copies = nodes.map((node) => cloneJson(node));
  for (const copy of copies)
    walkSubtree(copy, (n) => {
      const id = generateUniqueId(ID_PREFIX.node, (x) => takenIds.has(x), rng);
      takenIds.add(id);
      ids.set(String(n['id']), id);
      n['id'] = id;
      const name = n['name'];
      if (typeof name !== 'string') return;
      const free = uniqueName(name, (x) => takenNames.has(x));
      takenNames.add(free);
      if (!names.has(name)) names.set(name, free);
      n['name'] = free;
    });
  return { copies, to: { ids, names } };
}

/**
 * Copies of nodes for a document. What one of them refers to among them is the copy: a copied
 * button works on the copied lamp.
 */
function copyNodes(base: JsonObject, nodes: readonly JsonObject[], rng?: Rng): JsonObject[] {
  const { copies, to } = renewed(nodes, collectNodeIds(base), collectNodeNames(base), rng);
  return copies.map((c) => remapRefs(c, to) as JsonObject);
}

/** A copy a little away from the original; not on an axis where something else decides. */
function nudged(node: JsonObject, parent: JsonObject | undefined, by?: Position): JsonObject {
  if (by === undefined || is3d(node) || (parent && inFlow(parent, node))) return node;
  const props = isJsonObject(node['props']) ? node['props'] : {};
  const next: JsonObject = {};
  for (const pos of ['x', 'y'] as const) {
    const v = props[pos] ?? 0;
    if (typeof v === 'number') next[pos] = v + by[pos];
  }
  return { ...node, props: { ...props, ...next } };
}

/** Throws when a node, or one inside it, cannot be a child of `parent`. */
function checkFits(node: JsonObject, parent: JsonObject): void {
  const info = typeInfo(String(parent['type']));
  if (!info.container) throw new Error(`"${String(parent['id'])}" cannot have children`);
  walkSubtree(node, (n) => {
    const t = String(n['type']);
    if (getNodeTypeDef(t)?.rootOnly === true)
      throw new Error(`A ${t} node can only be the root of its document`);
    if (typeInfo(t).dimension !== info.dimension)
      throw new Error(
        `A ${typeInfo(t).dimension ?? 'unknown'} node (${t}) cannot go into a ${info.dimension ?? 'unknown'} parent`,
      );
  });
}

// ---- nodes -------------------------------------------------------------------------------------

/**
 * Inserts a node (with its subtree) into a container at `index` (default: last, i.e. on top).
 * Node ids must be new in the document; names are auto-suffixed when already used (02 § 2.5).
 */
export function insertNode(
  docId: DocId,
  parentId: string,
  node: JsonObject,
  index?: number,
): Command {
  const id = node['id'];
  const type = node['type'];
  if (typeof id !== 'string' || !isValidId(id, ID_PREFIX.node))
    throw new Error('A node needs an "n_…" id');
  if (typeof type !== 'string' || !typeInfo(type).known)
    throw new Error(`Unknown node type "${String(type)}"`);
  return {
    label: `Add ${nodeLabel(node)}`,
    run(draft) {
      const base = baseData(draft, docId);
      const parentLoc = locate(base, parentId);
      checkFits(node, parentLoc.node);
      const ids = collectNodeIds(base);
      const names = collectNodeNames(base);
      const copy = cloneJson(node);
      walkSubtree(copy, (n) => {
        const nid = n['id'];
        if (typeof nid !== 'string' || ids.has(nid))
          throw new Error(`Node id "${String(nid)}" is already used`);
        ids.add(nid);
        const name = n['name'];
        if (typeof name === 'string') {
          const unique = uniqueName(name, (x) => names.has(x));
          names.add(unique);
          n['name'] = unique;
        }
      });
      const children = ensureChildren(at(draftData(draft, docId), parentLoc.path));
      const i =
        index === undefined ? children.length : Math.max(0, Math.min(index, children.length));
      children.splice(i, 0, copy);
    },
  };
}

/**
 * Removes nodes and their subtrees, the state overrides (03 § 3.4) and animation tracks
 * (03 § 3.5) that target any of them, and the `guide` of nodes that follow one, in one undo
 * entry. Other references to them (actions, expressions) are left for validation to report.
 */
export function removeNodes(docId: DocId, nodeIds: readonly string[]): Command {
  return {
    label: nodeIds.length === 1 ? 'Delete node' : `Delete ${nodeIds.length} nodes`,
    run(draft) {
      const base = baseData(draft, docId);
      const locs = locateAll(base, nodeIds);
      this.label = countLabel('Delete', locs);
      const doc = draftData(draft, docId);
      removeLocations(doc, locs);
      const removed = new Set<string>();
      for (const l of locs) {
        walkSubtree(l.node, (n) => {
          if (typeof n['id'] === 'string') removed.add(n['id']);
        });
      }
      removeOverridesTargeting(base, doc, removed);
      removeTracksTargeting(base, doc, removed);
      removeGuidesTo(base, doc, removed);
    },
  };
}

/**
 * Moves nodes into `parentId` (reparent or reorder). `index` is a position among the parent's
 * current children (insert before that child; default: last). Moved nodes keep their tree order.
 * `positions` gives new x/y for 2D nodes whose coordinate space changes. 3D nodes keep their
 * world transform: their transform (and a camera's `target`) is composed with the old and new
 * parents' literal transforms; a node with a bound or token transform, or moved across a parent
 * with one, keeps its props (see the reparenting rule in transform3d.ts). One undo entry.
 */
export function moveNodes(
  docId: DocId,
  nodeIds: readonly string[],
  parentId: string,
  index?: number,
  positions?: Readonly<Record<string, Position>>,
): Command {
  return {
    label: nodeIds.length === 1 ? 'Move node' : `Move ${nodeIds.length} nodes`,
    run(draft) {
      const base = baseData(draft, docId);
      const locs = locateAll(base, nodeIds);
      this.label = countLabel('Move', locs);
      const target = locate(base, parentId);
      if (!typeInfo(String(target.node['type'])).container)
        throw new Error(`"${parentId}" cannot have children`);
      if (locs.some((l) => isPathPrefix(l.path, target.path)))
        throw new Error('Cannot move a node into itself');
      const count = childrenOf(target.node).length;
      const wanted = index === undefined ? count : Math.max(0, Math.min(index, count));
      const before = locs.filter((l) => l.parent === target.node && l.index < wanted).length;
      const doc = draftData(draft, docId);
      removeLocations(doc, locs);
      const targetPath = [...target.path];
      for (const l of [...locs].sort((a, b) => comparePaths(b.path, a.path)))
        adjustForRemoval(targetPath, l.path);
      const values = locs.map((l) =>
        is3d(l.node)
          ? keepWorldTransform(base, l.node, parentPath(l), target.path)
          : withPosition(l.node, positions?.[String(l.node['id'])]),
      );
      ensureChildren(at(doc, targetPath)).splice(wanted - before, 0, ...values);
    },
  };
}

/**
 * Pastes copies of nodes, on top in `parentId`, with new ids and free names (04 § 4.2). They may
 * come from another document. One undo entry.
 */
export function pasteNodes(
  docId: DocId,
  parentId: string,
  nodes: readonly JsonObject[],
  opts: { rng?: Rng; offset?: Position } = {},
): CommandWithResult<{ newIds: string[] }> {
  const result = { newIds: [] as string[] };
  return {
    label: nodes.length === 1 ? 'Paste' : `Paste ${nodes.length} nodes`,
    result,
    run(draft) {
      const base = baseData(draft, docId);
      const parent = locate(base, parentId);
      for (const n of nodes) checkFits(n, parent.node);
      const copies = copyNodes(base, nodes, opts.rng);
      result.newIds = copies.map((c) => String(c['id']));
      if (copies.length > 0)
        ensureChildren(at(draftData(draft, docId), parent.path)).push(
          ...copies.map((c) => nudged(c, parent.node, opts.offset)),
        );
    },
  };
}

/** Copies nodes next to their originals with new ids and suffixed names (04 § 4.2). */
export function duplicateNodes(
  docId: DocId,
  nodeIds: readonly string[],
  opts: { rng?: Rng; offset?: Position } = {},
): CommandWithResult<{ newIds: string[] }> {
  const result = { newIds: [] as string[] };
  return {
    label: nodeIds.length === 1 ? 'Duplicate node' : `Duplicate ${nodeIds.length} nodes`,
    result,
    run(draft) {
      const base = baseData(draft, docId);
      const locs = locateAll(base, nodeIds);
      this.label = countLabel('Duplicate', locs);
      const copies = copyNodes(
        base,
        locs.map((l) => l.node),
        opts.rng,
      );
      result.newIds = copies.map((c) => String(c['id']));
      const doc = draftData(draft, docId);
      for (const [i, loc] of [...locs.entries()].reverse()) {
        const copy = nudged(copies[i] as JsonObject, loc.parent, opts.offset);
        ensureChildren(at(doc, parentPath(loc))).splice(loc.index + 1, 0, copy);
      }
    },
  };
}

/** Options of `groupNodes`. */
export interface GroupOptions {
  name?: string;
  id?: string;
  rng?: Rng;
  /**
   * Measured boxes of the nodes in their parent. Needed in a stack or grid, and for nodes with a
   * `fill` size or with different constraints.
   */
  boxes?: Boxes;
  /** More props of the group, e.g. those of a stack. */
  props?: JsonObject;
  /** The order of the nodes in the group. Default: their order in the parent. */
  order?: readonly string[];
  label?: string;
}

/**
 * Wraps sibling nodes in a new group, at the place of the topmost one in the tree. They stay where
 * they are on the screen, at rest, in states and in animations (regroup.ts). In a 3D scene the
 * group is a `group3d` with the identity transform.
 */
export function groupNodes(
  docId: DocId,
  nodeIds: readonly string[],
  opts: GroupOptions = {},
): CommandWithResult<{ groupId: string }> {
  const result = { groupId: '' };
  return {
    label: opts.label ?? `Group ${nodeIds.length} node${nodeIds.length === 1 ? '' : 's'}`,
    result,
    run(draft) {
      const base = baseData(draft, docId);
      const locs = locateAll(base, nodeIds);
      const first = locs[0];
      if (first?.parent === undefined) throw new Error('Nothing to group');
      if (locs.some((l) => l.parent !== first.parent))
        throw new Error('Only nodes with the same parent can be grouped');
      const ids = collectNodeIds(base);
      const id = opts.id ?? generateUniqueId(ID_PREFIX.node, (x) => ids.has(x), opts.rng);
      if (ids.has(id) || !isValidId(id, ID_PREFIX.node))
        throw new Error(`Invalid or used node id "${id}"`);
      const names = collectNodeNames(base);
      const name = uniqueName(opts.name ?? 'group', (x) => names.has(x));
      const doc = draftData(draft, docId);
      let group: JsonObject = { id, type: 'group3d', name };
      let nodes: readonly JsonObject[] = locs.map((l) => l.node);
      if (!is3d(first.node)) {
        const own = opts.props ?? {};
        const arranges = own['layout'] !== undefined && own['layout'] !== 'absolute';
        const packed = pack(base, first.parent, nodes, opts.boxes, arranges);
        group = withValues({ id, type: 'group', name }, { ...own, ...packed.props });
        nodes = packed.nodes.map((n, i) => withEdits(n, locs[i]!.path, packed.edits));
        moveRecorded(base, doc, packed);
      }
      const order = opts.order;
      if (order !== undefined)
        nodes = [...nodes].sort(
          (a, b) => order.indexOf(String(a['id'])) - order.indexOf(String(b['id'])),
        );
      removeLocations(doc, locs);
      const index = Math.max(...locs.map((l) => l.index)) - locs.length + 1;
      ensureChildren(at(doc, parentPath(first))).splice(index, 0, {
        ...group,
        children: [...nodes],
      });
      result.groupId = id;
    },
  };
}

/** Moves what states, animations and actions write for regrouped nodes along with them. */
export function moveRecorded(
  base: JsonObject,
  doc: JsonObject,
  { edits, placed }: Pick<Regrouped, 'edits' | 'placed'>,
): void {
  for (const e of edits) setAt(doc, e.path, e.value);
  removeOverridesTargeting(base, doc, placed, ['x', 'y']);
  removeTracksTargeting(base, doc, placed, ['x', 'y']);
}

/**
 * Replaces groups by their children, which stay where they are (regroup.ts; for that, `boxes`
 * holds the measured boxes of the groups and their children, each in its parent). A `group3d`'s
 * literal transform is composed into its children's (the reparenting rule in transform3d.ts: a
 * group or child with a bound or token transform leaves the child's props as they are). State
 * overrides and animation tracks that targeted the removed groups are removed too (03 § 3.4–3.5).
 */
export function ungroupNodes(docId: DocId, groupIds: readonly string[], boxes?: Boxes): Command {
  return {
    label: groupIds.length === 1 ? 'Ungroup' : `Ungroup ${groupIds.length} groups`,
    run(draft) {
      const base = baseData(draft, docId);
      const all = [...new Set(groupIds)].map((id) => locate(base, id));
      const isGroup = (n: JsonObject): boolean => n['type'] === 'group' || n['type'] === 'group3d';
      for (const l of all) {
        if (!isGroup(l.node) || l.parent === undefined)
          throw new Error(`"${String(l.node['id'])}" is not an inner group`);
      }
      const set = new Set(groupIds);
      const tops = topLevel(all);
      const doc = draftData(draft, docId);
      const flatten = (node: JsonObject): JsonObject[] =>
        childrenOf(node).flatMap((c) => {
          const inner = set.has(String(c['id'])) && isGroup(c) ? flatten(c) : [c];
          const group = literalMatrix(node['props']);
          if (group === null) return inner;
          return inner.map((k) => withProps(k, reparentProps(k['props'], group)));
        });
      let freed: readonly (readonly JsonObject[])[];
      if (tops.some((l) => is3d(l.node))) freed = tops.map((l) => flatten(l.node));
      else {
        const out = unpack(
          base,
          tops.map((l) => ({ parent: l.parent as JsonObject, group: l.node })),
          set,
          boxes,
        );
        freed = out.nodes.map((nodes) =>
          nodes.map((n) => withEdits(n, locate(base, String(n['id'])).path, out.edits)),
        );
        moveRecorded(base, doc, out);
      }
      for (const [i, loc] of [...tops.entries()].reverse()) {
        const parent = at(doc, parentPath(loc));
        ensureChildren(parent).splice(loc.index, 1, ...(freed[i] as JsonObject[]));
        if (Array.isArray(parent['children']) && parent['children'].length === 0)
          delete parent['children'];
      }
      removeOverridesTargeting(base, doc, set);
      removeTracksTargeting(base, doc, set);
      removeGuidesTo(base, doc, set);
    },
  };
}

// ---- node fields -------------------------------------------------------------------------------

/**
 * Sets or removes props on nodes. Pass a `coalesceKey` for continuous gestures (drag, scrub,
 * typing in one field) so they become one undo entry.
 */
export function setProps(
  docId: DocId,
  changes: readonly PropChange[],
  opts: { coalesceKey?: string; label?: string } = {},
): Command {
  const props = [...new Set(changes.map((c) => c.prop))];
  const cmd: Command = {
    label: opts.label ?? (props.length === 1 ? `Change ${props[0] ?? ''}` : 'Change props'),
    run(draft) {
      const base = baseData(draft, docId);
      const doc = draftData(draft, docId);
      for (const c of changes) {
        const node = at(doc, locate(base, c.nodeId).path);
        const current = isJsonObject(node['props']) ? node['props'] : undefined;
        if (c.value === undefined) {
          if (current === undefined || !Object.hasOwn(current, c.prop)) continue;
          delete current[c.prop];
          if (Object.keys(current).length === 0) delete node['props'];
          continue;
        }
        if (
          current !== undefined &&
          Object.hasOwn(current, c.prop) &&
          deepEqual(current[c.prop], c.value)
        )
          continue;
        if (current === undefined) node['props'] = { [c.prop]: cloneJson(c.value) };
        else current[c.prop] = cloneJson(c.value);
      }
    },
  };
  if (opts.coalesceKey !== undefined) cmd.coalesceKey = opts.coalesceKey;
  return cmd;
}

/**
 * Renames a node. Throws for a name that is not an identifier; a name used by another node is
 * auto-suffixed (`button_2`, 02 § 2.5). P1 refactoring (01 § 1.6): expressions of the document
 * that read the node by name (`nodes.<old>`, `nodes['<old>']`) are rewritten to the new name in
 * the same undo entry, unless another node keeps the old name or `updateReferences` is false
 * (see `node-rename.ts`).
 */
export function renameNode(
  docId: DocId,
  nodeId: string,
  name: string,
  opts: { updateReferences?: boolean } = {},
): Command {
  if (!isIdentifier(name))
    throw new Error(`"${name}" is not a valid node name (letters, digits, _; no leading digit)`);
  return {
    label: `Rename to ${name}`,
    run(draft) {
      const base = baseData(draft, docId);
      const loc = locate(base, nodeId);
      if (loc.node['name'] === name) return;
      const names = collectNodeNames(base);
      if (typeof loc.node['name'] === 'string') names.delete(loc.node['name']);
      const final = uniqueName(name, (x) => names.has(x));
      const doc = draftData(draft, docId);
      at(doc, loc.path)['name'] = final;
      if (opts.updateReferences !== false && typeof loc.node['name'] === 'string')
        applyLeafEdits(doc, nodeRenameEdits(base, loc.node['name'], final));
    },
  };
}

/** Sets editor-only flags (`locked`, `hidden`, `color`) on nodes; false/null removes a flag. */
export function setNodeEditorFlags(
  docId: DocId,
  nodeIds: readonly string[],
  flags: EditorFlags,
): Command {
  const verb =
    flags.locked !== undefined
      ? flags.locked
        ? 'Lock'
        : 'Unlock'
      : flags.hidden !== undefined
        ? flags.hidden
          ? 'Hide'
          : 'Show'
        : 'Set label color of';
  return {
    label: nodeIds.length === 1 ? `${verb} node` : `${verb} ${nodeIds.length} nodes`,
    run(draft) {
      const base = baseData(draft, docId);
      const doc = draftData(draft, docId);
      for (const id of new Set(nodeIds)) {
        const node = at(doc, locate(base, id).path);
        const editor: JsonObject = isJsonObject(node['editor']) ? node['editor'] : {};
        const set = (key: string, value: JsonValue | undefined): void => {
          if (value === undefined || value === false || value === null) {
            if (Object.hasOwn(editor, key)) delete editor[key];
          } else if (editor[key] !== value) editor[key] = value;
        };
        if (flags.locked !== undefined) set('locked', flags.locked);
        if (flags.hidden !== undefined) set('hidden', flags.hidden);
        if (flags.color !== undefined) set('color', flags.color);
        if (Object.keys(editor).length === 0) {
          if (Object.hasOwn(node, 'editor')) delete node['editor'];
        } else if (node['editor'] !== editor) node['editor'] = editor;
      }
    },
  };
}

/**
 * Sets any field of a document by JSON Pointer, e.g. `/editor/guides` or `/designSize`; missing
 * parent objects are created. `undefined` removes the field (or array element); `-` appends.
 */
export function setDocField(
  docId: DocId,
  pointer: string,
  value: JsonValue | undefined,
  opts: { coalesceKey?: string; label?: string } = {},
): Command {
  const segs = parsePointer(pointer);
  const last = segs[segs.length - 1];
  if (last === undefined) throw new Error('setDocField needs a non-empty pointer');
  const cmd: Command = {
    label: opts.label ?? `Change ${last}`,
    run(draft) {
      let cur: unknown = draftData(draft, docId);
      for (const seg of segs.slice(0, -1)) {
        let next: unknown = Array.isArray(cur)
          ? cur[Number(seg)]
          : isJsonObject(cur)
            ? cur[seg]
            : undefined;
        if (next === undefined) {
          if (value === undefined) return;
          if (!isJsonObject(cur)) throw new Error(`Cannot create "${seg}" in ${pointer}`);
          cur[seg] = {};
          next = cur[seg];
        }
        cur = next;
      }
      if (Array.isArray(cur)) {
        const i = last === '-' ? cur.length : Number(last);
        if (!Number.isInteger(i) || i < 0 || i > cur.length)
          throw new Error(`Bad array index in ${pointer}`);
        if (value === undefined) {
          if (i < cur.length) cur.splice(i, 1);
        } else if (i === cur.length) cur.push(cloneJson(value));
        else if (!deepEqual(cur[i], value)) cur[i] = cloneJson(value);
      } else if (isJsonObject(cur)) {
        if (value === undefined) {
          if (Object.hasOwn(cur, last)) delete cur[last];
        } else if (!Object.hasOwn(cur, last) || !deepEqual(cur[last], value))
          cur[last] = cloneJson(value);
      } else throw new Error(`No object at ${pointer}`);
    },
  };
  if (opts.coalesceKey !== undefined) cmd.coalesceKey = opts.coalesceKey;
  return cmd;
}

// ---- documents ---------------------------------------------------------------------------------

/** Adds a document. Its id comes from the data (`tokens`/`strings:<locale>` for those kinds). */
export function createDocument(doc: { kind: DocKind; path: string; data: JsonObject }): Command {
  const id = docIdOf(doc.kind, doc.data, doc.path);
  if (id === undefined) throw new Error('The document has no id');
  return {
    label: `New ${KIND_LABEL[doc.kind]}`,
    run(draft) {
      draft.addDoc({ id, kind: doc.kind, path: doc.path, data: cloneJson(doc.data) });
    },
  };
}

/**
 * Changes a document's file path (rename or move; 04 § 4.1: ids never change). With `name`, also
 * sets the document's `name` field, in the same undo entry.
 */
export function renameDocument(docId: DocId, path: string, opts: { name?: string } = {}): Command {
  return {
    label: opts.name !== undefined ? `Rename to ${opts.name}` : 'Move document',
    run(draft) {
      draft.setPath(docId, path);
      if (opts.name !== undefined) draftData(draft, docId)['name'] = opts.name;
    },
  };
}

/** Removes a document; saving moves its file to the trash. */
export function deleteDocument(docId: DocId): Command {
  return {
    label: 'Delete document',
    run(draft) {
      const doc = draft.base.getDoc(docId);
      const name = doc?.data['name'];
      if (typeof name === 'string') this.label = `Delete ${name}`;
      draft.removeDoc(docId);
    },
  };
}

/** `<stem>-copy<suffix>`, `<stem>-copy-2<suffix>`… not used by any document. */
function copyPath(path: string, kind: DocKind, isTaken: (p: string) => boolean): string {
  const suffix = KIND_SUFFIX[kind];
  const stem = path.endsWith(suffix) ? path.slice(0, -suffix.length) : path;
  let candidate = `${stem}-copy${suffix}`;
  for (let n = 2; isTaken(candidate); n++) candidate = `${stem}-copy-${n}${suffix}`;
  return candidate;
}

/**
 * Copies a screen, component, 3D scene or data source with a new id. Host documents also get
 * new node ids, with node references inside the copy rewritten. Data source names are
 * identifiers unique in the project, so they get a suffix; other names get " copy".
 */
export function duplicateDocument(
  docId: DocId,
  opts: { path?: string; rng?: Rng } = {},
): CommandWithResult<{ docId: DocId; path: string }> {
  const result = { docId: '', path: '' };
  return {
    label: 'Duplicate document',
    result,
    run(draft) {
      const doc = draft.base.getDoc(docId);
      if (doc === undefined) throw new Error(`No document "${docId}"`);
      const prefix = docIdPrefix(doc.kind);
      if (prefix === undefined || doc.kind === 'project' || doc.kind === 'asset') {
        throw new Error(`A ${doc.kind} document cannot be duplicated`);
      }
      const id = generateUniqueId(prefix, (x) => draft.base.getDoc(x) !== undefined, opts.rng);
      let data = cloneJson(doc.data as JsonObject);
      data['id'] = id;
      const name = data['name'];
      if (doc.kind === 'data' && typeof name === 'string') {
        const taken = new Set(draft.base.listDocs('data').map((d) => d.data['name']));
        data['name'] = uniqueName(name, (x) => taken.has(x));
      } else if (typeof name === 'string') data['name'] = `${name} copy`;
      if (isJsonObject(data['root'])) {
        const ids = collectNodeIds(doc.data);
        const { copies, to } = renewed([data['root']], ids, new Set(), opts.rng);
        data = remapRefs({ ...data, root: copies[0] as JsonObject }, to) as JsonObject;
      }
      const path = normalizeRelPath(
        opts.path ?? copyPath(doc.path, doc.kind, (p) => pathTaken(draft.base, p)),
      );
      this.label = `Duplicate ${typeof name === 'string' ? name : KIND_LABEL[doc.kind]}`;
      draft.addDoc({ id, kind: doc.kind, path, data });
      result.docId = id;
      result.path = path;
    },
  };
}
