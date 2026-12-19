/**
 * Requests for P1 editor surfaces that commands open: the History panel (07 § 7.17 Edit →
 * History) and the Rename node dialog (node-rename refactoring, 01 § 1.6). Not saved.
 */
import { create } from 'zustand';

/** The node the Rename dialog is open for. */
export interface RenameRequest {
  docId: string;
  nodeId: string;
}

interface UiRequests {
  /** Increments on every Edit → History, so the workbench shows (or adds) the panel. */
  historySeq: number;
  rename: RenameRequest | null;
  showHistory(): void;
  openRename(request: RenameRequest): void;
  closeRename(): void;
}

export const useUiRequests = create<UiRequests>()((set) => ({
  historySeq: 0,
  rename: null,
  showHistory: () => set((s) => ({ historySeq: s.historySeq + 1 })),
  openRename: (rename) => set({ rename }),
  closeRename: () => set({ rename: null }),
}));
