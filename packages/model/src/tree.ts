/** Node tree helpers for host documents (02 § 2.5): walk, find, pointers. */
import { getNodeTypeDef } from '@hmicraft/schema';
import { isJsonObject, toPointer } from './json';
import type { JsonObject } from './types';

/** Path of a node inside its document, e.g. `['root', 'children', 2]`. */
export type NodePath = readonly (string | number)[];

/** Where a node is in its document. */
export interface NodeLocation {
  readonly node: JsonObject;
  /** Path segments from the document root. */
  readonly path: NodePath;
  /** JSON Pointer of the node, e.g. `/root/children/2`. */
  readonly pointer: string;
  /** Parent node, undefined for the root. */
  readonly parent: JsonObject | undefined;
  /** Index in the parent's `children`, -1 for the root. */
  readonly index: number;
  readonly depth: number;
}

class Location implements NodeLocation {
  private ptr: string | undefined;

  constructor(
    readonly node: JsonObject,
    readonly path: NodePath,
    readonly parent: JsonObject | undefined,
    readonly index: number,
    readonly depth: number,
  ) {}

  get pointer(): string {
    this.ptr ??= toPointer(this.path);
    return this.ptr;
  }
}

/** The `children` array of a node, or an empty array. */
export function childrenOf(node: JsonObject): readonly JsonObject[] {
  const children = node['children'];
  return Array.isArray(children) ? children.filter(isJsonObject) : [];
}

/**
 * Calls `fn` for every node of a host document in tree order (parents before children).
 * Return `false` from `fn` to skip a node's children.
 */
export function walkNodes(
  doc: JsonObject,
  fn: (node: JsonObject, loc: NodeLocation) => void | boolean,
): void {
  const root = doc['root'];
  if (!isJsonObject(root)) return;
  const visit = (
    node: JsonObject,
    path: NodePath,
    parent: JsonObject | undefined,
    index: number,
    depth: number,
  ): void => {
    if (fn(node, new Location(node, path, parent, index, depth)) === false) return;
    const children = node['children'];
    if (!Array.isArray(children)) return;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (isJsonObject(child)) visit(child, [...path, 'children', i], node, i, depth + 1);
    }
  };
  visit(root, ['root'], undefined, -1, 0);
}

/** Calls `fn` for every node object of a document, without building locations (fast). */
function eachNode(doc: JsonObject, fn: (node: JsonObject) => void): void {
  const root = doc['root'];
  if (isJsonObject(root)) walkSubtree(root, fn);
}

const indexCache = new WeakMap<object, ReadonlyMap<string, NodeLocation>>();

/**
 * Node id → location for a document. Cached per root object, so repeated lookups on an
 * unchanged (immutable) document are free. The first node wins if ids repeat.
 */
export function nodeIndex(doc: JsonObject): ReadonlyMap<string, NodeLocation> {
  const root = doc['root'];
  if (!isJsonObject(root)) return new Map();
  const cached = indexCache.get(root);
  if (cached !== undefined) return cached;
  const map = new Map<string, NodeLocation>();
  walkNodes(doc, (node, loc) => {
    const id = node['id'];
    if (typeof id === 'string' && !map.has(id)) map.set(id, loc);
  });
  if (Object.isFrozen(root)) indexCache.set(root, map);
  return map;
}

/** Depth-first search for one node, allocating only the path of the result. */
function searchNode(root: JsonObject, nodeId: string): NodeLocation | undefined {
  const path: (string | number)[] = ['root'];
  const visit = (
    node: JsonObject,
    parent: JsonObject | undefined,
    index: number,
    depth: number,
  ): NodeLocation | undefined => {
    if (node['id'] === nodeId) return new Location(node, [...path], parent, index, depth);
    const children = node['children'];
    if (!Array.isArray(children)) return undefined;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      if (!isJsonObject(child)) continue;
      path.push('children', i);
      const found = visit(child, node, i, depth + 1);
      path.length -= 2;
      if (found !== undefined) return found;
    }
    return undefined;
  };
  return visit(root, undefined, -1, 0);
}

/** Location of a node by id, or undefined. Uses the cached index when there is one. */
export function findNode(doc: JsonObject, nodeId: string): NodeLocation | undefined {
  const root = doc['root'];
  if (!isJsonObject(root)) return undefined;
  const cached = indexCache.get(root);
  return cached !== undefined ? cached.get(nodeId) : searchNode(root, nodeId);
}

/** JSON Pointer of a node by id, or undefined. */
export function nodePointer(doc: JsonObject, nodeId: string): string | undefined {
  return findNode(doc, nodeId)?.pointer;
}

/** All node ids of a document. */
export function collectNodeIds(doc: JsonObject): Set<string> {
  const ids = new Set<string>();
  eachNode(doc, (node) => {
    const id = node['id'];
    if (typeof id === 'string') ids.add(id);
  });
  return ids;
}

/** All node names of a document. */
export function collectNodeNames(doc: JsonObject): Set<string> {
  const names = new Set<string>();
  eachNode(doc, (node) => {
    const name = node['name'];
    if (typeof name === 'string') names.add(name);
  });
  return names;
}

/** True if nodes of this type may have authored `children` (props.json `container`). */
export function isContainerType(type: string): boolean {
  return getNodeTypeDef(type)?.container === true;
}

/** Calls `fn` for a node and all its descendants (tree order). */
export function walkSubtree(node: JsonObject, fn: (node: JsonObject) => void): void {
  fn(node);
  const children = node['children'];
  if (!Array.isArray(children)) return;
  for (const child of children) if (isJsonObject(child)) walkSubtree(child, fn);
}
