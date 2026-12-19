/**
 * Timeline UI state (07 § 7.8): the animation shown per document, the playhead, auto-key, canvas
 * preview playback, key selection and zoom. Not saved and not undoable (07 § 7.17).
 */
import { create } from 'zustand';

/** A keyframe address inside the shown animation: track (target, prop) and key time. */
export interface KeyRef {
  target: string;
  prop: string;
  t: number;
}

export interface TimelineState {
  /** Animation shown per document id; null/absent = none. While set, the canvas shows the document at the playhead. */
  animation: Readonly<Record<string, string | null>>;
  /** Playhead per document id, ms. */
  playhead: Readonly<Record<string, number>>;
  /** Auto-key: prop edits write keys at the playhead of the shown animation (07 § 7.8). */
  autoKey: boolean;
  /** Canvas preview playback; null when stopped. */
  previewing: { docId: string; loop: boolean } | null;
  /** Selected keys per document id. */
  selection: Readonly<Record<string, readonly KeyRef[]>>;
  /** Pixels per ms per document id. */
  zoom: Readonly<Record<string, number>>;
  /** Shows an animation (or none); also clears that document's key selection. */
  setAnimation(docId: string, name: string | null): void;
  /** Moves the playhead; clamps at >= 0. */
  setPlayhead(docId: string, ms: number): void;
  setAutoKey(on: boolean): void;
  startPreview(docId: string, loop: boolean): void;
  stopPreview(): void;
  select(docId: string, keys: readonly KeyRef[]): void;
  setZoom(docId: string, pxPerMs: number): void;
  /** Clears everything (on project close). */
  reset(): void;
}

const NO_KEYS: readonly KeyRef[] = [];

const INITIAL = {
  animation: {},
  playhead: {},
  autoKey: false,
  previewing: null,
  selection: {},
  zoom: {},
} satisfies Partial<TimelineState>;

export const useTimeline = create<TimelineState>()((set) => ({
  ...INITIAL,

  setAnimation: (docId, name) =>
    set((s) => ({
      animation: { ...s.animation, [docId]: name },
      selection: { ...s.selection, [docId]: NO_KEYS },
      // Hiding the animation stops its preview: the canvas returns to rest.
      previewing: name === null && s.previewing?.docId === docId ? null : s.previewing,
    })),
  setPlayhead: (docId, ms) =>
    set((s) => ({
      playhead: { ...s.playhead, [docId]: Number.isFinite(ms) ? Math.max(0, ms) : 0 },
    })),
  setAutoKey: (autoKey) => set({ autoKey }),
  startPreview: (docId, loop) => set({ previewing: { docId, loop } }),
  stopPreview: () => set({ previewing: null }),
  select: (docId, keys) => set((s) => ({ selection: { ...s.selection, [docId]: keys } })),
  setZoom: (docId, pxPerMs) =>
    set((s) =>
      Number.isFinite(pxPerMs) && pxPerMs > 0 ? { zoom: { ...s.zoom, [docId]: pxPerMs } } : s,
    ),
  reset: () => set({ ...INITIAL }),
}));
