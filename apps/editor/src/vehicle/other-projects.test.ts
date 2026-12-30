/** 07 § 7.15 screens of other projects on the displays of the vehicle. */
import type { ProjectStore } from '@hmicraft/model';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MemoryPlatform } from '../platform/memory';
import * as M from '../shell/model-commands';
import { inVehicle, runOf, screensOf, toSaved, vehiclePlan } from './displays';
import {
  activeDeviceOf,
  folderAt,
  folderFrom,
  OtherProjectReader,
  otherProject,
} from './other-projects';
import { createVehicleHost } from './vehicle-host';
import { useVehicle } from './vehicle-store';

const device = (id: string, name: string, width: number, height: number) => ({
  id: `dev_${id}`,
  name,
  width,
  height,
  class: 'embedded' as const,
});
const CLUSTER = device('cluster', 'Instrument cluster', 1920, 720);
const CENTER = device('center', 'Center display', 1920, 1080);

const screenOf = (id: string, name: string, size: number[], text = 'Hi') =>
  JSON.stringify({
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: `scr_${id}`,
    name,
    designSize: size,
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      props: {},
      children: [{ id: 'n_text', type: 'text', name: 'text', props: { text } }],
    },
  });
const projectOf = (name: string, start: string, dev: object, settings?: object) =>
  JSON.stringify({
    format: 'hmicraft.project',
    formatVersion: 1,
    id: `prj_${start}`,
    name,
    startScreen: `scr_${start}`,
    locales: ['en-US'],
    defaultLocale: 'en-US',
    themes: ['day', 'night'],
    defaultTheme: 'night',
    deviceProfiles: [dev],
    activeDeviceProfile: (dev as { id: string }).id,
    ...(settings ? { settings } : {}),
  });
const DATA = JSON.stringify({
  format: 'hmicraft.data',
  formatVersion: 1,
  id: 'ds_car',
  name: 'car',
  fields: { speed: { kind: 'signal', wave: 'sine', min: 0, max: 100 } },
  feed: { url: 'ws://10.0.0.7:9100', enabled: true },
});

const FILES = {
  '/work/ivi/project.hmc.json': projectOf('My center', 'home', CENTER),
  '/work/ivi/screens/home.screen.json': screenOf('home', 'Home', [1920, 1080]),
  '/work/ivi/data/car.data.json': DATA,
  '/work/ivi/assets/logo.png': new Uint8Array([1, 2, 3]),
  '/work/ivi/assets/logo.png.meta.json': JSON.stringify({
    format: 'hmicraft.asset',
    formatVersion: 1,
    id: 'ast_logo',
    kind: 'image',
  }),
  '/work/notes/readme.txt': 'no project',
};
const VIEW = {
  vehicle: 'sedan',
  cluster: { screen: 'scr_main', width: 292.03, height: 109.51 },
  center: { screen: 'scr_home', project: '../ivi', width: 294.5, height: 165.7 },
};

const ownStore = (view: object = VIEW): ProjectStore =>
  M.modelApi.loadProject([
    {
      path: 'project.hmc.json',
      text: projectOf('Cluster', 'main', CLUSTER, { vehicleView: view }),
    },
    { path: 'screens/main.screen.json', text: screenOf('main', 'Main', [1920, 720]) },
  ]).store;

let readers: { dispose(): void }[] = [];
afterEach(() => {
  for (const r of readers) r.dispose();
  readers = [];
  useVehicle.getState().set({ on: false });
});
function setup(view?: object) {
  useVehicle.getState().set({ on: true });
  const picks: { pickFolderResult?: string } = {};
  const platform = new MemoryPlatform(Object.assign(picks, { files: FILES }));
  const store = ownStore(view);
  const toast = vi.fn<(message: string, kind?: 'error') => void>();
  const host = createVehicleHost({
    store: () => store,
    device: () => CLUSTER,
    platform,
    root: '/work/ic',
    projectName: () => 'Cluster',
    readAsset: () => Promise.reject(new Error('none')),
    toast,
  });
  readers.push(host);
  return { platform, store, host, toast, picks };
}
const ready = (folder = '../ivi') =>
  vi.waitFor(() => expect(otherProject(folder)?.state).toBe('ready'));

describe('07.15 the folder of another project', () => {
  it.each([
    ['D:/work/ic', 'D:/work/ivi', '../ivi'],
    ['D:/work/ic', 'd:/other/deep/ivi', '../../other/deep/ivi'],
    ['D:/work/ic', 'E:/ivi', 'E:/ivi'],
    ['/home/me/ic', '/home/me/ivi', '../ivi'],
    ['D:/work', 'D:/work/ivi', 'ivi'],
  ])('from %s, %s is %s', (root, folder, written) => {
    expect(folderFrom(root, folder).toLowerCase()).toBe(written.toLowerCase());
    expect(folderAt(root, written).toLowerCase()).toBe(folder.toLowerCase());
  });
});

describe('07.15 a display that shows another project', () => {
  it('waits until it is read, then runs its screen on its device', async () => {
    const { store, host } = setup();
    expect(host.plan().center).toMatchObject({ screen: 'scr_home', waits: 'loading' });
    expect(host.run(null)?.roles).toEqual(['cluster']);
    host.prepare(host.plan());
    await ready();
    const plan = host.plan();
    expect(plan.center).toMatchObject({ project: '../ivi', device: CENTER, width: 294.5 });
    expect(plan.center?.waits).toBeUndefined();
    expect(runOf(plan)).toEqual({
      roles: ['cluster', 'center'],
      displays: [
        { deviceProfile: CLUSTER, startScreen: 'scr_main' },
        { deviceProfile: CENTER, startScreen: 'scr_home', project: '../ivi', version: 1 },
      ],
    });
    // It comes back as it was saved, and stays when the vehicle changes.
    expect(toSaved(plan)).toEqual(VIEW);
    expect(toSaved(inVehicle(inVehicle(plan, 'scooter'), 'sedan'))).toEqual(VIEW);
    expect(toSaved(vehiclePlan(store, CLUSTER))).toEqual(VIEW);
  });

  it('its bundle comes with its assets and without its feeds', async () => {
    const { host } = setup();
    host.readProject('../ivi');
    await ready();
    const other = await host.otherProject('../ivi');
    expect(new Uint8Array(other!.assets['ast_logo']!.bytes)).toEqual(new Uint8Array([1, 2, 3]));
    const docs = other!.bundle.documents as unknown as Record<string, unknown>[];
    const data = docs.find((d) => d['format'] === 'hmicraft.data');
    expect(data).toHaveProperty('fields');
    expect(data).not.toHaveProperty('feed');
    expect(await host.otherProject('../none')).toBeNull();
  });

  it('is read again when it was saved', async () => {
    const { platform, host } = setup();
    host.readProject('../ivi');
    await ready();
    await platform.fs.writeTextAtomic(
      '/work/ivi/screens/home.screen.json',
      screenOf('home', 'Start page', [1920, 1080]),
    );
    await vi.waitFor(() => expect(otherProject('../ivi')?.version).toBe(2), 3000);
    expect(otherProject('../ivi')?.screens.map((s) => s.name)).toEqual(['Start page']);
  });

  it('runs also when no display shows this project', async () => {
    const both = { ...VIEW, cluster: { ...VIEW.center, width: 200, height: 112.5 } };
    const { host } = setup(both);
    host.readProject('../ivi');
    await ready();
    const run = host.run(null);
    expect(run?.roles).toEqual([null, 'cluster', 'center']);
    expect(run?.displays[0]).toEqual({ deviceProfile: CLUSTER, startScreen: 'scr_main' });
    expect(run?.displays[1]?.project).toBe('../ivi');
  });

  it.each([
    ['../gone', /not there/],
    ['../notes', /holds no HmiCraft project/],
    ['.', /the project itself/],
  ])('%s cannot be shown, and the project keeps it', async (project, problem) => {
    const view = { ...VIEW, center: { ...VIEW.center, project } };
    const { host } = setup(view);
    host.prepare(host.plan());
    await vi.waitFor(() => expect(otherProject(project)?.state).toBe('missing'));
    expect(otherProject(project)?.problem).toMatch(problem);
    expect(host.plan().center?.waits).toBe('missing');
    expect(toSaved(host.plan())).toEqual(view);
    expect(host.run(null)?.roles).toEqual(['cluster']);
  });

  it('a folder without a project is no choice, and does not stay on the start page', async () => {
    const { platform, host, toast, picks } = setup();
    picks.pickFolderResult = '/work/notes';
    await platform.recents.opened('/work/notes');
    const forget = vi.spyOn(platform.recents, 'forget');
    expect(await host.pickProject()).toBeNull();
    expect(toast.mock.calls[0]?.[0]).toMatch(/no HmiCraft project/);
    // It was on the list before.
    expect(forget).not.toHaveBeenCalled();
    picks.pickFolderResult = '/work/ivi';
    expect(await host.pickProject()).toBe('../ivi');
    await platform.recents.opened('/work/ivi');
    expect(await host.otherProjects()).toEqual([{ folder: '../ivi', name: 'My center' }]);
  });

  it('reads nothing any more after the project was closed', async () => {
    const platform = new MemoryPlatform({ files: FILES });
    const reader = new OtherProjectReader(platform, '/work/ic', (s) =>
      screensOf(s, activeDeviceOf(s)),
    );
    reader.open('../ivi');
    reader.dispose();
    await new Promise((done) => setTimeout(done, 20));
    expect(otherProject('../ivi')).toBeUndefined();
  });
});
