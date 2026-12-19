/**
 * Inspector 3D P1 (07 § 7.6, 07 § 7.14): shadows (light, model, scene catcher), behaviors
 * (`orbit`, `pickable`) and the viewport's bloom, with unset values greyed; the scene tab's
 * viewport look; trigger events of 3D nodes.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import { viewportLook } from '../scene3d/viewport-look';
import { useEditor } from '../state/editor-store';
import { Inspector, type InspectorActions } from './Inspector';
import { nodeEvents } from './triggers-schema';

const DOC = 's3d_car';

function makeDocs() {
  return [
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
            { id: 'n_car', type: 'model', name: 'car', props: { receiveShadow: true } },
            {
              id: 'n_cam',
              type: 'camera',
              name: 'cam',
              props: { target: [0, 0, 0] },
              behaviors: { orbit: { maxDistance: 9 } },
            },
            { id: 'n_cam2', type: 'camera', name: 'cam2' },
            { id: 'n_sun', type: 'light', name: 'sun', props: { kind: 'directional' } },
            {
              id: 'n_key',
              type: 'light',
              name: 'key',
              props: { castShadow: true, shadowMapSize: 1024 },
            },
            { id: 'n_bulb', type: 'light', name: 'bulb', props: { kind: 'point' } },
          ],
        },
      },
    },
    {
      id: 'scr_a',
      kind: 'screen',
      path: 'screens/a.screen.json',
      data: {
        name: 'A',
        root: {
          id: 'n_root',
          type: 'group',
          name: 'root',
          children: [
            { id: 'n_vp', type: 'viewport3d', name: 'carView', scene: DOC, props: {} },
            {
              id: 'n_vp2',
              type: 'viewport3d',
              name: 'glow',
              scene: DOC,
              props: { toneMapping: 'agx', exposure: 1.4, bloom: { strength: 2 } },
            },
          ],
        },
      },
    },
  ];
}

function setup(selection: string[], docId = DOC) {
  const docs = makeDocs();
  const session = {
    store: {
      readOnly: false,
      getDoc: (id: string) => docs.find((d) => d.id === id),
      listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
    },
  } as unknown as ProjectSession;
  useEditor.setState({
    session,
    activeDocId: docId,
    revision: 0,
    pinned: {},
    docViews: { [docId]: { view: null, selection, scope: null } },
  });
  const actions = {
    setProps: vi.fn(),
    breakCoalescing: vi.fn(),
    renameNode: vi.fn(),
    setNodeField: vi.fn(),
    setParam: vi.fn(),
    openDoc: vi.fn(),
    componentParams: vi.fn(() => ({})),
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
  render(<Inspector actions={actions as unknown as InspectorActions} />);
  return { actions, store: session.store };
}

const row = (sel: string) => document.querySelector(sel) as HTMLElement;

afterEach(() => {
  cleanup();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

describe('07.14 Inspector: shadows (P1)', () => {
  it('a directional light: castShadow greyed until set; then map size, biases and the area', () => {
    const { actions } = setup(['n_sun']);
    expect(screen.getByRole('heading', { name: 'Shadows' })).toBeTruthy();
    const cast = row('[data-prop="castShadow"]');
    expect(cast.className).toContain('default-value');
    expect(screen.queryByLabelText('shadowMapSize')).toBeNull();
    fireEvent.click(within(cast).getByRole('checkbox'));
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_sun', prop: 'castShadow', value: true }],
      'Change castShadow',
      expect.any(String),
    );
  });

  it('a casting light: map size select, greyed biases, fit to casters', () => {
    const { actions } = setup(['n_key']);
    const size = screen.getByLabelText('shadowMapSize') as HTMLSelectElement;
    expect(size.value).toBe('1024');
    fireEvent.change(size, { target: { value: '4096' } });
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_key', prop: 'shadowMapSize', value: 4096 }],
      'Change shadowMapSize',
      expect.any(String),
    );
    expect(row('[data-prop="shadowBias"]').className).toContain('default-value');
    expect(row('[data-prop="shadowNormalBias"]').className).toContain('default-value');
    const fit = screen.getByRole('checkbox', { name: 'fit to casters' }) as HTMLInputElement;
    expect(fit.checked).toBe(true);
    fireEvent.click(fit);
    expect(actions.setProps).toHaveBeenCalledWith(
      DOC,
      [{ nodeId: 'n_key', prop: 'shadowExtent', value: 10 }],
      'Change shadowExtent',
      expect.any(String),
    );
  });

  it('a point light gets no shadow rows unless it has castShadow', () => {
    setup(['n_bulb']);
    expect(screen.queryByRole('heading', { name: 'Shadows' })).toBeNull();
  });

  it('a model: castShadow greyed, receiveShadow set; the scene root: shadow catcher', () => {
    setup(['n_car']);
    expect(row('[data-prop="castShadow"]').className).toContain('default-value');
    expect(row('[data-prop="receiveShadow"]').className).not.toContain('default-value');
    cleanup();
    setup(['n_scene']);
    expect(row('[data-prop="shadowCatcher"]').className).toContain('default-value');
  });
});

describe('07.6 Inspector: 3D behaviors (P1)', () => {
  it('adds pickable to a model', () => {
    const { actions } = setup(['n_car']);
    fireEvent.click(screen.getByRole('button', { name: '+ Pickable (P1)' }));
    expect(actions.setBehavior).toHaveBeenCalledWith(DOC, 'n_car', 'pickable', {});
  });

  it('orbit on a camera: set fields plain, defaults greyed; edit, reset and remove', () => {
    const { actions } = setup(['n_cam']);
    const block = row('[data-behavior="orbit"]');
    expect(row('[data-field="maxDistance"]').className).not.toContain('default-value');
    expect(row('[data-field="minPolar"]').className).toContain('default-value');
    expect(row('[data-field="inertia"]').className).toContain('default-value');
    fireEvent.click(within(row('[data-field="inertia"]')).getByRole('checkbox'));
    expect(actions.setBehavior).toHaveBeenLastCalledWith(DOC, 'n_cam', 'orbit', {
      maxDistance: 9,
      inertia: false,
    });
    fireEvent.click(within(block).getByRole('button', { name: 'Reset maxDistance' }));
    expect(actions.setBehavior).toHaveBeenLastCalledWith(DOC, 'n_cam', 'orbit', {});
    fireEvent.click(within(block).getByRole('button', { name: 'Remove Orbit' }));
    expect(actions.setBehavior).toHaveBeenLastCalledWith(DOC, 'n_cam', 'orbit', undefined);
  });

  it('a camera without orbit offers it', () => {
    const { actions } = setup(['n_cam2']);
    fireEvent.click(screen.getByRole('button', { name: '+ Orbit (P1)' }));
    expect(actions.setBehavior).toHaveBeenCalledWith(DOC, 'n_cam2', 'orbit', {});
  });
});

describe('02.6.13 Inspector: viewport bloom (P1)', () => {
  it('off: a greyed checkbox; turning it on writes {}', () => {
    const { actions } = setup(['n_vp'], 'scr_a');
    const bloom = row('[data-prop="bloom"]');
    expect(bloom.className).toContain('default-value');
    fireEvent.click(within(bloom).getByRole('checkbox'));
    expect(actions.setProps).toHaveBeenCalledWith(
      'scr_a',
      [{ nodeId: 'n_vp', prop: 'bloom', value: {} }],
      'Turn bloom on',
      expect.any(String),
    );
  });

  it('on: set fields plain, the others greyed at their defaults; reset one', () => {
    const { actions } = setup(['n_vp2'], 'scr_a');
    expect(row('[data-prop="bloom.strength"]').className).not.toContain('default-value');
    const radius = row('[data-prop="bloom.radius"]');
    expect(radius.className).toContain('default-value');
    expect((within(radius).getByRole('textbox') as HTMLInputElement).value).toBe('0.5');
    fireEvent.click(screen.getByRole('button', { name: 'Reset bloom strength' }));
    expect(actions.setProps).toHaveBeenCalledWith(
      'scr_a',
      [{ nodeId: 'n_vp2', prop: 'bloom', value: {} }],
      'Reset bloom strength',
      expect.any(String),
    );
  });
});

describe('07.14 scene tab: the viewport look (P1)', () => {
  it('the first viewport showing the scene, literal values only', () => {
    const { store } = setup([]);
    const look = viewportLook(store as never, DOC);
    expect(look?.source).toBe('A › carView');
    expect(look?.look).toEqual({});
    expect(viewportLook(store as never, 's3d_none')).toBeNull();
  });
});

describe('07.7 Triggers panel: 3D events', () => {
  it('cameras and lights are never hit: no pointer events; models and groups have them', () => {
    expect(nodeEvents({ id: 'n_cam', type: 'camera', name: 'cam' }, [])).toEqual([]);
    expect(nodeEvents({ id: 'n_car', type: 'model', name: 'car' }, [])).toContain('click');
  });
});
