import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import type { SceneEngineApi } from '../scene3d/scene-engine';
import { registerSceneEngine } from '../scene3d/scene-registry';
import { useScene3d } from '../scene3d/scene-store';
import { useEditor } from '../state/editor-store';
import { LayersPanel, gltfChildren, type LayersActions } from './LayersPanel';

const DOC = 's3d_car';

function setup(opts: { engine?: boolean } = {}) {
  const docs = [
    {
      id: DOC,
      kind: 'scene3d',
      path: 'scenes/car.scene3d.json',
      data: {
        name: 'Car',
        root: {
          id: 'n_scene',
          type: 'scene',
          name: 'scene',
          children: [
            {
              id: 'n_car',
              type: 'model',
              name: 'car',
              props: {
                asset: 'ast_car',
                'part.DoorFL.visible': false,
                'part.Wheel.rotation': [0, 0, 30],
              },
            },
            { id: 'n_cam', type: 'camera', name: 'mainCam' },
          ],
        },
      },
    },
    {
      id: 'ast_car',
      kind: 'asset',
      path: 'assets/models/car.glb.meta.json',
      data: { kind: 'model', stats: { nodes: ['Body', 'DoorFL', 'Wheel'] } },
    },
  ];
  const session = {
    store: {
      readOnly: false,
      getDoc: (id: string) => docs.find((d) => d.id === id),
      listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
    },
  } as unknown as ProjectSession;
  useEditor.setState({
    session,
    activeDocId: DOC,
    revision: 0,
    docViews: { [DOC]: { view: null, selection: [], scope: null } },
  });
  if (opts.engine !== false)
    registerSceneEngine(DOC, {
      docId: DOC,
      has3d: () => true,
      nodePath: (id: string) => id,
      displayed: () => undefined,
      bounds: () => null,
      previewClip: () => {},
      modelInfo: (id: string) =>
        id === 'n_car'
          ? {
              materials: [],
              nodes: [
                { name: 'Body', parent: null },
                { name: 'DoorFL', parent: 'Body' },
                { name: 'Wheel', parent: null },
              ],
              clips: [],
              triangles: 1,
            }
          : null,
    } as SceneEngineApi);
  const actions: LayersActions = {
    renameNode: vi.fn(),
    setEditorFlags: vi.fn(),
    moveNodes: vi.fn(),
  };
  render(<LayersPanel actions={actions} />);
  return { actions };
}

const rowOf = (name: string) =>
  screen.getAllByRole('treeitem').find((r) => r.querySelector('.name')?.textContent === name)!;

afterEach(() => {
  cleanup();
  registerSceneEngine(DOC, null);
  useScene3d.getState().reset();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

describe('07.14 Layers: glTF-internal nodes of models', () => {
  it('expands a model into read-only glTF rows in tree order', () => {
    setup();
    const car = rowOf('car');
    expect(car.textContent).toContain('car.glb');
    expect(screen.queryByText('DoorFL')).toBeNull();
    fireEvent.click(car.querySelector('button.twisty')!);
    const parts = screen.getAllByRole('treeitem').filter((r) => r.classList.contains('gltf-row'));
    expect(parts.map((r) => r.querySelector('.name')!.textContent)).toEqual([
      'Body',
      'DoorFL',
      'Wheel',
    ]);
    expect(parts.every((r) => r.getAttribute('aria-readonly') === 'true')).toBe(true);
    expect(parts.every((r) => !r.draggable)).toBe(true);
    // Nested glTF nodes are indented below their parent.
    expect(parseInt(parts[1]!.style.paddingLeft)).toBeGreaterThan(
      parseInt(parts[0]!.style.paddingLeft),
    );
    // A part hidden by an override is marked, and so is one moved by a transform override.
    expect(parts[1]!.classList.contains('hidden')).toBe(true);
    expect(parts[2]!.querySelector('[title="Moved by part transform overrides"]')).not.toBeNull();
    expect(parts[0]!.querySelector('.layer-badge')).toBeNull();
  });

  it('selects a part (and its model) for part overrides; selecting a node clears it', () => {
    setup();
    fireEvent.click(rowOf('car').querySelector('button.twisty')!);
    fireEvent.click(rowOf('DoorFL'));
    expect(useEditor.getState().docViews[DOC]?.selection).toEqual(['n_car']);
    expect(useScene3d.getState().part[DOC]).toEqual({ nodeId: 'n_car', name: 'DoorFL' });
    expect(rowOf('DoorFL').getAttribute('aria-selected')).toBe('true');
    expect(rowOf('car').classList.contains('part-parent')).toBe(true);
    fireEvent.click(rowOf('mainCam'));
    expect(useScene3d.getState().part[DOC]).toBeNull();
    expect(rowOf('DoorFL').getAttribute('aria-selected')).toBe('false');
  });

  it('uses the asset stats (flat) before the model has loaded', () => {
    setup({ engine: false });
    fireEvent.click(rowOf('car').querySelector('button.twisty')!);
    const parts = screen.getAllByRole('treeitem').filter((r) => r.classList.contains('gltf-row'));
    expect(parts).toHaveLength(3);
    expect(new Set(parts.map((r) => r.style.paddingLeft)).size).toBe(1);
  });

  it('lists no glTF children for other node types', () => {
    expect(
      gltfChildren({ id: 'n', type: 'camera', name: 'c' }, undefined, () => undefined),
    ).toEqual([]);
  });
});
