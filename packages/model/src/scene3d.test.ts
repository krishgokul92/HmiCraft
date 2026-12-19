import { describe, expect, it } from 'vitest';
import {
  duplicateNodes,
  groupNodes,
  insertNode,
  moveNodes,
  setDocField,
  setProps,
  ungroupNodes,
} from './commands';
import { createSeededRng } from './ids';
import { addCameraFix, limitTextureSizeFix, quickFixes, useFirstCameraFix } from './quick-fixes';
import {
  DEFAULT_MODEL_BOUNDS,
  NODE_3D_DEFAULTS,
  add3dNode,
  createAssetMeta,
  createScene3d,
  createSceneFromModel,
  frameBounds,
  identifierFrom,
  modelAssetInfo,
  modelInfoAt,
  overrideKey,
  parseOverrideKey,
  updateAssetMeta,
} from './scene3d-commands';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import { findNode } from './tree';
import {
  composeTransforms,
  decomposeMatrix,
  eulerToMatrix,
  invertAffine,
  literalTransform,
  matrixToEuler,
  multiplyMatrices,
  transformMatrix,
  transformPoint,
  IDENTITY_MATRIX,
  type Mat4,
  type Transform3d,
} from './transform3d';
import type { JsonObject, Problem } from './types';
import type { Bounds3, Vec3 } from './scene3d-commands';

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

const summary = (problems: readonly Problem[]): string[] =>
  problems.map((p) => `${p.severity} ${p.code} ${p.path}`);

function node(store: Store, docId: string, nodeId: string): JsonObject | undefined {
  const data = store.getDoc(docId)?.data;
  return data === undefined ? undefined : findNode(data, nodeId)?.node;
}

describe('02.14 createScene3d', () => {
  it('02.14 a new scene has a camera, a directional and an ambient light; undo removes it', () => {
    const store = golden();
    const cmd = createScene3d({ name: 'Show Room', rng: createSeededRng(3) });
    applyWithUndoCheck(store, cmd);
    const { docId, path, rootId, cameraId, lightIds } = cmd.result;
    expect(path).toBe('scenes/show-room.scene3d.json');
    expect(docId).toMatch(/^s3d_[A-Za-z0-9]{10}$/);
    expect(rootId).toBe('n_scene');
    const data = store.getDoc(docId)?.data;
    expect(data).toEqual({
      format: 'hmicraft.scene3d',
      formatVersion: 2,
      id: docId,
      name: 'Show Room',
      root: {
        id: 'n_scene',
        type: 'scene',
        name: 'scene',
        children: [
          { id: cameraId, type: 'camera', name: 'camera', props: NODE_3D_DEFAULTS.camera },
          {
            id: lightIds[0],
            type: 'light',
            name: 'sun',
            props: NODE_3D_DEFAULTS.light.directional,
          },
          {
            id: lightIds[1],
            type: 'light',
            name: 'ambient',
            props: { kind: 'ambient', intensity: 0.4 },
          },
        ],
      },
    });
    expect(store.validate([docId])).toEqual([]);
    expect(store.undoLabel()).toBe('New 3D scene Show Room');
  });

  it('02.14 free paths, environment, no defaults, explicit ids and paths are checked', () => {
    const store = golden();
    const second = createScene3d({ name: 'Car', envMap: 'ast_studio', defaults: false });
    store.apply(second);
    expect(second.result.path).toBe('scenes/car-2.scene3d.json');
    expect(second.result.cameraId).toBe('');
    expect(store.getDoc(second.result.docId)?.data['root']).toEqual({
      id: 'n_scene',
      type: 'scene',
      name: 'scene',
      props: { envMap: 'ast_studio' },
    });
    expect(store.validate([second.result.docId])).toEqual([]);
    const own = createScene3d({ name: 'X', id: 's3d_mine', path: 'scenes/sub/x.scene3d.json' });
    store.apply(own);
    expect(store.getDoc('s3d_mine')?.path).toBe('scenes/sub/x.scene3d.json');
    expect(() => store.apply(createScene3d({ name: 'Y', id: 's3d_mine' }))).toThrow(
      'Document id "s3d_mine" is already used',
    );
    expect(() => store.apply(createScene3d({ name: 'Y', id: 'scr_nope' }))).toThrow(
      '"scr_nope" is not a 3D scene id (s3d_…)',
    );
    expect(() => store.apply(createScene3d({ name: 'Y', path: 'screens/y.json' }))).toThrow(
      '"screens/y.json" is not a 3D scene path',
    );
  });
});

describe('02.14 add3dNode', () => {
  it('02.14 adds cameras, lights, groups and models with defaults and unique names', () => {
    const store = golden();
    const rng = createSeededRng(5);
    const add = (init: Parameters<typeof add3dNode>[1], opts = {}): string => {
      const cmd = add3dNode('s3d_car', init, { rng, ...opts });
      store.apply(cmd);
      return cmd.result.nodeId;
    };
    const cam = add({ type: 'camera' });
    const sun = add({ type: 'light' });
    const point = add({ type: 'light', kind: 'point' });
    const spot = add({ type: 'light', kind: 'spot' });
    const ambient = add({ type: 'light', kind: 'ambient' });
    const group = add({ type: 'group3d' }, { name: 'parts' });
    const car = add(
      { type: 'model', asset: 'ast_car' },
      { parentId: group, props: { scale: [2, 2, 2] } },
    );
    const empty = add({ type: 'model', asset: null }, { parentId: group, index: 0 });
    const names = [cam, sun, point, spot, ambient, group, car, empty].map(
      (id) => node(store, 's3d_car', id)?.['name'],
    );
    expect(names).toEqual([
      'camera',
      'sun_2',
      'pointLight',
      'spotLight',
      'ambient',
      'parts',
      'car_2',
      'model',
    ]);
    expect(node(store, 's3d_car', spot)?.['props']).toEqual({
      position: [0, 3, 0],
      rotation: [-90, 0, 0],
      kind: 'spot',
    });
    expect(node(store, 's3d_car', group)?.['children']).toEqual([
      { id: empty, type: 'model', name: 'model' },
      { id: car, type: 'model', name: 'car_2', props: { asset: 'ast_car', scale: [2, 2, 2] } },
    ]);
    expect(store.validate(['s3d_car'])).toEqual([]);
  });

  it('02.14 is undoable, and refuses other documents, leaf parents and bad names', () => {
    const store = golden();
    const cmd = add3dNode('s3d_car', { type: 'light', kind: 'point' }, { rng: createSeededRng(1) });
    applyWithUndoCheck(store, cmd);
    expect(store.undoLabel()).toBe('Add point light');
    expect(() => store.apply(add3dNode('scr_home', { type: 'camera' }))).toThrow(
      '"scr_home" is not a 3D scene',
    );
    expect(() =>
      store.apply(add3dNode('s3d_car', { type: 'camera' }, { parentId: 'n_cam' })),
    ).toThrow('"n_cam" cannot have children');
    expect(() => store.apply(add3dNode('s3d_car', { type: 'camera' }, { name: '1st' }))).toThrow(
      '"1st" is not a valid node name',
    );
  });
});

describe('07.11 createSceneFromModel', () => {
  const bounds = {
    min: [-2, 0, -1] as [number, number, number],
    max: [2, 1.4, 1] as [number, number, number],
  };

  it('07.11 scene with the model, a framing camera and lights, plus a viewport, in one undo entry', () => {
    const store = golden();
    const cmd = createSceneFromModel({
      screenId: 'scr_settings',
      modelAssetId: 'ast_car',
      at: { x: 100, y: 200 },
      bounds,
      rng: createSeededRng(9),
    });
    applyWithUndoCheck(store, cmd);
    expect(store.undoLabel()).toBe('Create 3D scene from model');
    const r = cmd.result;
    expect(r.scenePath).toBe('scenes/car-2.scene3d.json');
    const scene = store.getDoc(r.sceneId)?.data;
    expect(scene?.['name']).toBe('Car');
    const framing = frameBounds(bounds, { aspect: 640 / 360 });
    expect((scene?.['root'] as JsonObject)['children']).toEqual([
      { id: r.modelNodeId, type: 'model', name: 'car', props: { asset: 'ast_car' } },
      { id: r.cameraId, type: 'camera', name: 'camera', props: framing },
      { id: r.lightIds[0], type: 'light', name: 'sun', props: NODE_3D_DEFAULTS.light.directional },
      { id: r.lightIds[1], type: 'light', name: 'ambient', props: NODE_3D_DEFAULTS.light.ambient },
    ]);
    expect(node(store, 'scr_settings', r.viewportId)).toEqual({
      id: r.viewportId,
      type: 'viewport3d',
      name: 'viewport',
      scene: r.sceneId,
      props: { x: 100, y: 200 },
    });
    expect(store.validate([r.sceneId, 'scr_settings'])).toEqual([]);
  });

  it('07.11 size, meta scale and missing bounds shape the camera; bad inputs throw', () => {
    const store = golden();
    store.apply(updateAssetMeta('ast_car', { scale: 2 }));
    const cmd = createSceneFromModel({
      screenId: 'scr_vehicle',
      modelAssetId: 'ast_car',
      at: { x: 0, y: 0 },
      size: { width: 400, height: 800 },
      name: 'Studio',
    });
    store.apply(cmd);
    expect(cmd.result.scenePath).toBe('scenes/studio.scene3d.json');
    expect(node(store, 'scr_vehicle', cmd.result.viewportId)?.['props']).toEqual({
      x: 0,
      y: 0,
      width: 400,
      height: 800,
    });
    expect(node(store, cmd.result.sceneId, cmd.result.cameraId)?.['props']).toEqual(
      frameBounds(DEFAULT_MODEL_BOUNDS, { aspect: 0.5, scale: 2 }),
    );
    expect(node(store, 'scr_vehicle', cmd.result.viewportId)?.['name']).toBe('viewport_2');
    const make = (over: Partial<Parameters<typeof createSceneFromModel>[0]>) =>
      createSceneFromModel({
        screenId: 'scr_home',
        modelAssetId: 'ast_car',
        at: { x: 0, y: 0 },
        ...over,
      });
    expect(() => store.apply(make({ modelAssetId: 'ast_logo' }))).toThrow(
      '"ast_logo" is not a model asset',
    );
    expect(() => store.apply(make({ screenId: 's3d_car' }))).toThrow(
      '"s3d_car" is not a screen or component',
    );
    expect(() => store.apply(make({ parentId: 'n_gear' }))).toThrow(
      '"n_gear" cannot hold a viewport',
    );
  });
});

describe('07.11 createSceneFromModel: framing from the meta', () => {
  it('07.11 the stored stats.bounds frame the camera without the .glb; explicit bounds win', () => {
    const store = golden();
    const stored = { min: [-4, 0, -2] as Vec3, max: [4, 3, 2] as Vec3 };
    store.apply(
      updateAssetMeta('ast_car', {
        stats: { triangles: 12, bounds: { min: [-4, 0, -2], max: [4, 3, 2] } },
        scale: 0.5,
      }),
    );
    const camera = (bounds?: Bounds3 | null): JsonObject | undefined => {
      const cmd = createSceneFromModel({
        screenId: 'scr_settings',
        modelAssetId: 'ast_car',
        at: { x: 0, y: 0 },
        ...(bounds === undefined ? {} : { bounds }),
      });
      store.apply(cmd);
      return node(store, cmd.result.sceneId, cmd.result.cameraId)?.['props'] as JsonObject;
    };
    const fromMeta = frameBounds(stored, { aspect: 640 / 360, scale: 0.5 });
    expect(camera()).toEqual(fromMeta);
    expect(camera(null)).toEqual(fromMeta);
    const given = { min: [0, 0, 0] as Vec3, max: [1, 1, 1] as Vec3 };
    expect(camera(given)).toEqual(frameBounds(given, { aspect: 640 / 360, scale: 0.5 }));
    // Malformed stored bounds are ignored (validation reports them).
    store.apply(updateAssetMeta('ast_car', { stats: { bounds: { min: [0, 0], max: [1, 1, 1] } } }));
    expect(camera()).toEqual(frameBounds(DEFAULT_MODEL_BOUNDS, { aspect: 640 / 360, scale: 0.5 }));
  });
});

describe('07.11 frameBounds', () => {
  const length = (v: readonly number[]): number => Math.hypot(...v);

  it('07.11 looks at the box center from the front right, above, with the sphere in view', () => {
    const f = frameBounds({ min: [-1, -1, -1], max: [1, 1, 1] });
    expect(f.target).toEqual([0, 0, 0]);
    // radius √3, vertical fov 45° (narrower than the 16:9 horizontal one), +10 %.
    expect(length(f.position)).toBeCloseTo((Math.sqrt(3) / Math.sin(Math.PI / 8)) * 1.1, 1);
    expect(f.position[0]).toBeGreaterThan(0);
    expect(f.position[1]).toBeGreaterThan(0);
    expect(f.position[2]).toBeGreaterThan(f.position[0]);
    expect(f.near).toBeUndefined();
    expect(f.far).toBeUndefined();
  });

  it('07.11 narrow viewports back off; scale, tiny and huge models adjust near and far', () => {
    const box = {
      min: [0, 0, 0] as [number, number, number],
      max: [1, 1, 1] as [number, number, number],
    };
    const wide = frameBounds(box, { aspect: 2 });
    const tall = frameBounds(box, { aspect: 0.5 });
    const dist = (f: { position: readonly number[]; target: readonly number[] }) =>
      length(f.position.map((v, i) => v - (f.target[i] ?? 0)));
    expect(dist(tall)).toBeGreaterThan(dist(wide));
    const doubled = frameBounds(box, { scale: 2 });
    expect(doubled.target).toEqual([1, 1, 1]);
    expect(dist(doubled)).toBeCloseTo(2 * dist(frameBounds(box)), 1);
    const tiny = frameBounds({ min: [0, 0, 0], max: [0.01, 0.01, 0.01] });
    expect(tiny.near).toBeLessThan(0.1);
    const huge = frameBounds({ min: [-1000, -1000, -1000], max: [1000, 1000, 1000] });
    expect(huge.far).toBeGreaterThan(1000);
  });
});

describe('02.12 asset metas', () => {
  it('02.12 createAssetMeta writes kind-specific fields without defaults; undoable', () => {
    const store = golden();
    const cmd = createAssetMeta(
      'assets/models/truck.glb',
      {
        kind: 'model',
        scale: 1,
        stats: { triangles: 1234.6, materials: ['A'], nodes: ['B'], clips: [], textureMB: 1.23456 },
      },
      { rng: createSeededRng(2) },
    );
    applyWithUndoCheck(store, cmd);
    expect(store.undoLabel()).toBe('Import truck.glb');
    expect(cmd.result.path).toBe('assets/models/truck.glb.meta.json');
    expect(store.getDoc(cmd.result.assetId)?.data).toEqual({
      format: 'hmicraft.asset',
      formatVersion: 1,
      id: cmd.result.assetId,
      kind: 'model',
      stats: { triangles: 1235, materials: ['A'], nodes: ['B'], clips: [], textureMB: 1.23 },
    });
    expect(summary(store.validate([cmd.result.assetId]))).toEqual(['info lint.unusedAsset ']);
  });

  it('02.12 model maxTextureSize and bounds, environment stats: normalized, validated, optional', () => {
    const store = golden();
    const model = createAssetMeta('assets/models/van.glb', {
      kind: 'model',
      stats: {
        triangles: 10,
        textureMB: 1,
        maxTextureSize: 1024.4,
        bounds: { min: [-1.000004, -0, -2.5], max: [1.23456789, 1.5, 2.5] },
      },
    });
    applyWithUndoCheck(store, model);
    expect(store.getDoc(model.result.assetId)?.data['stats']).toEqual({
      triangles: 10,
      textureMB: 1,
      maxTextureSize: 1024,
      bounds: { min: [-1, 0, -2.5], max: [1.2346, 1.5, 2.5] },
    });
    // Null bounds (nothing to measure) are not stored.
    const empty = createAssetMeta('assets/models/empty.glb', {
      kind: 'model',
      stats: { triangles: 0, maxTextureSize: 0, bounds: null },
    });
    store.apply(empty);
    expect(store.getDoc(empty.result.assetId)?.data['stats']).toEqual({
      triangles: 0,
      maxTextureSize: 0,
    });
    // The importer's size report can be passed as is: estimatedBytes is not stored, nor
    // faces and levels of 1.
    const report = { width: 2048, height: 1024, faces: 1 as const, levels: 1, estimatedBytes: 8 };
    const hdr = createAssetMeta('assets/env/hall.hdr', {
      kind: 'environment',
      mapping: 'equirect',
      stats: report,
    });
    store.apply(hdr);
    expect(store.getDoc(hdr.result.assetId)?.data).toMatchObject({
      mapping: 'equirect',
      stats: { width: 2048, height: 1024 },
    });
    expect(Object.keys(store.getDoc(hdr.result.assetId)?.data['stats'] as JsonObject)).toEqual([
      'width',
      'height',
    ]);
    const ktx = createAssetMeta('assets/env/sky.ktx2', {
      kind: 'environment',
      mapping: 'cube',
      stats: { width: 512, height: 512, faces: 6, levels: 0 },
    });
    store.apply(ktx);
    expect(store.getDoc(ktx.result.assetId)?.data['stats']).toEqual({
      width: 512,
      height: 512,
      faces: 6,
    });
    store.apply(
      updateAssetMeta(ktx.result.assetId, {
        stats: { width: 256, height: 256, faces: 6, levels: 9 },
      }),
    );
    expect(store.getDoc(ktx.result.assetId)?.data['stats']).toEqual({
      width: 256,
      height: 256,
      faces: 6,
      levels: 9,
    });
    for (const id of [model.result.assetId, empty.result.assetId, hdr.result.assetId])
      expect(store.validate([id]).filter((p) => p.severity !== 'info')).toEqual([]);
    expect(store.validate([ktx.result.assetId]).filter((p) => p.severity !== 'info')).toEqual([]);
    // A malformed box is kept, so validation reports it.
    store.apply(
      updateAssetMeta(model.result.assetId, {
        stats: { bounds: { min: [0, 0], max: [1, 1, 1] } },
      }),
    );
    expect(summary(store.validate([model.result.assetId])).sort()).toEqual([
      'error schema.count /stats/bounds/min',
      'info lint.unusedAsset ',
    ]);
  });

  it('02.12 environment, image, font and data metas validate against the schema', () => {
    const store = golden();
    const inits = [
      ['assets/env/sky.ktx2', { kind: 'environment', mapping: 'cube' }, { mapping: 'cube' }],
      ['assets/env/sky2.hdr', { kind: 'environment', mapping: null }, {}],
      [
        'assets/images/a.png',
        {
          kind: 'image',
          stats: { width: 4, height: 2 },
          mipmaps: true,
          maxSize: null,
          premultiplied: true,
        },
        { mipmaps: true, stats: { width: 4, height: 2 } },
      ],
      [
        'assets/fonts/x.ttf',
        { kind: 'font', family: 'X', weight: [100, 900], style: 'italic' },
        { family: 'X', weight: [100, 900], style: 'italic' },
      ],
      ['assets/data/t.csv', { kind: 'data', columns: ['a', 'b'] }, { columns: ['a', 'b'] }],
    ] as const;
    for (const [path, init, fields] of inits) {
      const cmd = createAssetMeta(path, init);
      store.apply(cmd);
      const { format, formatVersion, id, kind, ...rest } =
        store.getDoc(cmd.result.assetId)?.data ?? {};
      expect([format, formatVersion, id, kind]).toEqual([
        'hmicraft.asset',
        1,
        cmd.result.assetId,
        init.kind,
      ]);
      expect(rest).toEqual(fields);
      expect(store.validate([cmd.result.assetId]).filter((p) => p.severity !== 'info')).toEqual([]);
    }
    expect(() => createAssetMeta('models/truck.glb', { kind: 'model' })).toThrow(
      '"models/truck.glb" is not an asset file path under assets/',
    );
    expect(() => createAssetMeta('assets/x.meta.json', { kind: 'data' })).toThrow();
    expect(() =>
      store.apply(createAssetMeta('assets/y.glb', { kind: 'model' }, { id: 'ast_car' })),
    ).toThrow('Document id "ast_car" is already used');
  });

  it('02.12 updateAssetMeta: re-imported stats are normalized, defaults removed, ids fixed', () => {
    const store = golden();
    const cmd = updateAssetMeta('ast_car', {
      stats: { triangles: 10.4, materials: ['Paint'], textureMB: 0.123 },
    });
    expect(cmd.label).toBe('Update asset stats');
    applyWithUndoCheck(store, cmd);
    expect(store.getDoc('ast_car')?.data['stats']).toEqual({
      triangles: 10,
      materials: ['Paint'],
      textureMB: 0.12,
    });
    store.apply(updateAssetMeta('ast_car', { scale: 0.01 }));
    expect(store.getDoc('ast_car')?.data['scale']).toBe(0.01);
    store.apply(updateAssetMeta('ast_car', { scale: 1 }));
    expect(store.getDoc('ast_car')?.data['scale']).toBeUndefined();
    expect(store.apply(updateAssetMeta('ast_car', { scale: undefined }))).toBeNull();
    expect(() => store.apply(updateAssetMeta('ast_car', { kind: 'image' }))).toThrow(
      '"kind" of an asset meta cannot be changed',
    );
    expect(() => store.apply(updateAssetMeta('scr_home', { x: 1 }))).toThrow('No asset "scr_home"');
  });
});

describe('02.14 glTF names of a model (Inspector pickers)', () => {
  it('02.14 modelAssetInfo and modelInfoAt, through viewport3d node paths', () => {
    const store = golden();
    const snap = store.snapshot();
    const info = {
      assetId: 'ast_car',
      hasStats: true,
      materials: ['Paint', 'Glass'],
      parts: ['Body', 'DoorFL'],
      clips: ['DoorsOpen'],
      triangles: 182340,
      textureMB: 38.5,
      maxTextureSize: null,
      bounds: null,
      scale: 1,
    };
    expect(modelAssetInfo(snap, 'ast_car')).toEqual(info);
    expect(modelInfoAt(snap, 's3d_car', 'n_car')).toEqual(info);
    expect(modelInfoAt(snap, 'scr_vehicle', 'n_vp/n_car')).toEqual(info);
    expect(modelInfoAt(snap, 'scr_vehicle', 'n_vp')).toBeUndefined();
    expect(modelInfoAt(snap, 'scr_vehicle', 'n_vp/n_cam')).toBeUndefined();
    expect(modelInfoAt(snap, 'scr_vehicle', 'n_nope/n_car')).toBeUndefined();
    expect(modelAssetInfo(snap, 'ast_logo')).toBeUndefined();
    store.apply(updateAssetMeta('ast_car', { stats: undefined }));
    expect(modelAssetInfo(store.snapshot(), 'ast_car')).toEqual({
      assetId: 'ast_car',
      hasStats: false,
      materials: [],
      parts: [],
      clips: [],
      triangles: null,
      textureMB: null,
      maxTextureSize: null,
      bounds: null,
      scale: 1,
    });
    store.apply(
      updateAssetMeta('ast_car', {
        stats: { maxTextureSize: 2048, bounds: { min: [-1, 0, -2], max: [1, 1.5, 2] } },
      }),
    );
    expect(modelAssetInfo(store.snapshot(), 'ast_car')).toMatchObject({
      maxTextureSize: 2048,
      bounds: { min: [-1, 0, -2], max: [1, 1.5, 2] },
    });
  });

  it('02.14 override keys: glTF names may contain dots', () => {
    expect(overrideKey('material', 'Paint', 'baseColor')).toBe('material.Paint.baseColor');
    expect(parseOverrideKey('material.Car.Paint.opacity')).toEqual({
      kind: 'material',
      name: 'Car.Paint',
      param: 'opacity',
    });
    expect(parseOverrideKey('part.Door FL.visible')).toEqual({
      kind: 'part',
      name: 'Door FL',
      param: 'visible',
    });
    expect(parseOverrideKey('material.Paint')).toBeNull();
    expect(parseOverrideKey('material..x')).toBeNull();
    expect(parseOverrideKey('position')).toBeNull();
    expect(identifierFrom('Sports car.glb', 'model')).toBe('Sports_car_glb');
    expect(identifierFrom('2024', 'model')).toBe('model_2024');
    expect(identifierFrom('--', 'model')).toBe('model');
  });
});

describe('04.6 viewport cameras and their quick fixes', () => {
  function withCameraLessScene(): { store: Store; sceneId: string } {
    const store = golden();
    const scene = createScene3d({ name: 'Empty', defaults: false });
    store.apply(scene);
    store.apply(
      setDocField('scr_settings', '/root/children/-', {
        id: 'n_vp2',
        type: 'viewport3d',
        name: 'vp2',
        scene: scene.result.docId,
      }),
    );
    return { store, sceneId: scene.result.docId };
  }

  it('04.6 a viewport of a scene without cameras is a warning; Add a camera fixes it', () => {
    const { store, sceneId } = withCameraLessScene();
    const problems = store.validate(['scr_settings']);
    expect(summary(problems)).toEqual(['warning ref.noCamera /root/children/3/scene']);
    expect(problems[0]).toMatchObject({ nodeId: 'n_vp2', docId: 'scr_settings' });
    const fixes = quickFixes(store.snapshot(), problems[0] as Problem);
    expect(fixes.map((f) => f.title)).toEqual(['Add a camera to the scene']);
    const fix = addCameraFix(store.snapshot(), problems[0] as Problem);
    expect(fix).not.toBeNull();
    if (fix !== null) applyWithUndoCheck(store, fix);
    expect(store.validate(['scr_settings', sceneId])).toEqual([]);
  });

  it('04.6 an unknown camera name is an error; Use the first camera removes it', () => {
    const store = golden();
    store.apply(setProps('scr_vehicle', [{ nodeId: 'n_vp', prop: 'camera', value: 'rearCam' }]));
    const problems = store.validate(['scr_vehicle']);
    expect(summary(problems)).toEqual(['error ref.unknownCamera /root/children/0/props/camera']);
    expect(quickFixes(store.snapshot(), problems[0] as Problem).map((f) => f.title)).toEqual([
      'Use the first camera',
    ]);
    const fix = useFirstCameraFix(store.snapshot(), problems[0] as Problem);
    if (fix !== null) applyWithUndoCheck(store, fix);
    expect(store.validate(['scr_vehicle'])).toEqual([]);
    // A named camera on a camera-less scene is only the error, not also the warning.
    const { store: s2 } = withCameraLessScene();
    s2.apply(setProps('scr_settings', [{ nodeId: 'n_vp2', prop: 'camera', value: 'cam' }]));
    expect(summary(s2.validate(['scr_settings']))).toEqual([
      'error ref.unknownCamera /root/children/3/props/camera',
    ]);
  });

  it('07.9 Limit to N px sets the image maxSize to the profile limit', () => {
    const store = golden();
    store.apply(setDocField('prj_drive', '/deviceProfiles/0/limits/maxTextureSize', 256));
    const problem = store.validate(['ast_logo']).find((p) => p.code === 'lint.textureTooLarge');
    expect(problem).toBeDefined();
    if (problem === undefined) return;
    expect(quickFixes(store.snapshot(), problem).map((f) => f.title)).toEqual(['Limit to 256 px']);
    const fix = limitTextureSizeFix(store.snapshot(), problem);
    if (fix !== null) applyWithUndoCheck(store, fix);
    expect(store.getDoc('ast_logo')?.data['maxSize']).toBe(256);
    expect(store.validate(['ast_logo']).filter((p) => p.code === 'lint.textureTooLarge')).toEqual(
      [],
    );
    expect(useFirstCameraFix(store.snapshot(), problem)).toBeNull();
    expect(addCameraFix(store.snapshot(), problem)).toBeNull();
  });
});

describe('02.14 generic node commands in 3D scenes', () => {
  it('02.14 insertNode keeps 2D and 3D apart and the scene node at the root', () => {
    const store = golden();
    expect(() =>
      store.apply(insertNode('scr_home', 'n_root', { id: 'n_x', type: 'camera', name: 'cam' })),
    ).toThrow('A 3d node (camera) cannot go into a 2d parent');
    expect(() =>
      store.apply(insertNode('s3d_car', 'n_scene', { id: 'n_x', type: 'rect', name: 'r' })),
    ).toThrow('A 2d node (rect) cannot go into a 3d parent');
    expect(() =>
      store.apply(insertNode('s3d_car', 'n_scene', { id: 'n_x', type: 'scene', name: 's' })),
    ).toThrow('A scene node can only be the root of its document');
    store.apply(
      insertNode('s3d_car', 'n_scene', {
        id: 'n_g',
        type: 'group3d',
        name: 'g',
        children: [{ id: 'n_l', type: 'light', name: 'l' }],
      }),
    );
    expect(store.validate(['s3d_car'])).toEqual([]);
  });

  it('02.14 grouping makes an identity group3d; duplicate and move add no x/y to 3D nodes', () => {
    const store = golden();
    const group = groupNodes('s3d_car', ['n_car', 'n_cam'], { x: 5, y: 5, id: 'n_grp' });
    applyWithUndoCheck(store, group);
    expect(node(store, 's3d_car', 'n_grp')).toEqual({
      id: 'n_grp',
      type: 'group3d',
      name: 'group',
      children: [node(store, 's3d_car', 'n_car'), node(store, 's3d_car', 'n_cam')],
    });
    expect(node(store, 's3d_car', 'n_cam')?.['props']).toEqual({
      position: [4.2, 1.4, 5],
      target: [0, 0.6, 0],
      fov: 35,
    });
    const dup = duplicateNodes('s3d_car', ['n_sun'], { offset: { x: 10, y: 10 } });
    store.apply(dup);
    expect(node(store, 's3d_car', dup.result.newIds[0] ?? '')?.['props']).toEqual({
      rotation: [-50, 30, 0],
      intensity: 2.5,
    });
    store.apply(moveNodes('s3d_car', ['n_sun'], 'n_grp', 0, { n_sun: { x: 1, y: 2 } }));
    expect(node(store, 's3d_car', 'n_sun')?.['props']).toEqual({
      rotation: [-50, 30, 0],
      intensity: 2.5,
    });
    expect(store.validate(['s3d_car'])).toEqual([]);
  });

  it('02.14 ungrouping a group3d composes its transform into the children', () => {
    const store = golden();
    store.apply(
      insertNode('s3d_car', 'n_scene', {
        id: 'n_g',
        type: 'group3d',
        name: 'g',
        props: { position: [1, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] },
        children: [
          { id: 'n_m', type: 'model', name: 'm', props: { position: [1, 0, 0] } },
          { id: 'n_b', type: 'light', name: 'b', props: { position: { $token: 'pos.light' } } },
          { id: 'n_c', type: 'camera', name: 'c' },
        ],
      }),
    );
    applyWithUndoCheck(store, ungroupNodes('s3d_car', ['n_g']));
    expect(node(store, 's3d_car', 'n_g')).toBeUndefined();
    expect(node(store, 's3d_car', 'n_m')?.['props']).toEqual({
      position: [1, 0, -2],
      rotation: [0, 90, 0],
      scale: [2, 2, 2],
    });
    // A token transform cannot be composed: the node keeps its props.
    expect(node(store, 's3d_car', 'n_b')?.['props']).toEqual({ position: { $token: 'pos.light' } });
    expect(node(store, 's3d_car', 'n_c')?.['props']).toEqual({
      position: [1, 0, 0],
      rotation: [0, 90, 0],
      scale: [2, 2, 2],
    });
  });
});

/** World matrix of a 3D node: its ancestors' literal transforms and its own, outermost first. */
function worldOf(store: Store, docId: string, nodeId: string): Mat4 {
  const data = store.getDoc(docId)?.data ?? {};
  const loc = findNode(data, nodeId);
  if (loc === undefined) throw new Error(`No node ${nodeId}`);
  let m: Mat4 = [...IDENTITY_MATRIX];
  let cur: unknown = data;
  for (const seg of loc.path) {
    cur = Array.isArray(cur) ? cur[Number(seg)] : (cur as JsonObject | undefined)?.[String(seg)];
    if (cur !== null && typeof cur === 'object' && !Array.isArray(cur))
      m = multiplyMatrices(m, transformMatrix(literalTransform((cur as JsonObject)['props'])));
  }
  return m;
}

/** The world position of a camera's target (in its parent space). */
function worldTarget(store: Store, docId: string, nodeId: string): number[] {
  const n = node(store, docId, nodeId);
  const own = transformMatrix(literalTransform(n?.['props']));
  const parent = multiplyMatrices(worldOf(store, docId, nodeId), invertAffine(own) ?? []);
  const target = (n?.['props'] as JsonObject)['target'] as Vec3;
  return transformPoint(parent, target);
}

const expectClose = (a: readonly number[], b: readonly number[]): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i] ?? 0, 3));
};

describe('02.14 moving 3D nodes keeps their world transform', () => {
  const groups = {
    id: 'n_g',
    type: 'group3d',
    name: 'g',
    props: { position: [1, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] },
    children: [
      {
        id: 'n_a',
        type: 'group3d',
        name: 'a',
        props: { position: [0, 1, 0], rotation: [0, 0, 90] },
        children: [
          {
            id: 'n_m',
            type: 'model',
            name: 'm',
            props: { position: [1, 2, 3], rotation: [10, 20, 30] },
          },
        ],
      },
      { id: 'n_b', type: 'group3d', name: 'b', props: { scale: [-1, 1, 1], position: [0, 0, 2] } },
    ],
  };

  it('02.14 into a transformed group3d and back out: transform and camera target compose', () => {
    const store = golden();
    store.apply(insertNode('s3d_car', 'n_scene', groups));
    const before = worldOf(store, 's3d_car', 'n_cam');
    const cmd = moveNodes('s3d_car', ['n_cam'], 'n_g');
    applyWithUndoCheck(store, cmd);
    expect(store.undoLabel()).toBe('Move mainCam');
    expect(node(store, 's3d_car', 'n_cam')?.['props']).toEqual({
      position: [-2.5, 0.7, 1.6],
      rotation: [0, -90, 0],
      scale: [0.5, 0.5, 0.5],
      target: [0, 0.3, -0.5],
      fov: 35,
    });
    expectClose(worldOf(store, 's3d_car', 'n_cam'), before);
    expectClose(worldTarget(store, 's3d_car', 'n_cam'), [0, 0.6, 0]);
    // Back at the root: the original props, defaults dropped again.
    store.apply(moveNodes('s3d_car', ['n_cam'], 'n_scene', 1));
    expect(node(store, 's3d_car', 'n_cam')?.['props']).toEqual({
      position: [4.2, 1.4, 5],
      target: [0, 0.6, 0],
      fov: 35,
    });
    expect(store.validate(['s3d_car'])).toEqual([]);
  });

  it('02.14 between nested groups, several nodes at once, through a mirroring parent', () => {
    const store = golden();
    store.apply(insertNode('s3d_car', 'n_scene', groups));
    const m = worldOf(store, 's3d_car', 'n_m');
    const sun = worldOf(store, 's3d_car', 'n_sun');
    // n_m leaves n_a for n_b (common ancestor n_g); n_sun comes from the root.
    applyWithUndoCheck(store, moveNodes('s3d_car', ['n_m', 'n_sun'], 'n_b'));
    expect(findNode(store.getDoc('s3d_car')?.data ?? {}, 'n_m')?.parent?.['id']).toBe('n_b');
    expectClose(worldOf(store, 's3d_car', 'n_m'), m);
    expectClose(worldOf(store, 's3d_car', 'n_sun'), sun);
    // Light props other than the transform are kept.
    expect(node(store, 's3d_car', 'n_sun')?.['props']).toMatchObject({ intensity: 2.5 });
    // Reordering inside one parent changes no transform.
    const props = node(store, 's3d_car', 'n_m')?.['props'];
    store.apply(moveNodes('s3d_car', ['n_m'], 'n_b', 2));
    expect(node(store, 's3d_car', 'n_m')?.['props']).toBe(props);
  });

  it('02.14 bound or token transforms (node or parent) are not composed: props stay as they are', () => {
    const store = golden();
    store.apply(insertNode('s3d_car', 'n_scene', groups));
    store.apply(
      setProps('s3d_car', [
        {
          nodeId: 'n_sun',
          prop: 'position',
          value: { $bind: 'param.sunPos', fallback: [0, 5, 0] },
        },
        { nodeId: 'n_cam', prop: 'target', value: { $token: 'scene.target' } },
      ]),
    );
    const sun = node(store, 's3d_car', 'n_sun')?.['props'];
    const cam = node(store, 's3d_car', 'n_cam')?.['props'];
    store.apply(moveNodes('s3d_car', ['n_sun', 'n_cam'], 'n_g'));
    expect(node(store, 's3d_car', 'n_sun')?.['props']).toBe(sun);
    expect(node(store, 's3d_car', 'n_cam')?.['props']).toBe(cam);
    // A parent whose space changes with a token transform: the moved node keeps its props.
    store.apply(setProps('s3d_car', [{ nodeId: 'n_a', prop: 'rotation', value: { $token: 'r' } }]));
    const model = node(store, 's3d_car', 'n_m')?.['props'];
    store.apply(moveNodes('s3d_car', ['n_m'], 'n_b'));
    expect(node(store, 's3d_car', 'n_m')?.['props']).toBe(model);
    // ...but a token transform on the common ancestor cancels out.
    store.apply(setProps('s3d_car', [{ nodeId: 'n_g', prop: 'scale', value: { $token: 's' } }]));
    store.apply(setProps('s3d_car', [{ nodeId: 'n_a', prop: 'rotation', value: [0, 0, 90] }]));
    const w = worldOf(store, 's3d_car', 'n_m');
    store.apply(moveNodes('s3d_car', ['n_m'], 'n_a'));
    expectClose(worldOf(store, 's3d_car', 'n_m'), w);
  });

  it('02.14 ungrouping composes a camera target too; a bound group transform is not composed', () => {
    const store = golden();
    store.apply(insertNode('s3d_car', 'n_scene', groups));
    store.apply(moveNodes('s3d_car', ['n_cam'], 'n_a'));
    const before = worldOf(store, 's3d_car', 'n_cam');
    store.apply(ungroupNodes('s3d_car', ['n_a']));
    expectClose(worldOf(store, 's3d_car', 'n_cam'), before);
    expectClose(worldTarget(store, 's3d_car', 'n_cam'), [0, 0.6, 0]);
    store.apply(
      setProps('s3d_car', [{ nodeId: 'n_g', prop: 'position', value: { $bind: 'param.p' } }]),
    );
    const cam = node(store, 's3d_car', 'n_cam')?.['props'];
    store.apply(ungroupNodes('s3d_car', ['n_g']));
    expect(node(store, 's3d_car', 'n_cam')?.['props']).toBe(cam);
  });
});

describe('02.14 3D transforms', () => {
  it('02.14 Euler XYZ degrees round-trip through rotation matrices', () => {
    for (const r of [
      [10, 20, 30],
      [-45, 60, 170],
      [0, -30, 0],
    ] as [number, number, number][]) {
      matrixToEuler(eulerToMatrix(r)).forEach((v, i) => expect(v).toBeCloseTo(r[i] ?? 0, 6));
    }
    expect(matrixToEuler(eulerToMatrix([0, 90, 0])).map((v) => Math.round(v))).toEqual([0, 90, 0]);
  });

  it('02.14 composing with the identity changes nothing; rotations compose', () => {
    const child: Transform3d = { position: [1, 2, 3], rotation: [10, 20, 30], scale: [1, 2, 3] };
    expect(
      composeTransforms({ position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] }, child),
    ).toEqual(child);
    const turned = composeTransforms(
      { position: [0, 0, 0], rotation: [0, 0, 90], scale: [1, 1, 1] },
      { position: [1, 0, 0], rotation: [0, 0, 90], scale: [1, 1, 1] },
    );
    expect(turned.position).toEqual([0, 1, 0]);
    expect(turned.rotation).toEqual([0, 0, 180]);
  });

  it('02.14 matrices: compose, invert and decompose round-trip; singular ones are refused', () => {
    const t: Transform3d = { position: [1, -2, 3], rotation: [15, -40, 70], scale: [2, 0.5, -3] };
    const m = transformMatrix(t);
    expectClose(multiplyMatrices(m, invertAffine(m) ?? []), IDENTITY_MATRIX);
    const back = decomposeMatrix(m);
    expect(back).not.toBeNull();
    // A mirror is put on the first axis (three.js), which describes the same matrix.
    expectClose(transformMatrix(back ?? t), m);
    expect(invertAffine(transformMatrix({ ...t, scale: [1, 0, 1] }))).toBeNull();
    expect(decomposeMatrix(transformMatrix({ ...t, scale: [0, 1, 1] }))).toBeNull();
    expect(transformPoint(transformMatrix({ ...t, rotation: [0, 0, 0] }), [1, 1, 1])).toEqual([
      3, -1.5, 0,
    ]);
  });
});

describe('04.6 glTF names in actions, overrides and tracks', () => {
  it('04.6 playClip/stopClip clips, material and part overrides are checked against the asset stats', () => {
    const store = golden();
    store.apply(
      setDocField('scr_vehicle', '/triggers', [
        {
          on: 'pageEnter',
          do: [
            { action: 'playClip', target: 'n_vp/n_car', clip: 'DoorsOpen' },
            { action: 'playClip', target: 'n_vp/n_car', clip: 'Wheelie' },
            { action: 'stopClip', target: 'n_vp/n_car', clip: 'Wheelie' },
            { action: 'stopClip', target: 'n_vp/n_car' },
            { action: 'playClip', target: 'n_vp/n_cam', clip: 'DoorsOpen' },
            {
              action: 'setProperty',
              target: 'n_vp/n_car',
              prop: 'part.Hood.visible',
              value: false,
            },
          ],
        },
      ]),
    );
    expect(summary(store.validate(['scr_vehicle']))).toEqual([
      'error ref.unknownClip /triggers/0/do/1/clip',
      'error ref.unknownClip /triggers/0/do/2/clip',
      'error ref.wrongNodeType /triggers/0/do/4/target',
      'error ref.unknownPart /triggers/0/do/5/prop',
    ]);
    store.apply(
      setDocField('s3d_car', '/stateGroups', [
        {
          id: 'sg_paint',
          name: 'paint',
          initial: 'red',
          states: [
            {
              name: 'red',
              overrides: [
                { target: 'n_car', prop: 'material.Paint.baseColor', value: '#FF0000FF' },
              ],
            },
            {
              name: 'blue',
              overrides: [{ target: 'n_car', prop: 'material.Chrome.metallic', value: 1 }],
            },
          ],
        },
      ]),
    );
    store.apply(
      setDocField('s3d_car', '/animations', [
        {
          name: 'open',
          durationMs: 500,
          tracks: [
            { target: 'n_car', prop: 'part.DoorFL.visible', keys: [{ t: 0, v: true }] },
            { target: 'n_car', prop: 'part.Trunk.visible', keys: [{ t: 0, v: true }] },
          ],
        },
      ]),
    );
    const problems = store.validate(['s3d_car']);
    expect(summary(problems)).toEqual([
      'error ref.unknownPart /animations/0/tracks/1/prop',
      'error ref.unknownMaterial /stateGroups/0/states/1/overrides/0/prop',
    ]);
    // Without stats the names are unknown, so nothing is reported.
    store.apply(updateAssetMeta('ast_car', { stats: undefined }));
    expect(
      store.validate(['s3d_car', 'scr_vehicle']).filter((p) => p.code !== 'ref.wrongNodeType'),
    ).toEqual([]);
  });
});
