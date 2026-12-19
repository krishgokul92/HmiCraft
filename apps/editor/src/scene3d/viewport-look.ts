/**
 * The scene tab previews the scene as a viewport shows it (07 § 7.14): the tone mapping, exposure
 * and bloom (02 § 2.6.13, P1) of the first `viewport3d` node of the project that shows the scene
 * (screens, then components, each in id order; nodes in tree order). Literal values only: a token
 * or a binding uses the prop's default.
 */
import type { ProjectStore } from '@hmicraft/model';
import type { EditorLook3D, Player, ToneMapping } from '@hmicraft/runtime-core';

import { walk, type NodeData } from '../project/nodes';

const TONES = new Set(['none', 'aces', 'agx', 'neutral']);

export interface ViewportLook {
  look: EditorLook3D;
  /** Where it comes from, e.g. `Vehicle › viewport`. */
  source: string;
  docId: string;
  nodeId: string;
}

/** The look of the first viewport3d showing `sceneId`, or null if none does. */
export function viewportLook(store: ProjectStore, sceneId: string): ViewportLook | null {
  for (const kind of ['screen', 'component'] as const) {
    const docs = [...store.listDocs(kind)].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const doc of docs) {
      const root = (doc.data as { root?: NodeData }).root;
      if (!root) continue;
      for (const { node } of walk(root)) {
        if (node.type !== 'viewport3d' || node.scene !== sceneId) continue;
        const props = (node.props ?? {}) as Record<string, unknown>;
        const look: EditorLook3D = {};
        const tone = props.toneMapping;
        if (typeof tone === 'string' && TONES.has(tone)) look.toneMapping = tone as ToneMapping;
        if (typeof props.exposure === 'number') look.exposure = props.exposure;
        const bloom = props.bloom;
        if (bloom !== null && typeof bloom === 'object' && !Array.isArray(bloom)) {
          const b = bloom as Record<string, unknown>;
          if (!('$bind' in b) && !('$token' in b)) {
            look.bloom = b as unknown as NonNullable<EditorLook3D['bloom']>;
          }
        }
        const name = typeof doc.data.name === 'string' ? doc.data.name : doc.id;
        return { look, source: `${name} › ${node.name}`, docId: doc.id, nodeId: node.id };
      }
    }
  }
  return null;
}

/** The player's `setEditorLook`, or null if this build of the player lacks it. */
export function editorLookSetter(
  player: Player | null | undefined,
): ((look: EditorLook3D | null) => void) | null {
  const fn = (player as unknown as Record<string, unknown> | null | undefined)?.setEditorLook;
  return typeof fn === 'function'
    ? (look) => (fn as (l: EditorLook3D | null) => void).call(player, look)
    : null;
}
