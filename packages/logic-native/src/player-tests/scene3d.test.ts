/**
 * 3D scenes (02 § 2.14, 05 § 5.12, 07 § 7.14): the camera and transform math, clip playback,
 * and the parts of the Player that conformance fixtures cannot reach (asset loads that finish
 * after the first frame, backends without design-mode geometry, robustness).
 */
import type { DeviceProfile } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import type { AssetInfo, BundleAsset, ModelInfo } from '@hmicraft/runtime-core';
import {
  applyPoint,
  composeTransform,
  invert4,
  lookAtWorld,
  multiply4,
  perspective,
  rayBox,
  rayFromNdc,
  IDENTITY4,
} from '@hmicraft/runtime-core';
import { NullRenderBackend } from '@hmicraft/runtime-core';
import type { Bundle } from '@hmicraft/runtime-core';
import { bundle, flushAsync, loadPlayer, node, screen } from './test-utils';

const close = (a: readonly number[], b: readonly number[]): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i] as number, 9));
};

describe('math3d (02 § 2.4, 02 § 2.14.2)', () => {
  it('composes T · R(Euler XYZ) · S like three.js', () => {
    const m = composeTransform({ position: [1, 2, 3], rotation: [0, 90, 0], scale: [2, 2, 2] });
    // +90° about Y maps +X to −Z; the scale doubles it.
    close(applyPoint(m, [1, 0, 0]), [1, 2, 1]);
    close(applyPoint(m, [0, 0, 1]), [3, 2, 3]);
  });

  it('applies the Euler angles in XYZ order (X first)', () => {
    const m = composeTransform({ position: [0, 0, 0], rotation: [90, 0, 90], scale: [1, 1, 1] });
    // R = Rx · Ry · Rz applied to a vector: Rz first. (0, 1, 0) → Rz(90) → (−1, 0, 0) → Rx: same.
    close(applyPoint(m, [0, 1, 0]), [-1, 0, 0]);
  });

  it('inverts', () => {
    const m = composeTransform({ position: [1, -2, 3], rotation: [10, 20, 30], scale: [1, 2, 3] });
    close(multiply4(m, invert4(m) as number[]), IDENTITY4);
    expect(invert4([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });

  it('looks at a target in the parent space, ignoring the camera rotation', () => {
    const parent = composeTransform({
      position: [0, 0, 0],
      rotation: [0, 90, 0],
      scale: [1, 1, 1],
    });
    const world = lookAtWorld(
      parent,
      { position: [0, 0, 10], rotation: [45, 45, 45], scale: [1, 1, 1] },
      [0, 0, 0],
    );
    // The camera sits at parent(0, 0, 10) = (10, 0, 0) and its −Z axis points at the origin.
    close(applyPoint(world, [0, 0, 0]), [10, 0, 0]);
    close(applyPoint(world, [0, 0, -1]), [9, 0, 0]);
    close(applyPoint(world, [0, 1, 0]), [10, 1, 0]);
  });

  it('casts rays through the view and hits boxes', () => {
    const view = invert4(
      composeTransform({ position: [0, 0, 10], rotation: [0, 0, 0], scale: [1, 1, 1] }),
    );
    const ray = rayFromNdc(view as number[], perspective(45, 1, 0.1, 100), 0, 0);
    expect(ray).not.toBeNull();
    close(ray?.direction ?? [], [0, 0, -1]);
    expect(rayBox(ray!, { min: [-1, -1, -1], max: [1, 1, 1] })).toBeCloseTo(8.9, 9);
    expect(rayBox(ray!, { min: [2, -1, -1], max: [3, 1, 1] })).toBeNull();
  });
});

const SCENE = {
  format: 'hmicraft.scene3d',
  formatVersion: 2,
  id: 's3d_car',
  name: 'Car',
  root: {
    id: 'n_scene',
    type: 'scene',
    name: 'scene',
    props: { envMap: 'ast_env' },
    children: [
      {
        id: 'n_car',
        type: 'model',
        name: 'car',
        props: { asset: 'ast_car', 'material.Paint.baseColor': '#FF0000FF' },
      },
      { id: 'n_cam', type: 'camera', name: 'cam', props: { position: [0, 0, 10] } },
    ],
  },
  stateGroups: [
    {
      id: 'sg_finish',
      name: 'finish',
      initial: 'plain',
      states: [
        { name: 'plain', overrides: [] },
        {
          name: 'shiny',
          overrides: [{ target: 'n_car', prop: 'material.Paint.roughness', value: 0.75 }],
        },
      ],
      transition: { durationMs: 400, easing: 'linear' },
    },
  ],
};

const MODEL: ModelInfo = {
  materials: [
    {
      name: 'Paint',
      baseColor: '#B01E23FF',
      metallic: 0.5,
      roughness: 0.25,
      emissive: '#000000FF',
      emissiveIntensity: 1,
      opacity: 1,
      alphaMode: 'opaque',
    },
  ],
  nodes: [{ name: 'Body', parent: null }],
  clips: [{ name: 'DoorsOpen', durationMs: 1000 }],
  triangles: 10,
};

const ASSETS = [
  { id: 'ast_car', kind: 'model', url: 'car.glb', meta: { kind: 'model' }, hash: '' },
  { id: 'ast_env', kind: 'environment', url: 'env.hdr', meta: { kind: 'environment' }, hash: '' },
];

function vehicle(extra: Record<string, unknown> = {}): Bundle {
  return bundle(
    [
      screen(
        'scr_main',
        node('n_root', 'group', {}, [
          node('n_vp', 'viewport3d', { width: 400, height: 200 }, undefined, { scene: 's3d_car' }),
        ]),
        extra,
      ),
      SCENE,
    ],
    { assets: ASSETS },
  );
}

/** A backend whose asset loads finish when the test says so. */
class DeferredBackend extends NullRenderBackend {
  private readonly pending: (() => void)[] = [];

  override loadAsset(asset: BundleAsset): Promise<AssetInfo> {
    const result = super.loadAsset(asset);
    return new Promise((resolve) => {
      this.pending.push(() => void result.then(resolve));
    });
  }

  finish(): void {
    for (const f of this.pending.splice(0)) f();
  }
}

describe('3D scenes in the Player (05 § 5.12)', () => {
  const VP = 'root/scr_main@0/n_vp';

  it('a model load after the first frame redraws its view and shows the glTF values', async () => {
    const backend = new DeferredBackend({ models: { ast_car: MODEL } });
    const { player } = loadPlayer(vehicle(), {}, {});
    // Swap in the deferred backend: load again with it.
    player.load(vehicle(), {
      mode: 'design',
      deviceProfile: { id: 'dev', name: 'Dev', width: 800, height: 600, class: 'desktop' },
      locale: 'en-US',
      theme: 'day',
      seed: 0,
      backend,
    });
    expect(player.step(16).redraw3d).toEqual([VP]);
    expect(player.step(16).redraw3d).toBeUndefined();
    // Not loaded: the override key nothing sets has no value yet; there is no model info.
    expect(player.getDisplayedValue(`${VP}/n_car`, 'material.Paint.roughness')).toEqual({
      value: null,
      layer: 'default',
    });
    expect(player.getModelInfo(`${VP}/n_car`)).toBeNull();
    backend.finish();
    await flushAsync();
    expect(player.getModelInfo(`${VP}/n_car`)).toEqual(MODEL);
    expect(player.getDisplayedValue(`${VP}/n_car`, 'material.Paint.roughness')).toEqual({
      value: 0.25,
      layer: 'default',
    });
    // The model and the environment loaded: the view draws again, once.
    expect(player.step(16).redraw3d).toEqual([VP]);
    expect(player.step(16).redraw3d).toBeUndefined();
  });

  it('getView3d and pick3d need a view; a backend without raycast3d picks nothing', async () => {
    const { player, backend } = loadPlayer(vehicle(), {}, { models: { ast_car: MODEL } });
    await flushAsync();
    player.step(16);
    expect(player.getView3d()).toBeNull();
    expect(player.getView3d('root/scr_main@0/n_root')).toBeNull();
    expect(player.getView3d('nope')).toBeNull();
    expect(player.getView3d(VP)?.viewport).toEqual({ x: 0, y: 0, width: 400, height: 200 });
    expect(player.pick3d(200, 100)).toEqual([`${VP}/n_car`]);
    expect(player.pick3d(500, 500)).toEqual([]);
    (backend as { raycast3d?: unknown }).raycast3d = undefined;
    expect(player.pick3d(200, 100)).toEqual([]);
    expect(player.getBounds3d('root/scr_main@0/n_root')).toBeNull();
    expect(player.getBounds3d(`${VP}/n_cam#Body`)).toBeNull();
    expect(player.getModelInfo(`${VP}/n_cam`)).toBeNull();
  });

  it('a viewport transformed in 2D maps the pointer into its box', async () => {
    const b = bundle(
      [
        screen(
          'scr_main',
          node('n_root', 'group', {}, [
            node(
              'n_vp',
              'viewport3d',
              {
                x: 100,
                y: 50,
                width: 400,
                height: 200,
                scaleX: 0.5,
                scaleY: 0.5,
                pivotX: 0,
                pivotY: 0,
              },
              undefined,
              { scene: 's3d_car' },
            ),
          ]),
        ),
        SCENE,
      ],
      { assets: ASSETS },
    );
    const { player } = loadPlayer(b, {}, { models: { ast_car: MODEL } });
    await flushAsync();
    player.step(16);
    // Drawn at half size from (100, 50): its center is (200, 100).
    expect(player.getView3d(VP)?.viewport).toEqual({ x: 100, y: 50, width: 200, height: 100 });
    expect(player.pick3d(200, 100)).toEqual([`${VP}/n_car`]);
  });

  it('setEditorCamera ignores invalid cameras; the player never throws', () => {
    const { player, traces } = loadPlayer(bundle([SCENE], { assets: ASSETS }), {
      rootDocId: 's3d_car',
    });
    player.step(16);
    const before = player.getView3d();
    player.setEditorCamera({ position: [Number.NaN, 0, 0], target: [0, 0, 0], fov: 45 });
    expect(player.getView3d()).toEqual(before);
    player.setEditorCamera({ position: [0, 0, 5], target: [0, 0, 0], fov: 1e9 });
    expect(player.getView3d()?.projection[5]).toBeCloseTo(1 / Math.tan((179 * Math.PI) / 360), 9);
    player.previewClip('nope', 'DoorsOpen');
    player.previewClip('root/s3d_car@0/n_cam', 'DoorsOpen');
    expect(player.snapshot().clips).toBeUndefined();
    expect(traces.filter((t) => t.kind === 'error')).toEqual([]);
  });

  it('a hidden model is not picked; part paths come from the backend', async () => {
    class Parts extends NullRenderBackend {
      override raycast3d(viewport: number, ray: Parameters<NullRenderBackend['raycast3d']>[1]) {
        return super.raycast3d(viewport, ray).map((h) => ({ ...h, part: 'Body' }));
      }
    }
    const backend = new Parts({ models: { ast_car: MODEL } });
    const { player } = loadPlayer(bundle([SCENE], { assets: ASSETS }), { rootDocId: 's3d_car' });
    player.load(bundle([SCENE], { assets: ASSETS }), {
      mode: 'design',
      deviceProfile: { id: 'dev', name: 'Dev', width: 800, height: 600, class: 'desktop' },
      locale: 'en-US',
      theme: 'day',
      seed: 0,
      backend,
      rootDocId: 's3d_car',
    });
    await flushAsync();
    player.step(16);
    expect(player.pick3d(400, 300)).toEqual(['root/s3d_car@0/n_car#Body', 'root/s3d_car@0/n_car']);
  });

  it('an idle step with a clamped clip and an onDemand viewport does no 3D work', async () => {
    const { player, backend } = loadPlayer(
      vehicle({
        triggers: [
          {
            on: 'created',
            do: [{ action: 'playClip', target: 'n_vp/n_car', clip: 'DoorsOpen', speed: 10 }],
          },
        ],
      }),
      { mode: 'play' },
      { models: { ast_car: MODEL } },
    );
    await flushAsync();
    for (let i = 0; i < 4; i++) player.step(50);
    expect(player.snapshot().clips?.[`${VP}/n_car`]?.[0]?.finished).toBe(true);
    backend.clearCalls();
    const stats = player.step(16);
    expect(stats.redraw3d).toBeUndefined();
    expect(backend.calls).toEqual([{ method: 'render' }]);
  });
});

/** A backend whose asset loads finish in the order the test chooses. */
class ManualBackend extends NullRenderBackend {
  readonly loads: { asset: BundleAsset; finish: (info?: AssetInfo) => void }[] = [];

  override loadAsset(asset: BundleAsset): Promise<AssetInfo> {
    const result = super.loadAsset(asset);
    return new Promise((resolve) => {
      this.loads.push({
        asset,
        finish: (info) => void (info !== undefined ? resolve(info) : result.then(resolve)),
      });
    });
  }
}

describe('hot reload of assets and device size (08 § 8.3, 07 § 7.14)', () => {
  const VP = 'root/scr_main@0/n_vp';
  const statsOf = (...nodes: string[]) => ({
    kind: 'model',
    stats: { nodes, materials: ['Paint'] },
  });

  it('reloadAsset: only the newest load of an asset applies, even if an older one ends last', async () => {
    const backend = new ManualBackend();
    const { player } = loadPlayer(vehicle(), {}, {});
    player.load(vehicle(), {
      mode: 'design',
      deviceProfile: { id: 'dev', name: 'Dev', width: 800, height: 600, class: 'desktop' },
      locale: 'en-US',
      theme: 'day',
      seed: 0,
      backend,
    });
    player.step(16);
    player.reloadAsset({ id: 'ast_car', kind: 'model', url: 'car-v2.glb', meta: statsOf('V2') });
    const first = backend.loads.find((l) => l.asset.url === 'car.glb');
    const second = backend.loads.find((l) => l.asset.url === 'car-v2.glb');
    second?.finish();
    await flushAsync();
    expect(player.getModelInfo(`${VP}/n_car`)?.nodes).toEqual([{ name: 'V2', parent: null }]);
    // The first load ends late: ignored.
    first?.finish();
    await flushAsync();
    expect(player.getModelInfo(`${VP}/n_car`)?.nodes).toEqual([{ name: 'V2', parent: null }]);
    expect(player.step(16).redraw3d).toEqual([VP]);
  });

  it('reloadAsset adds an asset the bundle lacks; bad input is an error, never a throw', async () => {
    const { player, backend, traces } = loadPlayer(
      vehicle({
        root: node('n_root', 'group', {}, [
          node('n_img', 'image', { source: 'ast_new', width: 'hug', height: 'hug' }),
        ]),
      }),
      {},
      { imageSizes: { ast_new: [64, 32] } },
    );
    await flushAsync();
    expect(player.getLayoutBox('root/scr_main@0/n_img')).toMatchObject({ width: 0, height: 0 });
    player.reloadAsset({ id: 'ast_new', kind: 'image', url: 'new.png', meta: {} });
    await flushAsync();
    // A hug image takes the natural size of the (new) asset.
    expect(player.getLayoutBox('root/scr_main@0/n_img')).toMatchObject({ width: 64, height: 32 });
    expect(backend.callsOf('loadAsset').map((c) => c.asset.url)).toContain('new.png');
    player.reloadAsset({ id: 7, kind: 'model' } as unknown as BundleAsset);
    player.reloadAsset(null as unknown as BundleAsset);
    expect(
      traces.filter((t) => t.kind === 'error').map((t) => (t.detail as { code: string }).code),
    ).toEqual(['asset.invalid', 'asset.invalid']);
  });

  it('setDeviceProfile keeps the scene view, its camera and clips; ignores bad sizes', async () => {
    const { player, traces } = loadPlayer(
      bundle([SCENE], { assets: ASSETS }),
      {
        rootDocId: 's3d_car',
      },
      { models: { ast_car: MODEL } },
    );
    await flushAsync();
    player.setEditorCamera({ position: [0, 0, 5], target: [0, 0, 0], fov: 60 });
    player.previewClip('root/s3d_car@0/n_car', 'DoorsOpen');
    player.step(16);
    player.step(100);
    const before = player.snapshot().clips;
    player.setDeviceProfile({ id: 'dev', name: 'Dev', width: 500, height: 250, class: 'desktop' });
    const stats = player.step(0);
    expect(stats.redraw3d).toEqual(['root/s3d_car@0']);
    expect(player.getView3d()?.viewport).toEqual({ x: 0, y: 0, width: 500, height: 250 });
    // fov 60 at aspect 2: projection[0] = 1 / (2 · tan 30°).
    expect(player.getView3d()?.projection[0]).toBeCloseTo(1 / (2 * Math.tan(Math.PI / 6)), 9);
    expect(player.snapshot().clips).toEqual(before);
    player.setDeviceProfile({
      id: 'dev',
      name: 'Dev',
      width: Number.NaN,
      height: 1,
      class: 'desktop',
    });
    player.setDeviceProfile(null as unknown as DeviceProfile);
    expect(player.getView3d()?.viewport).toEqual({ x: 0, y: 0, width: 500, height: 250 });
    expect(
      traces.filter((t) => t.kind === 'warning').map((t) => (t.detail as { code: string }).code),
    ).toEqual(['device.invalid', 'device.invalid']);
    // Before load and after dispose: nothing happens.
    player.dispose();
    player.setDeviceProfile({ id: 'dev', name: 'Dev', width: 100, height: 100, class: 'desktop' });
    player.reloadAsset({ id: 'ast_car', kind: 'model', url: 'x.glb', meta: {} });
  });

  it('an orthographic editor camera: getView3d is orthographic; invalid orthoHeight is ignored', () => {
    const { player } = loadPlayer(bundle([SCENE], { assets: ASSETS }), { rootDocId: 's3d_car' });
    player.step(16);
    player.setEditorCamera({ position: [0, 0, 5], target: [0, 0, 0], fov: 45, orthoHeight: 4 });
    const ortho = player.getView3d();
    expect(ortho?.projection[15]).toBe(1);
    expect(ortho?.projection[5]).toBeCloseTo(0.5, 12);
    player.setEditorCamera({ position: [0, 0, 5], target: [0, 0, 0], fov: 45, orthoHeight: -1 });
    expect(player.getView3d()?.projection[15]).toBe(0);
    expect(player.getView3d()?.projection[11]).toBe(-1);
  });
});
