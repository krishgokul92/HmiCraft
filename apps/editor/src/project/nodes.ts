/** Read helpers for node trees inside host documents (02 § 2.5). */
import type { Doc } from '@hmicraft/model';
import { getNodeTypeDef } from '@hmicraft/schema';

export interface NodeData {
  id: string;
  type: string;
  name: string;
  props?: Record<string, unknown>;
  children?: NodeData[];
  editor?: { locked?: boolean; hidden?: boolean; color?: string };
  [key: string]: unknown;
}

export interface NodeHit {
  node: NodeData;
  parent: NodeData | null;
  index: number;
  depth: number;
}

/** Root node of a screen, component or scene document. */
export function rootNode(doc: Doc | undefined): NodeData | null {
  const root = (doc?.data as { root?: unknown } | undefined)?.root;
  return isNode(root) ? root : null;
}

function isNode(v: unknown): v is NodeData {
  return typeof v === 'object' && v !== null && typeof (v as NodeData).id === 'string';
}

/** Depth-first, parents before children, children in paint order. */
export function* walk(
  root: NodeData,
  parent: NodeData | null = null,
  depth = 0,
): Generator<NodeHit> {
  const stack: NodeHit[] = [{ node: root, parent, index: 0, depth }];
  while (stack.length > 0) {
    const hit = stack.pop()!;
    yield hit;
    const kids = hit.node.children ?? [];
    for (let i = kids.length - 1; i >= 0; i--) {
      const k = kids[i];
      if (isNode(k)) stack.push({ node: k, parent: hit.node, index: i, depth: hit.depth + 1 });
    }
  }
}

interface NodeIndex {
  /** First hit of each id in walk order (what `findNode` returns). */
  hits: Map<string, NodeHit>;
  /** Parent id of each id (the last hit wins, as `ancestry` walks). */
  parents: Map<string, string | null>;
}

const indexes = new WeakMap<NodeData, NodeIndex>();

/**
 * Lookups by id in a frozen tree. Documents in the model store are immutable (frozen), so one
 * walk serves every lookup in that version of the tree: selecting on a 2,000-node document asks
 * for nodes and their ancestors many times per click (07 § 7.3, 09 § 9.6). Null for a tree that
 * may still change.
 */
function nodeIndex(root: NodeData): NodeIndex | null {
  if (!Object.isFrozen(root)) return null;
  let index = indexes.get(root);
  if (index === undefined) {
    index = { hits: new Map(), parents: new Map() };
    for (const hit of walk(root)) {
      if (!index.hits.has(hit.node.id)) index.hits.set(hit.node.id, hit);
      index.parents.set(hit.node.id, hit.parent?.id ?? null);
    }
    indexes.set(root, index);
  }
  return index;
}

export function findNode(root: NodeData | null, id: string): NodeHit | null {
  if (!root) return null;
  const index = nodeIndex(root);
  if (index !== null) return index.hits.get(id) ?? null;
  for (const hit of walk(root)) if (hit.node.id === id) return hit;
  return null;
}

/** Ids from the root down to `id` (inclusive), or null. */
export function ancestry(root: NodeData | null, id: string): string[] | null {
  if (!root) return null;
  let parents = nodeIndex(root)?.parents;
  if (parents === undefined) {
    parents = new Map<string, string | null>();
    for (const hit of walk(root)) parents.set(hit.node.id, hit.parent?.id ?? null);
  }
  if (!parents.has(id)) return null;
  const out: string[] = [];
  let cur: string | null = id;
  while (cur !== null) {
    out.unshift(cur);
    cur = parents.get(cur) ?? null;
  }
  return out;
}

export function isContainer(type: string): boolean {
  return getNodeTypeDef(type)?.container === true;
}

/** Literal number value of a prop, or undefined (absent, token, binding…). */
export function numProp(node: NodeData, prop: string): number | undefined {
  const v = node.props?.[prop];
  return typeof v === 'number' ? v : undefined;
}

/** A free node name based on `base` (e.g. `rect`, `rect2`, `rect3`…), unique in the document. */
export function freeName(root: NodeData | null, base: string): string {
  const used = new Set<string>();
  if (root) for (const { node } of walk(root)) used.add(node.name);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}${i}`)) return `${base}${i}`;
}

/**
 * Removes ids whose ancestor is also in the list, so operations on a selection never touch a
 * node twice.
 */
export function topmost(root: NodeData | null, ids: readonly string[]): string[] {
  const set = new Set(ids);
  return ids.filter((id) => {
    const chain = ancestry(root, id);
    return chain !== null && !chain.slice(0, -1).some((a) => set.has(a));
  });
}
