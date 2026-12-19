import type { ProjectStore, StoreChange } from '@hmicraft/model';
import type { Player, PlayerOptions } from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EngineDeps } from '../canvas/engine';
import { SceneEngine } from './scene-engine';

const DOC = 's3d_car';
const ROOT = `root/${DOC}@0`;
const DEVICE: DeviceProfile = {
  id: 'dev',
  name: 'Center',
  width: 1920,
  height: 1080,
  class: 'embedded',
  limits: { maxTriangles: 1000 },
};

interface FakePlayer {
  options: PlayerOptions | null;
  load: ReturnType<typeof vi.fn>;
  step: ReturnType<typeof vi.fn>;
  applyDocChange: ReturnType<typeof vi.fn>;
  setEditorCamera: ReturnType<typeof vi.fn>;
  setEditorAids: ReturnType<typeof vi.fn>;
  previewClip: ReturnType<typeof vi.fn>;
  pick3d: ReturnType<typeof vi.fn>;
  getBounds3d: ReturnType<typeof vi.fn>;
  disposed: boolean;
}

function fakePlayer(with3d = true): FakePlayer & Record<string, unknown> {
  const p: FakePlayer & Record<string, unknown> = {
    options: null,
    disposed: false,
    load: vi.fn((_b: unknown, o: PlayerOptions) => {
      p.options = o;
    }),
    step: vi.fn(() => {
      p.options?.backend.render();
      return { t: 0, layoutNodes: 0, renderUpdates: 1 };
    }),
    applyDocChange: vi.fn(() => ({ ok: true, rebuilt: false })),
    pinState: vi.fn(),
    scrubAnimation: vi.fn(),
    rootInstancePath: () => ROOT,
    getDisplayedValue: (path: string, prop: string) =>
      path === `${ROOT}/n_car` && prop === 'position'
        ? { value: [1, 2, 3], layer: 'authored' }
        : undefined,
    dispose: () => {
      p.disposed = true;
    },
    setEditorCamera: vi.fn(),
    setEditorAids: vi.fn(),
    previewClip: vi.fn(),
    pick3d: vi.fn(() => [
      `${ROOT}/n_car#DoorFL`,
      `${ROOT}/n_car`,
      `${ROOT}/n_box`,
      'root/other@0/n_x',
    ]),
    getBounds3d: vi.fn((path: string) =>
      path.endsWith('#DoorFL') ? { min: [0, 0, 0], max: [1, 1, 1] } : null,
    ),
    getView3d: () => null,
    getModelInfo: (path: string) =>
      path === `${ROOT}/n_car`
        ? { materials: [], nodes: [{ name: 'DoorFL', parent: null }], clips: [], triangles: 10 }
        : null,
  };
  if (!with3d)
    for (const k of [
      'setEditorCamera',
      'setEditorAids',
      'pick3d',
      'getBounds3d',
      'getView3d',
      'getModelInfo',
      'previewClip',
    ])
      delete p[k];
  return p;
}

function fakeBackend(renderStats: unknown) {
  return {
    canvas: document.createElement('canvas'),
    resize: vi.fn(),
    setView: vi.fn(),
    setPasteboard: vi.fn(),
    dispose: vi.fn(),
    render: vi.fn(() => renderStats),
    frameStats: vi.fn(() => ({ nodes: 1, drawCalls: 4, triangles: 77, textureMB: 1.5 })),
  };
}

function setup(opts: { with3d?: boolean; renderStats?: unknown; profile?: boolean } = {}) {
  const players: (FakePlayer & Record<string, unknown>)[] = [];
  let listener: ((c: StoreChange) => void) | null = null;
  const docs = [
    { id: 'project', kind: 'project', path: 'project.hmc.json', data: { defaultTheme: 'night' } },
    { id: DOC, kind: 'scene3d', path: 'scenes/car.scene3d.json', data: { root: {} } },
  ];
  const store = {
    listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
    getDoc: (id: string) => docs.find((d) => d.id === id),
    subscribe: (fn: (c: StoreChange) => void) => {
      listener = fn;
      return () => {
        listener = null;
      };
    },
  } as unknown as ProjectStore;
  const backend = fakeBackend(
    opts.renderStats ?? {
      nodes: 1,
      updates: 0,
      drawCalls: 3,
      triangles: 900,
      textureMB: 2,
      viewports3d: 1,
    },
  );
  const deps: EngineDeps = {
    createPlayer: () => {
      const p = fakePlayer(opts.with3d ?? true);
      if (opts.profile)
        p.setDeviceProfile = vi.fn((d: DeviceProfile) => {
          if (p.options) p.options = { ...p.options, deviceProfile: d };
        });
      players.push(p);
      return p as unknown as Player;
    },
    createBackend: async () =>
      backend as unknown as Awaited<ReturnType<EngineDeps['createBackend']>>,
    buildBundle: () => ({}) as ReturnType<EngineDeps['buildBundle']>,
  };
  const engine = new SceneEngine(store, DOC, deps, () => DEVICE);
  return { engine, players, backend, change: (c: StoreChange) => listener?.(c) };
}

beforeEach(() => {
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('07.14 scene engine', () => {
  it('loads the scene as the design-mode root at the tab size', async () => {
    const { engine, players, backend } = setup();
    const host = document.createElement('div');
    await engine.init(host, 640.4, 480, 2);
    const o = players[0]!.options!;
    expect(o.mode).toBe('design');
    expect(o.rootDocId).toBe(DOC);
    expect(o.theme).toBe('night');
    expect(o.deviceProfile).toEqual({ ...DEVICE, width: 640, height: 480 });
    expect(host.contains(backend.canvas)).toBe(true);
    expect(backend.setView).toHaveBeenCalledWith({ scale: 1, x: 0, y: 0 });
    expect(engine.has3d()).toBe(true);
    engine.dispose();
    expect(players[0]!.disposed).toBe(true);
    expect(backend.dispose).toHaveBeenCalled();
  });

  it('keeps the editor camera, aids and clip previews across reloads', async () => {
    const { engine, players } = setup();
    await engine.init(document.createElement('div'), 100, 100, 1);
    const cam = { position: [1, 2, 3] as const, target: [0, 0, 0] as const, fov: 50 };
    engine.setCamera(cam);
    engine.setAids({ grid: false, axes: true });
    engine.previewClip('n_car', 'OpenDoor');
    expect(players[0]!.previewClip).toHaveBeenCalledWith(`${ROOT}/n_car`, 'OpenDoor');
    engine.reload();
    const p = players[1]!;
    expect(p.setEditorCamera).toHaveBeenLastCalledWith(cam);
    expect(p.setEditorAids).toHaveBeenLastCalledWith({ grid: false, axes: true });
    expect(p.previewClip).toHaveBeenCalledWith(`${ROOT}/n_car`, 'OpenDoor');
    engine.previewClip('n_car', null);
    engine.reload();
    expect(players[2]!.previewClip).not.toHaveBeenCalled();
  });

  it('reloads at a new tab size only when the size changed', async () => {
    const { engine, players, backend } = setup();
    await engine.init(document.createElement('div'), 100, 100, 1);
    engine.syncSize();
    expect(players).toHaveLength(1);
    engine.resize(300, 200, 1);
    expect(backend.resize).toHaveBeenCalledWith(300, 200, 1);
    engine.syncSize();
    expect(players).toHaveLength(2);
    expect(players[1]!.options!.deviceProfile.width).toBe(300);
  });

  it('lays the scene out at a new tab size without reloading (setDeviceProfile)', async () => {
    const { engine, players, backend } = setup({ profile: true });
    await engine.init(document.createElement('div'), 100, 100, 1);
    const p = players[0]!;
    const steps = p.step.mock.calls.length;
    engine.resize(300, 200.4, 2);
    expect(backend.resize).toHaveBeenCalledWith(300, 200.4, 2);
    expect(p.setDeviceProfile).toHaveBeenCalledWith({ ...DEVICE, width: 300, height: 200 });
    // Drawn at the new size in the same call, not on a later frame.
    expect(p.step.mock.calls.length).toBe(steps + 1);
    engine.syncSize();
    engine.resize(300, 200, 2);
    expect(p.setDeviceProfile).toHaveBeenCalledTimes(1);
    expect(players).toHaveLength(1);
  });

  it('maps picked paths to scene nodes and parts, nearest first, once per node', async () => {
    const { engine } = setup();
    await engine.init(document.createElement('div'), 100, 100, 1);
    expect(engine.pick(5, 5)).toEqual([
      { nodeId: 'n_car', part: 'DoorFL' },
      { nodeId: 'n_box', part: null },
    ]);
    expect(engine.bounds('n_car', 'DoorFL')).toEqual({ min: [0, 0, 0], max: [1, 1, 1] });
    expect(engine.bounds('n_car')).toBeNull();
    expect(engine.modelInfo('n_car')?.triangles).toBe(10);
    expect(engine.displayed('n_car', 'position')).toEqual([1, 2, 3]);
    expect(SceneEngine.targetOf(`${ROOT}/n_a/n_b`, ROOT)).toEqual({ nodeId: 'n_a', part: null });
    expect(SceneEngine.targetOf(`${ROOT}/n_a#`, ROOT)).toEqual({ nodeId: 'n_a', part: null });
    expect(SceneEngine.targetOf('root/x@0/n_a', ROOT)).toBeNull();
  });

  it('reports render stats from the frames that drew the scene', async () => {
    const { engine, backend } = setup();
    await engine.init(document.createElement('div'), 100, 100, 1);
    expect(engine.renderStats()).toEqual({ triangles: 900, drawCalls: 3, textureMB: 2 });
    // A frame that reused the last 3D image keeps the drawn frame's counts.
    backend.render.mockReturnValue({
      nodes: 1,
      updates: 0,
      drawCalls: 1,
      triangles: 2,
      textureMB: 3,
      viewports3d: 0,
    });
    engine.setCamera(null);
    expect(engine.renderStats()).toEqual({ triangles: 900, drawCalls: 3, textureMB: 3 });
  });

  it('falls back to frameStats() when render() reports no triangles', async () => {
    const { engine } = setup({ renderStats: { nodes: 1, updates: 0, drawCalls: 2 } });
    await engine.init(document.createElement('div'), 100, 100, 1);
    expect(engine.renderStats()).toEqual({ triangles: 77, drawCalls: 4, textureMB: 1.5 });
  });

  it('works without the 3D player methods (nothing to pick or show)', async () => {
    const { engine } = setup({ with3d: false });
    await engine.init(document.createElement('div'), 100, 100, 1);
    expect(engine.has3d()).toBe(false);
    expect(engine.pick(1, 1)).toEqual([]);
    expect(engine.view()).toBeNull();
    expect(engine.modelInfo('n_car')).toBeNull();
    engine.setCamera(null);
    engine.previewClip('n_car', 'x');
  });

  it('forwards document patches and reloads on project-wide changes', async () => {
    const { engine, players, change } = setup();
    await engine.init(document.createElement('div'), 100, 100, 1);
    change({
      docIds: [DOC],
      patches: [{ docId: DOC, op: 'replace', path: '/root/props/envIntensity', value: 2 }],
    } as unknown as StoreChange);
    expect(players[0]!.applyDocChange).toHaveBeenCalledWith({
      type: 'docPatch',
      docId: DOC,
      ops: [{ op: 'replace', path: '/root/props/envIntensity', value: 2 }],
    });
    change({ docIds: ['project'], patches: [] } as unknown as StoreChange);
    expect(players).toHaveLength(2);
  });
});
