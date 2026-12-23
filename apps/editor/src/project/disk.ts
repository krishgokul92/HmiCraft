/**
 * The files of a project folder, as a session reads and writes them (07 § 7.2). A file that is
 * there but cannot be read (another program holds it, it is not UTF-8, the drive is away) is
 * never taken for a deleted one.
 */
import { joinPath, relativePath } from '../platform/paths';
import type { FileEntry, PlatformFs } from '../platform/types';

/** Pauses before another try at a file that another program holds, such as a virus scanner. */
const PAUSES_MS = [60, 200, 600];

/** Folders that may hold files without any document of the project. */
const WITHOUT_DOCUMENTS: ReadonlySet<string> = new Set(['assets', 'design']);

/** How long a piece of work may wait for busy files in all, so that a dead drive is told soon. */
export interface Patience {
  ms: number;
}

/** A failure that another try does not cure. */
class LastingError extends Error {}

/** The project folder itself cannot be listed: it was moved, or its drive or share is away. */
export class FolderUnreachable extends LastingError {
  constructor(root: string, cause: unknown) {
    super(`The project folder cannot be reached (${root}): ${errorText(cause)}`);
    this.name = 'FolderUnreachable';
  }
}

/** A file is not any more as it was when it was looked at. */
export class FileChanged extends LastingError {
  constructor(rel: string) {
    super(`Another program is changing ${rel}`);
    this.name = 'FileChanged';
  }
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Whether two paths are one file on Windows, where upper and lower case do not count. */
export function sameFile(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

export class ProjectDisk {
  constructor(
    private readonly fs: PlatformFs,
    readonly root: string,
  ) {}

  abs(rel: string): string {
    return joinPath(this.root, rel);
  }

  /** The text of a file, null if there is no such file. Throws if it is there but unreadable. */
  async read(rel: string): Promise<string | null> {
    try {
      return await this.fs.readText(this.abs(rel));
    } catch (e) {
      if (await this.isGone(rel)) return null;
      throw e;
    }
  }

  /** Throws `FileChanged` unless the file still holds this text (null: unless there is none). */
  async expect(rel: string, text: string | null): Promise<void> {
    if ((await this.read(rel)) !== text) throw new FileChanged(rel);
  }

  /** Whether a file or folder is gone, or the folder it was in. */
  private async isGone(rel: string): Promise<boolean> {
    const slash = rel.lastIndexOf('/');
    const name = rel.slice(slash + 1);
    if (slash < 0) return !(await this.inRoot(false)).some((e) => sameFile(e.name, name));
    const folder = rel.slice(0, slash);
    try {
      const entries = await this.fs.list(this.abs(folder), { recursive: false });
      return !entries.some((e) => sameFile(e.name, name));
    } catch {
      return this.isGone(folder);
    }
  }

  /**
   * What is in the project folder. When nothing is left there but `.hmicraft/` or pictures, it is
   * not the project any more: the folder was moved, and something that was still to be written,
   * such as a chat, has made it again. The documents are not deleted ones then.
   */
  private async inRoot(recursive: boolean): Promise<FileEntry[]> {
    let entries: FileEntry[];
    try {
      entries = await this.fs.list(this.root, { recursive });
    } catch (e) {
      throw new FolderUnreachable(this.root, e);
    }
    const isProject = entries.some((e) => {
      const [top = ''] = (relativePath(this.root, e.path) ?? '').split('/');
      return !top.startsWith('.') && !WITHOUT_DOCUMENTS.has(top.toLowerCase());
    });
    if (!isProject) throw new FolderUnreachable(this.root, 'the project is not there any more');
    return entries;
  }

  /** Throws `FolderUnreachable` if the project is not there, before something is written to it. */
  async expectProject(): Promise<void> {
    await this.inRoot(false);
  }

  /** The paths of all files in the project folder. */
  async files(): Promise<string[]> {
    const entries = await this.inRoot(true);
    return entries.filter((e) => !e.isDir).map((e) => relativePath(this.root, e.path) ?? e.path);
  }

  /** Does a piece of work, and again after a pause when it fails: the file may just be busy. */
  async patiently<T>(work: () => Promise<T>, patience: Patience): Promise<T> {
    for (const pause of PAUSES_MS) {
      if (pause > patience.ms) break;
      try {
        return await work();
      } catch (e) {
        if (e instanceof LastingError) throw e;
        patience.ms -= pause;
        await new Promise((r) => setTimeout(r, pause));
      }
    }
    return work();
  }
}
