/**
 * Transition preview of the States panel (07 § 7.5 "Previewing transitions"): Alt-clicking a
 * state animates the change from the pinned (or current) state to it on the canvas, with the
 * group's transition. The document and the pin are not changed: Esc, another click, a document
 * edit or a new pin stops the preview, and the canvas shows the pinned state again. Not saved.
 */
import { useEffect } from 'react';
import { create } from 'zustand';

export interface StatePreview {
  docId: string;
  group: string;
  /** The state shown before: the pinned one, or null for the group's current state. */
  from: string | null;
  to: string;
  /** New for every preview, so previewing the same change again replays it. */
  id: number;
}

interface PreviewState {
  preview: StatePreview | null;
  start(docId: string, group: string, from: string | null, to: string): void;
  stop(): void;
}

let seq = 0;

export const useStatePreview = create<PreviewState>()((set) => ({
  preview: null,
  start: (docId, group, from, to) => set({ preview: { docId, group, from, to, id: ++seq } }),
  stop: () => set((s) => (s.preview === null ? s : { preview: null })),
}));

/** What a view's engine does for a preview (the canvas and the 3D scene engines). */
export interface TransitionPreviewer {
  /** Animates `group` to `to` from what is shown; returns the transition's length in ms. */
  previewTransition(group: string, to: string): number;
  /** Ends the preview: the pinned state (or the group's current one) shows again at once. */
  endPreview(): void;
}

/** Plays the previews of document `docId` on `engine` (07 § 7.5). */
export function useTransitionPreview(docId: string, engine: TransitionPreviewer | null): void {
  useEffect(() => {
    if (!engine) return;
    const apply = (next: StatePreview | null, prev: StatePreview | null) => {
      if (prev?.docId === docId && prev.id !== next?.id) engine.endPreview();
      if (next?.docId === docId && next.id !== prev?.id)
        engine.previewTransition(next.group, next.to);
    };
    apply(useStatePreview.getState().preview, null);
    const off = useStatePreview.subscribe((s, old) => {
      if (s.preview !== old.preview) apply(s.preview, old.preview);
    });
    return () => {
      off();
      engine.endPreview();
    };
  }, [engine, docId]);
}
