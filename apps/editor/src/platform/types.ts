/**
 * Platform abstraction for the editor shell (09 § 9.3).
 *
 * The editor UI talks to the OS only through this interface. Implementations:
 * - `TauriPlatform` (production): Rust commands in `src-tauri`.
 * - `MemoryPlatform`: in-memory files, for tests and the plain-browser build.
 *
 * All paths are absolute and use forward slashes, on every OS.
 */

export type Unsubscribe = () => void;

export interface FileEntry {
  /** Absolute path, forward slashes. */
  path: string;
  name: string;
  isDir: boolean;
  /** Size in bytes; 0 for folders. */
  size: number;
  /** Last modification time, ms since the Unix epoch. */
  mtimeMs: number;
}

export type FsEventKind = 'create' | 'modify' | 'remove' | 'rename' | 'other';

export interface FsEvent {
  kind: FsEventKind;
  /** Affected absolute paths, forward slashes. A rename lists the old path, then the new one. */
  paths: string[];
}

export interface FileFilter {
  name: string;
  /** Extensions without the dot, e.g. `["png", "jpg"]`. */
  extensions: string[];
}

export interface PlatformFs {
  readText(path: string): Promise<string>;
  readBinary(path: string): Promise<Uint8Array>;
  /** Writes via a temporary file and a rename, so readers never see a half-written file. */
  writeTextAtomic(path: string, text: string): Promise<void>;
  /** Binary counterpart of `writeTextAtomic` (fonts and images copied into projects). */
  writeBinaryAtomic(path: string, bytes: Uint8Array): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  /** Lists `dir` (not including `dir` itself), sorted by path. */
  list(dir: string, opts: { recursive: boolean }): Promise<FileEntry[]>;
  rename(from: string, to: string): Promise<void>;
  /** Moves to the OS trash / recycle bin. Never deletes permanently. */
  trash(path: string): Promise<void>;
  watch(dir: string, fn: (e: FsEvent) => void): Unsubscribe;
}

export interface PlatformServices {
  /** Which implementation this is; shown in the status bar and used by tests. */
  readonly kind: 'tauri' | 'memory';
  fs: PlatformFs;
  dialogs: {
    /** Asks the user for a project folder. Returns null if they cancel. */
    pickFolder(): Promise<string | null>;
    pickFiles(filters: FileFilter[]): Promise<string[]>;
    /**
     * Re-opens a project folder the user picked before (recent projects). Returns the folder, or
     * null if it was never picked through `pickFolder` or no longer exists. The desktop shell keeps
     * that list itself, so the UI cannot grant access to arbitrary folders (09 § 9.7).
     */
    reopenFolder(path: string): Promise<string | null>;
    /**
     * Asks for an export folder; null if cancelled. Absent where exporting is not possible. The
     * folder is not served by the asset protocol nor remembered as a project folder. By default
     * it is for a web export (08 § 8.6): the desktop shell accepts only an empty folder or one
     * holding an earlier export (it rejects others with a message), then grants listing,
     * reading, writing and trashing in it for the session. With `anyFolder` (exports of single
     * files, such as the string table CSV) any folder is accepted, but only for listing and
     * creating or replacing files.
     */
    pickExportFolder?(options?: ExportFolderOptions): Promise<string | null>;
    /**
     * The folder "Open sample" copies the bundled sample project (the golden demo, 10 § 10.2) to
     * and opens, with access granted; null if there is none. The desktop app uses
     * `samples/DriveDemo` in its app-data folder, so no folder dialog is needed. Where the sample
     * is preloaded (the plain-browser build), the app passes its folder instead.
     */
    sampleFolder?(): Promise<string | null>;
  };
  /** The recent projects of the start page (07 § 7.2). */
  recents: RecentProjects;
  /** Where new projects go. */
  newProjects: NewProjects;
  /** A URL the webview can load an asset from (e.g. an `<img>` src). */
  assetUrl(projectRoot: string, relPath: string): string;
  shell: {
    reveal(path: string): void;
    openExternal(url: string): void;
  };
  /** On-device preview (08 § 8.4). Absent where it cannot run (the plain-browser build). */
  previewServer?: PreviewServer | undefined;
  /** The local server of the Claude link (11 § 11.2). Absent where it cannot run. */
  agentServer?: AgentServer | undefined;
  /** The shell's way to the Claude API for the chat panel (11 § 11.7). Absent where there is none. */
  claudeApi?: ClaudeApi | undefined;
  /**
   * HmiCraft Player, the native engine as a Windows program (Docs/plans/native-engine.md, stage
   * 6): _Play native_ and _Deploy_ (Windows, and the integration kits it draws the reference frames
   * for). Absent where there is no desktop shell.
   */
  native?: NativePlayer | undefined;
  /**
   * P1: the URL of the Play page for a run whose enabled data feeds (08 § 8.5) have these URLs,
   * served with its own CSP whose `connect-src` lists exactly them (09 § 9.7). Absent: the
   * `play.html` next to the editor page (dev server and plain-browser build).
   */
  playPage?(feeds: readonly string[]): Promise<string>;
  /**
   * P1 several windows (07 § 7.2: one project per window). Absent where there is only one window
   * (the plain-browser build).
   */
  windows?: PlatformWindows | undefined;
  /**
   * The window around the page, which draws its own title bar (07 § 7.1). Absent in a browser,
   * where the window belongs to the browser.
   */
  frame?: WindowFrame | undefined;
  /**
   * The app version and the license texts installed with the app (09 § 9.8), for About
   * HmiCraft. Absent where nothing is installed (the plain-browser build): the dialog shows the
   * texts bundled with the page.
   */
  about?(): Promise<AboutInfo>;
}

/** A project on the start page. */
export interface RecentProject {
  /** Absolute project folder, forward slashes. */
  path: string;
  /** When it was last opened, ms since the Unix epoch. */
  openedAt: number;
  pinned: boolean;
  /** False: the folder is gone, or it is no project any more. */
  exists: boolean;
  /** The text of its `project.hmc.json`; null if it cannot be read. */
  project: string | null;
  /** A URL of its thumbnail (project/thumbnail.ts); null until the project was opened once. */
  thumbnailUrl: string | null;
}

/**
 * The recent projects. The desktop shell keeps the list in the user's home folder, the same for
 * every way the app is started, and only adds folders the user picked or created itself: it is
 * also the list `dialogs.reopenFolder` trusts.
 */
export interface RecentProjects {
  /** Pinned projects first, then the last opened ones. */
  list(): Promise<RecentProject[]>;
  /** A project was opened: it moves to the top. */
  opened(path: string): Promise<void>;
  /** Takes a project off the list; its folder stays as it is. */
  forget(path: string): Promise<void>;
  pin(path: string, pinned: boolean): Promise<void>;
}

/** Creating project folders without a folder dialog per project. */
export interface NewProjects {
  /** The folder new projects are created in. */
  folder(): Promise<string>;
  /** Asks for another one. Returns null if the user cancels. */
  pickFolder(): Promise<string | null>;
  /**
   * Creates a folder called `name` in it and returns the folder, with access granted. Rejects
   * when that folder exists and holds something.
   */
  create(name: string): Promise<string>;
}

/** The app's window, for the title bar the page draws. */
export interface WindowFrame {
  /** False where the system draws its own buttons over the page (macOS). */
  readonly buttons: boolean;
  minimize(): void;
  toggleMaximize(): void;
  /** Asks to close the window, like its close button; `onCloseRequest` decides. */
  close(): void;
  /** Calls `fn` now and whenever the window is maximized or restored. */
  onMaximized(fn: (maximized: boolean) => void): Unsubscribe;
  /** Asked before the window closes, whatever closes it; false keeps it open. */
  onCloseRequest(fn: () => Promise<boolean>): Unsubscribe;
  /** The title in the task bar. */
  setTitle(title: string): void;
}

/** A running Claude link server (11 § 11.2). */
export interface AgentServerInfo {
  /** `http://127.0.0.1:7430/mcp` */
  url: string;
  /** The access token every request must carry; kept until it is renewed. */
  token: string;
}

/**
 * The desktop shell's local server for Claude Code: loopback only, token-protected. It hands each
 * JSON-RPC message to the editor, which answers it with `reply`.
 */
export interface AgentServer {
  /** Starts on exactly `port`; rejects when it is taken or another window runs the server. */
  start(
    options: { port: number; renewToken: boolean },
    onMessage: (m: { id: number; text: string }) => void,
  ): Promise<AgentServerInfo>;
  stop(): Promise<void>;
  /** Answers message `id` (null: nothing to send back). False if the client has gone. */
  reply(id: number, text: string | null): Promise<boolean>;
}

/** The response to a chat request: one `head`, any number of `data`, then `end` or `error`. */
export type ClaudeApiEvent =
  | { type: 'head'; status: number; headers: [string, string][] }
  | { type: 'data'; text: string }
  | { type: 'end' }
  | { type: 'error'; message: string };

/**
 * The user's Claude API key and the one address it is for (11 § 11.7.1). The shell keeps the key
 * in the system's credential store and adds it to the requests; the page never gets it back.
 */
export interface ClaudeApi {
  /** The last four characters of the stored key; null when there is none. */
  key(): Promise<string | null>;
  /** Checks a key with Anthropic and stores it; returns its last four characters. */
  setKey(key: string): Promise<string>;
  clearKey(): Promise<void>;
  /** Sends `body` to the Messages API. Returns a function that ends the request. */
  send(
    request: { version: string; beta: string; body: string },
    onEvent: (e: ClaudeApiEvent) => void,
  ): () => void;
}

/** What HmiCraft Player shows; empty or absent: what the project decides. */
export interface NativePlayOptions {
  screen?: string;
  device?: string;
  locale?: string;
  theme?: string;
}

export interface NativePlayer {
  /**
   * Whether the program is part of this build of the editor. `play` also needs Windows; `deploy`
   * only the program; `kit` also the kits' engine source and template.
   */
  available(): Promise<{ play: boolean; deploy: boolean; kit: boolean }>;
  /** Starts the program on a package; one that this window started before ends first. */
  play(pkg: Uint8Array, options: NativePlayOptions): Promise<void>;
  stop(): Promise<void>;
  /**
   * Asks for a folder to deploy into: an empty one, or an earlier deploy (with `kit`, an earlier
   * integration kit). Null if cancelled.
   */
  pickDeployFolder(options?: { kit?: boolean; title?: string }): Promise<string | null>;
  /**
   * Writes `<name>.exe`, the package, `player.cfg` (`config`) and the licenses into the folder
   * picked last. Returns the files written.
   */
  deploy(pkg: Uint8Array, name: string, config: string): Promise<string[]>;
  /**
   * Writes an integration kit (Docs/plans/deployment-and-can.md § 3) into the folder picked last:
   * the project's `files`, the engine in source and the template app (an earlier kit's `app/`
   * stays), then the reference frames drawn by the program. Absent where the shell has no kits.
   */
  deployKit?(files: readonly { path: string; bytes: Uint8Array }[]): Promise<KitWritten>;
}

/** What `NativePlayer.deployKit` did. */
export interface KitWritten {
  files: number;
  /** An earlier kit's `app/` was kept: it may hold a port. */
  appKept: boolean;
  /** Reference frames drawn. */
  frames: number;
}

/** Options of `dialogs.pickExportFolder`. */
export interface ExportFolderOptions {
  /** The dialog title. Default: "Export prototype to folder". */
  title?: string;
  /** Accept a folder that holds other files, for list and write access only. */
  anyFolder?: boolean;
}

/** What About HmiCraft shows. */
export interface AboutInfo {
  version: string;
  /** `THIRD_PARTY_NOTICES.md`, then the bundled fonts' licenses. */
  licenses: { file: string; text: string }[];
}

/** Editor windows of the desktop app (07 § 7.2, P1). */
export interface PlatformWindows {
  /** Opens a new editor window at the start page. */
  open(): Promise<void>;
  /**
   * Claims a project folder for this window before it opens it. Resolves false when another
   * window has the project open; that window is brought to the front instead.
   */
  claimProject(root: string): Promise<boolean>;
  /** This window closed its project. */
  releaseProject(): Promise<void>;
}

/** An IPv4 address of this machine the preview server can bind (08 § 8.4). */
export interface NetInterface {
  /** Adapter name, e.g. `Wi-Fi`. */
  name: string;
  address: string;
  /** A private LAN address (10/8, 172.16/12, 192.168/16). */
  private: boolean;
  loopback: boolean;
}

/** A running preview server. */
export interface PreviewServerInfo {
  /** What devices open, token included: `http://192.168.1.23:7420/?t=…`. */
  url: string;
  /** The bound address (`0.0.0.0` for all interfaces). */
  address: string;
  /** The port in use (the next free one if the chosen port was taken). */
  port: number;
  /** The access token of this run (128 bits, rotated by every start). */
  token: string;
  /** `url` as a QR code, an SVG document. */
  qrSvg: string;
}

/** What the preview server reports about devices. */
export type PreviewServerEvent =
  | { kind: 'connect'; id: number; address: string; userAgent: string }
  /** A protocol message from a device (JSON text of a type devices may send). */
  | { kind: 'message'; id: number; text: string }
  | { kind: 'disconnect'; id: number };

/** An asset file the preview server streams at `/assets/<id>`. */
export interface PreviewAsset {
  id: string;
  /** Absolute path inside the opened project. */
  path: string;
  mime: string;
}

/**
 * The on-device preview server (08 § 8.4), run by the desktop shell: LAN-bound, token-protected,
 * read-only. The editor hands it the player page, bundles and asset files, and runs the protocol
 * (08 § 8.3) for each device through `onEvent` and `send`.
 */
export interface PreviewServer {
  /** The machine's IPv4 interfaces, LAN addresses first (the default), loopback last. */
  interfaces(): Promise<NetInterface[]>;
  /**
   * Starts the server on `address` (`0.0.0.0` only when the user picked "All interfaces") and
   * `port`, or the next free port, with a new token. Restarts a running server.
   */
  start(
    options: { address: string; port: number },
    onEvent: (e: PreviewServerEvent) => void,
  ): Promise<PreviewServerInfo>;
  /** Stop sharing: closes every connection and stops the server. */
  stop(): Promise<void>;
  /** Serves a file: `index.html` (at `/`), `player/…`, `bundle.json` or `bundle.json?v=<n>`. */
  putFile(path: string, bytes: Uint8Array, mime: string): Promise<void>;
  /** Replaces the files served at `/assets/<id>`. */
  setAssets(assets: readonly PreviewAsset[]): Promise<void>;
  /** Sends protocol messages (JSON text), in order, to a device. False if it is gone. */
  send(deviceId: number, texts: readonly string[]): Promise<boolean>;
  /** Closes one device's connection. */
  disconnect(deviceId: number): Promise<boolean>;
}
