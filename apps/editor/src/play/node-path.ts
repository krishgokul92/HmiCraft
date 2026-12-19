/**
 * Maps a global instance or node path from the running prototype (05 § 5.17), e.g.
 * `root/scr_shell@0/n_host/scr_library@1/n_list[3]/n_title`, back to the document and node
 * the editor shows, so Console entries and inspect picks can reveal their node.
 */
import type { ProjectStore } from '@hmicraft/model';

import { findNode, rootNode } from '../project/nodes';

export interface PathTarget {
  /** Document the path ends in (a screen, component or scene). */
  docId: string;
  /** Node in that document; absent when the path ends at a screen or overlay instance. */
  nodeId?: string;
  /** glTF node of a picked model (`…/n_car#DoorL`, 07 § 7.15 Inspect in 3D). */
  part?: string;
}

/** The node path without a `#part` suffix (05 § 5.17 paths of glTF parts). */
export function modelPathOf(path: string): string {
  const hash = path.indexOf('#');
  return hash < 0 ? path : path.slice(0, hash);
}

/**
 * Resolves `path` against the project. Overlay segments (`overlay:<id>`) need the overlay's
 * component, which only the running player knows: pass it as `overlayDoc`. Returns null if the
 * path does not lead into a known document.
 */
export function resolveNodePath(
  store: ProjectStore,
  path: string,
  overlayDoc: (overlayId: string) => string | undefined = () => undefined,
): PathTarget | null {
  let docId: string | null = null;
  let nodeId: string | undefined;
  const hash = path.indexOf('#');
  const part = hash < 0 ? undefined : path.slice(hash + 1);
  for (const seg of modelPathOf(path).split('/')) {
    if (seg === '' || seg === 'root') continue;
    if (seg.startsWith('overlay:')) {
      docId = overlayDoc(seg.slice('overlay:'.length)) ?? null;
      nodeId = undefined;
      continue;
    }
    const at = /^(.+)@\d+$/.exec(seg);
    if (at) {
      docId = at[1] ?? null;
      nodeId = undefined;
      continue;
    }
    if (docId === null) return null;
    // Paths skip intermediate containers (node ids are unique per document), so a node right
    // after another node is inside the document of the first (an instance or viewport3d).
    if (nodeId !== undefined) {
      const inner = innerDocOf(store, docId, nodeId, false);
      if (inner === null) return null;
      docId = inner;
    }
    const item = /^(.+)\[[^\]]*\]$/.exec(seg);
    if (item) {
      // A repeater item: the following segments are inside its template.
      const inner = innerDocOf(store, docId, item[1] ?? '', true);
      if (inner === null) return null;
      docId = inner;
      nodeId = undefined;
    } else {
      nodeId = seg;
    }
  }
  if (docId === null || !store.getDoc(docId)) return null;
  if (nodeId === undefined) return { docId };
  return part === undefined || part === '' ? { docId, nodeId } : { docId, nodeId, part };
}

/**
 * The document an instance path (05 § 5.17) is an instance of: a screen, an overlay's component,
 * the component or scene an `instance`/`viewport3d` node places, a repeater item's template.
 * Null when the path leads nowhere known.
 */
export function instanceDocOf(
  store: ProjectStore,
  path: string,
  overlayDoc: (overlayId: string) => string | undefined = () => undefined,
): string | null {
  const t = resolveNodePath(store, path, overlayDoc);
  if (t === null) return null;
  return t.nodeId === undefined ? t.docId : innerDocOf(store, t.docId, t.nodeId, false);
}

/** The document a node leads into (instance, viewport3d, repeater item), or null. */
function innerDocOf(
  store: ProjectStore,
  docId: string,
  nodeId: string,
  repeaterItem: boolean,
): string | null {
  const node = findNode(rootNode(store.getDoc(docId)), nodeId)?.node;
  if (!node) return null;
  const ref = repeaterItem
    ? node.type === 'repeater'
      ? node['template']
      : undefined
    : node.type === 'instance'
      ? node['component']
      : node.type === 'viewport3d'
        ? node['scene']
        : undefined;
  return typeof ref === 'string' ? ref : null;
}
