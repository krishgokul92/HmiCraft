/**
 * Scene editor UI state (07 § 7.14), not undoable and not saved: the selected glTF part, gizmo
 * mode and space, editor aids, the editor camera and view-through camera per scene document,
 * and clips being previewed. Node selection itself stays in `useEditor`.
 */
import { create } from 'zustand';

import { useEditor } from '../state/editor-store';
import type { GizmoMode, GizmoSpace } from './gizmo-math';
import type { EditorCamera3D } from './player3d';

/** A glTF-internal node of a `model` node, selected to create part overrides. */
export interface PartSelection {
  nodeId: string;
  name: string;
}

export interface Scene3DState {
  /** Selected part per document. Valid only while its model node is the only selected node. */
  part: Readonly<Record<string, PartSelection | null>>;
  gizmo: GizmoMode;
  space: GizmoSpace;
  aids: { grid: boolean; axes: boolean };
  /** Preview the look (tone mapping, exposure, bloom) of a viewport showing the scene (P1). */
  look: boolean;
  /** Editor camera per scene document. */
  camera: Readonly<Record<string, EditorCamera3D>>;
  /** Camera node id shown by View through camera, per scene document. */
  viewThrough: Readonly<Record<string, string | null>>;
  /** Clip previewed per `docId/nodeId`. */
  previewing: Readonly<Record<string, string>>;
  /** Which viewport's aspect frames View through camera (index into the scene's viewports). */
  frameSource: Readonly<Record<string, number>>;

  setPart(docId: string, part: PartSelection | null): void;
  setGizmo(mode: GizmoMode): void;
  setSpace(space: GizmoSpace): void;
  setAids(aids: Partial<Scene3DState['aids']>): void;
  setLook(on: boolean): void;
  setCamera(docId: string, camera: EditorCamera3D): void;
  setViewThrough(docId: string, cameraNodeId: string | null): void;
  setPreviewing(docId: string, nodeId: string, clip: string | null): void;
  /** Forgets a document's clip previews (its scene tab closed). */
  clearPreviewing(docId: string): void;
  setFrameSource(docId: string, index: number): void;
  reset(): void;
}

const INITIAL = {
  part: {},
  gizmo: 'move' as GizmoMode,
  space: 'world' as GizmoSpace,
  aids: { grid: true, axes: true },
  look: true,
  camera: {},
  viewThrough: {},
  previewing: {},
  frameSource: {},
};

export const useScene3d = create<Scene3DState>()((set) => ({
  ...INITIAL,
  setPart: (docId, part) => set((s) => ({ part: { ...s.part, [docId]: part } })),
  setGizmo: (gizmo) => set({ gizmo }),
  setSpace: (space) => set({ space }),
  setAids: (aids) => set((s) => ({ aids: { ...s.aids, ...aids } })),
  setLook: (look) => set({ look }),
  setCamera: (docId, camera) => set((s) => ({ camera: { ...s.camera, [docId]: camera } })),
  setViewThrough: (docId, id) => set((s) => ({ viewThrough: { ...s.viewThrough, [docId]: id } })),
  setPreviewing: (docId, nodeId, clip) =>
    set((s) => {
      const previewing = { ...s.previewing };
      if (clip === null) delete previewing[`${docId}/${nodeId}`];
      else previewing[`${docId}/${nodeId}`] = clip;
      return { previewing };
    }),
  clearPreviewing: (docId) =>
    set((s) => ({
      previewing: Object.fromEntries(
        Object.entries(s.previewing).filter(([k]) => !k.startsWith(`${docId}/`)),
      ),
    })),
  setFrameSource: (docId, index) =>
    set((s) => ({ frameSource: { ...s.frameSource, [docId]: index } })),
  reset: () => set(INITIAL),
}));

/** The selected part of a document, if its model is the only selected node. */
export function selectedPart(
  part: PartSelection | null | undefined,
  selection: readonly string[],
): PartSelection | null {
  return part && selection.length === 1 && selection[0] === part.nodeId ? part : null;
}

/** Selects nodes (clearing any part selection). */
export function selectNodes(docId: string, ids: readonly string[]): void {
  useScene3d.getState().setPart(docId, null);
  useEditor.getState().setSelection(docId, ids);
}

/** Selects a glTF part of a model node (07 § 7.14), which also selects the model. */
export function selectPart(docId: string, nodeId: string, name: string): void {
  useEditor.getState().setSelection(docId, [nodeId]);
  useScene3d.getState().setPart(docId, { nodeId, name });
}
