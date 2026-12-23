import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import type { ModelInfo } from '../scene3d/player3d';
import type { SceneEngineApi } from '../scene3d/scene-engine';
import {
  registerSceneEngine,
  registerSceneView,
  type SceneViewCommands,
} from '../scene3d/scene-registry';
import { useScene3d } from '../scene3d/scene-store';
import { useEditor } from '../state/editor-store';
import { Inspector, type InspectorActions } from './Inspector';

const DOC = 's3d_car';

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
    {
      name: 'Glass',
      baseColor: '#FFFFFF80',
      metallic: 0,
      roughness: 0.05,
      emissive: '#000000FF',
      emissiveIntensity: 0,
      opacity: 0.5,
      alphaMode: 'blend',
    },
  ],
  nodes: [
    { name: 'Body', parent: null },
    { name: 'DoorFL', parent: 'Body' },
  ],
  clips: [{ name: 'OpenDoor', durationMs: 1200 }],
  triangles: 5000,
};

function makeDocs() {
  return [
    {
      id: DOC,
      kind: 'scene3d',
      path: 'scenes/car.scene3d.json',
      data: {
        name: 'Car',
        params: { paint: { type: 'color', default: '#B01E23FF' } },
        root: {
          id: 'n_scene',
          type: 'scene',
          name: 'scene',
          props: { envMap: 'ast_env', background: 'color' },
          children: [
            {
              id: 'n_car',
              type: 'model',
              name: 'car',
              props: {
                asset: 'ast_car',
                position: [1, 2, 3],
                'material.Glass.opacity': 0.4,
                'material.Paint.baseColor': { $bind: 'param.paint' },
                'part.DoorFL.visible': false,
                'part.DoorFL.rotation': [0, -40, 0],
                'material.Chrome.metallic': 1,
              },
            },
            { id: 'n_car2', type: 'model', name: 'car2', props: { position: [1, 0, 3] } },
            {
              id: 'n_cam',
              type: 'camera',
              name: 'mainCam',
              props: { fov: 35, target: [0, 0.6, 0] },
            },
            { id: 'n_sun', type: 'light', name: 'sun', props: { kind: 'directional' } },
            { id: 'n_spot', type: 'light', name: 'spot', props: { kind: 'spot' } },
          ],
        },
      },
    },
    {
      id: 's3d_other',
      kind: 'scene3d',
      path: 'scenes/other.scene3d.json',
      data: { name: 'Other' },
    },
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
              scene: DOC,
              params: {},
              props: { camera: 'mainCam' },
            },
          ],
        },
      },
    },
    {
      id: 'ast_car',
      kind: 'asset',
      path: 'assets/models/car.glb.meta.json',
      data: {
        kind: 'model',
        stats: {
          triangles: 5000,
          materials: ['Paint', 'Glass'],
          nodes: ['Body', 'DoorFL'],
          clips: ['OpenDoor'],
        },
      },
    },
    {
      id: 'ast_env',
      kind: 'asset',
      path: 'assets/env/studio.hdr.meta.json',
      data: { kind: 'environment' },
    },
    {
      id: 'ast_env2',
      kind: 'asset',
      path: 'assets/env/sky.hdr.meta.json',
      data: { kind: 'environment' },
    },
    {
      id: 'ast_img',
      kind: 'asset',
      path: 'assets/images/a.png.meta.json',
      data: { kind: 'image' },
    },
  ];
}

function fakeActions() {
  return {
    setProps: vi.fn(),
    breakCoalescing: vi.fn(),
    renameNode: vi.fn(),
    setNodeField: vi.fn(),
    setParam: vi.fn(),
    openDoc: vi.fn(),
    componentParams: vi.fn((id: string) =>
      id === DOC ? { paint: { type: 'color', default: '#B01E23FF' } } : {},
    ),
    components: () => [],
    imageAssets: () => [],
    setBehavior: vi.fn(),
    exposeAsParam: vi.fn(),
    valueKindSources: () => ({
      tokensFor: () => [],
      stringKeys: () => [],
      addStringKey: vi.fn(),
      checkBinding: () => [],
    }),
  };
}

function fakeEngine(): SceneEngineApi & Record<string, ReturnType<typeof vi.fn>> {
  return {
    docId: DOC,
    has3d: () => true,
    nodePath: (id: string) => `root/${DOC}@0/${id}`,
    displayed: () => undefined,
    modelInfo: vi.fn((id: string) => (id === 'n_car' ? INFO : null)),
    previewClip: vi.fn(),
    bounds: () => null,
  } as unknown as SceneEngineApi & Record<string, ReturnType<typeof vi.fn>>;
}

function setup(selection: string[], opts: { docId?: string; engine?: boolean } = {}) {
  const docs = makeDocs();
  const session = {
    store: {
      readOnly: false,
      getDoc: (id: string) => docs.find((d) => d.id === id),
      listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
    },
  } as unknown as ProjectSession;
  const docId = opts.docId ?? DOC;
  useEditor.setState({
    session,
    activeDocId: docId,
    revision: 0,
    pinned: {},
    docViews: { [docId]: { view: null, selection, scope: null } },
  });
  const engine = fakeEngine();
  if (opts.engine !== false) registerSceneEngine(DOC, engine);
  const actions = fakeActions();
  const view = render(<Inspector actions={actions as unknown as InspectorActions} />);
  return { actions, engine, ...view };
}

const row = (prop: string) => document.querySelector(`[data-prop="${prop}"]`) as HTMLElement;

function fakeSceneView(): SceneViewCommands {
  return {
    frameSelection: vi.fn(),
    toggleViewThrough: vi.fn(),
    setGizmo: vi.fn(),
    toggleSpace: vi.fn(),
    cut: vi.fn(),
    copy: vi.fn(),
    paste: vi.fn(),
    duplicateSelection: vi.fn(),
    deleteSelection: vi.fn(),
    selectAll: vi.fn(),
    group: vi.fn(),
    ungroup: vi.fn(),
    selectedCamera: vi.fn(() => null),
    viewThroughSelected: vi.fn(),
  };
}

function editNumber(input: HTMLElement, value: string) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

afterEach(() => {
  cleanup();
  registerSceneEngine(DOC, null);
  registerSceneView(DOC, null);
  useScene3d.getState().reset();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

describe('07.6 / 07.14 Inspector: 3D Transform', () => {
  it('edits one component of a vec3 and keeps the others', () => {
    const { actions } = setup(['n_car']);
    expect(screen.getByRole('heading', { name: 'model' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '3D Transform' })).toBeTruthy();
    const pos = within(row('position'));
    expect((pos.getByRole('textbox', { name: 'X' }) as HTMLInputElement).value).toBe('1');
    editNumber(pos.getByRole('textbox', { name: 'Y' }), '5');
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_car', prop: 'position', value: [1, 5, 3] }],
      'Change position',
      expect.any(String),
    );
    expect(actions.breakCoalescing).toHaveBeenCalled();
    // Defaults show for unset props.
    expect(
      (within(row('scale')).getByRole('textbox', { name: 'Z' }) as HTMLInputElement).value,
    ).toBe('1');
  });

  it('shows mixed components as empty for several nodes and edits each node', () => {
    const { actions } = setup(['n_car', 'n_car2']);
    const pos = within(row('position'));
    expect((pos.getByRole('textbox', { name: 'X' }) as HTMLInputElement).value).toBe('1');
    expect((pos.getByRole('textbox', { name: 'Y' }) as HTMLInputElement).value).toBe('');
    editNumber(pos.getByRole('textbox', { name: 'X' }), '7');
    expect(actions.setProps.mock.calls.at(-1)![1]).toEqual([
      { nodeId: 'n_car', prop: 'position', value: [7, 2, 3] },
      { nodeId: 'n_car2', prop: 'position', value: [7, 0, 3] },
    ]);
  });
});

describe('07.14 Inspector: model materials, parts and clips', () => {
  it('shows glTF values greyed until overridden, and writes material.<name>.<param>', () => {
    const { actions } = setup(['n_car']);
    expect(screen.getByText(/5,000 triangles/)).toBeTruthy();
    const rough = row('material.Paint.roughness');
    expect(rough.classList.contains('gltf-inherited')).toBe(true);
    const input = within(rough).getByRole('textbox', { name: 'roughness' }) as HTMLInputElement;
    expect(input.value).toBe('0.3');
    editNumber(input, '0.6');
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_car', prop: 'material.Paint.roughness', value: 0.6 }],
      'Change material.Paint.roughness',
      expect.any(String),
    );
    expect(
      (within(row('material.Glass.alphaMode')).getByRole('combobox') as HTMLSelectElement).value,
    ).toBe('blend');
  });

  it('shows overrides in full with a reset, and bindings read-only', () => {
    const { actions } = setup(['n_car']);
    const opacity = row('material.Glass.opacity');
    expect(opacity.classList.contains('gltf-inherited')).toBe(false);
    expect(
      (within(opacity).getByRole('textbox', { name: 'opacity' }) as HTMLInputElement).value,
    ).toBe('0.4');
    fireEvent.click(within(opacity).getByRole('button', { name: 'Reset material.Glass.opacity' }));
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_car', prop: 'material.Glass.opacity', value: undefined }],
      'Reset material.Glass.opacity',
    );
    expect(row('material.Paint.baseColor').textContent).toContain('param.paint');
    expect(screen.getByRole('note').textContent).toContain('material.Chrome.metallic');
  });

  it('toggles part visibility and selects parts', () => {
    const { actions } = setup(['n_car']);
    const door = screen.getByRole('checkbox', { name: 'DoorFL visible' }) as HTMLInputElement;
    expect(door.checked).toBe(false);
    expect(
      (screen.getByRole('checkbox', { name: 'Body visible' }) as HTMLInputElement).checked,
    ).toBe(true);
    fireEvent.click(door);
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_car', prop: 'part.DoorFL.visible', value: true }],
      'Show part',
      expect.any(String),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Body' }));
    expect(useScene3d.getState().part[DOC]).toEqual({ nodeId: 'n_car', name: 'Body' });
    expect(screen.getByRole('heading', { name: 'Part · Body' })).toBeTruthy();
  });

  it('edits part transform overrides relative to the glTF node, identity greyed', () => {
    const { actions } = setup(['n_car']);
    // Collapsed until asked for; a moved part is marked.
    expect(row('part.Body.position')).toBeNull();
    expect(screen.getByTitle('Moved by part transform overrides')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Body transform' }));
    const pos = row('part.Body.position');
    expect(pos.classList.contains('gltf-inherited')).toBe(true);
    expect((within(pos).getByRole('textbox', { name: 'X' }) as HTMLInputElement).value).toBe('0');
    expect(
      (within(row('part.Body.scale')).getByRole('textbox', { name: 'Y' }) as HTMLInputElement)
        .value,
    ).toBe('1');
    editNumber(within(pos).getByRole('textbox', { name: 'Y' }), '0.25');
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_car', prop: 'part.Body.position', value: [0, 0.25, 0] }],
      'Change part.Body.position',
      expect.any(String),
    );
    // A set override shows in full with a reset that removes it.
    fireEvent.click(screen.getByRole('button', { name: 'DoorFL transform' }));
    const rot = row('part.DoorFL.rotation');
    expect(rot.classList.contains('gltf-inherited')).toBe(false);
    expect((within(rot).getByRole('textbox', { name: 'Y' }) as HTMLInputElement).value).toBe('-40');
    fireEvent.click(within(rot).getByRole('button', { name: 'Reset part.DoorFL.rotation' }));
    expect(actions.setProps).toHaveBeenLastCalledWith(
      DOC,
      [{ nodeId: 'n_car', prop: 'part.DoorFL.rotation', value: undefined }],
      'Reset part.DoorFL.rotation',
    );
  });

  it('shows the transform overrides of the selected part with its visibility', () => {
    setup(['n_car']);
    fireEvent.click(screen.getByRole('button', { name: 'DoorFL' }));
    const section = screen.getByRole('heading', { name: 'Part · DoorFL' }).closest('section')!;
    for (const t of ['visible', 'position', 'rotation', 'scale'])
      expect(section.querySelector(`[data-prop="part.DoorFL.${t}"]`)).not.toBeNull();
  });

  it('labels the glTF base color texture when the model info names it', () => {
    setup(['n_car']);
    const map = within(row('material.Paint.baseColorMap')).getByRole('combobox');
    expect((map as HTMLSelectElement).options[0]!.textContent).toBe('(from glTF)');
    cleanup();
    const info = {
      ...INFO,
      materials: INFO.materials.map((m) =>
        m.name === 'Paint' ? { ...m, baseColorTexture: 'paint_albedo' } : m,
      ),
    };
    const { engine } = setup(['n_car']);
    vi.mocked(engine.modelInfo).mockImplementation((id: string) => (id === 'n_car' ? info : null));
    cleanup();
    render(<Inspector actions={fakeActions() as unknown as InspectorActions} />);
    const labelled = within(row('material.Paint.baseColorMap')).getByRole('combobox');
    expect((labelled as HTMLSelectElement).options[0]!.textContent).toBe(
      '(from glTF: paint_albedo)',
    );
  });

  it('previews clips with a play button', () => {
    const { engine } = setup(['n_car']);
    fireEvent.click(screen.getByRole('button', { name: 'Preview OpenDoor' }));
    expect(engine.previewClip).toHaveBeenCalledWith('n_car', 'OpenDoor');
    expect(screen.getByText('1.20 s')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop OpenDoor' }));
    expect(engine.previewClip).toHaveBeenLastCalledWith('n_car', null);
  });

  it('falls back to the asset stats without a scene engine', () => {
    setup(['n_car'], { engine: false });
    expect(screen.getByText(/glTF values appear once the model has loaded/)).toBeTruthy();
    expect(row('material.Paint.roughness')).not.toBeNull();
    expect(screen.getByRole('checkbox', { name: 'DoorFL visible' })).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Preview OpenDoor' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('07.14 Inspector: camera, light, environment', () => {
  it('edits camera props and the look-at target, and views through the camera', () => {
    const { actions } = setup(['n_cam']);
    registerSceneView(DOC, fakeSceneView());
    cleanup();
    render(<Inspector actions={actions as unknown as InspectorActions} />);
    expect(screen.getByRole('heading', { name: 'Camera' })).toBeTruthy();
    expect((screen.getByRole('textbox', { name: 'fov' }) as HTMLInputElement).value).toBe('35');
    expect(screen.queryByRole('textbox', { name: 'orthoHeight' })).toBeNull();
    expect(
      (within(row('target')).getByRole('textbox', { name: 'Y' }) as HTMLInputElement).value,
    ).toBe('0.6');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_cam', prop: 'target', value: null }],
      'Clear camera target',
      expect.any(String),
    );
    fireEvent.click(screen.getByRole('button', { name: 'View through this camera' }));
    expect(useScene3d.getState().viewThrough[DOC]).toBe('n_cam');
  });

  it('shows the props of the light kind', () => {
    setup(['n_spot']);
    expect(screen.getByRole('textbox', { name: 'spotAngle' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'penumbra' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'range' })).toBeTruthy();
    cleanup();
    setup(['n_sun']);
    expect(screen.getByRole('textbox', { name: 'intensity' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'spotAngle' })).toBeNull();
  });

  it('edits the environment on the scene root', () => {
    const { actions } = setup(['n_scene']);
    expect(screen.getByRole('heading', { name: 'Environment' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '3D Transform' })).toBeNull();
    const env = screen.getByRole('combobox', { name: 'envMap' }) as HTMLSelectElement;
    expect(env.value).toBe('ast_env');
    expect([...env.options].map((o) => o.textContent)).toEqual([
      '(none)',
      'env/sky.hdr',
      'env/studio.hdr',
    ]);
    fireEvent.change(env, { target: { value: 'ast_env2' } });
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_scene', prop: 'envMap', value: 'ast_env2' }],
      'Change envMap',
      expect.any(String),
    );
    fireEvent.change(env, { target: { value: '__none' } });
    expect(actions.setProps.mock.calls.at(-1)![1]).toEqual([
      { nodeId: 'n_scene', prop: 'envMap', value: null },
    ]);
    expect(screen.getByRole('textbox', { name: 'backgroundColor' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'backgroundBlur' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'envIntensity' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'envRotation' })).toBeTruthy();
  });
});

describe('02.6.13 Inspector: Viewport', () => {
  it('picks the scene, the camera by name and rendering settings', () => {
    const { actions } = setup(['n_vp'], { docId: 'scr_vehicle', engine: false });
    expect(screen.getByRole('heading', { name: 'Viewport' })).toBeTruthy();
    const scene = screen.getByRole('combobox', { name: 'Scene' }) as HTMLSelectElement;
    expect(scene.value).toBe(DOC);
    fireEvent.change(scene, { target: { value: 's3d_other' } });
    expect(actions.setNodeField).toHaveBeenCalledWith('scr_vehicle', 'n_vp', 'scene', 's3d_other');
    fireEvent.click(screen.getByRole('button', { name: 'Open the scene' }));
    expect(actions.openDoc).toHaveBeenCalledWith(DOC);
    const camera = screen.getByRole('combobox', { name: 'camera' }) as HTMLSelectElement;
    expect(camera.value).toBe('mainCam');
    expect([...camera.options].map((o) => o.textContent)).toEqual([
      '(first camera: mainCam)',
      'mainCam',
    ]);
    fireEvent.change(camera, { target: { value: '' } });
    expect(actions.setProps).toHaveBeenCalledWith(
      'scr_vehicle',
      [{ nodeId: 'n_vp', prop: 'camera', value: '' }],
      'Change camera',
      expect.any(String),
    );
    for (const name of ['toneMapping', 'renderMode'])
      expect(screen.getByRole('combobox', { name })).toBeTruthy();
    for (const name of ['exposure', 'renderScale'])
      expect(screen.getByRole('textbox', { name })).toBeTruthy();
    for (const name of ['antialias', 'transparent'])
      expect(screen.getByRole('checkbox', { name })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Scene params' })).toBeTruthy();
    const paint = screen.getByRole('textbox', { name: 'paint' }) as HTMLInputElement;
    expect(paint.value).toBe('#B01E23FF');
    fireEvent.focus(paint);
    fireEvent.change(paint, { target: { value: '#00FF00' } });
    fireEvent.blur(paint);
    expect(actions.setParam).toHaveBeenCalledWith(
      'scr_vehicle',
      'n_vp',
      'params',
      'paint',
      '#00FF00FF',
      true,
    );
  });
});
