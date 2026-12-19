/**
 * **File → Export prototype…** (08 § 8.6): the export dialog's actions. Asks for a folder,
 * builds the export (`web-export.ts`) and writes it (`export-writer.ts`).
 */
import type { ProjectStore } from '@hmicraft/model';
import { create } from 'zustand';

import type { PlatformServices } from '../platform/types';
import { loadPlayerWeb, type PlayerWebFile } from '../preview/player-web';
import { writeWebExport, type ExportResult } from './export-writer';
import { buildWebExport, defaultExportOptions, type ExportOptions } from './web-export';

export interface ExportDeps {
  platform: PlatformServices;
  store(): ProjectStore;
  /** Absolute project folder. */
  root: string;
  /** The player web page; default: read from the editor's own files. */
  playerWeb?(): Promise<PlayerWebFile[]>;
}

export interface Choice {
  id: string;
  name: string;
}

export type ExportStatus =
  | { state: 'idle' }
  | { state: 'exporting' }
  | { state: 'done'; result: ExportResult }
  | { state: 'error'; message: string };

interface ExportUiState {
  open: boolean;
  status: ExportStatus;
  setOpen(open: boolean): void;
  setStatus(status: ExportStatus): void;
}

/** Whether the export dialog is open, and how the last export went. */
export const useExportUi = create<ExportUiState>((set) => ({
  open: false,
  status: { state: 'idle' },
  setOpen: (open) => set(open ? { open, status: { state: 'idle' } } : { open }),
  setStatus: (status) => set({ status }),
}));

function names(list: unknown): string[] {
  return Array.isArray(list) ? list.filter((s): s is string => typeof s === 'string') : [];
}

export class WebExporter {
  constructor(private readonly deps: ExportDeps) {}

  /** False where no export folder can be picked. */
  get available(): boolean {
    return typeof this.deps.platform.dialogs.pickExportFolder === 'function';
  }

  private project(): Readonly<Record<string, unknown>> {
    return this.deps.store().listDocs('project')[0]?.data ?? {};
  }

  defaults(): ExportOptions {
    return defaultExportOptions(this.deps.store());
  }

  screens(): Choice[] {
    return this.deps
      .store()
      .listDocs('screen')
      .map((d) => ({ id: d.id, name: typeof d.data.name === 'string' ? d.data.name : d.id }));
  }

  /** The project's start screen id, if any. */
  startScreen(): string | null {
    const s = this.project()['startScreen'];
    return typeof s === 'string' ? s : null;
  }

  devices(): Choice[] {
    const list = this.project()['deviceProfiles'];
    return Array.isArray(list)
      ? list
          .filter((d): d is { id: string; name?: unknown } => typeof d?.id === 'string')
          .map((d) => ({ id: d.id, name: typeof d.name === 'string' ? d.name : d.id }))
      : [];
  }

  themes(): string[] {
    const t = names(this.project()['themes']);
    return t.length > 0 ? t : [this.defaults().theme];
  }

  locales(): string[] {
    const l = names(this.project()['locales']);
    return l.length > 0 ? l : [this.defaults().locale];
  }

  /**
   * Asks for a folder and exports into it. Resolves with the result, or null if the user
   * cancelled the folder dialog. The dialog's status follows along.
   */
  async run(options: ExportOptions): Promise<ExportResult | null> {
    const ui = useExportUi.getState();
    const pick = this.deps.platform.dialogs.pickExportFolder;
    if (!pick) {
      ui.setStatus({ state: 'error', message: 'Exporting needs the HmiCraft desktop app.' });
      return null;
    }
    let dir: string | null;
    try {
      // The desktop shell refuses a folder holding other files (preview_cmd.rs).
      dir = await pick();
    } catch (e) {
      ui.setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) });
      return null;
    }
    if (dir === null) return null;
    ui.setStatus({ state: 'exporting' });
    try {
      const platform = this.deps.platform;
      const files = await buildWebExport({
        store: this.deps.store(),
        projectRoot: this.deps.root,
        options,
        playerWeb: await (this.deps.playerWeb ?? (() => loadPlayerWeb()))(),
        readFile: (path) => platform.fs.readBinary(path),
      });
      const result = await writeWebExport(platform, dir, files, this.deps.root);
      useExportUi.getState().setStatus({ state: 'done', result });
      return result;
    } catch (e) {
      useExportUi
        .getState()
        .setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }

  reveal(path: string): void {
    this.deps.platform.shell.reveal(path);
  }
}
