/**
 * An open project: connects the model's ProjectStore to the file system through
 * PlatformServices (07 § 7.2 "Project lifecycle").
 *
 * - Open: list the folder, read every document file, load the store.
 * - Save: carry out the store's save plan (renames, atomic writes, deletes to the trash), file by
 *   file, so that one that fails does not hold up the others. A version on disk that the session
 *   does not know is never replaced without a question.
 * - Autosave: every 30 s, unsaved documents go to `.hmicraft/autosave/autosave.json`, never over
 *   the real files. On open, what it holds is offered for recovery.
 * - External changes: the folder watcher reloads clean documents, follows files that moved and
 *   asks about documents that changed here too. The editor's own writes are recognized and
 *   ignored. Changed asset files are reported (`assetFile`) for hot reload (07 § 7.11).
 * - A version that an answer gives up, on disk or here, is copied to `.hmicraft/backup/` first.
 */
import type {
  Command,
  Doc,
  LoadResult,
  Problem,
  ProjectFile,
  ProjectSnapshot,
  ProjectStore,
  SavePlan,
} from '@hmicraft/model';

import { relativePath } from '../platform/paths';
import type { FsEvent, PlatformServices, Unsubscribe } from '../platform/types';
import {
  errorText,
  FileChanged,
  FolderUnreachable,
  ProjectDisk,
  sameFile,
  type Patience,
} from './disk';

export const AUTOSAVE_PATH = '.hmicraft/autosave/autosave.json';
export const AUTOSAVE_INTERVAL_MS = 30_000;
/** Panel layout and other per-user workspace state (07 § 7.1); git-ignored with `.hmicraft/`. */
export const WORKSPACE_PATH = '.hmicraft/workspace.json';
/**
 * Copies of files (04 § 4.5): the originals of migrated documents, and versions that were given
 * up by the answer to a question.
 */
export const BACKUP_DIR = '.hmicraft/backup';

const READ_ONLY = 'This project is read-only: it was saved by a newer version of HmiCraft.';
/** How long a save waits for busy files in all. */
const SAVE_PATIENCE_MS = 3000;
/** How often a save starts again because a file was changed at that very moment. */
const SAVE_ROUNDS = 3;
/** Tries, further and further apart, to read a file that changed on disk and is still busy. */
const READ_TRIES = 5;
/** Watch events come in bursts: an atomic write alone makes several. */
const WATCH_PAUSE_MS = 200;

/** Kinds whose files may have any name, so that a document can give way to someone else's. */
const FREE_NAMES: ReadonlySet<string> = new Set(['screen', 'component', 'scene3d', 'data']);

/** The model functions a session needs; injected so the session is testable. */
export interface ModelApi {
  loadProject(files: ProjectFile[]): LoadResult;
  classifyDocument(relPath: string): string | null;
  isIgnoredPath(relPath: string): boolean;
  pathTaken(project: ProjectSnapshot, relPath: string): boolean;
}

/** An unsaved change of an earlier session that differs from the file on disk. */
export interface RecoveryCandidate {
  path: string;
  /** Autosaved text; null: the document was deleted. */
  text: string | null;
  savedAtMs: number;
  /**
   * The file's text on disk when the project was opened, for Compare (07 § 7.2, P1); null when
   * there is no such file. Absent when unknown.
   */
  diskText?: string | null;
  /** Where the file is on disk, for a document that was renamed or moved. */
  from?: string;
  /** The file on disk was changed after the autosave. */
  newerOnDisk?: boolean;
}

export type SessionEvent =
  /** Files were changed, moved, added or removed on disk, and the project has followed. */
  | { type: 'reloaded'; paths: readonly string[] }
  /**
   * A document changed here and on disk (`diskText` null: its file was deleted). `problem` says
   * why the file on disk cannot be read as a document.
   */
  | { type: 'conflict'; path: string; diskText: string | null; problem: string | null }
  /** The question about this file needs no answer any more. */
  | { type: 'settled'; path: string }
  | { type: 'saved'; count: number }
  | { type: 'autosaved'; count: number }
  /** Original files of migrated documents were copied before the first save (04 § 4.5). */
  | { type: 'backup'; dir: string; count: number }
  /**
   * The file of an asset changed on disk (07 § 7.11 hot reload): its new bytes, or null when it
   * is gone. Not reported for the session's own writes (`writeAsset`).
   */
  | { type: 'assetFile'; path: string; assetId: string; bytes: Uint8Array | null }
  /** A project that was opened read-only can be edited now, and has these changes to restore. */
  | { type: 'recovery'; candidates: readonly RecoveryCandidate[] }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string };

export interface SaveResult {
  /** How many files were written, renamed or removed. */
  count: number;
  /** False when a file could not be saved or waits for the user's answer. */
  complete: boolean;
}

/** A cheap content hash (FNV-1a and the length), to tell real asset changes from our writes. */
export function hashBytes(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return `${bytes.length}:${(h >>> 0).toString(16)}`;
}

interface AutosaveFile {
  savedAtMs: number;
  /** Text of each unsaved document, by its path. */
  docs: Record<string, string>;
  /** Ids of documents that were deleted here while their files are still there. */
  removed?: string[];
}

/** Every file that a save plan touches. */
function filesOf(plan: SavePlan): Set<string> {
  const paths = new Set<string>();
  for (const r of plan.renames) {
    paths.add(r.from);
    // With a new spelling (Home → home) both names are the same file on Windows.
    if (!sameFile(r.from, r.to)) paths.add(r.to);
  }
  for (const w of plan.writes) paths.add(w.path);
  for (const d of plan.deletes) paths.add(d);
  return paths;
}

/** The files that a save could not write, in one sentence. */
function failureText(failed: ReadonlyMap<string, string>): string {
  const paths = [...failed.keys()];
  const [why = ''] = failed.values();
  if (paths.length === 1) return `Could not save ${paths[0]}: ${why}`;
  const more = paths.length > 3 ? ` and ${paths.length - 3} more` : '';
  return `Could not save ${paths.length} files (${paths.slice(0, 3).join(', ')}${more}): ${why}`;
}

export class ProjectSession {
  private readonly listeners = new Set<(e: SessionEvent) => void>();
  private readonly disk: ProjectDisk;
  /**
   * The text of each document file as this session last read or wrote it, null for one that is
   * gone. It tells changes by others from our own writes and from files that are as we left them.
   */
  private readonly knownText = new Map<string, string | null>();
  /** Files that changed here and on disk and wait for the user's answer, with their text there. */
  private readonly questions = new Map<string, string | null>();
  /** Versions on disk that the user agreed to replace; the save copies them first. */
  private readonly agreed = new Map<string, string>();
  /** The time that names the newest backup folder. */
  private lastBackup = 0;
  private unwatch: Unsubscribe | null = null;
  private autosaveTimer: ReturnType<typeof setInterval> | null = null;
  private pendingPaths = new Set<string>();
  /** How often each changed file could not be read so far. */
  private readonly readTries = new Map<string, number>();
  /** Files that the store reports as unreadable since then. */
  private readonly unreadable = new Set<string>();
  /** Files may have moved without events of their own: a folder was renamed. */
  private folderChanged = false;
  /** Asset files (not documents) changed on disk, waiting for the next flush. */
  private pendingAssets = new Set<string>();
  /** Content hash of each asset file as last written or reported, by project-relative path. */
  private readonly assetHashes = new Map<string, string>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private saving: Promise<SaveResult> | null = null;
  /** The last piece of disk work; the next one starts after it. */
  private lastWork: Promise<unknown> = Promise.resolve();
  /** What the autosave file holds, apart from its time. */
  private autosaved = JSON.stringify([{}, []]);
  private autosaveFailed = false;
  /**
   * Changes of an earlier session that the user neither restored nor discarded yet. Until then
   * the autosave file, which holds the only copy, stays as it is.
   */
  private recovery: readonly RecoveryCandidate[] = [];
  /** Files of documents migrated on open, as read; backed up before the first save (04 § 4.5). */
  private migratedOriginals: ProjectFile[] = [];
  /**
   * The project could be edited at some time since it was opened. A file of a newer version of
   * HmiCraft that comes later makes it read-only, but what was edited before is still unsaved.
   */
  private wasEditable: boolean;

  private constructor(
    readonly platform: PlatformServices,
    readonly root: string,
    readonly store: ProjectStore,
    private readonly model: ModelApi,
    private readonly now: () => number,
  ) {
    this.disk = new ProjectDisk(platform.fs, root);
    this.wasEditable = !store.readOnly;
  }

  /**
   * Reads a project folder. Returns the session, load problems and recovery candidates. A project
   * that is read-only has none: nothing can be restored there, and the autosave file stays.
   */
  static async open(
    platform: PlatformServices,
    root: string,
    model: ModelApi,
    opts: { now?: () => number; autosaveIntervalMs?: number | null } = {},
  ): Promise<{
    session: ProjectSession;
    load: LoadResult;
    recovery: readonly RecoveryCandidate[];
  }> {
    const mtimes = new Map<string, number>();
    const files: ProjectFile[] = [];
    const unreadable = new Map<string, string>();
    for (const e of await platform.fs.list(root, { recursive: true })) {
      const rel = relativePath(root, e.path);
      if (e.isDir || rel === null || model.classifyDocument(rel) === null) continue;
      mtimes.set(rel, e.mtimeMs);
      try {
        files.push({ path: rel, text: await platform.fs.readText(e.path) });
      } catch (err) {
        // The rest of the project opens; this file is reported, and never replaced.
        unreadable.set(rel, errorText(err));
      }
    }
    const load = model.loadProject(files);
    const session = new ProjectSession(platform, root, load.store, model, opts.now ?? Date.now);
    for (const f of files) session.knownText.set(f.path, f.text);
    for (const [path, why] of unreadable) session.reportUnreadable(path, why);
    const migrated = new Set(load.migratedDocIds.map((id) => load.store.getDoc(id)?.path));
    session.migratedOriginals = files.filter((f) => migrated.has(f.path));
    const recovery = await session.findRecovery(mtimes);
    session.recovery = recovery;
    session.unwatch = platform.fs.watch(root, (e) => session.onFsEvent(e));
    const interval =
      opts.autosaveIntervalMs === undefined ? AUTOSAVE_INTERVAL_MS : opts.autosaveIntervalMs;
    if (interval !== null)
      session.autosaveTimer = setInterval(() => {
        void session.autosave();
        session.retryUnreadable();
      }, interval);
    return { session, load, recovery: session.wasEditable ? recovery : [] };
  }

  on(fn: (e: SessionEvent) => void): Unsubscribe {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: SessionEvent): void {
    for (const fn of this.listeners) fn(e);
  }

  abs(rel: string): string {
    return this.disk.abs(rel);
  }

  /**
   * Does pieces of disk work one after the other: a save, a reload and an autosave must not find
   * each other's files half done.
   */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const run = this.lastWork.then(work);
    this.lastWork = run.catch(() => {});
    return run;
  }

  /** The saved workspace (panel layout), or null when missing or unreadable. */
  async readWorkspace(): Promise<{ layout?: unknown } | null> {
    try {
      const data = JSON.parse(await this.platform.fs.readText(this.abs(WORKSPACE_PATH))) as unknown;
      return data !== null && typeof data === 'object' && !Array.isArray(data)
        ? (data as { layout?: unknown })
        : null;
    } catch {
      return null;
    }
  }

  /** Saves the workspace; failures are ignored (it is a convenience, not project data). */
  async writeWorkspace(data: { layout: unknown }): Promise<void> {
    if (this.store.readOnly) return;
    try {
      await this.disk.expectProject();
      await this.platform.fs.writeTextAtomic(
        this.abs(WORKSPACE_PATH),
        `${JSON.stringify({ format: 'hmicraft.workspace', formatVersion: 1, ...data })}
`,
      );
    } catch {
      // ignore
    }
  }

  /** An editor-only file in `.hmicraft/` (not project data), or null when missing or unreadable. */
  async readEditorJson(name: string): Promise<unknown> {
    try {
      return JSON.parse(await this.platform.fs.readText(this.abs(`.hmicraft/${name}`))) as unknown;
    } catch {
      return null;
    }
  }

  /** Saves an editor-only file in `.hmicraft/`; failures are ignored, like the workspace's. */
  async writeEditorJson(name: string, data: unknown): Promise<void> {
    if (this.store.readOnly) return;
    try {
      await this.disk.expectProject();
      await this.platform.fs.writeTextAtomic(
        this.abs(`.hmicraft/${name}`),
        `${JSON.stringify(data)}\n`,
      );
    } catch {
      // ignore
    }
  }

  /** Unsaved changes: edited documents, or deleted ones whose files still exist. */
  isDirty(): boolean {
    return (
      this.wasEditable && (this.store.dirtyDocs().length > 0 || this.store.removedDocs().length > 0)
    );
  }

  private isUnsaved(docId: string): boolean {
    return this.store.dirtyDocs().includes(docId);
  }

  // ---- saving ----------------------------------------------------------------------------------

  /** Saves everything (07 § 7.2 "Save"). A call during a save saves what was edited meanwhile. */
  save(): Promise<SaveResult> {
    const running = this.saving;
    const run = this.inTurn(async () =>
      running !== null && !this.isDirty() ? running : this.doSave(),
    );
    this.saving = run;
    const done = (): void => {
      if (this.saving === run) this.saving = null;
    };
    run.then(done, done);
    return run;
  }

  private async doSave(): Promise<SaveResult> {
    const nothing: SaveResult = { count: 0, complete: false };
    if (this.store.readOnly) {
      this.emit({ type: 'error', message: READ_ONLY });
      return nothing;
    }
    const patience: Patience = { ms: SAVE_PATIENCE_MS };
    /** The files saved so far. */
    const files = new Set<string>();
    /** Path → why it could not be saved. */
    const failed = new Map<string, string>();
    for (let round = 1; ; round++) {
      let plan: SavePlan;
      try {
        plan = await this.checkFiles(failed, patience);
      } catch (e) {
        this.emit({ type: 'error', message: `Save failed: ${errorText(e)}` });
        return { count: files.size, complete: false };
      }
      if (!(await this.backupMigratedOriginals())) return nothing;
      const changed = await this.carryOut(plan, files, failed, patience);
      if (changed.length === 0) break;
      if (round === SAVE_ROUNDS) {
        for (const path of changed) failed.set(path, 'another program keeps changing the file');
        break;
      }
    }
    await this.writeAutosave();
    const count = files.size;
    const complete = failed.size === 0 && this.questions.size === 0;
    if (complete || count > 0) this.emit({ type: 'saved', count });
    if (failed.size > 0) this.emit({ type: 'error', message: failureText(failed) });
    return { count, complete };
  }

  /**
   * Looks at the files a save is about to touch: others may have changed them without a word from
   * the watcher yet. Files that cannot be read go to `failed`. The user is asked about files that
   * changed here and there, and about those that hold something we cannot read. Returns the plan
   * for the save.
   */
  private async checkFiles(failed: Map<string, string>, patience: Patience): Promise<SavePlan> {
    const checked = new Set<string>();
    for (const path of this.questions.keys()) this.pendingPaths.add(path);
    this.separateNames();
    let plan = this.store.savePlan();
    let files = [...filesOf(plan)];
    do {
      this.leaveAlone(filesOf(plan));
      for (const path of files) {
        checked.add(path);
        try {
          const text = await this.disk.patiently(() => this.disk.read(path), patience);
          this.readable(path);
          if (this.isAsKnown(path, text)) continue;
          this.pendingPaths.add(path);
          // A file that is gone may have moved.
          if (text === null) this.folderChanged = true;
        } catch (e) {
          if (e instanceof FolderUnreachable) throw e;
          failed.set(path, errorText(e));
        }
      }
      if (this.pendingPaths.size > 0) await this.takeOutsideChanges();
      // Others moved files, or the user went on: that may take more files.
      this.separateNames();
      plan = this.store.savePlan();
      files = [...filesOf(plan)].filter((path) => !checked.has(path));
    } while (files.length > 0);

    const touched = filesOf(plan);
    for (const [path, text] of [...this.questions]) {
      // Nothing is to be saved there any more: a file that we cannot read may stay as it is.
      if (!touched.has(path) && text === (this.knownText.get(path) ?? null)) this.settle(path);
      else this.ask(path, text, true);
    }
    for (const path of touched) {
      if (failed.has(path) || this.questions.has(path)) continue;
      if (this.pendingPaths.has(path)) failed.set(path, 'another program is changing the file');
      // The trash keeps a file as it is, so a deletion needs no question.
      else if (
        this.store.unreadable(path) !== undefined &&
        !this.agreed.has(path) &&
        !plan.deletes.includes(path)
      )
        this.ask(path, this.knownText.get(path) ?? null);
    }
    return plan;
  }

  /**
   * The user agreed to replace a file, but the document has another name by now: the file stays,
   * and is looked at like any other that somebody put there.
   */
  private leaveAlone(touched: ReadonlySet<string>): void {
    for (const path of [...this.agreed.keys()]) {
      if (touched.has(path) || this.store.docOfFile(path) !== undefined) continue;
      this.agreed.delete(path);
      this.knownText.delete(path);
      this.pendingPaths.add(path);
    }
  }

  /**
   * Carries out a save plan and records each step as it is done, so that after a failure the store
   * still knows what is on disk, and the next save goes on from there. Adds the files it saved to
   * `files`. Returns those that others changed at this very moment: they are left as they are.
   */
  private async carryOut(
    plan: SavePlan,
    files: Set<string>,
    failed: Map<string, string>,
    patience: Patience,
  ): Promise<string[]> {
    const { store } = this;
    const changed: string[] = [];
    const held = (path: string): boolean => failed.has(path) || this.questions.has(path);
    const asKnown = (path: string): Promise<void> =>
      this.disk.expect(path, this.knownText.get(path) ?? null);
    const step = async (
      path: string,
      work: () => Promise<void>,
      done: Partial<SavePlan>,
    ): Promise<boolean> => {
      try {
        await this.disk.patiently(work, patience);
      } catch (e) {
        if (e instanceof FileChanged) changed.push(path);
        else failed.set(path, errorText(e));
        return false;
      }
      store.markSaved({ writes: [], renames: [], deletes: [], ...done }, plan);
      files.add(path);
      return true;
    };

    // Deleted documents go to the trash, also those whose file name another one has now.
    for (const id of store.removedDocs()) {
      const path = store.fileOf(id);
      if (path === undefined || held(path)) continue;
      const heirs = store.listDocs().filter((d) => sameFile(d.path, path));
      if (heirs.length === 0 || heirs.some((d) => sameFile(store.fileOf(d.id) ?? '', path)))
        continue;
      try {
        await this.platform.fs.trash(this.abs(path));
      } catch {
        continue; // It is replaced then.
      }
      store.markSaved({ writes: [], renames: [], deletes: [path] }, plan);
      this.knownText.set(path, null);
    }
    for (const r of plan.renames) {
      if (held(r.from) || held(r.to)) continue;
      // After a step that failed, the file is not there yet, or its place is still taken.
      if (store.docOfFile(r.from) === undefined || store.docOfFile(r.to) !== undefined) continue;
      const rename = async (): Promise<void> => {
        await asKnown(r.from);
        if (!sameFile(r.from, r.to)) {
          await asKnown(r.to);
          await this.keepReplaced(r.to);
        }
        await this.platform.fs.rename(this.abs(r.from), this.abs(r.to));
      };
      if (!(await step(r.to, rename, { renames: [r] }))) continue;
      files.delete(r.from);
      this.moveKnown(r.from, r.to);
    }
    for (const w of plan.writes) {
      // Without its rename, the document's file is still elsewhere or its place still taken.
      const file = store.fileOf(w.docId) ?? w.path;
      const holder = store.docOfFile(w.path) ?? { id: w.docId };
      if (held(w.path) || file !== w.path || holder.id !== w.docId) continue;
      const write = async (): Promise<void> => {
        await asKnown(w.path);
        await this.keepReplaced(w.path);
        await this.platform.fs.writeTextAtomic(this.abs(w.path), w.text);
      };
      if (await step(w.path, write, { writes: [w] })) this.knownText.set(w.path, w.text);
    }
    for (const path of plan.deletes) {
      if (held(path) || !store.removedDocs().some((id) => store.fileOf(id) === path)) continue;
      const trash = async (): Promise<void> => {
        // A document whose name differs in upper and lower case only has that file by now.
        if (store.listDocs().some((d) => sameFile(d.path, path))) return;
        await this.platform.fs.trash(this.abs(path));
        await this.trashAssetFile(path);
      };
      if (await step(path, trash, { deletes: [path] })) this.knownText.set(path, null);
    }
    return changed;
  }

  /** What is known about a file goes with it to its new path. */
  private moveKnown(from: string, to: string): void {
    this.knownText.set(to, this.knownText.get(from) ?? null);
    this.knownText.set(from, null);
    const replaces = this.agreed.get(from);
    this.agreed.delete(from);
    if (replaces === undefined) this.agreed.delete(to);
    else this.agreed.set(to, replaces);
  }

  /**
   * A new folder for copies: its name is the time, with `-` for the `:` that Windows forbids. No
   * two are the same, so no copy takes the place of another one.
   */
  private backupFolder(): string {
    this.lastBackup = Math.max(this.now(), this.lastBackup + 1);
    return `${BACKUP_DIR}/${new Date(this.lastBackup).toISOString().replace(/:/g, '-')}`;
  }

  /** Copies the version of this file on disk, if the user agreed to replace it. */
  private async keepReplaced(path: string): Promise<void> {
    const replaced = this.agreed.get(path);
    if (replaced === undefined) return;
    const copy = await this.keepCopy(path, replaced);
    this.agreed.delete(path);
    this.emit({
      type: 'notice',
      message: `The version of ${path} that was on disk is kept in ${copy}`,
    });
  }

  /** Copies a version of a file that is about to be replaced; returns where it is. */
  private async keepCopy(path: string, text: string): Promise<string> {
    const copy = `${this.backupFolder()}/${path}`;
    await this.platform.fs.writeTextAtomic(this.abs(copy), text);
    return copy;
  }

  /**
   * Before the first save of a migrated project, copies the original files of the migrated
   * documents to `.hmicraft/backup/<timestamp>/` (04 § 4.5). Returns false (and reports) on
   * failure, so the originals are never overwritten without a copy.
   */
  private async backupMigratedOriginals(): Promise<boolean> {
    if (this.migratedOriginals.length === 0) return true;
    const dir = this.backupFolder();
    try {
      for (const f of this.migratedOriginals) {
        await this.platform.fs.writeTextAtomic(this.abs(`${dir}/${f.path}`), f.text);
      }
    } catch (e) {
      this.emit({
        type: 'error',
        message: `Save failed: could not back up the migrated files: ${errorText(e)}`,
      });
      return false;
    }
    const count = this.migratedOriginals.length;
    this.migratedOriginals = [];
    this.emit({ type: 'backup', dir, count });
    return true;
  }

  // ---- autosave and recovery -------------------------------------------------------------------

  /** Writes unsaved changes to the autosave file (not over the real files). */
  autosave(): Promise<void> {
    return this.inTurn(() => this.writeAutosave());
  }

  private async writeAutosave(): Promise<void> {
    if (this.disposed || this.recovery.length > 0 || !this.wasEditable) return;
    this.separateNames();
    const docs: Record<string, string> = {};
    for (const id of this.store.dirtyDocs()) {
      const doc = this.store.getDoc(id);
      if (doc) docs[doc.path] = this.store.serialize(id);
    }
    await this.storeAutosave(docs, [...this.store.removedDocs()].sort());
  }

  /** Writes the autosave file, unless it holds just that already. */
  private async storeAutosave(docs: Record<string, string>, removed: string[]): Promise<void> {
    const content = JSON.stringify([docs, removed]);
    if (content === this.autosaved) return;
    const file: AutosaveFile = { savedAtMs: this.now(), docs, removed };
    try {
      await this.disk.expectProject();
      await this.platform.fs.writeTextAtomic(
        this.abs(AUTOSAVE_PATH),
        `${JSON.stringify(file, null, 2)}\n`,
      );
    } catch (e) {
      // It is tried again every 30 s, but told once.
      if (!this.autosaveFailed)
        this.emit({ type: 'error', message: `Autosave failed: ${errorText(e)}` });
      this.autosaveFailed = true;
      return;
    }
    this.autosaved = content;
    this.autosaveFailed = false;
    const count = Object.keys(docs).length + removed.length;
    if (count > 0) this.emit({ type: 'autosaved', count });
  }

  /**
   * The user closes without saving: the next open must not offer those changes. In a project that
   * has become read-only they could not be saved, so they stay in the autosave file.
   */
  forgetUnsaved(): Promise<void> {
    return this.inTurn(async () => {
      if (this.recovery.length === 0 && !this.store.readOnly) await this.storeAutosave({}, []);
    });
  }

  /** What the autosave file holds that differs from the files. */
  private async findRecovery(
    mtimes: ReadonlyMap<string, number>,
  ): Promise<readonly RecoveryCandidate[]> {
    let file: Partial<AutosaveFile> | null;
    try {
      file = JSON.parse(
        await this.platform.fs.readText(this.abs(AUTOSAVE_PATH)),
      ) as Partial<AutosaveFile> | null;
    } catch {
      return [];
    }
    if (typeof file !== 'object' || file === null) return [];
    const { docs = {}, removed = [], savedAtMs = 0 } = file;
    this.autosaved = JSON.stringify([docs, removed]);
    const candidate = (path: string, text: string | null, onDisk: string): RecoveryCandidate => ({
      path,
      text,
      savedAtMs,
      diskText: this.knownText.get(onDisk) ?? null,
      ...(onDisk === path ? {} : { from: onDisk }),
      ...((mtimes.get(onDisk) ?? 0) > savedAtMs ? { newerOnDisk: true } : {}),
    });
    const out: RecoveryCandidate[] = [];
    for (const [path, text] of Object.entries(docs)) {
      if (typeof text !== 'string') continue;
      // The same document may have another name on disk: it was renamed since.
      const { id } = this.readDocument(path, text);
      const c = candidate(path, text, (id === null ? undefined : this.store.fileOf(id)) ?? path);
      if (c.diskText !== text || c.from !== undefined) out.push(c);
    }
    for (const id of removed) {
      const path = this.store.fileOf(id);
      if (path !== undefined) out.push(candidate(path, null, path));
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /**
   * Brings back changes of the earlier session as one undoable change; they are unsaved then, and
   * in the autosave file until they are saved. Copies of the others go to the backup folder.
   * Throws, with everything as it was, if one of them cannot be brought back.
   */
  restore(
    chosen: readonly RecoveryCandidate[],
    makeCommand: (c: readonly RecoveryCandidate[]) => Command,
  ): Promise<void> {
    if (this.store.readOnly) throw new Error(`${READ_ONLY} The changes stay in the autosave file.`);
    if (chosen.length > 0) this.store.apply(makeCommand(chosen));
    for (const { path, from = path, diskText, newerOnDisk } of chosen) {
      if (diskText !== undefined && diskText !== (this.knownText.get(from) ?? null)) {
        // Others have changed the file while the question was open: that is one more question.
        this.knownText.set(from, diskText);
        this.pendingPaths.add(from);
        continue;
      }
      // The save replaces these without another question, but not without a copy.
      if (typeof diskText !== 'string') continue;
      if (newerOnDisk === true || this.store.unreadable(from) !== undefined)
        this.agreed.set(from, diskText);
    }
    const ended = this.endRecovery(this.recovery.filter((c) => !chosen.includes(c)));
    return this.pendingPaths.size === 0 ? ended : ended.then(() => this.flushExternalChanges());
  }

  /** Leaves the changes of the earlier session; copies of them go to the backup folder. */
  discardAutosaves(): Promise<void> {
    return this.endRecovery(this.recovery);
  }

  private async endRecovery(left: readonly RecoveryCandidate[]): Promise<void> {
    this.recovery = [];
    const dir = this.backupFolder();
    let kept = 0;
    try {
      for (const { path, text } of left) {
        if (text === null) continue;
        await this.platform.fs.writeTextAtomic(this.abs(`${dir}/${path}`), text);
        kept++;
      }
    } catch (e) {
      this.emit({ type: 'error', message: `Could not keep a copy: ${errorText(e)}` });
    }
    if (kept > 0)
      this.emit({ type: 'notice', message: `The changes that were not restored are in ${dir}` });
    await this.autosave();
  }

  // ---- questions about documents that changed here and on disk ---------------------------------

  private ask(path: string, diskText: string | null, again = false): void {
    if (!again && this.questions.has(path) && this.questions.get(path) === diskText) return;
    this.questions.set(path, diskText);
    const problem = diskText === null ? null : this.readDocument(path, diskText).problem;
    this.emit({ type: 'conflict', path, diskText, problem });
  }

  /** There is nothing to ask about this file any more. */
  private settle(path: string): void {
    if (this.questions.delete(path)) this.emit({ type: 'settled', path });
  }

  /**
   * Answers a question: the version on disk replaces the one here, of which a copy is kept.
   * Returns false, with the question still open, if the file on disk cannot be read.
   */
  takeDiskVersion(path: string): Promise<boolean> {
    return this.inTurn(async () => {
      try {
        const text = await this.disk.read(path);
        const there = text === null ? null : this.readDocument(path, text);
        if (there !== null && there.problem !== null) throw new Error(there.problem);
        let mine = this.store.docOfFile(path);
        if (mine === undefined && there !== null) {
          // A document that only has the name of the file: with a file of its own it is another one.
          mine = this.store.docByPath(path);
          if (mine !== undefined && mine.id !== there.id && this.store.fileOf(mine.id)) {
            this.giveWay(mine);
            mine = undefined;
          }
        }
        if (there !== null && there.id !== mine?.id && this.store.getDoc(there.id) !== undefined) {
          // Another document of the project was moved there since: that is no answer to this.
          this.settle(path);
          this.pendingPaths.add(path);
          await this.takeOutsideChanges();
          return true;
        }
        if (mine !== undefined && this.isUnsaved(mine.id)) {
          const copy = await this.keepCopy(mine.path, this.store.serialize(mine.id));
          this.emit({ type: 'notice', message: `Your version of ${mine.path} is kept in ${copy}` });
        }
        this.knownText.set(path, text);
        this.agreed.delete(path);
        this.load(path, text);
      } catch (e) {
        this.emit({ type: 'error', message: `${path} cannot be read: ${errorText(e)}` });
        return false;
      }
      this.settle(path);
      this.emit({ type: 'reloaded', paths: [path] });
      return true;
    });
  }

  /** Answers a question: the version here stays, and the next save writes it. */
  keepMine(path: string, diskText: string | null): void {
    this.knownText.set(path, diskText);
    if (diskText === null) this.store.fileGone(path);
    else {
      this.agreed.set(path, diskText);
      // The file does not hold any more what this document was saved with.
      const mine = this.store.docOfFile(path);
      if (mine !== undefined)
        this.store.markSaved({
          writes: [{ docId: mine.id, path, text: diskText }],
          renames: [],
          deletes: [],
        });
    }
    this.settle(path);
  }

  // ---- asset files -----------------------------------------------------------------------------

  /**
   * A deleted asset meta takes its asset file to the trash too (07 § 7.12 Delete). A file that is
   * already gone is fine.
   */
  private async trashAssetFile(metaPath: string): Promise<void> {
    if (this.model.classifyDocument(metaPath) !== 'asset' || !metaPath.endsWith('.meta.json'))
      return;
    const file = metaPath.slice(0, -'.meta.json'.length);
    try {
      await this.platform.fs.trash(this.abs(file));
      this.assetHashes.delete(file);
    } catch {
      // Already gone or never there.
    }
  }

  /**
   * Writes the file of an asset (import, re-link). The watcher event that this causes is not
   * reported as a change by others.
   */
  async writeAsset(rel: string, bytes: Uint8Array): Promise<void> {
    await this.disk.expectProject();
    await this.platform.fs.writeBinaryAtomic(this.abs(rel), bytes);
    this.assetHashes.set(rel, hashBytes(bytes));
  }

  /** The asset meta describing a project-relative file, if it is an asset file. */
  private assetOfFile(rel: string): string | null {
    if (!rel.startsWith('assets/') || rel.endsWith('.meta.json')) return null;
    const doc = this.store.docByPath(`${rel}.meta.json`);
    return doc?.kind === 'asset' ? doc.id : null;
  }

  // ---- changes by others -----------------------------------------------------------------------

  private onFsEvent(e: FsEvent): void {
    for (const p of e.paths) {
      const rel = relativePath(this.root, p);
      if (rel === null || rel === '' || this.model.isIgnoredPath(rel)) continue;
      if (this.model.classifyDocument(rel) !== null) this.pendingPaths.add(rel);
      // 07 § 7.11: a changed asset file is hot-reloaded.
      else if (this.assetOfFile(rel) !== null) this.pendingAssets.add(rel);
      // A folder that is renamed or removed is one event, however many documents are in it.
      else if (e.kind !== 'modify' && !rel.slice(rel.lastIndexOf('/') + 1).startsWith('.'))
        this.folderChanged = true;
    }
    if (this.pendingPaths.size > 0 || this.pendingAssets.size > 0 || this.folderChanged)
      this.flushTimer ??= setTimeout(() => {
        this.flushTimer = null;
        void this.flushExternalChanges();
      }, WATCH_PAUSE_MS);
  }

  /** Handles queued external changes. Exposed for tests. */
  flushExternalChanges(): Promise<void> {
    return this.inTurn(async () => {
      if (this.disposed) return;
      try {
        await this.takeOutsideChanges();
        await this.reportAssets();
      } catch (e) {
        this.emit({ type: 'error', message: errorText(e) });
      }
    });
  }

  private async takeOutsideChanges(): Promise<void> {
    if (this.folderChanged) {
      this.folderChanged = false;
      try {
        await this.findMovedFiles();
      } catch (e) {
        this.folderChanged = true;
        throw e;
      }
    }
    const changed = await this.readChanges();
    if (changed.size > 0 && !this.disposed) this.follow(changed);
    if (this.wasEditable || this.store.readOnly) return;
    this.wasEditable = true;
    if (this.recovery.length > 0) this.emit({ type: 'recovery', candidates: this.recovery });
  }

  /** Queues the document files that came or went without an event of their own. */
  private async findMovedFiles(): Promise<void> {
    const there = new Set(
      (await this.disk.files()).filter((path) => this.model.classifyDocument(path) !== null),
    );
    for (const path of there)
      if (!this.isAsKnown(path, this.knownText.get(path) ?? '')) this.pendingPaths.add(path);
    for (const [path, text] of this.knownText)
      if (text !== null && !there.has(path)) this.pendingPaths.add(path);
  }

  /** Reads the queued files. Returns those that are not as we know them; null: gone. */
  private async readChanges(): Promise<Map<string, string | null>> {
    const files = new Map<string, string | null>();
    for (const path of [...this.pendingPaths].sort()) {
      let text: string | null;
      this.pendingPaths.delete(path);
      try {
        text = await this.disk.read(path);
      } catch (e) {
        this.pendingPaths.add(path);
        if (e instanceof FolderUnreachable) throw e;
        this.readLater(path, e);
        continue;
      }
      this.readable(path);
      files.set(path, text);
    }
    try {
      await this.keepTrueNames(files);
    } catch (e) {
      for (const path of files.keys()) this.pendingPaths.add(path);
      throw e;
    }
    const changed = new Map<string, string | null>();
    for (const [path, text] of files) {
      if (!this.isAsKnown(path, text)) changed.set(path, text);
      // The file is again what it was, unless the question is about that: we cannot read it.
      else if (this.questions.get(path) !== text) this.settle(path);
    }
    return changed;
  }

  /**
   * Whether a file is as the project has it: its text is known, and it belongs to a document, or
   * is reported as one that cannot be used. A file that is neither must not go unnoticed.
   */
  private isAsKnown(path: string, text: string | null): boolean {
    const { store } = this;
    if (text !== (this.knownText.get(path) ?? null)) return false;
    if (this.questions.has(path) || this.agreed.has(path)) return true;
    const reported = store.unreadable(path) !== undefined;
    return text === null ? !reported : reported || this.hasDocument(path);
  }

  /** A document of the project was loaded from this file (or deleted here, and not saved yet). */
  private hasDocument(path: string): boolean {
    const { store } = this;
    return (
      store.docOfFile(path) !== undefined ||
      store.removedDocs().some((id) => store.fileOf(id) === path)
    );
  }

  /**
   * Windows finds a file by any spelling of its name: of `Home` and `home`, only the one that the
   * folder lists is there.
   */
  private async keepTrueNames(files: Map<string, string | null>): Promise<void> {
    const spellings = new Map<string, string[]>();
    for (const [path, text] of new Map([...this.knownText, ...files])) {
      if (text === null) continue;
      const name = path.toLowerCase();
      spellings.set(name, [...(spellings.get(name) ?? []), path]);
    }
    const unsure = [...spellings.values()].filter(
      (paths) => paths.length > 1 && paths.some((path) => files.has(path)),
    );
    if (unsure.length === 0) return;
    const there = new Set(await this.disk.files());
    for (const path of unsure.flat()) if (!there.has(path)) files.set(path, null);
  }

  /** A changed file could not be read: tries again soon, and after some tries reports it. */
  private readLater(path: string, e: unknown): void {
    const tries = (this.readTries.get(path) ?? 0) + 1;
    const reported = this.unreadable.has(path);
    if (tries < READ_TRIES && !reported) {
      this.readTries.set(path, tries);
      setTimeout(() => void this.flushExternalChanges(), WATCH_PAUSE_MS * 2 ** tries);
      return;
    }
    this.readTries.delete(path);
    this.pendingPaths.delete(path);
    if (reported) return;
    const why = errorText(e);
    this.reportUnreadable(path, why);
    this.emit({ type: 'error', message: `${path} was changed on disk and cannot be read: ${why}` });
  }

  private reportUnreadable(path: string, why: string): void {
    this.unreadable.add(path);
    this.store.fileUnreadable(path, why);
  }

  private readable(path: string): void {
    this.readTries.delete(path);
    if (this.unreadable.delete(path)) this.store.fileUnreadable(path, null);
  }

  private retryUnreadable(): void {
    if (this.unreadable.size === 0) return;
    for (const path of this.unreadable) this.pendingPaths.add(path);
    void this.flushExternalChanges();
  }

  /** What a file holds, read on its own: the id of its document, or why there is none. */
  private readDocument(
    path: string,
    text: string,
  ): { id: string; problem: null } | { id: null; problem: string } {
    const { store, problems } = this.model.loadProject([{ path, text }]);
    const id = store.listDocs()[0]?.id;
    return id !== undefined
      ? { id, problem: null }
      : { id: null, problem: problems[0]?.message ?? 'It holds no document' };
  }

  /**
   * Brings the project up to date with files that others changed, moved, added or removed. A
   * document is known by its id, not by its file name: when its file moves, it goes along.
   * Documents with unsaved changes keep them, and the user is asked.
   */
  private follow(changed: Map<string, string | null>): void {
    const { store } = this;
    const reloaded: string[] = [];
    // The file of an open "deleted on disk" question may have turned up elsewhere.
    for (const [path, text] of this.questions)
      if (text === null && !changed.has(path)) changed.set(path, null);
    const { idOf, fileOf } = this.identify(changed);

    // Documents whose file is not where it was, or holds another document now.
    const moves = new Map<string, string>();
    for (const [path, text] of changed) {
      const doc = store.docOfFile(path);
      if (doc === undefined) {
        if (text === null) store.fileGone(path);
        continue;
      }
      const now = idOf.get(path);
      if (text !== null && (now === undefined || now === doc.id)) continue;
      const to = fileOf.get(doc.id);
      if (to !== undefined) {
        moves.set(doc.id, to);
        // The document that had that file until now is looked at, too.
        if (!changed.has(to)) changed.set(to, this.knownText.get(to) ?? null);
      } else if (!this.isUnsaved(doc.id)) {
        store.reloadFromDisk(path, null);
        if (text === null) reloaded.push(path);
      } else if (text === null) this.ask(path, null);
      else if (FREE_NAMES.has(doc.kind)) {
        store.fileGone(path);
        if (doc.path === path) this.giveWay(doc);
      }
    }
    if (moves.size > 0) this.followMoves(moves);

    for (const [path, text] of changed) {
      if (text === null) {
        if (store.docOfFile(path) !== undefined) continue; // asked above
        store.fileGone(path);
        this.knownText.set(path, null);
        this.settle(path);
        continue;
      }
      let doc = store.docOfFile(path);
      if (doc !== undefined && text === (this.knownText.get(path) ?? null)) {
        reloaded.push(path); // moved, but not changed
        // A file that was deleted here is there again, with this document in it.
        if (this.questions.get(path) === null) this.settle(path);
        continue;
      }
      if (doc === undefined) {
        // Somebody's new file, under the name of a document here that has no such file yet.
        doc = store.listDocs().find((d) => sameFile(d.path, path));
        if (doc !== undefined && idOf.get(path) !== doc.id && FREE_NAMES.has(doc.kind)) {
          this.giveWay(doc);
          doc = undefined;
        } else if (doc !== undefined && doc.path !== path) {
          store.relocate(doc.id, path); // it is spelled like the file
          doc = store.getDoc(doc.id);
        }
      }
      if (doc !== undefined && this.isUnsaved(doc.id)) {
        if (doc.path !== path || store.serialize(doc.id) !== text) {
          this.ask(path, text);
          continue;
        }
        // The same change was made on disk: there is nothing left to save.
        store.markSaved({ writes: [{ docId: doc.id, path, text }], renames: [], deletes: [] });
      } else if (this.load(path, text)) reloaded.push(path);
      this.knownText.set(path, text);
      this.agreed.delete(path);
      this.settle(path);
      const why = store.unreadable(path);
      if (why !== undefined)
        this.emit({ type: 'error', message: `${path} was changed on disk. ${why}` });
    }
    if (reloaded.length > 0) this.emit({ type: 'reloaded', paths: reloaded });
  }

  /**
   * Brings a file into the project, or with null takes its document out. Returns whether that
   * changed anything. When a document has this file now instead of another one that is still
   * there, the other one is a copy, and reported as such.
   */
  private load(path: string, text: string | null): boolean {
    const { store } = this;
    const id = text === null ? null : this.readDocument(path, text).id;
    const old = id === null ? undefined : store.fileOf(id);
    const changed = store.reloadFromDisk(path, text) !== null;
    if (id !== null && old !== undefined && store.fileOf(id) !== old) {
      const oldText = this.knownText.get(old);
      if (typeof oldText === 'string') store.reloadFromDisk(old, oldText);
    }
    return changed;
  }

  /** Which document each of these files holds, and which file each document is in. */
  private identify(changed: ReadonlyMap<string, string | null>): {
    idOf: Map<string, string>;
    fileOf: Map<string, string>;
  } {
    const idOf = new Map<string, string>();
    const fileOf = new Map<string, string>();
    const look = (path: string, text: string): void => {
      const { id } = this.readDocument(path, text);
      if (id === null) return;
      idOf.set(path, id);
      if (!fileOf.has(id)) fileOf.set(id, path);
    };
    for (const [path, text] of changed) if (text !== null) look(path, text);
    // Files that were ignored until now, as copies of a document.
    for (const [path, text] of this.knownText)
      if (text !== null && !changed.has(path) && this.store.unreadable(path) !== undefined)
        look(path, text);
    return { idOf, fileOf };
  }

  /** Documents follow their files to other paths. */
  private followMoves(moves: ReadonlyMap<string, string>): void {
    const files = [...moves].map(([id, to]) => {
      const from = this.store.fileOf(id) ?? to;
      return { from, to, text: this.knownText.get(from) ?? null, agreed: this.agreed.get(from) };
    });
    for (const { from, to } of files) {
      const there = this.store.docByPath(to);
      if (there !== undefined && !moves.has(there.id)) this.giveWay(there);
      this.knownText.set(from, null);
      this.agreed.delete(from);
      this.settle(from);
    }
    // Files may have changed places: every old path is cleared before the new ones are set.
    for (const { to, text, agreed } of files) {
      this.knownText.set(to, text);
      if (agreed !== undefined) this.agreed.set(to, agreed);
    }
    this.store.filesMoved(moves);
  }

  /** Someone else's file has the name of a document here, which gets the next free one. */
  private giveWay(doc: Doc): void {
    const dot = doc.path.indexOf('.', doc.path.lastIndexOf('/'));
    const name = (n: number): string => `${doc.path.slice(0, dot)}-${n}${doc.path.slice(dot)}`;
    let n = 2;
    while (
      this.model.pathTaken(this.store, name(n)) ||
      typeof this.knownText.get(name(n)) === 'string'
    )
      n++;
    this.store.relocate(doc.id, name(n));
    this.emit({
      type: 'notice',
      message: `${doc.path} is another document on disk now. Yours will be saved as ${name(n)}`,
    });
  }

  /**
   * Undo can bring back a document whose file name is another document's by now, or a file's that
   * is ignored. Names that differ in upper and lower case only are one name, as on Windows.
   */
  private separateNames(): void {
    const { store } = this;
    /** Those that take their name with the next save. */
    const coming = store
      .dirtyDocs()
      .flatMap((id) => store.getDoc(id) ?? [])
      .filter((d) => FREE_NAMES.has(d.kind) && !sameFile(store.fileOf(d.id) ?? '', d.path));
    if (coming.length === 0) return;
    const taken = new Set<string>();
    for (const doc of store.listDocs())
      if (!coming.includes(doc)) taken.add(doc.path.toLowerCase());
    // The user is asked about an ignored file that has the very same name.
    for (const [path, text] of this.knownText)
      if (text !== null && !store.docOfFile(path) && !store.docByPath(path))
        taken.add(path.toLowerCase());
    for (const doc of coming) {
      if (taken.has(doc.path.toLowerCase())) this.giveWay(doc);
      taken.add((store.getDoc(doc.id) ?? doc).path.toLowerCase());
    }
  }

  private async reportAssets(): Promise<void> {
    const assets = [...this.pendingAssets].sort();
    this.pendingAssets.clear();
    for (const path of assets) {
      if (this.disposed) return;
      const assetId = this.assetOfFile(path);
      if (assetId === null) continue;
      let bytes: Uint8Array | null;
      try {
        bytes = await this.platform.fs.readBinary(this.abs(path));
      } catch {
        bytes = null;
      }
      const hash = bytes === null ? 'gone' : hashBytes(bytes);
      if (this.assetHashes.get(path) === hash) continue; // our own write, or no real change
      this.assetHashes.set(path, hash);
      this.emit({ type: 'assetFile', path, assetId, bytes });
    }
  }

  /** Stops watching and autosaving. */
  dispose(): void {
    this.disposed = true;
    this.unwatch?.();
    if (this.autosaveTimer !== null) clearInterval(this.autosaveTimer);
    if (this.flushTimer !== null) clearTimeout(this.flushTimer);
    this.listeners.clear();
  }

  /** Problems of the files, plus validation (layers 1–5). */
  problems(): readonly Problem[] {
    return this.store.validate();
  }
}
