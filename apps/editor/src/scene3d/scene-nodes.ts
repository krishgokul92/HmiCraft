/**
 * Scene-tree helpers for the 3D editor (02 § 2.14): camera lists, the aspect of the viewports
 * that show a scene, asset lists by kind, and new 3D nodes for the Add menu.
 */
import type { Doc } from '@hmicraft/model';

import { walk, type NodeData } from '../project/nodes';
import type { EditorCamera3D } from './player3d';
import { hasTransform } from './transform3d';

/** Camera nodes in tree order (the first is a viewport's default camera, 02 § 2.6.13). */
export function cameraNodes(root: NodeData | null): NodeData[] {
  if (!root) return [];
  const out: NodeData[] = [];
  for (const { node } of walk(root)) if (node.type === 'camera') out.push(node);
  return out;
}

/** Ids of nodes that can be transformed, without those whose ancestor is also listed. */
export function transformable(root: NodeData | null, ids: readonly string[]): string[] {
  if (!root) return [];
  const wanted = new Set(ids);
  const out: string[] = [];
  const visit = (node: NodeData, covered: boolean) => {
    const take = !covered && wanted.has(node.id) && hasTransform(node.type);
    if (take) out.push(node.id);
    for (const c of node.children ?? []) visit(c, covered || take);
  };
  visit(root, false);
  // Keep selection order.
  return ids.filter((id) => out.includes(id));
}

const DEFAULT_VIEWPORT = { width: 640, height: 360 };

export interface ViewportAspect {
  /** e.g. `Home › viewport`. */
  label: string;
  /** Width / height. */
  aspect: number;
}

/** Literal sizes of the `viewport3d` nodes that show a scene, in document order. */
export function viewportAspects(docs: readonly Doc[], sceneId: string): ViewportAspect[] {
  const out: ViewportAspect[] = [];
  for (const doc of docs) {
    if (doc.kind !== 'screen' && doc.kind !== 'component') continue;
    const root = (doc.data as { root?: NodeData }).root;
    if (!root || typeof root !== 'object') continue;
    for (const { node } of walk(root)) {
      if (node.type !== 'viewport3d' || node.scene !== sceneId) continue;
      const w = node.props?.width;
      const h = node.props?.height;
      const width = typeof w === 'number' && w > 0 ? w : DEFAULT_VIEWPORT.width;
      const height = typeof h === 'number' && h > 0 ? h : DEFAULT_VIEWPORT.height;
      const docName = typeof doc.data.name === 'string' ? doc.data.name : doc.id;
      out.push({ label: `${docName} › ${node.name}`, aspect: width / height });
    }
  }
  return out;
}

export interface AssetOption {
  id: string;
  label: string;
}

/** Assets of a kind (02 § 2.12), labelled by their path under `assets/`. */
export function assetOptions(docs: readonly Doc[], kind: string): AssetOption[] {
  return docs
    .filter((d) => d.kind === 'asset' && d.data.kind === kind)
    .map((d) => ({ id: d.id, label: d.path.replace(/^assets\//, '').replace(/\.meta\.json$/, '') }))
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
}

export type NewNodeKind =
  'group3d' | 'model' | 'camera' | 'directional' | 'point' | 'spot' | 'ambient';

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * A new 3D node. Cameras start at the editor camera, so "Add camera" captures the current view;
 * point and spot lights start above the editor camera's target.
 */
export function newNode3d(
  kind: NewNodeKind,
  id: string,
  name: string,
  opts: { asset?: string; view?: EditorCamera3D } = {},
): NodeData {
  const view = opts.view;
  switch (kind) {
    case 'group3d':
      return { id, type: 'group3d', name, props: {} };
    case 'model':
      return { id, type: 'model', name, props: { asset: opts.asset ?? null } };
    case 'camera':
      return {
        id,
        type: 'camera',
        name,
        props: view
          ? {
              position: view.position.map(round3),
              target: view.target.map(round3),
              fov: round3(view.fov),
            }
          : { position: [0, 1.5, 5], target: [0, 0.5, 0] },
      };
    case 'directional':
      return {
        id,
        type: 'light',
        name,
        props: { kind: 'directional', rotation: [-50, 30, 0], intensity: 2 },
      };
    case 'ambient':
      return { id, type: 'light', name, props: { kind: 'ambient', intensity: 0.5 } };
    case 'point':
    case 'spot': {
      const t = view?.target ?? [0, 0, 0];
      return {
        id,
        type: 'light',
        name,
        props: {
          kind,
          position: [round3(t[0]), round3(t[1] + 3), round3(t[2])],
          ...(kind === 'spot' ? { rotation: [-90, 0, 0] } : {}),
          intensity: 2,
        },
      };
    }
  }
}

/** Base name for a new node of a kind. */
export function baseName(kind: NewNodeKind): string {
  switch (kind) {
    case 'group3d':
      return 'group';
    case 'directional':
      return 'sun';
    case 'model':
    case 'camera':
    case 'point':
    case 'spot':
    case 'ambient':
      return kind === 'point' || kind === 'spot' || kind === 'ambient' ? `${kind}Light` : kind;
  }
}
