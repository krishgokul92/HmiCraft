/**
 * **File → Client demo…** (07 § 7.25): builds the demo as one HTML file (`export/client-demo.ts`)
 * and writes it into a folder that the user picks.
 */
import type { ClientDemoList, ProjectStore } from '@hmicraft/model';
import { readResult, type DemoPictures, type DemoResult } from '@hmicraft/player';
import type { ClientDemo } from '@hmicraft/schema';
import { create } from 'zustand';

import { buildClientDemo, demoList } from '../export/client-demo';
import type { ExportDeps } from '../export/exporter';
import { basename, joinPath } from '../platform/paths';
import { loadPlayerWeb } from '../preview/player-web';
import * as M from '../shell/model-commands';
import { freeName } from '../vehicle/vehicle-host';
import { chooseLogo, readLogo } from './client-logo';
import { demoOptions } from './demo-list';

export interface DemoFile {
  path: string;
  dir: string;
  bytes: number;
}

export type DemoStatus =
  | { state: 'idle' }
  | { state: 'saving' }
  | { state: 'done'; file: DemoFile }
  /** `what` did not work. */
  | { state: 'error'; what: string; message: string };

/** A result that a client sent back, as read from its file. */
export interface OpenResult {
  file: string;
  result: DemoResult;
  pictures: DemoPictures;
}

interface ClientDemoUi {
  open: boolean;
  status: DemoStatus;
  /** They stay open while the project is, also without the window. */
  results: readonly OpenResult[];
  setOpen(open: boolean): void;
  setStatus(status: DemoStatus): void;
}

const NOT_SAVED = 'The demo was not saved';
const NOT_OPENED = 'The result was not opened';
/** A result has a small picture for each use case. */
const MOST_RESULT_BYTES = 100 * 1024 * 1024;
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Whether the window is open, how the last file went, and the results of clients. */
export const useClientDemo = create<ClientDemoUi>((set) => ({
  open: false,
  status: { state: 'idle' },
  results: [],
  setOpen: (open) => set(open ? { open, status: { state: 'idle' } } : { open }),
  setStatus: (status) => set({ status }),
}));

export class ClientDemoExporter {
  constructor(private readonly deps: ExportDeps) {
    useClientDemo.setState({ results: [] });
  }

  get store(): ProjectStore {
    return this.deps.store();
  }

  /** False where no folder can be picked. */
  get available(): boolean {
    return typeof this.deps.platform.dialogs.pickExportFolder === 'function';
  }

  /** Saves the demo in the project (one undo step); `undefined`: as the project suggests it. */
  change(next: ClientDemo | undefined, label = 'Change client demo'): void {
    const id = this.store.listDocs('project')[0]?.id;
    if (id === undefined) return;
    this.store.apply(M.setDocField(id, '/settings/clientDemo', next, label));
  }

  /** The page with `demo`. */
  async page(demo: ClientDemoList): Promise<string> {
    const { platform, root, playerWeb } = this.deps;
    const logo = demo.logo === undefined ? null : await this.logo(demo.logo);
    return buildClientDemo({
      store: this.store,
      projectRoot: root,
      options: demoOptions(this.store, demo),
      playerWeb: await (playerWeb ?? (() => loadPlayerWeb()))(),
      readFile: (path) => platform.fs.readBinary(path),
      demo: demoList(this.store, demo, { logo, made: new Date() }),
    });
  }

  /** The client's logo as a data URL; null if the file is gone. */
  logo(file: string): Promise<string | null> {
    return readLogo(this.deps.platform, this.deps.root, file);
  }

  /** Asks for a logo and puts it into the project folder; null: none was chosen. */
  async chooseLogo(): Promise<string | null> {
    try {
      return await chooseLogo(this.deps.platform, this.deps.root);
    } catch (e) {
      useClientDemo
        .getState()
        .setStatus({ state: 'error', what: 'The logo was not taken', message: messageOf(e) });
      return null;
    }
  }

  /** Asks for the files that clients sent back and opens them. */
  async openResults(): Promise<void> {
    const { dialogs, fs } = this.deps.platform;
    const { setStatus } = useClientDemo.getState();
    setStatus({ state: 'idle' });
    const picked = await dialogs.pickFiles([
      { name: 'Result of a client demo', extensions: ['html', 'htm'] },
    ]);
    const opened: OpenResult[] = [];
    for (const file of picked) {
      try {
        const bytes = await fs.readBinary(file);
        const read =
          bytes.length > MOST_RESULT_BYTES ? null : readResult(new TextDecoder().decode(bytes));
        if (read === null)
          throw new Error(`${basename(file)} is not a file that a client saved in the demo`);
        opened.push({ file, ...read });
      } catch (e) {
        setStatus({ state: 'error', what: NOT_OPENED, message: messageOf(e) });
      }
    }
    useClientDemo.setState(({ results }) => ({
      results: [...results.filter((r) => !opened.some((o) => o.file === r.file)), ...opened],
    }));
  }

  closeResult(result: OpenResult): void {
    useClientDemo.setState(({ results }) => ({ results: results.filter((r) => r !== result) }));
  }

  /** Asks for a folder and writes the file; the window's status follows along. */
  async save(demo: ClientDemoList): Promise<DemoFile | null> {
    const { setStatus } = useClientDemo.getState();
    const { platform } = this.deps;
    const pick = platform.dialogs.pickExportFolder;
    if (pick === undefined) {
      const message = 'Saving needs the HmiCraft desktop app.';
      setStatus({ state: 'error', what: NOT_SAVED, message });
      return null;
    }
    try {
      // Any folder, for listing and writing files only (src-tauri preview_cmd.rs).
      const dir = await pick({ title: 'Save the client demo to folder', anyFolder: true });
      if (dir === null) return null;
      setStatus({ state: 'saving' });
      const html = new TextEncoder().encode(await this.page(demo));
      const files = await platform.fs.list(dir, { recursive: false }).catch(() => null);
      // An earlier demo stays: it may be the one that the client has.
      const taken = new Set(files?.map((f) => basename(f.path).toLowerCase()));
      const name = this.store.listDocs('project')[0]?.data['name'];
      const project = M.kebabName(typeof name === 'string' ? name : 'prototype');
      const base = /(^|-)demo$/.test(project) ? project : `${project}-demo`;
      // A folder that cannot be listed: a name with the time is not taken.
      const time =
        files === null ? `-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}` : '';
      const path = joinPath(dir, freeName(`${base}${time}`, 'html', taken));
      await platform.fs.writeBinaryAtomic(path, html);
      const file = { path, dir, bytes: html.byteLength };
      setStatus({ state: 'done', file });
      return file;
    } catch (e) {
      setStatus({ state: 'error', what: NOT_SAVED, message: messageOf(e) });
      return null;
    }
  }

  reveal(path: string): void {
    this.deps.platform.shell.reveal(path);
  }
}
