// @vitest-environment node
/** HmiCraft Player from the editor (Docs/plans/native-engine.md, stage 6): packing, Play, Deploy. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';

import { describe, expect, it, beforeEach } from 'vitest';

import { MemoryPlatform } from '../platform/memory';
import type { KitWritten, NativePlayOptions, NativePlayer } from '../platform/types';
import { useFeedConsent } from '../play/feed-consent';
import * as M from '../shell/model-commands';
import { NativeDeployer, playerConfig, useDeployUi, type DeployOptions } from './native-deploy';

const REPO = resolve(import.meta.dirname, '../../../..');
const FIXTURE = join(REPO, 'conformance/golden/text-style');
const INTER = join(REPO, 'packages/std-library/assets/fonts/InterVariable.woff2');

/** The documents of a fixture folder. */
function documents(folder: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.json') && name !== 'fixture.json')
        out.push({
          path: relative(folder, path).split(sep).join('/'),
          text: readFileSync(path, 'utf8'),
        });
    }
  };
  walk(folder);
  return out;
}

class FakeNative implements NativePlayer {
  plays: { bytes: Uint8Array; options: NativePlayOptions }[] = [];
  deploys: { bytes: Uint8Array; name: string; config: string }[] = [];
  folder: string | null = 'C:/deploy';
  available = () => Promise.resolve({ play: true, deploy: true, kit: true });
  play(bytes: Uint8Array, options: NativePlayOptions): Promise<void> {
    this.plays.push({ bytes, options });
    return Promise.resolve();
  }
  stop = () => Promise.resolve();
  pickDeployFolder = (_options?: { kit?: boolean; title?: string }): Promise<string | null> =>
    Promise.resolve(this.folder);
  deploy(bytes: Uint8Array, name: string, config: string): Promise<string[]> {
    this.deploys.push({ bytes, name, config });
    return Promise.resolve([`C:/deploy/${name}.exe`, 'C:/deploy/project.hcpkg']);
  }
  kits: { path: string; bytes: Uint8Array }[][] = [];
  pickedFor: ({ kit?: boolean; title?: string } | undefined)[] = [];
  deployKit(files: readonly { path: string; bytes: Uint8Array }[]): Promise<KitWritten> {
    this.kits.push([...files]);
    return Promise.resolve({ files: files.length + 90, appKept: false, frames: 1 });
  }
}

function deployer(
  native: NativePlayer | undefined,
  more: { path: string; text: string }[] = [],
): NativeDeployer {
  const platform = new MemoryPlatform();
  if (native !== undefined) platform.native = native;
  const { store } = M.modelApi.loadProject([...documents(FIXTURE), ...more]);
  const links: Record<string, string> = JSON.parse(
    readFileSync(join(FIXTURE, 'fixture.json'), 'utf8'),
  ).links;
  return new NativeDeployer({
    platform,
    store: () => store,
    root: 'C:/project',
    read: (path) => {
      const file = links[path] !== undefined ? join(REPO, links[path]) : join(FIXTURE, path);
      try {
        return Promise.resolve(new Uint8Array(readFileSync(file)));
      } catch {
        return Promise.resolve(null);
      }
    },
    defaultFont: () => Promise.resolve(new Uint8Array(readFileSync(INTER))),
    unbrotli: (data) => Promise.resolve(new Uint8Array(brotliDecompressSync(data))),
  });
}

const MAGIC = [0x48, 0x43, 0x50, 0x4b]; // HCPK

beforeEach(() => useDeployUi.setState({ open: false, status: { state: 'idle' } }));

describe('HmiCraft Player from the editor', () => {
  it('packs the project as the deploy tool does', async () => {
    const packed = await deployer(new FakeNative()).pack();
    expect(packed.ok).toBe(true);
    if (!packed.ok) return;
    expect([...packed.bytes.subarray(0, 4)]).toEqual(MAGIC);
    expect(packed.bytes.length).toBeGreaterThan(100_000); // with the fonts
  });

  it('plays the project in the program, from the start screen or another one', async () => {
    const native = new FakeNative();
    const d = deployer(native);
    await d.play(null);
    await d.play('scr_main');
    expect(native.plays).toHaveLength(2);
    expect([...native.plays[0]!.bytes.subarray(0, 4)]).toEqual(MAGIC);
    expect(native.plays[0]!.options).toEqual({
      device: d.defaults().deviceProfile,
      locale: d.defaults().locale,
      theme: d.defaults().theme,
    });
    expect(native.plays[1]!.options.screen).toBe('scr_main');
  });

  it('deploys the program, the package and its settings into the folder picked', async () => {
    const native = new FakeNative();
    const d = deployer(native);
    const options: DeployOptions = { ...d.defaults(), startScreen: 'scr_main', fullscreen: true };
    const files = await d.deploy(options);
    expect(files).toEqual([`C:/deploy/${d.programName()}.exe`, 'C:/deploy/project.hcpkg']);
    expect(native.deploys).toHaveLength(1);
    expect(native.deploys[0]!.config).toBe(playerConfig(options));
    expect(native.deploys[0]!.config).toContain('screen = scr_main\n');
    expect(native.deploys[0]!.config).toContain('fullscreen = yes\n');
    expect(useDeployUi.getState().status).toMatchObject({ state: 'done', folder: 'C:/deploy' });
  });

  it('deploys an integration kit: package, contract, settings, frames and brief', async () => {
    const native = new FakeNative();
    native.pickDeployFolder = (options?: { kit?: boolean; title?: string }) => {
      native.pickedFor.push(options);
      return Promise.resolve('C:/kits/qnx');
    };
    const d = deployer(native);
    const options: DeployOptions = { ...d.defaults(), target: 'qnx', pictures: 'auto' };
    const files = await d.deploy(options);
    expect(native.deploys).toHaveLength(0);
    expect(native.pickedFor[0]).toMatchObject({ kit: true });
    expect(native.kits).toHaveLength(1);
    const paths = native.kits[0]!.map((f) => f.path);
    expect(paths).toContain('README.md');
    expect(paths).toContain('AGENTS.md');
    expect(paths).toContain('data/check/frames.txt');
    expect(paths.some((p) => /^data\/[A-Za-z0-9]+\.hcpkg$/.test(p))).toBe(true);
    expect(paths.some((p) => /^include\/[a-z0-9_]+_data\.h$/.test(p))).toBe(true);
    expect(files).toContain('C:/kits/qnx/README.md');
    const frames = new TextDecoder().decode(
      native.kits[0]!.find((f) => f.path === 'data/check/frames.txt')!.bytes,
    );
    // One frame per screen of the project, at the device's size.
    expect(frames).toMatch(/\nframe [a-z0-9-]+ \S+ \d+ \d+ 1 90\n/);
    expect(useDeployUi.getState().status).toMatchObject({
      state: 'done',
      folder: 'C:/kits/qnx',
      kit: { target: 'qnx', frames: 1, appKept: false },
    });
  });

  it('names what shows only in a car: a design that looks as if it had a value', async () => {
    const native = new FakeNative();
    const danger = { kind: 'signal', wave: 'sine', min: 0, max: 2, periodMs: 1000 };
    const lamp = {
      id: 'n_lamp',
      type: 'rect',
      name: 'brakeLamp',
      props: { opacity: { $bind: 'data.car.danger > 1 ? 1 : 0' } },
    };
    const doc = (format: string, more: object) =>
      JSON.stringify({ format: `hmicraft.${format}`, formatVersion: 1, ...more });
    const d = deployer(native, [
      {
        path: 'data/car.data.json',
        text: doc('data', { id: 'ds_car', name: 'car', fields: { danger } }),
      },
      {
        path: 'screens/warnings.screen.json',
        text: doc('screen', {
          id: 'scr_warnings',
          name: 'Warnings',
          root: { id: 'n_root', type: 'group', name: 'root', children: [lamp] },
        }),
      },
    ]);
    const said = () => useDeployUi.getState().status as { state: string; warnings?: string[] };
    await d.deploy({ ...d.defaults(), target: 'qnx' });
    expect(said().warnings).toContain(
      'screens/warnings.screen.json: While no value comes in, brakeLamp (opacity 1) looks as if it had one',
    );
    // On a PC the simulation gives it values.
    await d.deploy({ ...d.defaults(), target: 'windows' });
    expect(said()).toMatchObject({ state: 'done' });
    expect(said().warnings!.join()).not.toContain('brakeLamp');
  });

  it('says so when the shell cannot write kits', async () => {
    const native = new FakeNative();
    const withoutKits: NativePlayer = {
      available: native.available,
      play: (b, o) => native.play(b, o),
      stop: native.stop,
      pickDeployFolder: native.pickDeployFolder,
      deploy: (b, n, c) => native.deploy(b, n, c),
    };
    const d = deployer(withoutKits);
    expect(await d.deploy({ ...d.defaults(), target: 'android' })).toBeNull();
    expect(useDeployUi.getState().status).toMatchObject({ state: 'error' });
  });

  it('packs the address of a data feed only for a program that may connect it', async () => {
    useFeedConsent.setState({ allowed: [] });
    const url = 'ws://user:secret@10.1.2.3:9100';
    const native = new FakeNative();
    const d = deployer(native, [
      {
        path: 'data/zz.data.json',
        text: JSON.stringify({
          format: 'hmicraft.data',
          formatVersion: 1,
          id: 'ds_zz',
          name: 'zz',
          fields: { x: { kind: 'value', type: 'number', value: 0 } },
          feed: { url, enabled: true },
          can: {
            catalog: 'OEM_v7.dbc',
            messages: [
              {
                name: 'BMS',
                id: 801,
                comment: 'internal: cell limits',
                signals: [{ name: 'CellMax', start: 0, length: 16 }],
              },
            ],
          },
        }),
      },
    ]);
    const holds = (bytes: Uint8Array, text: string): boolean =>
      Buffer.from(bytes).includes(Buffer.from(text));

    // Play in a Windows program: not before the user allowed it, and it says so.
    expect((await d.play(null)).waiting).toEqual(['data.zz (ws://user:•••@10.1.2.3:9100)']);
    useFeedConsent.getState().allow('C:/project', [{ url, sendWrites: false }]);
    expect((await d.play(null)).waiting).toEqual([]);
    expect(native.plays.map((p) => holds(p.bytes, url))).toEqual([false, true]);

    // Deploys: only with their option on.
    for (const feeds of [false, true]) {
      await d.deploy({ ...d.defaults(), feeds });
      await d.deploy({ ...d.defaults(), target: 'qnx', feeds });
    }
    expect(native.deploys.map((p) => holds(p.bytes, url))).toEqual([false, true]);
    expect(native.kits.map((files) => files.some((f) => holds(f.bytes, url)))).toEqual([
      false,
      true,
    ]);
    expect(native.kits.every((files) => files.some((f) => holds(f.bytes, 'CellMax')))).toBe(true);
    // The notes of the DBC file stay at home in every one of them.
    const all = [
      ...native.plays.map((p) => p.bytes),
      ...native.deploys.map((p) => p.bytes),
      ...native.kits.flatMap((files) => files.map((f) => f.bytes)),
    ];
    expect(all.some((b) => holds(b, 'OEM_v7.dbc') || holds(b, 'cell limits'))).toBe(false);
  });

  it('writes nothing when the folder dialog is cancelled', async () => {
    const native = new FakeNative();
    native.folder = null;
    expect(await deployer(native).deploy(deployer(native).defaults())).toBeNull();
    expect(native.deploys).toHaveLength(0);
    expect(useDeployUi.getState().status.state).toBe('idle');
  });

  it('says what is missing without the desktop app', async () => {
    const d = deployer(undefined);
    expect(await d.available()).toEqual({ play: false, deploy: false, kit: false });
    await expect(d.play(null)).rejects.toThrow('desktop app');
    expect(await d.deploy(d.defaults())).toBeNull();
    expect(useDeployUi.getState().status).toMatchObject({ state: 'error' });
  });

  it('writes settings the program reads', () => {
    expect(
      playerConfig({
        startScreen: null,
        deviceProfile: 'dev_cluster',
        theme: 'night',
        locale: 'en-US',
        fullscreen: false,
        feeds: false,
      }),
    ).toBe(
      '# Settings of HmiCraft Player, written by HmiCraft. One per line: name = value.\n' +
        'device = dev_cluster\nlocale = en-US\ntheme = night\nfullscreen = no\nfeeds = off\n',
    );
    const feeds: Parameters<typeof playerConfig>[0] = {
      startScreen: null,
      deviceProfile: '',
      theme: '',
      locale: '',
      fullscreen: true,
      feeds: true,
    };
    expect(playerConfig(feeds)).toContain('\nfeeds = on\n');
    // A name of a project that came from someone else sets nothing more.
    const config = playerConfig({ ...feeds, theme: 'night\nfullscreen = no', feeds: false });
    expect(config).toContain('\ntheme = night fullscreen = no\n');
    expect(config.split('\n').filter((l) => l.startsWith('fullscreen'))).toEqual([
      'fullscreen = yes',
    ]);
  });
});
