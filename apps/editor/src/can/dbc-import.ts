/**
 * Import DBC (07 § 7.10): the file being imported, read and parsed, for the picker. The Data
 * panel and the CAN tab start it; the Workbench shows the picker.
 */
import { parseDbc, type DbcResult } from '@hmicraft/model';
import { create } from 'zustand';

export interface DbcRequest extends DbcResult {
  /** The file name, kept as the catalog's `catalog`. */
  fileName: string;
  /** The data source to import into first; else one named after the file, or a new one. */
  docId?: string;
}

interface DbcImportStore {
  request: DbcRequest | null;
  open(fileName: string, text: string, docId?: string): void;
  close(): void;
}

export const useDbcImport = create<DbcImportStore>((set) => ({
  request: null,
  open(fileName, text, docId) {
    set({ request: { ...parseDbc(text), fileName, ...(docId !== undefined ? { docId } : {}) } });
  },
  close() {
    set({ request: null });
  },
}));

/** What starting an import needs: a file picked and read by the editor. */
export interface DbcFileActions {
  pickDbcFile?(): Promise<{ name: string; text: string } | null>;
}

/** Picks a DBC file and opens the picker; a file without messages gives `toast` a message. */
export async function startDbcImport(
  actions: DbcFileActions,
  toast: (message: string, kind?: 'error') => void,
  docId?: string,
): Promise<void> {
  const file = await actions.pickDbcFile?.();
  if (!file) return;
  const parsed = parseDbc(file.text);
  if (parsed.messages.length === 0) {
    toast(`${file.name} has no CAN messages: is it a DBC file?`, 'error');
    return;
  }
  useDbcImport.getState().open(file.name, file.text, docId);
}
