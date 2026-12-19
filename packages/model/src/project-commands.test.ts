import { describe, expect, it } from 'vitest';
import {
  addDeviceProfile,
  deviceProfileIdFor,
  deviceProfileProblem,
  isDeviceProfileId,
  removeDeviceProfile,
  setActiveDeviceProfile,
  updateDeviceProfile,
} from './project-commands';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import type { JsonObject } from './types';

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

const project = (store: Store): JsonObject => store.getDoc('prj_drive')?.data ?? {};
const profiles = (store: Store): JsonObject[] =>
  (project(store)['deviceProfiles'] as JsonObject[] | undefined) ?? [];
const problems = (store: Store): string[] =>
  store.validate().map((p) => `${p.severity} ${p.code} ${p.file ?? ''}${p.path}`);

const PHONE: JsonObject = {
  id: 'dev_phone',
  name: 'Android phone',
  width: 412,
  height: 915,
  dpr: 2.625,
  class: 'android',
  limits: { maxTextureSize: 4096, textureMemoryMB: 192, maxTriangles: 200000, maxViewports3d: 1 },
};

describe('02.15 device profile commands', () => {
  it('02.15 ids are dev_ plus letters and digits, made readable from the name', () => {
    expect(isDeviceProfileId('dev_center')).toBe(true);
    expect(isDeviceProfileId('dev_')).toBe(false);
    expect(isDeviceProfileId('dev_a_b')).toBe(false);
    const taken = new Set(['dev_androidPhone']);
    expect(deviceProfileIdFor('Android phone', (id) => taken.has(id))).toBe('dev_androidPhone2');
    expect(deviceProfileIdFor('Center display 1920×1080', () => false)).toBe(
      'dev_centerDisplay1920x1080',
    );
    expect(deviceProfileIdFor('—', () => false)).toBe('dev_device');
    expect(isDeviceProfileId(deviceProfileIdFor('x'.repeat(80), () => false))).toBe(true);
  });

  it('02.15 validates size, dpr, class and limits like project.schema.json', () => {
    expect(deviceProfileProblem(PHONE)).toBeNull();
    const bad = (patch: JsonObject) => deviceProfileProblem({ ...PHONE, ...patch });
    expect(bad({ width: 0 })).toMatch(/width/);
    expect(bad({ height: 10.5 })).toMatch(/height/);
    expect(bad({ dpr: 0 })).toMatch(/dpr/);
    expect(bad({ class: 'tv' })).toMatch(/class/);
    expect(bad({ name: ' ' })).toMatch(/name/);
    expect(bad({ id: 'phone' })).toMatch(/id/);
    expect(bad({ limits: { maxTextureSize: 0 } })).toMatch(/maxTextureSize/);
    expect(bad({ limits: { maxTriangles: 1.5 } })).toMatch(/maxTriangles/);
    expect(bad({ limits: { textureMemoryMB: 12.5 } })).toBeNull();
    expect(bad({ limits: { gpu: 1 } })).toMatch(/Unknown limit/);
    expect(bad({ extra: 1 })).toMatch(/Unknown/);
  });

  it('02.15 addDeviceProfile appends a profile and can make it active, in one undo step', () => {
    const store = golden();
    applyWithUndoCheck(store, addDeviceProfile(PHONE, { activate: true }));
    expect(profiles(store).map((p) => p['id'])).toEqual(['dev_center', 'dev_phone']);
    expect(profiles(store)[1]).toEqual(PHONE);
    expect(project(store)['activeDeviceProfile']).toBe('dev_phone');
    expect(problems(store)).toEqual([]);
    expect(() => store.apply(addDeviceProfile(PHONE))).toThrow(/already exists/);
    expect(() => addDeviceProfile({ ...PHONE, width: -1 })).toThrow(/width/);
  });

  it('02.15 updateDeviceProfile changes fields, removes dpr or limits, never the id', () => {
    const store = golden();
    applyWithUndoCheck(
      store,
      updateDeviceProfile('dev_center', { name: 'Center', width: 1280, height: 720, dpr: 1.5 }),
    );
    expect(profiles(store)[0]).toMatchObject({
      name: 'Center',
      width: 1280,
      height: 720,
      dpr: 1.5,
    });
    expect(store.undoLabel()).toBe('Change device profile Center display');
    applyWithUndoCheck(
      store,
      updateDeviceProfile('dev_center', {
        class: 'web',
        limits: { maxTextureSize: 2048 },
        dpr: undefined,
      }),
    );
    expect(profiles(store)[0]).toEqual({
      id: 'dev_center',
      name: 'Center',
      width: 1280,
      height: 720,
      class: 'web',
      limits: { maxTextureSize: 2048 },
    });
    // An empty limits object is dropped: no budget checks (07 § 7.9).
    applyWithUndoCheck(store, updateDeviceProfile('dev_center', { limits: {} }));
    expect(profiles(store)[0]!['limits']).toBeUndefined();
    expect(problems(store)).toEqual([]);
    expect(() => store.apply(updateDeviceProfile('dev_center', { width: 0 }))).toThrow(/width/);
    expect(() => store.apply(updateDeviceProfile('dev_nope', { width: 10 }))).toThrow(/No device/);
    expect(() =>
      store.apply(
        updateDeviceProfile('dev_center', { id: 'dev_x' } as unknown as { name: string }),
      ),
    ).toThrow(/id cannot change/);
  });

  it('02.15 coalesces the edits of one field into one undo entry', () => {
    const store = golden();
    const before = store.history().applied;
    store.apply(updateDeviceProfile('dev_center', { width: 1000 }, { coalesceKey: 'w' }));
    store.apply(updateDeviceProfile('dev_center', { width: 1001 }, { coalesceKey: 'w' }));
    expect(store.history().applied).toBe(before + 1);
    store.undo();
    expect(profiles(store)[0]!['width']).toBe(1920);
  });

  it('02.15 removeDeviceProfile keeps one profile and moves the active one', () => {
    const store = golden();
    expect(() => store.apply(removeDeviceProfile('dev_center'))).toThrow(/at least one/);
    store.apply(addDeviceProfile(PHONE));
    applyWithUndoCheck(store, removeDeviceProfile('dev_center'));
    expect(store.undoLabel()).toBe('Remove device profile Center display');
    expect(profiles(store).map((p) => p['id'])).toEqual(['dev_phone']);
    expect(project(store)['activeDeviceProfile']).toBe('dev_phone');
    expect(problems(store)).toEqual([]);
  });

  it('02.15 setActiveDeviceProfile picks one of the profiles', () => {
    const store = golden();
    store.apply(addDeviceProfile(PHONE));
    applyWithUndoCheck(store, setActiveDeviceProfile('dev_phone'));
    expect(project(store)['activeDeviceProfile']).toBe('dev_phone');
    expect(() => store.apply(setActiveDeviceProfile('dev_nope'))).toThrow(/No device/);
  });
});
