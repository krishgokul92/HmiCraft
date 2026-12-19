import { basename, dirname, joinPath, normalizePath, relativePath } from './paths';
import type {
  AgentServer,
  ClaudeApi,
  ExportFolderOptions,
  FileEntry,
  FileFilter,
  FsEvent,
  NativePlayer,
  PlatformServices,
  PreviewServer,
  RecentProject,
  Unsubscribe,
} from './types';

/** An error shaped like a Node/OS file-system error, so callers can branch on `code`. */
export class MemoryFsError extends Error {
  constructor(
    readonly code: 'ENOENT' | 'EEXIST' | 'EISDIR' | 'ENOTDIR' | 'ENOTEMPTY',
    path: string,
  ) {
    super(`${code}: ${path}`);
    this.name = 'MemoryFsError';
  }
}

interface MemFile {
  data: Uint8Array;
  mtimeMs: number;
}

export interface MemoryPlatformOptions {
  /** Initial files: absolute path → text or bytes. Parent folders are created. */
  files?: Record<string, string | Uint8Array>;
  /** What `dialogs.pickFolder()` returns. */
  pickFolderResult?: string | null;
  /** What `dialogs.pickFiles()` returns. */
  pickFilesResult?: string[];
  /** Clock for modification times. Defaults to `Date.now`. */
  now?: () => number;
  /**
   * What `dialogs.pickExportFolder()` returns (web export, 08 § 8.6). Default: the folder
   * `/exports/<n>` (a new one per call).
   */
  exportFolderResult?: string | null;
  /** A preview server (08 § 8.4), e.g. `MemoryPreviewServer`. Default: none. */
  previewServer?: PreviewServer;
  /** The Claude link's server (11 § 11.2). Default: none. */
  agentServer?: AgentServer;
  /** The chat panel's Claude API (11 § 11.7). Default: none. */
  claudeApi?: ClaudeApi;
  /**
   * What `dialogs.sampleFolder()` returns: where "Open sample" copies the bundled sample, as the
   * desktop app does with its app-data folder. Default: null (no sample folder).
   */
  sampleFolderResult?: string | null;
  /** The folder new projects are created in. Default: `/projects`. */
  newProjectsFolder?: string;
  /** What `newProjects.pickFolder()` returns. Default: null (cancelled). */
  pickNewProjectsFolderResult?: string | null;
}

/**
 * In-memory `PlatformServices` for tests and the plain-browser build (09 § 9.3).
 *
 * Watch events are delivered asynchronously (on a later task), like a real watcher.
 * `trash` moves entries into `trashed` so tests can assert on them.
 */
export class MemoryPlatform implements PlatformServices {
  readonly kind = 'memory' as const;
  readonly trashed = new Map<string, Uint8Array | 'dir'>();
  readonly revealed: string[] = [];
  readonly opened: string[] = [];
  /** The options of every `dialogs.pickExportFolder` call, for tests. */
  readonly exportPicks: ExportFolderOptions[] = [];
  /** HmiCraft Player: none, unless a test gives one. */
  native: NativePlayer | undefined = undefined;

  private readonly files = new Map<string, MemFile>();
  private readonly dirs = new Map<string, number>([['/', 0]]);
  private readonly watchers = new Set<{ dir: string; fn: (e: FsEvent) => void }>();
  private readonly now: () => number;
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder('utf-8', { fatal: false });

  constructor(private readonly options: MemoryPlatformOptions = {}) {
    this.now = options.now ?? Date.now;
    for (const [path, content] of Object.entries(options.files ?? {})) {
      this.putFile(
        normalizePath(path),
        typeof content === 'string' ? this.encoder.encode(content) : content,
      );
    }
  }

  readonly fs = {
    readText: async (path: string): Promise<string> => this.decoder.decode(this.getFile(path).data),

    readBinary: async (path: string): Promise<Uint8Array> => this.getFile(path).data.slice(),

    writeTextAtomic: async (path: string, text: string): Promise<void> => {
      const p = normalizePath(path);
      if (this.dirs.has(p)) throw new MemoryFsError('EISDIR', p);
      const existed = this.files.has(p);
      this.putFile(p, this.encoder.encode(text));
      this.emit({ kind: existed ? 'modify' : 'create', paths: [p] });
    },

    writeBinaryAtomic: async (path: string, bytes: Uint8Array): Promise<void> => {
      const p = normalizePath(path);
      if (this.dirs.has(p)) throw new MemoryFsError('EISDIR', p);
      const existed = this.files.has(p);
      this.putFile(p, bytes.slice());
      this.emit({ kind: existed ? 'modify' : 'create', paths: [p] });
    },

    copyFile: async (from: string, to: string): Promise<void> => {
      const src = this.getFile(from);
      const dst = normalizePath(to);
      const existed = this.files.has(dst);
      this.putFile(dst, src.data.slice());
      this.emit({ kind: existed ? 'modify' : 'create', paths: [dst] });
    },

    list: async (dir: string, opts: { recursive: boolean }): Promise<FileEntry[]> => {
      const d = normalizePath(dir);
      if (!this.dirs.has(d)) {
        throw new MemoryFsError(this.files.has(d) ? 'ENOTDIR' : 'ENOENT', d);
      }
      const out: FileEntry[] = [];
      const include = (path: string): boolean => {
        const rel = relativePath(d, path);
        if (rel === null || rel === '') return false;
        return opts.recursive || !rel.includes('/');
      };
      for (const [path, mtimeMs] of this.dirs) {
        if (include(path)) out.push({ path, name: basename(path), isDir: true, size: 0, mtimeMs });
      }
      for (const [path, f] of this.files) {
        if (include(path)) {
          out.push({
            path,
            name: basename(path),
            isDir: false,
            size: f.data.byteLength,
            mtimeMs: f.mtimeMs,
          });
        }
      }
      return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    },

    rename: async (from: string, to: string): Promise<void> => {
      const src = normalizePath(from);
      const dst = normalizePath(to);
      if (this.files.has(src)) {
        const f = this.files.get(src)!;
        this.files.delete(src);
        this.putFile(dst, f.data);
      } else if (this.dirs.has(src)) {
        this.moveTree(src, dst);
      } else {
        throw new MemoryFsError('ENOENT', src);
      }
      this.emit({ kind: 'rename', paths: [src, dst] });
    },

    trash: async (path: string): Promise<void> => {
      const p = normalizePath(path);
      if (this.files.has(p)) {
        this.trashed.set(p, this.files.get(p)!.data);
        this.files.delete(p);
      } else if (this.dirs.has(p)) {
        for (const key of [...this.files.keys()]) {
          if (relativePath(p, key) !== null) {
            this.trashed.set(key, this.files.get(key)!.data);
            this.files.delete(key);
          }
        }
        for (const key of [...this.dirs.keys()]) {
          if (relativePath(p, key) !== null) this.dirs.delete(key);
        }
        this.trashed.set(p, 'dir');
      } else {
        throw new MemoryFsError('ENOENT', p);
      }
      this.emit({ kind: 'remove', paths: [p] });
    },

    watch: (dir: string, fn: (e: FsEvent) => void): Unsubscribe => {
      const entry = { dir: normalizePath(dir), fn };
      this.watchers.add(entry);
      return () => {
        this.watchers.delete(entry);
      };
    },
  };

  readonly dialogs = {
    pickFolder: async (): Promise<string | null> => {
      const r = this.options.pickFolderResult;
      return r === undefined || r === null ? null : normalizePath(r);
    },
    pickFiles: async (_filters: FileFilter[]): Promise<string[]> =>
      (this.options.pickFilesResult ?? []).map(normalizePath),
    reopenFolder: async (path: string): Promise<string | null> => {
      const p = normalizePath(path);
      return this.dirs.has(p) ? p : null;
    },
    pickExportFolder: async (options: ExportFolderOptions = {}): Promise<string | null> => {
      this.exportPicks.push(options);
      const r = this.options.exportFolderResult;
      if (r === null) return null;
      return normalizePath(r ?? `/exports/${++this.exportCount}`);
    },
    sampleFolder: async (): Promise<string | null> => {
      const r = this.options.sampleFolderResult;
      return r === undefined || r === null ? null : normalizePath(r);
    },
  };

  private readonly recentList: { path: string; openedAt: number; pinned: boolean }[] = [];

  readonly recents = {
    list: async (): Promise<RecentProject[]> =>
      [...this.recentList]
        .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.openedAt - a.openedAt)
        .map((r) => {
          const project = this.files.get(joinPath(r.path, 'project.hmc.json'));
          const thumbnail = '.hmicraft/thumbnail.png';
          return {
            ...r,
            exists: project !== undefined,
            project: project === undefined ? null : this.decoder.decode(project.data),
            thumbnailUrl: this.files.has(joinPath(r.path, thumbnail))
              ? this.assetUrl(r.path, thumbnail)
              : null,
          };
        }),
    opened: async (path: string): Promise<void> => {
      const p = normalizePath(path);
      const at = this.recentList.findIndex((r) => r.path === p);
      const [old] = at < 0 ? [] : this.recentList.splice(at, 1);
      this.recentList.push({ path: p, openedAt: this.now(), pinned: old?.pinned ?? false });
    },
    forget: async (path: string): Promise<void> => {
      const at = this.recentList.findIndex((r) => r.path === normalizePath(path));
      if (at >= 0) this.recentList.splice(at, 1);
    },
    pin: async (path: string, pinned: boolean): Promise<void> => {
      for (const r of this.recentList) if (r.path === normalizePath(path)) r.pinned = pinned;
    },
  };

  private newFolder: string | null = null;

  readonly newProjects = {
    folder: async (): Promise<string> =>
      this.newFolder ?? normalizePath(this.options.newProjectsFolder ?? '/projects'),
    pickFolder: async (): Promise<string | null> => {
      const r = this.options.pickNewProjectsFolderResult;
      if (r === undefined || r === null) return null;
      return (this.newFolder = normalizePath(r));
    },
    create: async (name: string): Promise<string> => {
      const root = joinPath(await this.newProjects.folder(), name.replace(/[<>:"/\\|?*]/g, '-'));
      if ([...this.files.keys()].some((f) => relativePath(root, f) !== null))
        throw new Error(`${root} already exists. Use another name.`);
      this.ensureDir(root);
      return root;
    },
  };

  private exportCount = 0;

  /** The preview server given in the options (none by default). */
  get previewServer(): PreviewServer | undefined {
    return this.options.previewServer;
  }

  /** The Claude link's server given in the options (none by default). */
  get agentServer(): AgentServer | undefined {
    return this.options.agentServer;
  }

  get claudeApi(): ClaudeApi | undefined {
    return this.options.claudeApi;
  }

  readonly shell = {
    reveal: (path: string): void => {
      this.revealed.push(normalizePath(path));
    },
    openExternal: (url: string): void => {
      this.opened.push(url);
    },
  };

  private readonly blobUrls = new Map<string, { mtimeMs: number; url: string }>();

  /**
   * A URL the renderer can load: a `blob:` URL of the file's bytes where blob URLs exist
   * (browsers), else a stable `memory://` placeholder (tests).
   */
  assetUrl(projectRoot: string, relPath: string): string {
    const path = joinPath(projectRoot, relPath);
    const file = this.files.get(path);
    if (!file || typeof URL.createObjectURL !== 'function' || typeof Blob === 'undefined') {
      return `memory://${encodeURI(path)}`;
    }
    const cached = this.blobUrls.get(path);
    if (cached && cached.mtimeMs === file.mtimeMs) return cached.url;
    if (cached) URL.revokeObjectURL(cached.url);
    const url = URL.createObjectURL(new Blob([file.data.slice().buffer as ArrayBuffer]));
    this.blobUrls.set(path, { mtimeMs: file.mtimeMs, url });
    return url;
  }

  private getFile(path: string): MemFile {
    const p = normalizePath(path);
    const f = this.files.get(p);
    if (f) return f;
    throw new MemoryFsError(this.dirs.has(p) ? 'EISDIR' : 'ENOENT', p);
  }

  private putFile(path: string, data: Uint8Array): void {
    this.ensureDir(dirname(path));
    this.files.set(path, { data, mtimeMs: this.now() });
  }

  private ensureDir(dir: string): void {
    let d = normalizePath(dir);
    const created: string[] = [];
    while (!this.dirs.has(d)) {
      if (this.files.has(d)) throw new MemoryFsError('ENOTDIR', d);
      created.push(d);
      d = dirname(d);
    }
    const t = this.now();
    for (const c of created) this.dirs.set(c, t);
  }

  private moveTree(src: string, dst: string): void {
    this.ensureDir(dirname(dst));
    for (const [key, t] of [...this.dirs]) {
      const rel = relativePath(src, key);
      if (rel !== null) {
        this.dirs.delete(key);
        this.dirs.set(rel === '' ? dst : joinPath(dst, rel), t);
      }
    }
    for (const [key, f] of [...this.files]) {
      const rel = relativePath(src, key);
      if (rel !== null) {
        this.files.delete(key);
        this.files.set(joinPath(dst, rel), f);
      }
    }
  }

  private emit(e: FsEvent): void {
    for (const w of this.watchers) {
      if (e.paths.some((p) => relativePath(w.dir, p) !== null)) {
        setTimeout(() => w.fn(e), 0);
      }
    }
  }
}
