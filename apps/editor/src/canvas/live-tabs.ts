/**
 * Which design tabs have a drawing engine (07 § 7.3). An engine holds a WebGL context, and a page
 * has room for 16: for the next one the browser takes the oldest away and that canvas turns white.
 * So a tab gets its engine when it comes to the front, or becomes the active document (the panels
 * and commands work on that one), and behind other tabs only the ones seen last keep theirs. What a
 * view shows lives in the stores (zoom, selection, pins, playhead, 3D camera): a tab that gets a
 * new engine looks as it did.
 */
import { useEffect, type RefObject } from 'react';
import { create } from 'zustand';

import { useEditor } from '../state/editor-store';

/** Tabs behind others that keep their engine: going back to one of them takes no time. */
export const KEPT_TABS = 6;

interface LiveTabs {
  /** Documents whose tab is in front, one for each part of a split view. */
  front: readonly string[];
  /** Documents behind other tabs that keep their engine, the last one seen first. */
  kept: readonly string[];
  setFront(docId: string, front: boolean): void;
  /** The tab was closed. */
  remove(docId: string): void;
}

const without = (list: readonly string[], docId: string) => list.filter((d) => d !== docId);

export const useLiveTabs = create<LiveTabs>()((set) => ({
  front: [],
  kept: [],
  setFront: (docId, front) =>
    set((s) => {
      if (s.front.includes(docId) === front) return s;
      return front
        ? { front: [...s.front, docId], kept: without(s.kept, docId) }
        : { front: without(s.front, docId), kept: [docId, ...s.kept].slice(0, KEPT_TABS) };
    }),
  remove: (docId) => set((s) => ({ front: without(s.front, docId), kept: without(s.kept, docId) })),
}));

/** True while the view of `docId` should have an engine. `area`: what it draws in; a tab behind another one has no size. */
export function useHasEngine(docId: string, area: RefObject<HTMLElement | null>): boolean {
  const live = useLiveTabs((s) => s.front.includes(docId) || s.kept.includes(docId));
  const active = useEditor((s) => s.activeDocId === docId);
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const { setFront, remove } = useLiveTabs.getState();
    const seen = (r: { width: number; height: number }) =>
      setFront(docId, r.width >= 1 && r.height >= 1);
    seen(el.getBoundingClientRect());
    const ro = new ResizeObserver(([entry]) => {
      if (entry) seen(entry.contentRect);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      remove(docId);
    };
  }, [docId, area]);
  return live || active;
}
