import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener';

import { kitBody } from './kit-body';
import { joinPath, normalizePath } from './paths';
import type {
  AboutInfo,
  AgentServer,
  AgentServerInfo,
  ClaudeApi,
  ClaudeApiEvent,
  ExportFolderOptions,
  FileEntry,
  FileFilter,
  FsEvent,
  KitWritten,
  NativePlayer,
  NetInterface,
  PlatformServices,
  PreviewServer,
  PreviewServerEvent,
  PreviewServerInfo,
  RecentProject,
  Unsubscribe,
  WindowFrame,
} from './types';

/**
 * Production `PlatformServices` backed by the Rust commands in `src-tauri/src/fs.rs`.
 *
 * The Rust side only allows paths inside folders the user picked through
 * `pickFolder()` (or files picked through `pickFiles()`), plus the app-data folder (09 § 9.7).
 */
export function createTauriPlatform(): PlatformServices {
  const logError = (what: string) => (e: unknown) => console.error(`${what} failed`, e);
  // Texts in headers are ASCII: percent-encoded, as `fs_write_binary_atomic` reads its path.
  const header = (value: string | undefined): string => encodeURIComponent(value ?? '');
  const native: NativePlayer = {
    available: async () => {
      const [play, deploy, kit] = await invoke<[boolean, boolean, boolean]>('native_available');
      return { play, deploy, kit };
    },
    play: (pkg, o) =>
      invoke<void>('native_play', pkg, {
        headers: {
          'x-hmicraft-screen': header(o.screen),
          'x-hmicraft-device': header(o.device),
          'x-hmicraft-locale': header(o.locale),
          'x-hmicraft-theme': header(o.theme),
        },
      }),
    stop: () => invoke<void>('native_stop'),
    pickDeployFolder: async (options) => {
      const p = await invoke<string | null>('native_pick_deploy_folder', {
        kit: options?.kit ?? false,
        title: options?.title ?? null,
      });
      return p === null ? null : normalizePath(p);
    },
    deployKit: (files) => invoke<KitWritten>('native_deploy_kit', kitBody(files)),
    deploy: async (pkg, name, config) =>
      (
        await invoke<string[]>('native_deploy', pkg, {
          headers: { 'x-hmicraft-name': header(name), 'x-hmicraft-config': header(config) },
        })
      ).map(normalizePath),
  };

  return {
    kind: 'tauri',
    native,
    fs: {
      readText: (path) => invoke<string>('fs_read_text', { path }),
      readBinary: async (path) =>
        new Uint8Array(await invoke<ArrayBuffer>('fs_read_binary', { path })),
      writeTextAtomic: (path, text) => invoke<void>('fs_write_text_atomic', { path, text }),
      // Raw request body, like `preview_put_file`: no JSON array of numbers for a model or font.
      // Header values are ASCII, so the path is percent-encoded (fs.rs `percent_decode`).
      writeBinaryAtomic: (path, bytes) =>
        invoke<void>('fs_write_binary_atomic', bytes, {
          headers: { 'x-hmicraft-path': encodeURIComponent(path) },
        }),
      copyFile: (from, to) => invoke<void>('fs_copy_file', { from, to }),
      list: async (dir, opts) => {
        const entries = await invoke<FileEntry[]>('fs_list', { dir, recursive: opts.recursive });
        return entries.map((e) => ({ ...e, path: normalizePath(e.path) }));
      },
      rename: (from, to) => invoke<void>('fs_rename', { from, to }),
      trash: (path) => invoke<void>('fs_trash', { path }),
      watch: (dir, fn): Unsubscribe => {
        const channel = new Channel<FsEvent>();
        channel.onmessage = (e) => fn({ kind: e.kind, paths: e.paths.map(normalizePath) });
        let stopped = false;
        const id = invoke<number>('fs_watch', { dir, onEvent: channel }).catch((e: unknown) => {
          logError('fs_watch')(e);
          return null;
        });
        return () => {
          if (stopped) return;
          stopped = true;
          void id
            .then((n) => (n === null ? undefined : invoke('fs_unwatch', { id: n })))
            .catch(logError('fs_unwatch'));
        };
      },
    },
    dialogs: {
      pickFolder: async () => {
        const picked = await invoke<string | null>('pick_project_folder');
        return picked === null ? null : normalizePath(picked);
      },
      pickFiles: async (filters: FileFilter[]) =>
        (await invoke<string[]>('pick_files', { filters })).map(normalizePath),
      reopenFolder: async (path) => {
        const p = await invoke<string | null>('reopen_project_folder', { path });
        return p === null ? null : normalizePath(p);
      },
      pickExportFolder: async (options?: ExportFolderOptions) => {
        const p = await invoke<string | null>('pick_export_folder', {
          title: options?.title ?? null,
          anyFolder: options?.anyFolder ?? false,
        });
        return p === null ? null : normalizePath(p);
      },
      sampleFolder: async () => normalizePath(await invoke<string>('sample_project_folder')),
    },
    // src-tauri/src/recents.rs
    recents: {
      list: async () => {
        const entries = await invoke<ShellRecentProject[]>('recent_projects');
        return entries.map(({ thumbnail, ...e }): RecentProject => ({
          ...e,
          path: normalizePath(e.path),
          // The version makes the page load a changed picture again.
          thumbnailUrl: thumbnail && `${convertFileSrc(thumbnail.path)}?v=${thumbnail.mtimeMs}`,
        }));
      },
      opened: (path) => invoke<void>('recent_opened', { path }),
      forget: (path) => invoke<void>('recent_forget', { path: nativePath(path) }),
      pin: (path, pinned) => invoke<void>('recent_pin', { path: nativePath(path), pinned }),
    },
    newProjects: {
      folder: async () => normalizePath(await invoke<string>('new_projects_folder')),
      pickFolder: async () => {
        const p = await invoke<string | null>('pick_new_projects_folder');
        return p === null ? null : normalizePath(p);
      },
      create: async (name) =>
        normalizePath(await invoke<string>('create_project_folder', { name })),
    },
    frame: createTauriFrame(),
    // The license files installed with the app (09 § 9.8, src-tauri/src/about.rs).
    about: () => invoke<AboutInfo>('app_about'),
    assetUrl: (projectRoot, relPath) => convertFileSrc(joinPath(projectRoot, relPath)),
    shell: {
      reveal: (path) => {
        revealItemInDir(path).catch(logError('reveal'));
      },
      openExternal: (url) => {
        openUrl(url).catch(logError('openExternal'));
      },
    },
    previewServer: createTauriPreviewServer(),
    agentServer: createTauriAgentServer(),
    claudeApi: createTauriClaudeApi(),
    // P1 several windows (07 § 7.2): src-tauri/src/windows.rs.
    windows: {
      open: () => invoke<void>('window_open'),
      claimProject: (root) => invoke<boolean>('project_claim', { path: root }),
      releaseProject: () => invoke<void>('project_release'),
    },
    // The built app serves play.html from its own scheme with a Play CSP (09 § 9.7,
    // src-tauri/src/play.rs); the dev server serves its own (vite.config.ts `playCsp`).
    ...(import.meta.env.DEV
      ? {}
      : {
          playPage: async (feeds: readonly string[]) => {
            await invoke<void>('play_set_feeds', { urls: [...feeds] });
            return convertFileSrc('play.html', 'hmicraft-play');
          },
        }),
  };
}

/** What `recent_projects` returns. */
type ShellRecentProject = Omit<RecentProject, 'thumbnailUrl'> & {
  thumbnail: { path: string; mtimeMs: number } | null;
};

const isWindows = /Windows/i.test(navigator.userAgent);

/** A path as the shell spells it in its list. */
const nativePath = (path: string): string => (isWindows ? path.replaceAll('/', '\\') : path);

/** The window the page runs in; its title bar is drawn by the page (07 § 7.1). */
function createTauriFrame(): WindowFrame {
  const win = getCurrentWindow();
  const run = (what: string, p: Promise<unknown>) =>
    void p.catch((e: unknown) => console.error(`${what} failed`, e));
  /** Listeners register asynchronously; an early unsubscribe still takes effect. */
  const listen = (p: Promise<() => void>): Unsubscribe => {
    run('window listener', p);
    return () => void p.then((off) => off()).catch(() => {});
  };
  return {
    buttons: !/Mac/i.test(navigator.platform),
    minimize: () => run('minimize', win.minimize()),
    toggleMaximize: () => run('maximize', win.toggleMaximize()),
    close: () => run('close', win.close()),
    onMaximized: (fn) => {
      const read = () => run('isMaximized', win.isMaximized().then(fn));
      read();
      return listen(win.onResized(read));
    },
    onCloseRequest: (fn) =>
      listen(
        win.onCloseRequested(async (e) => {
          if (!(await fn())) e.preventDefault();
        }),
      ),
    setTitle: (title) => run('setTitle', win.setTitle(title)),
  };
}

/** The Claude link's server in `src-tauri/src/agent.rs` (11 § 11.2). */
function createTauriAgentServer(): AgentServer {
  return {
    start: ({ port, renewToken }, onMessage) => {
      const channel = new Channel<{ id: number; text: string }>();
      channel.onmessage = onMessage;
      return invoke<AgentServerInfo>('agent_start', { port, renewToken, onMessage: channel });
    },
    stop: () => invoke<void>('agent_stop'),
    reply: (id, text) => invoke<boolean>('agent_reply', { id, text }),
  };
}

/** The Claude API behind `src-tauri/src/chat.rs` (11 § 11.7.1). */
function createTauriClaudeApi(): ClaudeApi {
  let lastId = 0;
  return {
    key: () => invoke<string | null>('chat_key'),
    setKey: (key) => invoke<string>('chat_set_key', { key }),
    clearKey: () => invoke<void>('chat_clear_key'),
    send: (request, onEvent) => {
      const id = ++lastId;
      const channel = new Channel<ClaudeApiEvent>();
      channel.onmessage = onEvent;
      invoke<void>('chat_send', { request: { id, ...request }, onEvent: channel }).catch(
        (e: unknown) => onEvent({ type: 'error', message: String(e) }),
      );
      return () => {
        invoke<void>('chat_cancel', { id }).catch((e: unknown) =>
          console.error('chat_cancel failed', e),
        );
      };
    },
  };
}

/** The preview server in `src-tauri/src/preview.rs` (08 § 8.4). */
function createTauriPreviewServer(): PreviewServer {
  return {
    interfaces: () => invoke<NetInterface[]>('preview_interfaces'),
    start: (options, onEvent) => {
      const channel = new Channel<PreviewServerEvent>();
      channel.onmessage = onEvent;
      return invoke<PreviewServerInfo>('preview_start', {
        address: options.address,
        port: options.port,
        onEvent: channel,
      });
    },
    stop: () => invoke<void>('preview_stop'),
    // Raw request body: no JSON encoding of the bytes (the player script is several MB).
    putFile: (path, bytes, mime) =>
      invoke<void>('preview_put_file', bytes, {
        headers: { 'x-hmicraft-path': path, 'x-hmicraft-mime': mime },
      }),
    setAssets: (assets) => invoke<void>('preview_set_assets', { assets }),
    send: (id, texts) => invoke<boolean>('preview_send', { id, texts }),
    disconnect: (id) => invoke<boolean>('preview_disconnect', { id }),
  };
}
