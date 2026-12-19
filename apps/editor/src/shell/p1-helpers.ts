/** Small model reads for the P1 editor features (rename refactoring, binding presets). */
import type { Doc, ProjectStore } from '@hmicraft/model';

import type { PresetStateGroup } from '../ui/BindingPresets';
import * as M from './model-commands';

/** The state groups of a document with their states, for *Switch on state…*. */
export function stateGroupsOf(doc: Doc | undefined): PresetStateGroup[] {
  const groups = doc?.data.stateGroups;
  if (!Array.isArray(groups)) return [];
  const out: PresetStateGroup[] = [];
  for (const g of groups) {
    if (typeof g !== 'object' || g === null || Array.isArray(g)) continue;
    const { name, states } = g as { name?: unknown; states?: unknown };
    if (typeof name !== 'string' || !Array.isArray(states)) continue;
    const names = states
      .map((st) =>
        typeof st === 'object' && st !== null ? (st as { name?: unknown }).name : undefined,
      )
      .filter((n): n is string => typeof n === 'string');
    if (names.length > 0) out.push({ name, states: names });
  }
  return out;
}

/**
 * How many expressions renaming a node would rewrite (0 when references are not updated, the
 * name is invalid or the node is gone).
 */
export function renamedReferences(
  store: ProjectStore,
  docId: string,
  nodeId: string,
  name: string,
  opts: { updateReferences?: boolean } = {},
): number {
  if (opts.updateReferences === false || !M.isIdentifier(name)) return 0;
  try {
    return M.previewNodeRename(store, docId, nodeId, name).references.length;
  } catch {
    return 0;
  }
}
