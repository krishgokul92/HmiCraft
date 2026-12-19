/**
 * Which tab of the Project settings dialog is open, if any (themes, locales, page transitions,
 * device profiles). The token editor, the string table, the toolbar and the command palette open
 * it. Not saved.
 */
import { create } from 'zustand';

export type SettingsTab = 'general' | 'themes' | 'locales' | 'navigation' | 'devices';

export const useProjectSettings = create<{
  tab: SettingsTab | null;
  show(tab?: SettingsTab): void;
  close(): void;
}>()((set) => ({
  tab: null,
  show: (tab = 'general') => set({ tab }),
  close: () => set({ tab: null }),
}));
