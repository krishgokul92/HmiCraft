/**
 * What an action argument can point at (03 § 3.3 "Targets", 05 § 5.17): node paths of the
 * document's own nodes and, through `instance` and `viewport3d` nodes, of the nodes inside the
 * documents they place (`n_viewport/n_car`). Also the declarations a target's document offers:
 * state groups, animations, params and event args. Pure functions over the project's documents.
 */
import type { Doc } from '@hmicraft/model';

import { findNode, rootNode, walk, type NodeData } from '../project/nodes';

/** One node an action can target. */
export interface TargetOption {
  /** Relative node path: a node id, or placing-node ids and an inner node id joined by `/`. */
  path: string;
  /** Readable path: node names joined by ` › `. */
  label: string;
  type: string;
  /** True when the path reaches into a placed document (it breaks encapsulation, 03 § 3.3). */
  deep: boolean;
  /** The document the node belongs to (for grouping the list). */
  docId: string;
  docName: string;
  /** The document an `instance`/`viewport3d` node places. */
  placed?: string;
}

/** Which nodes an argument accepts. */
export type TargetFilter = 'any' | 'placing' | 'model';

export interface ParamDeclInfo {
  type: string;
  values?: readonly string[];
  default?: unknown;
}

export interface StateGroupInfo {
  name: string;
  states: readonly string[];
  auto: boolean;
}

type GetDoc = (id: string) => Doc | undefined;

/** How deep the list reaches into nested placed documents. */
const MAX_DEPTH = 4;

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

export function docName(doc: Doc): string {
  return str(doc.data['name']) ?? doc.path;
}

/** The document an `instance` (component) or `viewport3d` (scene) node places. */
export function placedDocOf(node: NodeData): string | undefined {
  if (node.type === 'instance') return str(node['component']);
  if (node.type === 'viewport3d') return str(node['scene']);
  return undefined;
}

/**
 * Every node path reachable from `doc`: its own nodes first in tree order, each placing node
 * followed by the nodes of the document it places. Cycles and deep nesting are cut off.
 */
export function targetOptions(getDoc: GetDoc, doc: Doc): TargetOption[] {
  const out: TargetOption[] = [];
  const visit = (d: Doc, prefix: string, labelPrefix: string, chain: readonly string[]) => {
    const root = rootNode(d);
    if (!root) return;
    for (const { node } of walk(root)) {
      const path = `${prefix}${node.id}`;
      const label = `${labelPrefix}${node.name}`;
      const placed = placedDocOf(node);
      out.push({
        path,
        label,
        type: node.type,
        deep: prefix !== '',
        docId: d.id,
        docName: docName(d),
        ...(placed !== undefined ? { placed } : {}),
      });
      if (placed !== undefined && !chain.includes(placed) && chain.length < MAX_DEPTH) {
        const inner = getDoc(placed);
        if (inner) visit(inner, `${path}/`, `${label} › `, [...chain, placed]);
      }
    }
  };
  visit(doc, '', '', [doc.id]);
  return out;
}

/** True if a node of `type` can be the target of an argument with this filter. */
export function acceptsTarget(filter: TargetFilter, option: { type: string }): boolean {
  if (filter === 'placing') return option.type === 'instance' || option.type === 'viewport3d';
  if (filter === 'model') return option.type === 'model';
  return true;
}

/** The node a path reaches, or undefined. */
export function resolveTarget(getDoc: GetDoc, doc: Doc, path: string): NodeData | undefined {
  let current: Doc | undefined = doc;
  let node: NodeData | undefined;
  for (const seg of path.split('/')) {
    if (!current) return undefined;
    node = findNode(rootNode(current), seg)?.node;
    if (!node) return undefined;
    const placed = placedDocOf(node);
    current = placed !== undefined ? getDoc(placed) : undefined;
  }
  return node;
}

/**
 * The document whose declarations an action addresses (03 § 3.3): without a target, the
 * current one; with one, the document the target instance/viewport places. Undefined when the
 * target does not place a document.
 */
export function targetDoc(getDoc: GetDoc, doc: Doc, target: unknown): Doc | undefined {
  if (typeof target !== 'string' || target === '') return doc;
  const node = resolveTarget(getDoc, doc, target);
  const placed = node ? placedDocOf(node) : undefined;
  return placed !== undefined ? getDoc(placed) : undefined;
}

/** State groups of a document, with their state names. */
export function groupsOf(doc: Doc | undefined): StateGroupInfo[] {
  const groups = doc?.data['stateGroups'];
  if (!Array.isArray(groups)) return [];
  return (groups as unknown[])
    .filter(
      (g): g is Record<string, unknown> => typeof g === 'object' && g !== null && !Array.isArray(g),
    )
    .map((g) => ({
      name: str(g['name']) ?? '',
      states: Array.isArray(g['states'])
        ? (g['states'] as unknown[])
            .map((s) =>
              typeof s === 'object' && s !== null ? str((s as { name?: unknown }).name) : undefined,
            )
            .filter((n): n is string => n !== undefined)
        : [],
      auto: Array.isArray(g['auto']) && g['auto'].length > 0,
    }))
    .filter((g) => g.name !== '');
}

/** Names of a document's animations (03 § 3.5). */
export function animationsOf(doc: Doc | undefined): string[] {
  const list = doc?.data['animations'];
  if (!Array.isArray(list)) return [];
  return list
    .map((a) =>
      typeof a === 'object' && a !== null ? str((a as { name?: unknown }).name) : undefined,
    )
    .filter((n): n is string => n !== undefined && n !== '');
}

/** Declared params of a screen, component or scene (02 § 2.9). */
export function paramsOf(doc: Doc | undefined): Record<string, ParamDeclInfo> {
  const params = doc?.data['params'];
  if (!params || typeof params !== 'object' || Array.isArray(params)) return {};
  const out: Record<string, ParamDeclInfo> = {};
  for (const [name, d] of Object.entries(params as Record<string, unknown>)) {
    if (!d || typeof d !== 'object') continue;
    const decl = d as { type?: unknown; values?: unknown; default?: unknown };
    out[name] = {
      type: str(decl.type) ?? 'string',
      ...(Array.isArray(decl.values)
        ? { values: decl.values.filter((v) => typeof v === 'string') }
        : {}),
      ...('default' in decl ? { default: decl.default } : {}),
    };
  }
  return out;
}

/** Declared custom events of a component or scene, with their typed args (02 § 2.9). */
export function eventsOf(
  doc: Doc | undefined,
): { name: string; args: Record<string, ParamDeclInfo> }[] {
  const events = doc?.data['events'];
  if (!Array.isArray(events)) return [];
  const out: { name: string; args: Record<string, ParamDeclInfo> }[] = [];
  for (const e of events) {
    if (!e || typeof e !== 'object') continue;
    const name = str((e as { name?: unknown }).name);
    if (name === undefined) continue;
    const args: Record<string, ParamDeclInfo> = {};
    const raw = (e as { args?: unknown }).args;
    if (raw && typeof raw === 'object' && !Array.isArray(raw))
      for (const [k, d] of Object.entries(raw as Record<string, unknown>)) {
        if (!d || typeof d !== 'object') continue;
        const decl = d as { type?: unknown; values?: unknown };
        args[k] = {
          type: str(decl.type) ?? 'string',
          ...(Array.isArray(decl.values)
            ? { values: decl.values.filter((v) => typeof v === 'string') }
            : {}),
        };
      }
    out.push({ name, args });
  }
  return out;
}
