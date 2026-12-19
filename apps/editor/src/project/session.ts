/**
 * An open project: connects the model's ProjectStore to the file system through
 * PlatformServices (07 § 7.2 "Project lifecycle").
 *
 * - Open: list the folder, read every document file, load the store.
 * - Save: carry out the store's save plan (renames, atomic writes, deletes to the trash).
 * - Autosave: every 30 s, dirty documents go to `.hmicraft/autosave/autosave.json`, never over
 *   the real files. On open, newer autosaves are offered for recovery.
 * - External changes: the folder watcher reloads clean documents and reports conflicts for
 *   dirty ones. The editor's own writes are recognized and ignored. Changed asset files are
 *   reported (`assetFile`) for hot reload (07 § 7.11).
 */
import type { Command, LoadResult, ProjectFile, ProjectStore, Problem } from '@hmicraft/model';

import { joinPath, relativePath } from '../platform/paths';
import type { FsEvent, PlatformServices, Unsubscribe } from '../platform/types';

export const AUTOSAVE_PATH = '.hmicraft/autosave/autosave.json';
export const AUTOSAVE_INTERVAL_MS = 30_000;
/** Panel layout and other per-user workspace state (07 § 7.1); git-ignored with `.hmicraft/`. */
export const WORKSPACE_PATH = '.hmicraft/workspace.json';

/** The model functions a session needs; injected so the session is testable. */
export interface ModelApi {
  loadProject(files: ProjectFile[]): LoadResult;
  classifyDocument(relPath: string): string | null;
  isIgnoredPath(relPath: string): boolean;
}

/** An autosaved document that differs from the file on disk. */
export interface RecoveryCandidate {
  path: string;
  /** Autosaved text. */
  text: string;
  savedAtMs: number;
  /**
   * The file's text on disk when the project was opened, for Compare (07 § 7.2, P1); null when
   * there is no such file. Absent when unknown.
   */
  diskText?: string | null;
}

export type SessionEvent =
  | { type: 'reloaded'; path: string }
  | { type: 'conflict'; path: string; diskText: string | null }
  | { type: 'saved'; count: number }
  | { type: 'autosaved'; count: number }
  /** Original files of migrated documents were copied before the first save (04 § 4.5). */
  | { type: 'backup'; dir: string; count: number }
  /**
   * The file of an asset changed on disk (07 § 7.11 hot reload): its new bytes, or null when it
   * is gone. Not reported for the session's own writes (`noteAssetBytes`).
   */
  | { type: 'assetFile'; path: string; assetId: string; bytes: Uint8Array | null }
  | { type: 'error'; message: string };

/** A cheap content hash (FNV-1a and the length), to tell real asset changes from our writes. */
export function hashBytes(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 0x01000193);
  }
  return `${bytes.length}:${(h >>> 0).toString(16)}`;
}

/** Where migrated originals are copied before the first save (04 § 4.5). */
export const BACKUP_DIR = '.hmicraft/backup';

interface AutosaveFile {
  savedAtMs: number;
  docs: Record<string, string>;
}

export class ProjectSession {
  private readonly listeners = new Set<(e: SessionEvent) => void>();
  /** Last text this session wrote (or read) per path, to recognize our own writes in watch events. */
  private readonly knownText = new Map<string, string | null>();
  private unwatch: Unsubscribe | null = null;
  private autosaveTimer: ReturnType<typeof setInterval> | null = null;
  private pendingPaths = new Set<string>();
  /** Asset files (not documents) changed on disk, waiting for the next flush. */
  private pendingAssets = new Set<string>();
  /** Content hash of each asset file as last written or reported, by project-relative path. */
  private readonly assetHashes = new Map<string, string>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private saving: Promise<void> | null = null;
  /** Autosaved changes were offered, and the user neither restored nor discarded them yet. */
  private recoveryPending = false;
  /** Files of documents migrated on open, as read; backed up before the first save (04 § 4.5). */
  private migratedOriginals: ProjectFile[] = [];

  private constructor(
    readonly platform: PlatformServices,
    readonly root: string,
    readonly store: ProjectStore,
    private readonly model: ModelApi,
    private readonly now: () => number,
  ) {}

  /** Reads a project folder. Returns the session, load problems and recovery candidates. */
  static async open(
    platform: PlatformServices,
    root: string,
    model: ModelApi,
    opts: { now?: () => number; autosaveIntervalMs?: number | null } = {},
  ): Promise<{ session: ProjectSession; load: LoadResult; recovery: RecoveryCandidate[] }> {
    const entries = await platform.fs.list(root, { recursive: true });
    const files: ProjectFile[] = [];
    for (const e of entries) {
      if (e.isDir) continue;
      const rel = relativePath(root, e.path);
      if (rel === null || model.isIgnoredPath(rel) || model.classifyDocument(rel) === null)
        continue;
      files.push({ path: rel, text: await platform.fs.readText(e.path) });
    }
    const load = model.loadProject(files);
    const session = new ProjectSession(platform, root, load.store, model, opts.now ?? Date.now);
    for (const f of files) session.knownText.set(f.path, f.text);
    const migrated = new Set(load.migratedDocIds.map((id) => load.store.getDoc(id)?.path));
    session.migratedOriginals = files.filter((f) => migrated.has(f.path));
    const recovery = await session.findRecovery(
      entries.map((e) => ({ path: e.path, mtimeMs: e.mtimeMs })),
    );
    session.recoveryPending = recovery.length > 0;
    session.unwatch = platform.fs.watch(root, (e) => session.onFsEvent(e));
    const interval =
      opts.autosaveIntervalMs === undefined ? AUTOSAVE_INTERVAL_MS : opts.autosaveIntervalMs;
    if (interval !== null)
      session.autosaveTimer = setInterval(() => void session.autosave(), interval);
    return { session, load, recovery };
  }

  on(fn: (e: SessionEvent) => void): Unsubscribe {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: SessionEvent): void {
    for (const fn of this.listeners) fn(e);
  }

  abs(rel: string): string {
    return joinPath(this.root, rel);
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
    return this.store.dirtyDocs().length > 0 || this.store.savePlan().deletes.length > 0;
  }

  /** Writes every dirty document (07 § 7.2 "Save"). Concurrent calls share one save. */
  save(): Promise<void> {
    if (this.saving) return this.saving;
    this.saving = this.doSave().finally(() => {
      this.saving = null;
    });
    return this.saving;
  }

  private async doSave(): Promise<void> {
    if (this.store.readOnly) {
      this.emit({
        type: 'error',
        message: 'This project is read-only: it was saved by a newer version of HmiCraft.',
      });
      return;
    }
    if (!(await this.backupMigratedOriginals())) return;
    const plan = this.store.savePlan();
    try {
      for (const r of plan.renames) {
        this.knownText.set(r.to, this.knownText.get(r.from) ?? null);
        this.knownText.set(r.from, null);
        await this.platform.fs.rename(this.abs(r.from), this.abs(r.to));
      }
      for (const w of plan.writes) {
        this.knownText.set(w.path, w.text);
        await this.platform.fs.writeTextAtomic(this.abs(w.path), w.text);
      }
      for (const d of plan.deletes) {
        this.knownText.set(d, null);
        await this.platform.fs.trash(this.abs(d));
        await this.trashAssetFile(d);
      }
    } catch (e) {
      this.emit({
        type: 'error',
        message: `Save failed: ${e instanceof Error ? e.message : String(e)}`,
      });
      return;
    }
    this.store.markSaved(plan);
    await this.autosave();
    this.emit({ type: 'saved', count: plan.writes.length });
  }

  /**
   * Before the first save of a migrated project, copies the original files of the migrated
   * documents to `.hmicraft/backup/<timestamp>/` (04 § 4.5). The timestamp is ISO 8601 with `-`
   * for `:`, which file names on Windows cannot contain. Returns false (and reports) on failure,
   * so the originals are never overwritten without a copy.
   */
  private async backupMigratedOriginals(): Promise<boolean> {
    if (this.migratedOriginals.length === 0) return true;
    const dir = `${BACKUP_DIR}/${new Date(this.now()).toISOString().replace(/:/g, '-')}`;
    try {
      for (const f of this.migratedOriginals) {
        await this.platform.fs.writeTextAtomic(this.abs(`${dir}/${f.path}`), f.text);
      }
    } catch (e) {
      this.emit({
        type: 'error',
        message: `Save failed: could not back up the migrated files: ${e instanceof Error ? e.message : String(e)}`,
      });
      return false;
    }
    const count = this.migratedOriginals.length;
    this.migratedOriginals = [];
    this.emit({ type: 'backup', dir, count });
    return true;
  }

  /** Writes dirty documents to the autosave file (not over the real files). */
  async autosave(): Promise<void> {
    // Until the user has answered, the file holds the only copy of what could be restored.
    if (this.disposed || this.recoveryPending) return;
    const docs: Record<string, string> = {};
    for (const id of this.store.dirtyDocs()) {
      const doc = this.store.getDoc(id);
      if (doc) docs[doc.path] = this.store.serialize(id);
    }
    const file: AutosaveFile = { savedAtMs: this.now(), docs };
    const text = `${JSON.stringify(file, null, 2)}\n`;
    try {
      if (this.knownText.get(AUTOSAVE_PATH) === text) return;
      this.knownText.set(AUTOSAVE_PATH, text);
      await this.platform.fs.writeTextAtomic(this.abs(AUTOSAVE_PATH), text);
      if (Object.keys(docs).length > 0)
        this.emit({ type: 'autosaved', count: Object.keys(docs).length });
    } catch (e) {
      this.emit({
        type: 'error',
        message: `Autosave failed: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }

  /** Autosaved documents that are newer than their files and differ from them. */
  private async findRecovery(
    entries: readonly { path: string; mtimeMs: number }[],
  ): Promise<RecoveryCandidate[]> {
    let file: AutosaveFile;
    try {
      file = JSON.parse(await this.platform.fs.readText(this.abs(AUTOSAVE_PATH))) as AutosaveFile;
    } catch {
      return [];
    }
    if (typeof file !== 'object' || file === null || typeof file.docs !== 'object') return [];
    const mtimes = new Map(entries.map((e) => [relativePath(this.root, e.path), e.mtimeMs]));
    const out: RecoveryCandidate[] = [];
    for (const [path, text] of Object.entries(file.docs)) {
      if (typeof text !== 'string') continue;
      const onDisk = this.knownText.get(path);
      const mtime = mtimes.get(path);
      if (onDisk === text) continue;
      if (mtime !== undefined && mtime > file.savedAtMs) continue;
      out.push({ path, text, savedAtMs: file.savedAtMs, diskText: onDisk ?? null });
    }
    return out.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /**
   * Restores autosaved documents as one undoable change. The documents become dirty, since they
   * differ from the files.
   */
  restore(
    candidates: readonly RecoveryCandidate[],
    makeCommand: (c: readonly RecoveryCandidate[]) => Command,
  ): void {
    this.recoveryPending = false;
    if (candidates.length > 0) this.store.apply(makeCommand(candidates));
  }

  /** Forgets autosaves, e.g. after the user chose Discard. */
  async discardAutosaves(): Promise<void> {
    this.recoveryPending = false;
    await this.autosave();
  }

  /** Resolves a conflict: take the disk version, dropping local changes to that document. */
  async takeDiskVersion(path: string): Promise<void> {
    const text = await this.readOrNull(path);
    this.knownText.set(path, text);
    this.store.reloadFromDisk(path, text);
    this.emit({ type: 'reloaded', path });
  }

  /** Resolves a conflict: keep the in-editor version; the next save overwrites the file. */
  keepMine(path: string, diskText: string | null): void {
    this.knownText.set(path, diskText);
  }

  private async readOrNull(rel: string): Promise<string | null> {
    try {
      return await this.platform.fs.readText(this.abs(rel));
    } catch {
      return null;
    }
  }

  /**
   * A deleted asset meta takes its asset file to the trash too (07 § 7.12 Delete), unless
   * another meta now describes that file. A file that is already gone is fine.
   */
  private async trashAssetFile(metaPath: string): Promise<void> {
    if (this.model.classifyDocument(metaPath) !== 'asset' || !metaPath.endsWith('.meta.json'))
      return;
    const file = metaPath.slice(0, -'.meta.json'.length);
    if (this.store.docByPath(metaPath) !== undefined) return;
    try {
      await this.platform.fs.trash(this.abs(file));
      this.assetHashes.delete(file);
    } catch {
      // Already gone or never there.
    }
  }

  /**
   * Records bytes the editor itself wrote to an asset file (import, re-link), so the watcher
   * event they cause is not reported as an external change.
   */
  noteAssetBytes(rel: string, bytes: Uint8Array): void {
    this.assetHashes.set(rel, hashBytes(bytes));
  }

  /** The asset meta describing a project-relative file, if it is an asset file. */
  private assetOfFile(rel: string): string | null {
    if (!rel.startsWith('assets/') || rel.endsWith('.meta.json')) return null;
    const doc = this.store.docByPath(`${rel}.meta.json`);
    return doc?.kind === 'asset' ? doc.id : null;
  }

  private onFsEvent(e: FsEvent): void {
    for (const p of e.paths) {
      const rel = relativePath(this.root, p);
      if (rel === null || rel === '' || this.model.isIgnoredPath(rel)) continue;
      if (this.model.classifyDocument(rel) === null) {
        // 07 § 7.11: a changed asset file is hot-reloaded.
        if (this.assetOfFile(rel) !== null) this.pendingAssets.add(rel);
        continue;
      }
      this.pendingPaths.add(rel);
    }
    if ((this.pendingPaths.size > 0 || this.pendingAssets.size > 0) && this.flushTimer === null) {
      // Coalesce bursts (atomic writes produce several events).
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.flushExternalChanges();
      }, 200);
    }
  }

  /** Handles queued external changes. Exposed for tests. */
  async flushExternalChanges(): Promise<void> {
    const paths = [...this.pendingPaths].sort();
    this.pendingPaths.clear();
    for (const path of paths) {
      if (this.disposed) return;
      const text = await this.readOrNull(path);
      if (this.knownText.get(path) === text) continue; // our own write, or no real change
      const doc = this.store.docByPath(path);
      const dirty = doc !== undefined && this.store.dirtyDocs().includes(doc.id);
      if (dirty) {
        this.emit({ type: 'conflict', path, diskText: text });
        continue;
      }
      this.knownText.set(path, text);
      if (this.store.reloadFromDisk(path, text) !== null) this.emit({ type: 'reloaded', path });
    }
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

  /** Problems from loading plus validation (layers 1–3). */
  problems(load: LoadResult): readonly Problem[] {
    return [...load.problems, ...this.store.validate()];
  }
}
