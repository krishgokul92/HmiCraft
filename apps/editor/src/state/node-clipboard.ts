/**
 * The editor's node clipboard (07 § 7.3 Cut/Copy/Paste), kept across tabs so nodes can be pasted
 * into another document. It holds JSON copies of the copied nodes and whether they are 2D or 3D
 * nodes (02 § 2.6, § 2.14): the two never mix, and pasting refuses the other kind with a message.
 */
import { getNodeTypeDef } from '@hmicraft/schema';

import type { NodeData } from '../project/nodes';

export type NodeDimension = '2d' | '3d';

/** Where a copied 3D node sat, so a paste elsewhere can keep it in place in the world. */
export interface NodePlacement {
  /** Its parent node at copy time. */
  parentId: string;
  /** The parent's world matrix at copy time (column-major 4×4, three.js `elements`). */
  parentWorld: readonly number[];
}

export interface NodeClipboard {
  /** JSON copies of the copied nodes (top-most only, in selection order). */
  nodes: readonly NodeData[];
  dimension: NodeDimension;
  /** Document copied from (3D pastes into the same document keep the nodes' parent). */
  docId?: string;
  /** 3D nodes: one placement per node. */
  placements?: readonly NodePlacement[];
}

let current: NodeClipboard | null = null;

/** 2D or 3D for a node type (02 § 2.6, § 2.14), or null for an unknown type. */
export function nodeDimension(type: string): NodeDimension | null {
  const d = getNodeTypeDef(type)?.dimension;
  return d === '2d' || d === '3d' ? d : null;
}

/** Replaces the clipboard with JSON copies of `nodes`. */
export function setNodeClipboard(entry: NodeClipboard): void {
  current = {
    ...entry,
    nodes: entry.nodes.map((n) => JSON.parse(JSON.stringify(n)) as NodeData),
  };
}

export function nodeClipboard(): NodeClipboard | null {
  return current;
}

export function clearNodeClipboard(): void {
  current = null;
}

/**
 * The clipboard's nodes for pasting into a `dimension` document (fresh JSON copies): null when it
 * is empty, or a message when it holds the other kind of nodes.
 */
export function pasteableNodes(
  dimension: NodeDimension,
): { ok: true; entry: NodeClipboard } | { ok: false; message: string } | null {
  const c = current;
  if (!c || c.nodes.length === 0) return null;
  const other =
    c.dimension !== dimension || c.nodes.some((n) => nodeDimension(n.type) !== dimension);
  if (other)
    return {
      ok: false,
      message:
        dimension === '3d'
          ? 'The clipboard holds 2D nodes: they cannot be pasted into a 3D scene.'
          : 'The clipboard holds 3D nodes: they can only be pasted into a 3D scene.',
    };
  return {
    ok: true,
    entry: { ...c, nodes: c.nodes.map((n) => JSON.parse(JSON.stringify(n)) as NodeData) },
  };
}
