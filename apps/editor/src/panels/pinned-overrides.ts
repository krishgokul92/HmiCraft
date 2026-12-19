/**
 * Param overrides of the pinned state (07 § 7.5): while a state is pinned, the Inspector shows
 * and records an instance's (or viewport's) params as overrides of that state.
 */
import { useEditor } from '../state/editor-store';

/**
 * The param values the pinned state of `docId` overrides on node `nodeId` (param name → value),
 * or null when no state is pinned.
 */
export function usePinnedParamOverrides(
  docId: string,
  nodeId: string,
): Readonly<Record<string, unknown>> | null {
  const pin = useEditor((s) => s.pinned[docId]);
  useEditor((s) => s.revision);
  const doc = useEditor.getState().session?.store.getDoc(docId);
  if (!pin || !doc) return null;
  const groups = doc.data['stateGroups'];
  const group = Array.isArray(groups)
    ? (groups as { name?: unknown; states?: unknown }[]).find((g) => g.name === pin.group)
    : undefined;
  const state = Array.isArray(group?.states)
    ? (group.states as { name?: unknown; overrides?: unknown }[]).find((s) => s.name === pin.state)
    : undefined;
  const out: Record<string, unknown> = {};
  if (Array.isArray(state?.overrides))
    for (const o of state.overrides as { target?: unknown; param?: unknown; value?: unknown }[])
      if (o.target === nodeId && typeof o.param === 'string') out[o.param] = o.value;
  return out;
}
