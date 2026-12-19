/**
 * Live edit (07 § 7.15, P1): Play in a split view beside the design canvas. Edits already
 * patch the running prototype (hot reload, 08 § 8.3: `forwardChanges` in play-session.ts); this
 * module adds the split layout, the switch, and selection sync.
 *
 * - **Split.** With live edit on, the Play tab opens to the right of the documents instead of
 *   as one of their tabs. Switching it during a run moves the tab (to the right, or back among
 *   the documents) without restarting.
 * - **Inspector.** While live edit is on, the Inspector keeps editing the design (it is
 *   read-only during an ordinary run); the live values of the node picked with Inspect move to
 *   a **Live values** tab beside it.
 * - **Selection sync.** A node picked on the Play canvas (Inspect) is selected in its document,
 *   which opens in the design area if needed. The other direction is not synced: a design node
 *   can be shown many times in a run (instances, repeaters), so there is no single node to
 *   outline.
 * - **Structural edits** follow the hot-reload rules: adding, removing, moving or retyping
 *   nodes rebuilds the affected subtree (nodes that keep their id and type keep their runtime
 *   values), state group changes re-resolve states, animations continue at their local time,
 *   and project changes (start screen, profiles, locales, themes) or switching the device
 *   restart the run. Undo, redo and History reverts are ordinary changes and reload the same
 *   way.
 *
 * The switch is a per-user setting kept in `localStorage` (07 § 7.19 app settings), off by
 * default.
 */
import type { DockviewApi, IDockviewPanel } from 'dockview-react';
import { create } from 'zustand';

import { selectPart } from '../scene3d/scene-store';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';

const STORAGE_KEY = 'hmicraft.liveEdit';

function stored(): boolean {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

interface LiveEditState {
  on: boolean;
  setOn(on: boolean): void;
}

export const useLiveEdit = create<LiveEditState>()((set) => ({
  on: stored(),
  setOn: (on) => {
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, on ? 'on' : 'off');
    } catch {
      // Not saved: the switch still works for this session.
    }
    set({ on });
  },
}));

/** The document tab the Play tab sits beside: the active document's, else any. */
function anchorPanel(api: DockviewApi): IDockviewPanel | undefined {
  const active = useEditor.getState().activeDocId;
  return (
    (active ? api.getPanel(`doc:${active}`) : undefined) ??
    api.panels.find((p) => p.id.startsWith('doc:')) ??
    api.getPanel('welcome')
  );
}

/** Where a new Play tab goes: beside the documents (live edit) or among them. */
export function playPanelPosition(
  api: DockviewApi,
  liveEdit: boolean,
): { referencePanel: string; direction: 'right' | 'within' | 'left' } {
  const anchor = anchorPanel(api);
  if (!anchor) return { referencePanel: 'inspector', direction: 'left' };
  return { referencePanel: anchor.id, direction: liveEdit ? 'right' : 'within' };
}

/** True if the Play tab shares its group with a document tab (not split). */
function playIsAmongDocuments(play: IDockviewPanel): boolean {
  return play.group.panels.some((p) => p.id.startsWith('doc:') || p.id === 'welcome');
}

/**
 * Moves a running Play tab for the live-edit switch: to a group of its own on the right of the
 * documents, or back among them. Does nothing when it is already where it belongs.
 */
export function arrangePlayPanel(api: DockviewApi, liveEdit: boolean): void {
  const play = api.getPanel('play');
  if (!play) return;
  const among = playIsAmongDocuments(play);
  if (liveEdit === !among) return;
  const anchor = anchorPanel(api);
  if (!anchor || anchor.id === 'play') return;
  play.api.moveTo({ group: anchor.group, position: liveEdit ? 'right' : 'center' });
  play.api.setActive();
  // The document stays in front of its own group.
  if (liveEdit) anchor.api.setActive();
}

/** Adds the Live values tab beside the Inspector (live edit), or removes it. */
export function arrangeLiveValues(api: DockviewApi, show: boolean): void {
  const panel = api.getPanel('liveValues');
  if (!show) {
    panel?.api.close();
    return;
  }
  if (panel || !api.getPanel('inspector')) return;
  api.addPanel({
    id: 'liveValues',
    component: 'liveValues',
    title: 'Live values',
    position: { referencePanel: 'inspector', direction: 'within' },
    inactive: true,
  });
}

/**
 * Selection sync from Play to the design: while live edit is on, a node picked with Inspect is
 * selected in its document (opened in the design area). Returns the unsubscribe function.
 */
export function syncPickedToSelection(): () => void {
  return usePlay.subscribe((s, prev) => {
    if (s.picked === prev.picked || !s.picked || !useLiveEdit.getState().on) return;
    const { docId, nodeId, part } = s.picked;
    if (!docId) return;
    const ui = useEditor.getState();
    ui.openDoc(docId);
    // A glTF part picked in a viewport (07 § 7.15) selects the part (and its model) in the scene.
    if (nodeId && part) selectPart(docId, nodeId, part);
    else ui.setSelection(docId, nodeId ? [nodeId] : []);
  });
}
