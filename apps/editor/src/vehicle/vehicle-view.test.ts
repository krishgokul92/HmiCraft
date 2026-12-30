/** 07 § 7.15 the in-vehicle view: what is remembered, the saved picture, its file. */
import { describe, expect, it, vi } from 'vitest';

import { MemoryPlatform } from '../platform/memory';
import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import * as M from '../shell/model-commands';
import { bendInto } from './picture';
import { createVehicleHost, freeName } from './vehicle-host';
import { readPrefs, useVehicle } from './vehicle-store';

const NO_PREFS = readPrefs(null);

describe('07.15 what the view remembers', () => {
  it('starts flat, with an average driver by day', () => {
    expect(NO_PREFS).toMatchObject({ on: false, seat: 'driver', eyes: 'average', mood: 'day' });
  });

  it('keeps known values and ignores all others', () => {
    const kept = {
      on: true,
      seat: 'roof',
      mood: 'night',
      ambient: '#12ab9F',
      trims: { coupe: 'pink' },
    };
    expect(readPrefs(JSON.stringify(kept))).toEqual({
      ...NO_PREFS,
      on: true,
      mood: 'night',
      ambient: '#12ab9F',
    });
    const trims = { sedan: 'dark', coupe: 'cognac' } as const;
    expect(readPrefs(JSON.stringify({ trims, mood: 'dusk' }))).toEqual({
      ...NO_PREFS,
      mood: 'dusk',
      trims,
    });
    for (const broken of ['', '{', 'null', '7', '"x"']) expect(readPrefs(broken)).toEqual(NO_PREFS);
  });
});

describe('07.15 save picture', () => {
  it('puts a display where it is seen, opaque, and nothing beside it', () => {
    const [w, h] = [40, 30];
    const target = new Uint8ClampedArray(w * h * 4);
    const pixels = new Uint8Array(8 * 4 * 4);
    for (let i = 0; i < pixels.length; i += 4) pixels.set([200, 100, 50, 0], i);
    // 20 × 10 px at (10, 5).
    bendInto(
      target,
      w,
      h,
      { width: 8, height: 4, pixels: pixels.buffer },
      [20, 0, 10, 0, 10, 5, 0, 0, 1],
    );
    const at = (x: number, y: number) => [...target.slice((y * w + x) * 4, (y * w + x) * 4 + 4)];
    expect(at(10, 5)).toEqual([200, 100, 50, 255]);
    expect(at(29, 14)).toEqual([200, 100, 50, 255]);
    expect(at(9, 5)).toEqual([0, 0, 0, 0]);
    expect(at(20, 15)).toEqual([0, 0, 0, 0]);
  });

  it('bends it: left stays left, top stays top', () => {
    const [w, h] = [60, 40];
    const target = new Uint8ClampedArray(w * h * 4);
    const pixels = new Uint8Array(16 * 16 * 4);
    for (let y = 0; y < 16; y++)
      for (let x = 0; x < 16; x++) pixels.set([x * 16, y * 16, 0, 255], (y * 16 + x) * 4);
    bendInto(
      target,
      w,
      h,
      { width: 16, height: 16, pixels: pixels.buffer },
      [60, 0, 0, 0, 40, 0, 0.2, 0, 1],
    );
    const red = (x: number, y: number) => target[(y * w + x) * 4]!;
    const green = (x: number, y: number) => target[(y * w + x) * 4 + 1]!;
    expect(red(5, 20)).toBeLessThan(red(25, 20));
    expect(green(20, 5)).toBeLessThan(green(20, 25));
    // Half of the way across is not half of the picture: the right edge is farther away.
    expect(red(24, 20) / 256).toBeCloseTo(24.5 / 60 / (1 - (24.5 / 60) * 0.2), 1);
  });

  it('never writes over a picture that is there', () => {
    expect(freeName('car', 'png', new Set())).toBe('car.png');
    expect(freeName('Car', 'png', new Set(['car.png', 'car-2.png']))).toBe('Car-3.png');
  });

  const host = (platform = new MemoryPlatform({ exportFolderResult: '/pictures' })) => {
    const files = Object.entries(DRIVE_DEMO_FILES).map(([path, text]) => ({
      path: path.slice(DRIVE_DEMO_ROOT.length + 1),
      text,
    }));
    const { store } = M.modelApi.loadProject(files);
    const toast = vi.fn();
    const device = {
      id: 'dev_x',
      name: 'X',
      width: 1920,
      height: 1080,
      class: 'embedded',
    } as const;
    return {
      store,
      toast,
      platform,
      host: createVehicleHost({
        store: () => store,
        device: () => device,
        platform,
        root: '/demo',
        projectName: () => 'Drive Demo',
        readAsset: () => Promise.reject(new Error('no file')),
        toast,
      }),
    };
  };

  it('saves each picture under a name of its own, and says where', async () => {
    const t = host();
    const png = new Uint8Array([1, 2, 3]);
    await t.host.savePicture(() => Promise.resolve(png), 'driver');
    await t.host.savePicture(() => Promise.resolve(png), 'driver');
    const files = await t.platform.fs.list('/pictures', { recursive: false });
    expect(files.map((f) => f.path)).toEqual([
      '/pictures/drive-demo-in-vehicle-driver-2.png',
      '/pictures/drive-demo-in-vehicle-driver.png',
    ]);
    expect(t.toast).toHaveBeenCalledWith(expect.stringContaining('/pictures/drive-demo'));
  });

  it('says what is wrong when there is no picture', async () => {
    const t = host();
    await t.host.savePicture(() => Promise.reject(new Error('no light')), 'driver');
    expect(t.toast).toHaveBeenCalledWith('The picture was not saved: no light', 'error');
  });

  it('a change of the displays is one undo step in the project', () => {
    const t = host();
    const plan = t.host.plan();
    t.host.change({ ...plan, center: null }, 'Take the center screen away');
    expect(t.host.plan().center).toBeNull();
    t.store.undo();
    expect(t.host.plan()).toEqual(plan);
  });

  it('Play runs the displays only while the view is on', () => {
    const t = host();
    useVehicle.getState().set({ on: false });
    expect(t.host.run(null)).toBeNull();
    useVehicle.getState().set({ on: true });
    expect(t.host.run(null)?.displays.length).toBeGreaterThan(0);
    useVehicle.getState().set({ on: false });
  });
});
