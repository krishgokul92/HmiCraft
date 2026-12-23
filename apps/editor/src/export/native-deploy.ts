/**
 * HmiCraft Player from the editor (Docs/plans/native-engine.md, stage 6): **Play › Play in a
 * Windows program** and **File › Deploy** (07 § 7.24). Both pack the project for the native engine here in
 * the editor (`@hmicraft/deploy`, as the deploy tool does) and hand the package to the desktop
 * shell, which starts the program or writes the folder. For QNX, Android and other platforms,
 * Deploy makes an integration kit (Docs/plans/deployment-and-can.md § 3): the package, the data
 * contract and the brief come from here; the shell adds the engine in source and the template
 * app, and draws the reference frames.
 */
import {
  dataContract,
  kitFiles,
  kitFolderName,
  kitFrames,
  loadPrepare,
  oneLine,
  packProject,
  type DeployHost,
  type KitTarget,
  type PackOptions,
  type PackProblem,
} from '@hmicraft/deploy';
import { browserPictures } from '@hmicraft/deploy/browser';
import { CAN_CODES, NO_VALUE_CODE, type ProjectStore } from '@hmicraft/model';
import { createUnbrotli } from '@hmicraft/renderer-native';
import { NATIVE_ENGINE_FILES } from '@hmicraft/renderer-native/files';
import { create } from 'zustand';

import { version as editorVersion } from '../../package.json';
import { joinPath } from '../platform/paths';
import type { PlatformServices } from '../platform/types';
import { allowedFeeds, describeFeed, waitingFeeds } from '../play/feed-consent';
import { defaultExportOptions, deviceProfile } from './web-export';

export interface NativeDeployDeps {
  platform: PlatformServices;
  store(): ProjectStore;
  /** Absolute project folder. */
  root: string;
  /** The project's files as the packer reads them; default: from the project folder. */
  read?(path: string): Promise<Uint8Array | null>;
  /** The font for characters the project's fonts lack; default: the editor's built-in Inter. */
  defaultFont?(): Promise<Uint8Array>;
  /** Unpacks WOFF2 tables; default: the engine's module. */
  unbrotli?(data: Uint8Array): Promise<Uint8Array | null>;
}

export interface DeployOptions {
  /** Null: the project's start screen. */
  startScreen: string | null;
  deviceProfile: string;
  theme: string;
  locale: string;
  /** The program starts on the whole screen. */
  fullscreen: boolean;
  /**
   * The program connects the project's data feeds (08 § 8.5); off by default, as in web export:
   * then their addresses are not in the package either.
   */
  feeds: boolean;
  /** `windows`: HmiCraft Player in a folder; the others: an integration kit. */
  target: DeployTarget;
  /** For the `other` target: what the user calls the system. */
  platformName: string;
  /** `auto` lets pictures be compressed for the graphics chip (ETC2); `exact` keeps every pixel. */
  pictures: 'exact' | 'auto';
}

export type DeployTarget = 'windows' | KitTarget;

/** What a kit's deploy made, for the dialog. */
export interface KitSummary {
  target: KitTarget;
  /** Files written into the kit's folder. */
  files: number;
  frames: number;
  values: number;
  writes: number;
  fromCan: number;
  /** An earlier kit's app/ was kept: it may hold a port. */
  appKept: boolean;
  packageBytes: number;
}

export type DeployStatus =
  | { state: 'idle' }
  | { state: 'packing' }
  | { state: 'writing' }
  | { state: 'done'; folder: string; files: string[]; warnings: string[]; kit?: KitSummary }
  | { state: 'error'; message: string };

interface DeployUiState {
  open: boolean;
  /** The target the dialog opens with. */
  target: DeployTarget;
  status: DeployStatus;
  setOpen(open: boolean, target?: DeployTarget): void;
  setStatus(status: DeployStatus): void;
}

/** Whether the deploy dialog is open, for which target, and how the last deploy went. */
export const useDeployUi = create<DeployUiState>((set) => ({
  open: false,
  target: 'qnx',
  status: { state: 'idle' },
  setOpen: (open, target) =>
    set(
      open
        ? { open, status: { state: 'idle' }, ...(target !== undefined ? { target } : {}) }
        : { open },
    ),
  setStatus: (status) => set({ status }),
}));

/** A packed project, or why it could not be packed. */
export type Packed =
  { ok: true; bytes: Uint8Array; warnings: string[] } | { ok: false; message: string };

function describe(p: Pick<PackProblem, 'file' | 'message'>): string {
  return p.file === undefined ? p.message : `${p.file}: ${p.message}`;
}

/** Problems of a design that show only where nothing simulates: in a car, before a value comes. */
const IN_A_CAR: ReadonlySet<string> = new Set([
  NO_VALUE_CODE,
  CAN_CODES.noTimeout,
  CAN_CODES.shortTimeout,
]);

function carProblems(store: ProjectStore): string[] {
  return store
    .validate()
    .filter((p) => IN_A_CAR.has(p.code))
    .map(describe);
}

let unbrotliModule: Promise<(data: Uint8Array) => Uint8Array | null> | null = null;

async function engineUnbrotli(data: Uint8Array): Promise<Uint8Array | null> {
  unbrotliModule ??= createUnbrotli(NATIVE_ENGINE_FILES.wasm);
  unbrotliModule.catch(() => {
    unbrotliModule = null;
  });
  return (await unbrotliModule)(data);
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** The lines of `player.cfg`, which the program reads at its start. */
export function playerConfig(
  options: Pick<
    DeployOptions,
    'startScreen' | 'deviceProfile' | 'locale' | 'theme' | 'fullscreen' | 'feeds'
  >,
): string {
  const lines = ['# Settings of HmiCraft Player, written by HmiCraft. One per line: name = value.'];
  // Names of the project, which may come from someone else: they stay on their line.
  const set = (name: string, value: string): void => {
    if (value !== '') lines.push(`${name} = ${oneLine(value)}`);
  };
  set('screen', options.startScreen ?? '');
  set('device', options.deviceProfile);
  set('locale', options.locale);
  set('theme', options.theme);
  lines.push(`fullscreen = ${options.fullscreen ? 'yes' : 'no'}`);
  lines.push(`feeds = ${options.feeds ? 'on' : 'off'}`);
  return `${lines.join('\n')}\n`;
}

export class NativeDeployer {
  constructor(private readonly deps: NativeDeployDeps) {}

  private project(): Readonly<Record<string, unknown>> {
    return this.deps.store().listDocs('project')[0]?.data ?? {};
  }

  /** Whether the shell has the program (`play` also needs Windows), and the kits' source. */
  async available(): Promise<{ play: boolean; deploy: boolean; kit: boolean }> {
    const native = this.deps.platform.native;
    const none = { play: false, deploy: false, kit: false };
    if (native === undefined) return none;
    try {
      return await native.available();
    } catch {
      return none;
    }
  }

  defaults(): DeployOptions {
    const d = defaultExportOptions(this.deps.store());
    return {
      startScreen: null,
      deviceProfile: d.deviceProfile,
      theme: d.theme,
      locale: d.locale,
      fullscreen: false,
      feeds: false,
      target: 'windows',
      platformName: '',
      pictures: 'exact',
    };
  }

  /** The program's name in a deploy: the project's name. */
  programName(): string {
    const name = this.project()['name'];
    return typeof name === 'string' && name.trim() !== '' ? name.trim() : 'HmiCraftPlayer';
  }

  /** Packs the project as it is now, with every picture exact (12 § 12.9) unless `options` say. */
  async pack(options: PackOptions = {}): Promise<Packed> {
    const deps = this.deps;
    const { platform, root } = deps;
    const host: DeployHost = {
      ...browserPictures,
      prepare: await loadPrepare(),
      read:
        deps.read ??
        (async (path) => {
          try {
            return await platform.fs.readBinary(joinPath(root, path));
          } catch {
            return null;
          }
        }),
      async decompress(format, data) {
        if (format === 'brotli') {
          const out = await (deps.unbrotli ?? engineUnbrotli)(data);
          if (out === null) throw new Error('the compressed tables are damaged');
          return out;
        }
        const stream = new Blob([data.slice()])
          .stream()
          .pipeThrough(new DecompressionStream('deflate'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
      },
      defaultFont: deps.defaultFont ?? (() => fetchBytes(NATIVE_ENGINE_FILES.font)),
    };
    const result = await packProject(deps.store(), host, { pictures: 'exact', ...options });
    if (!result.ok) {
      const errors = result.problems.filter((p) => p.severity === 'error').map(describe);
      return { ok: false, message: errors.join('\n') || 'The project cannot be packed' };
    }
    return {
      ok: true,
      bytes: result.bytes,
      warnings: result.report.problems.map(describe),
    };
  }

  /**
   * Packs the project and plays it in the program, from `screen` or the start screen. `waiting`:
   * the data feeds that the user has not allowed yet; the program does not hear of them.
   */
  async play(screen: string | null): Promise<{ warnings: string[]; waiting: string[] }> {
    const native = this.deps.platform.native;
    if (native === undefined) throw new Error('Play native needs the HmiCraft desktop app.');
    const store = this.deps.store();
    const waiting = waitingFeeds(store, this.deps.root);
    const allowed = new Set(allowedFeeds(store, this.deps.root).map((f) => f.docId));
    const packed = await this.pack({ feeds: (id) => allowed.has(id) });
    if (!packed.ok) throw new Error(packed.message);
    const d = this.defaults();
    await native.play(packed.bytes, {
      ...(screen !== null ? { screen } : {}),
      device: d.deviceProfile,
      locale: d.locale,
      theme: d.theme,
    });
    return {
      warnings: packed.warnings,
      waiting: waiting.map((f) => `data.${f.source} (${describeFeed(f.url).address})`),
    };
  }

  /**
   * Asks for a folder, packs the project and writes the program into it. Resolves with the files,
   * or null if the folder dialog was cancelled. The dialog's status follows along.
   */
  async deploy(options: DeployOptions): Promise<string[] | null> {
    if (options.target !== 'windows') return this.deployKit(options, options.target);
    const ui = useDeployUi.getState();
    const native = this.deps.platform.native;
    if (native === undefined) {
      ui.setStatus({ state: 'error', message: 'Deploying needs the HmiCraft desktop app.' });
      return null;
    }
    let folder: string | null;
    try {
      folder = await native.pickDeployFolder();
    } catch (e) {
      ui.setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) });
      return null;
    }
    if (folder === null) return null;
    try {
      ui.setStatus({ state: 'packing' });
      const packed = await this.pack({ pictures: options.pictures, feeds: options.feeds });
      if (!packed.ok) throw new Error(packed.message);
      useDeployUi.getState().setStatus({ state: 'writing' });
      const files = await native.deploy(packed.bytes, this.programName(), playerConfig(options));
      useDeployUi.getState().setStatus({ state: 'done', folder, files, warnings: packed.warnings });
      return files;
    } catch (e) {
      useDeployUi
        .getState()
        .setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }

  /**
   * Asks for a folder and writes an integration kit for `target` into it (Docs/plans/
   * deployment-and-can.md § 3). Resolves with the project's files written there, or null if the
   * dialog was cancelled or the deploy failed (the dialog's status says which).
   */
  private async deployKit(options: DeployOptions, target: KitTarget): Promise<string[] | null> {
    const ui = useDeployUi.getState();
    const native = this.deps.platform.native;
    if (native?.deployKit === undefined) {
      ui.setStatus({ state: 'error', message: 'Deploying a kit needs the HmiCraft desktop app.' });
      return null;
    }
    const name = this.programName();
    const suggested = kitFolderName(name, target, options.platformName);
    let folder: string | null;
    try {
      folder = await native.pickDeployFolder({
        kit: true,
        title: `Deploy the kit to an empty folder (for example ${suggested})`,
      });
    } catch (e) {
      ui.setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) });
      return null;
    }
    if (folder === null) return null;
    try {
      ui.setStatus({ state: 'packing' });
      const packed = await this.pack({ pictures: options.pictures, feeds: options.feeds });
      if (!packed.ok) throw new Error(packed.message);
      const store = this.deps.store();
      const contract = dataContract(name, store.listDocs());
      const device = deviceProfile(store, options.deviceProfile);
      const size = { width: device.width, height: device.height };
      const files = await kitFiles({
        target,
        platformName: options.platformName,
        projectName: name,
        package: packed.bytes,
        contract,
        frames: kitFrames(store.listDocs(), size),
        device: options.deviceProfile,
        theme: options.theme,
        locale: options.locale,
        startScreen: options.startScreen,
        size,
        feeds: options.feeds,
        version: editorVersion,
      });
      useDeployUi.getState().setStatus({ state: 'writing' });
      const written = await native.deployKit(files);
      useDeployUi.getState().setStatus({
        state: 'done',
        folder,
        files: files.map((f) => joinPath(folder, f.path)),
        warnings: [...carProblems(store), ...packed.warnings],
        kit: {
          target,
          files: written.files,
          frames: written.frames,
          values: contract.values.length,
          writes: contract.values.filter((v) => v.writtenByHmi).length,
          fromCan: contract.values.filter((v) => v.can !== undefined).length,
          appKept: written.appKept,
          packageBytes: packed.bytes.length,
        },
      });
      return files.map((f) => joinPath(folder, f.path));
    } catch (e) {
      useDeployUi
        .getState()
        .setStatus({ state: 'error', message: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }

  reveal(path: string): void {
    this.deps.platform.shell.reveal(path);
  }
}
