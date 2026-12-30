/**
 * Other HmiCraft projects whose screens a display of the vehicle shows (in-vehicle view, 07 § 7.15): the
 * cluster and the center screen of a car are often two projects. They are read from their folders as they
 * were saved, never written, and read again when their files change.
 */
import type { ProjectStore } from '@hmicraft/model';
import type { DeviceProfile } from '@hmicraft/schema';
import { create } from 'zustand';

import { dirname, joinPath, normalizePath, relativePath } from '../platform/paths';
import type { PlatformServices, Unsubscribe } from '../platform/types';
import * as M from '../shell/model-commands';
import type { Screen } from './displays';

export interface OtherProject {
  state: 'loading' | 'ready' | 'missing';
  /** Its absolute folder. */
  root: string;
  name: string;
  screens: readonly Screen[];
  store?: ProjectStore;
  /** Counts how often it was read: another number, another content. */
  version: number;
  /** What is wrong with it. */
  problem?: string;
}

interface OtherProjects {
  /** By the folder as this project writes it down. */
  projects: Readonly<Record<string, OtherProject>>;
}

export const useOtherProjects = create<OtherProjects>()(() => ({ projects: {} }));

export const otherProject = (folder: string): OtherProject | undefined =>
  useOtherProjects.getState().projects[folder];

/** `D:` and `d:` are one drive. */
const DRIVE = /^[a-z]:/i;
const driveOf = (path: string): string => DRIVE.exec(path)?.[0].toUpperCase() ?? '';

/**
 * A folder as a project writes it down: from its own folder (`../Center display`), so that both can move
 * together; on another drive as it is.
 */
export function folderFrom(root: string, folder: string): string {
  const [from, to] = [root, folder].map((p) =>
    normalizePath(p).replace(DRIVE, (d) => d.toUpperCase()),
  ) as [string, string];
  if (driveOf(from) !== driveOf(to)) return to;
  let up = '';
  for (let base = from; ; base = dirname(base)) {
    const rest = relativePath(base, to);
    if (rest !== null) return `${up}${rest}`.replace(/\/$/, '') || '.';
    if (dirname(base) === base) return to;
    up += '../';
  }
}

/** The absolute folder of what `folderFrom` made. */
export function folderAt(root: string, folder: string): string {
  const path = normalizePath(folder);
  if (/^([a-z]:)?\//i.test(path)) return path;
  let base = normalizePath(root);
  const parts = path.split('/').filter((p) => p !== '.' && p !== '');
  while (parts[0] === '..') {
    base = dirname(base);
    parts.shift();
  }
  return joinPath(base, ...parts);
}

/** Changes on disk come in bursts: a save writes several files. */
const SETTLE_MS = 400;

export class OtherProjectReader {
  private readonly watches = new Map<string, Unsubscribe>();
  private disposed = false;

  constructor(
    private readonly platform: PlatformServices,
    private readonly root: string,
    private readonly screensOf: (store: ProjectStore) => Screen[],
  ) {
    useOtherProjects.setState({ projects: {} });
  }

  /** Reads a project if it was not read yet. */
  open(folder: string): void {
    if (this.disposed || otherProject(folder) !== undefined) return;
    void this.read(folder);
  }

  private set(folder: string, project: Omit<OtherProject, 'version' | 'root'>, read = false): void {
    if (this.disposed) return;
    const version = (otherProject(folder)?.version ?? 0) + (read ? 1 : 0);
    const root = folderAt(this.root, folder);
    useOtherProjects.setState((s) => ({
      projects: { ...s.projects, [folder]: { ...project, version, root } },
    }));
  }

  private async read(folder: string): Promise<void> {
    const before = otherProject(folder);
    const nothing = { name: folder.split('/').pop() ?? folder, screens: [] };
    if (before === undefined) this.set(folder, { ...nothing, state: 'loading' });
    try {
      const path = folderAt(this.root, folder);
      if (path === normalizePath(this.root)) throw new Error('This is the project itself');
      // Only folders that were opened before are allowed again without a dialog.
      const root = await this.platform.dialogs.reopenFolder(path);
      if (root === null) throw new Error('The folder is not there, or was never opened here');
      const files = [];
      for (const e of await this.platform.fs.list(root, { recursive: true })) {
        const rel = relativePath(root, e.path);
        if (e.isDir || rel === null || M.modelApi.classifyDocument(rel) === null) continue;
        files.push({ path: rel, text: await this.platform.fs.readText(e.path) });
      }
      if (!files.some((f) => f.path === 'project.hmc.json')) {
        throw new Error('The folder holds no HmiCraft project');
      }
      const { store } = M.modelApi.loadProject(files);
      const name = store.listDocs('project')[0]?.data['name'];
      this.set(
        folder,
        {
          state: 'ready',
          name: typeof name === 'string' && name !== '' ? name : nothing.name,
          screens: this.screensOf(store),
          store,
        },
        true,
      );
      if (!this.disposed && !this.watches.has(folder)) this.watch(folder, root);
    } catch (e) {
      const problem = e instanceof Error ? e.message : String(e);
      this.set(folder, { ...nothing, state: 'missing', problem }, true);
    }
  }

  private watch(folder: string, root: string): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = this.platform.fs.watch(root, (e) => {
      const matters = e.paths.some((p) => {
        const rel = relativePath(root, p);
        return rel !== null && !rel.startsWith('.') && !rel.startsWith('design/');
      });
      if (!matters) return;
      clearTimeout(timer);
      timer = setTimeout(() => void this.read(folder), SETTLE_MS);
    });
    this.watches.set(folder, () => {
      clearTimeout(timer);
      stop();
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const stop of this.watches.values()) stop();
    this.watches.clear();
    useOtherProjects.setState({ projects: {} });
  }
}

/** The device a project is designed for. */
export function activeDeviceOf(store: ProjectStore): DeviceProfile {
  const data = store.listDocs('project')[0]?.data ?? {};
  const list = Array.isArray(data['deviceProfiles'])
    ? (data['deviceProfiles'] as unknown as DeviceProfile[])
    : [];
  return (
    list.find((d) => d.id === data['activeDeviceProfile']) ??
    list[0] ?? { id: 'dev_other', name: 'Display', width: 1920, height: 1080, class: 'embedded' }
  );
}
