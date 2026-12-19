import type { Doc } from '@hmicraft/model';
import { describe, expect, it } from 'vitest';

import {
  danglingOverrides,
  gltfMaterialValue,
  gltfRows,
  materialKey,
  modelContents,
  modelStatsOf,
  partKey,
} from './model-info';
import type { ModelInfo } from './player3d';
import { as3d, asVec3, readRenderStats, statsFromRender } from './player3d';
import {
  assetOptions,
  baseName,
  cameraNodes,
  newNode3d,
  transformable,
  viewportAspects,
} from './scene-nodes';
import { budgetStatus, formatCount, formatMB } from './stats';
import type { NodeData } from '../project/nodes';
import type { Player } from '@hmicraft/runtime-core';

const INFO: ModelInfo = {
  materials: [
    {
      name: 'Paint',
      baseColor: '#B01E23FF',
      metallic: 0.8,
      roughness: 0.3,
      emissive: '#000000FF',
      emissiveIntensity: 0,
      opacity: 1,
      alphaMode: 'opaque',
    },
  ],
  nodes: [
    { name: 'Body', parent: null },
    { name: 'DoorFL', parent: 'Body' },
    { name: 'Handle', parent: 'DoorFL' },
    { name: 'Wheel', parent: null },
  ],
  clips: [{ name: 'OpenDoor', durationMs: 1200 }],
  triangles: 5000,
};

describe('07.14 glTF contents of model nodes', () => {
  it('lists glTF nodes in tree order with depths', () => {
    expect(gltfRows(INFO.nodes)).toEqual([
      { name: 'Body', depth: 0 },
      { name: 'DoorFL', depth: 1 },
      { name: 'Handle', depth: 2 },
      { name: 'Wheel', depth: 0 },
    ]);
  });

  it('treats unknown parents, self-parents and cycles as roots', () => {
    expect(
      gltfRows([
        { name: 'A', parent: 'B' },
        { name: 'B', parent: 'A' },
        { name: 'C', parent: 'missing' },
        { name: 'D', parent: 'D' },
      ]).map((r) => r.name),
    ).toEqual(['C', 'D', 'A', 'B']);
  });

  it('prefers the loaded model info and falls back to the asset stats', () => {
    const loaded = modelContents(INFO, null)!;
    expect(loaded.loaded).toBe(true);
    expect(loaded.materials[0]!.gltf?.metallic).toBe(0.8);
    expect(loaded.clips).toEqual([{ name: 'OpenDoor', durationMs: 1200 }]);
    const stats = modelStatsOf({
      kind: 'model',
      stats: { triangles: 10, materials: ['Paint', 3], nodes: ['Body'], clips: ['Idle'] },
    });
    expect(stats).toEqual({
      triangles: 10,
      materials: ['Paint'],
      nodes: ['Body'],
      clips: ['Idle'],
    });
    const fromStats = modelContents(null, stats)!;
    expect(fromStats.loaded).toBe(false);
    expect(fromStats.materials).toEqual([{ name: 'Paint', gltf: null }]);
    expect(fromStats.clips).toEqual([{ name: 'Idle', durationMs: null }]);
    expect(modelContents(null, null)).toBeNull();
    expect(modelStatsOf({ kind: 'model' })).toBeNull();
  });

  it('builds override keys and reads glTF values', () => {
    expect(materialKey('Paint', 'baseColor')).toBe('material.Paint.baseColor');
    expect(partKey('DoorFL', 'visible')).toBe('part.DoorFL.visible');
    expect(gltfMaterialValue(INFO.materials[0]!, 'roughness')).toBe(0.3);
    expect(gltfMaterialValue(INFO.materials[0]!, 'baseColorMap')).toBeUndefined();
    expect(gltfMaterialValue(null, 'roughness')).toBeUndefined();
  });

  it('reports overrides of names the model lacks', () => {
    const c = modelContents(INFO, null)!;
    expect(
      danglingOverrides(
        {
          asset: 'ast_car',
          'material.Paint.baseColor': '#fff',
          'material.Chrome.metallic': 1,
          'part.DoorFL.visible': false,
          'part.Trunk.visible': false,
        },
        c,
      ),
    ).toEqual(['material.Chrome.metallic', 'part.Trunk.visible']);
  });
});

describe('07.14 player 3D adapter and stats', () => {
  it('uses the player 3D methods only when all exist', () => {
    const base = { load() {}, step() {} };
    expect(as3d(base as unknown as Player)).toBeNull();
    const full = {
      ...base,
      setEditorCamera() {},
      setEditorAids() {},
      pick3d: () => [],
      getBounds3d: () => null,
      getView3d: () => null,
      getModelInfo: () => null,
      previewClip() {},
    };
    expect(as3d(full as unknown as Player)).toBe(full);
    expect(as3d(null)).toBeNull();
  });

  it('reads render stats from render() results and frameStats()', () => {
    expect(statsFromRender({ nodes: 3, updates: 0, drawCalls: 2 })).toBeNull();
    expect(
      statsFromRender({
        nodes: 3,
        updates: 0,
        drawCalls: 7,
        triangles: 1200,
        textureMB: 4.5,
        viewports3d: 1,
      }),
    ).toEqual({
      triangles: 1200,
      drawCalls: 7,
      textureMB: 4.5,
      viewports3d: 1,
    });
    expect(readRenderStats({})).toBeNull();
    expect(
      readRenderStats({ frameStats: () => ({ drawCalls: 3, triangles: 9, textureMB: 1 }) }),
    ).toEqual({
      drawCalls: 3,
      triangles: 9,
      textureMB: 1,
    });
  });

  it('accepts only finite literal vec3 values', () => {
    expect(asVec3([1, 2, 3])).toEqual([1, 2, 3]);
    expect(asVec3([1, 2])).toBeNull();
    expect(asVec3({ $bind: 'x' })).toBeNull();
    expect(asVec3([1, NaN, 3])).toBeNull();
  });

  it('rates the frame against the device budget', () => {
    expect(budgetStatus(null, { maxTriangles: 10 }).level).toBe('none');
    expect(budgetStatus({ triangles: 1, drawCalls: 1, textureMB: 1 }, undefined)).toEqual({
      level: 'none',
      label: 'No budget',
      details: [],
    });
    const ok = budgetStatus(
      { triangles: 120000, drawCalls: 10, textureMB: 20 },
      { maxTriangles: 300000, textureMemoryMB: 256 },
    );
    expect(ok.level).toBe('ok');
    expect(ok.label).toBe('Within budget');
    expect(ok.details).toEqual(['triangles 120k / 300k (40%)', 'textures 20 MB / 256 MB (8%)']);
    expect(
      budgetStatus({ triangles: 250000, drawCalls: 1, textureMB: 1 }, { maxTriangles: 300000 })
        .level,
    ).toBe('near');
    const over = budgetStatus(
      { triangles: 1, drawCalls: 1, textureMB: 300 },
      { maxTriangles: 300000, textureMemoryMB: 256 },
    );
    expect(over.level).toBe('over');
    expect(over.label).toBe('Over budget');
  });

  it('formats counts and sizes', () => {
    expect(formatCount(950)).toBe('950');
    expect(formatCount(12345)).toBe('12.3k');
    expect(formatCount(2500000)).toBe('2.5M');
    expect(formatMB(4.56)).toBe('4.6 MB');
    expect(formatMB(256)).toBe('256 MB');
  });
});

describe('07.14 scene tree helpers', () => {
  const root: NodeData = {
    id: 'n_scene',
    type: 'scene',
    name: 'scene',
    children: [
      {
        id: 'n_rig',
        type: 'group3d',
        name: 'rig',
        children: [
          { id: 'n_car', type: 'model', name: 'car' },
          { id: 'n_cam2', type: 'camera', name: 'chase' },
        ],
      },
      { id: 'n_cam', type: 'camera', name: 'main' },
    ],
  };

  it('lists cameras in tree order', () => {
    expect(cameraNodes(root).map((c) => c.name)).toEqual(['chase', 'main']);
    expect(cameraNodes(null)).toEqual([]);
  });

  it('keeps transformable nodes whose ancestors are not also selected', () => {
    expect(transformable(root, ['n_car', 'n_rig', 'n_scene'])).toEqual(['n_rig']);
    expect(transformable(root, ['n_cam', 'n_car'])).toEqual(['n_cam', 'n_car']);
  });

  it('finds the viewports that show a scene and their aspect', () => {
    const docs = [
      {
        id: 'scr_vehicle',
        kind: 'screen',
        path: 'screens/vehicle.screen.json',
        data: {
          name: 'Vehicle',
          root: {
            id: 'n_root',
            type: 'group',
            name: 'root',
            children: [
              {
                id: 'n_vp',
                type: 'viewport3d',
                name: 'carView',
                scene: 's3d_car',
                props: { width: 800, height: 400 },
              },
              { id: 'n_vp2', type: 'viewport3d', name: 'other', scene: 's3d_x' },
              {
                id: 'n_vp3',
                type: 'viewport3d',
                name: 'small',
                scene: 's3d_car',
                props: { width: 'fill' },
              },
            ],
          },
        },
      },
    ] as unknown as Doc[];
    expect(viewportAspects(docs, 's3d_car')).toEqual([
      { label: 'Vehicle › carView', aspect: 2 },
      { label: 'Vehicle › small', aspect: 640 / 360 },
    ]);
  });

  it('lists assets of a kind by path', () => {
    const docs = [
      {
        id: 'ast_b',
        kind: 'asset',
        path: 'assets/env/b.hdr.meta.json',
        data: { kind: 'environment' },
      },
      {
        id: 'ast_a',
        kind: 'asset',
        path: 'assets/env/a.hdr.meta.json',
        data: { kind: 'environment' },
      },
      {
        id: 'ast_m',
        kind: 'asset',
        path: 'assets/models/car.glb.meta.json',
        data: { kind: 'model' },
      },
    ] as unknown as Doc[];
    expect(assetOptions(docs, 'environment')).toEqual([
      { id: 'ast_a', label: 'env/a.hdr' },
      { id: 'ast_b', label: 'env/b.hdr' },
    ]);
  });

  it('creates new 3D nodes for the Add menu', () => {
    expect(newNode3d('group3d', 'n_1', 'group')).toEqual({
      id: 'n_1',
      type: 'group3d',
      name: 'group',
      props: {},
    });
    expect(newNode3d('model', 'n_2', 'model', { asset: 'ast_car' }).props).toEqual({
      asset: 'ast_car',
    });
    const cam = newNode3d('camera', 'n_3', 'camera', {
      view: { position: [1.23456, 2, 3], target: [0, 0.5, 0], fov: 40 },
    });
    expect(cam.props).toEqual({ position: [1.235, 2, 3], target: [0, 0.5, 0], fov: 40 });
    expect(
      newNode3d('spot', 'n_4', 'spotLight', {
        view: { position: [0, 0, 5], target: [1, 0, 0], fov: 45 },
      }).props,
    ).toEqual({
      kind: 'spot',
      position: [1, 3, 0],
      rotation: [-90, 0, 0],
      intensity: 2,
    });
    expect(newNode3d('directional', 'n_5', 'sun').props?.kind).toBe('directional');
    expect(baseName('directional')).toBe('sun');
    expect(baseName('point')).toBe('pointLight');
    expect(baseName('group3d')).toBe('group');
    expect(baseName('camera')).toBe('camera');
  });
});
