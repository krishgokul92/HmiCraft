/**
 * The document whose name the Project panel edits in place (07 § 7.12). A new screen, component,
 * 3D scene or data source is made at once with a free name, and its name waits here, selected,
 * so that typing names it: no dialog. Rename does the same for an existing one. Not saved.
 */
import { create } from 'zustand';

export const useDocRename = create<{
  docId: string | null;
  start(docId: string): void;
  stop(): void;
}>()((set) => ({
  docId: null,
  start: (docId) => set({ docId }),
  stop: () => set({ docId: null }),
}));
