import type { Player, PlayerOptions } from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CanvasActions } from '../canvas/controller';
import type { EngineDeps } from '../canvas/engine';
import type { NodeData } from '../project/nodes';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { clearNodeClipboard, nodeClipboard } from '../state/node-clipboard';
import { usePlay } from '../state/play-store';
import { project } from './gizmo-math';
import { viewFromCamera } from './orbit';
import { sceneEngineFor, sceneViewFor } from './scene-registry';
import { useScene3d } from './scene-store';
import { SceneView } from './SceneView';

const DOC = 's3d_car';
const ROOT = `root/${DOC}@0`;
const DEVICE: DeviceProfile = {
  id: 'dev',
  name: 'Center',
  width: 1920,
  height: 1080,
  class: 'embedded',
  limits: { maxTriangles: 300000, textureMemoryMB: 256 },
};
const VIEW = viewFromCamera(
  { position: [0, 0, 10], target: [0, 0, 0], fov: 45 },
  { x: 0, y: 0, width: 800, height: 600 },
);

let root: NodeData;
let picks: string[] = [];

function makeDeps(with3d: boolean, withProfile = false) {
  const players: Record<string, ReturnType<typeof vi.fn>>[] = [];
  const deps: EngineDeps = {
    createPlayer: () => {
      let options: PlayerOptions | null = null;
      const p: Record<string, unknown> = {
        load: (_b: unknown, o: PlayerOptions) => {
          options = o;
        },
        step: () => {
          options?.backend.render();
          return { t: 0, layoutNodes: 0, renderUpdates: 0 };
        },
        applyDocChange: () => ({ ok: true, rebuilt: false }),
        pinState: vi.fn(),
        scrubAnimation: vi.fn(),
        rootInstancePath: () => ROOT,
        getDisplayedValue: () => undefined,
        dispose: () => {},
      };
      if (with3d)
        Object.assign(p, {
          setEditorCamera: vi.fn(),
          setEditorAids: vi.fn(),
          previewClip: vi.fn(),
          pick3d: vi.fn(() => picks),
          getBounds3d: vi.fn((path: string) =>
            path === `${ROOT}/n_box` ? { min: [-0.5, -0.5, -0.5], max: [0.5, 0.5, 0.5] } : null,
          ),
          getView3d: () => VIEW,
          getModelInfo: () => null,
        });
      if (withProfile) p.setDeviceProfile = vi.fn();
      players.push(p as Record<string, ReturnType<typeof vi.fn>>);
      return p as unknown as Player;
    },
    createBackend: async () =>
      ({
        canvas: document.createElement('canvas'),
        resize: vi.fn(),
        setView: vi.fn(),
        setPasteboard: vi.fn(),
        dispose: vi.fn(),
        render: () => ({
          nodes: 1,
          updates: 0,
          drawCalls: 3,
          triangles: 900,
          textureMB: 2,
          viewports3d: 1,
        }),
      }) as unknown as Awaited<ReturnType<EngineDeps['createBackend']>>,
    buildBundle: () => ({}) as ReturnType<EngineDeps['buildBundle']>,
  };
  return { deps, players };
}

function setup(opts: { with3d?: boolean; selection?: string[]; profile?: boolean } = {}) {
  root = {
    id: 'n_scene',
    type: 'scene',
    name: 'scene',
    children: [
      { id: 'n_box', type: 'model', name: 'box', props: { position: [0, 0, 0] } },
      {
        id: 'n_cam',
        type: 'camera',
        name: 'main',
        props: { position: [0, 1, 6], target: [0, 1, 0] },
      },
    ],
  };
  const docs = [
    { id: DOC, kind: 'scene3d', path: 'scenes/car.scene3d.json', data: { name: 'Car', root } },
    {
      id: 'ast_car',
      kind: 'asset',
      path: 'assets/models/car.glb.meta.json',
      data: { kind: 'model' },
    },
  ];
  const session = {
    store: {
      readOnly: false,
      getDoc: (id: string) => docs.find((d) => d.id === id),
      listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
      subscribe: () => () => {},
    },
  } as unknown as ProjectSession;
  useEditor.setState({
    session,
    activeDocId: DOC,
    revision: 0,
    pinned: {},
    docViews: { [DOC]: { view: null, selection: opts.selection ?? [], scope: null } },
  });
  useScene3d.getState().reset();
  // A remembered camera: no auto-framing.
  useScene3d.getState().setCamera(DOC, { position: [0, 0, 10], target: [0, 0, 0], fov: 45 });
  const { deps, players } = makeDeps(opts.with3d ?? true, opts.profile ?? false);
  const actions = {
    setProps: vi.fn(),
    breakCoalescing: vi.fn(),
    insertNode: vi.fn(),
    removeNodes: vi.fn(),
    duplicateNodes: vi.fn(() => []),
    pasteNodes: vi.fn(() => ['n_pasted']),
    groupNodes: vi.fn(),
    ungroupNode: vi.fn(),
    newNodeId: () => 'n_new',
  };
  const view = render(
    <SceneView
      docId={DOC}
      deps={deps}
      actions={actions as unknown as CanvasActions}
      device={() => DEVICE}
    />,
  );
  return { actions, players, ...view };
}

/** The engine is up and the view's controller and key handlers are mounted. */
const ready = () =>
  waitFor(() => {
    expect(sceneEngineFor(DOC)).toBeDefined();
    expect(sceneViewFor(DOC)).toBeDefined();
  });
const overlay = () => document.querySelector('.scene-overlay') as SVGSVGElement;
const at = (p: [number, number, number]) => {
  const s = project(VIEW, p)!;
  return { clientX: s.x, clientY: s.y };
};

const OriginalResizeObserver = globalThis.ResizeObserver;
/** ResizeObserver callbacks of the mounted views, to simulate the tab being resized. */
let resizers: ((entries: { contentRect: { width: number; height: number } }[]) => void)[] = [];

beforeEach(() => {
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  resizers = [];
  // The setup file defines ResizeObserver as writable but not configurable: assign, not stub.
  globalThis.ResizeObserver = class {
    constructor(cb: (typeof resizers)[number]) {
      resizers.push(cb);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  picks = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  globalThis.ResizeObserver = OriginalResizeObserver;
  useEditor.setState({
    session: null,
    activeDocId: null,
    docViews: {},
    revision: 0,
    contextMenu: null,
  });
  useScene3d.getState().reset();
  clearNodeClipboard();
});

const resizeTo = (width: number, height: number) =>
  act(() => {
    for (const fn of resizers) fn([{ contentRect: { width, height } }]);
  });

describe('07.14 scene tab', () => {
  it('shows the toolbar and the stats bar with the budget status', async () => {
    setup();
    await ready();
    expect(screen.getByRole('toolbar', { name: 'Scene tools' })).toBeTruthy();
    const stats = screen.getByRole('status', { name: 'Scene stats' });
    await waitFor(() => expect(stats.textContent).toContain('Triangles 900'));
    expect(stats.textContent).toContain('Draw calls 3');
    expect(stats.textContent).toContain('Textures 2 MB');
    expect(stats.textContent).toContain('Within budget (Center)');
    expect(screen.queryByText(/3D rendering is not available/)).toBeNull();
  });

  it('explains when the player cannot render 3D yet', async () => {
    setup({ with3d: false });
    await ready();
    await screen.findByText(/3D rendering is not available in this build yet/);
  });

  it('views the scene through the editor camera, with grid and axes aids', async () => {
    const { players } = setup();
    await ready();
    const p = players[0]!;
    await waitFor(() =>
      expect(p.setEditorCamera!).toHaveBeenLastCalledWith({
        position: [0, 0, 10],
        target: [0, 0, 0],
        fov: 45,
      }),
    );
    expect(p.setEditorAids).toHaveBeenLastCalledWith({ grid: true, axes: true });
    fireEvent.click(screen.getByRole('button', { name: 'Grid' }));
    expect(p.setEditorAids).toHaveBeenLastCalledWith({ grid: false, axes: true });
  });

  it('switches gizmos with W/E/R and Q, ahead of the 2D tool shortcuts', async () => {
    setup();
    await ready();
    const global = vi.fn();
    window.addEventListener('keydown', global);
    fireEvent.keyDown(document.body, { key: 'e' });
    expect(useScene3d.getState().gizmo).toBe('rotate');
    fireEvent.keyDown(document.body, { key: 'r' });
    expect(useScene3d.getState().gizmo).toBe('scale');
    fireEvent.keyDown(document.body, { key: 'w' });
    expect(useScene3d.getState().gizmo).toBe('move');
    fireEvent.keyDown(document.body, { key: 'q' });
    expect(useScene3d.getState().space).toBe('local');
    expect(global).not.toHaveBeenCalled();
    // Ctrl+S and friends still reach the editor.
    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true });
    expect(global).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', global);
    // Typing in a field is left alone.
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 'e' });
    expect(useScene3d.getState().gizmo).toBe('move');
    input.remove();
  });

  it('leaves Delete to panels that handle it first, and ignores keys while playing', async () => {
    const { actions } = setup({ selection: ['n_box'] });
    await ready();
    const panel = document.createElement('div');
    document.body.appendChild(panel);
    panel.addEventListener('keydown', (e) => e.stopPropagation());
    fireEvent.keyDown(panel, { key: 'Delete' });
    expect(actions.removeNodes).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(actions.removeNodes).toHaveBeenCalledWith(['n_box']);
    usePlay.setState({ status: 'running' });
    fireEvent.keyDown(document.body, { key: 'e' });
    expect(useScene3d.getState().gizmo).toBe('move');
    usePlay.setState({ status: 'stopped' });
    panel.remove();
  });

  it('selects by clicking and shows the selection box and the move gizmo', async () => {
    const { players } = setup();
    await ready();
    picks = [`${ROOT}/n_box`];
    fireEvent.pointerDown(overlay(), { clientX: 400, clientY: 300, button: 0 });
    fireEvent.pointerUp(overlay(), { clientX: 400, clientY: 300, button: 0 });
    expect(players[0]!.pick3d).toHaveBeenCalledWith(400, 300);
    expect(useEditor.getState().docViews[DOC]?.selection).toEqual(['n_box']);
    expect(document.querySelector('.sel-box')).not.toBeNull();
    expect(document.querySelector('.gizmo.move')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
    expect(document.querySelector('.gizmo.rotate')).not.toBeNull();
  });

  it('drags the move gizmo as one undo entry', async () => {
    const { actions } = setup({ selection: ['n_box'] });
    await ready();
    const handle = document.querySelector('.gizmo [data-gizmo="axis"][data-axis="x"] .g-hit')!;
    expect(handle).not.toBeNull();
    fireEvent.pointerDown(handle, { ...at([0.5, 0, 0]), button: 0 });
    fireEvent.pointerMove(overlay(), at([1, 0, 0]));
    fireEvent.pointerMove(overlay(), at([1.5, 0, 0]));
    fireEvent.pointerUp(overlay(), at([1.5, 0, 0]));
    expect(actions.setProps).toHaveBeenCalledTimes(2);
    const [edits, label, key] = actions.setProps.mock.calls[1]!;
    expect(label).toBe('Move');
    expect(key).toBe(actions.setProps.mock.calls[0]![2]);
    expect((edits as { value: number[] }[])[0]!.value[0]).toBeCloseTo(1, 4);
    expect(actions.breakCoalescing).toHaveBeenCalledTimes(1);
  });

  it('views through a camera with Ctrl+Alt+C, inside an aspect frame', async () => {
    const { players } = setup();
    await ready();
    fireEvent.keyDown(document.body, { key: 'c', code: 'KeyC', ctrlKey: true, altKey: true });
    expect(useScene3d.getState().viewThrough[DOC]).toBe('n_cam');
    await waitFor(() => expect(document.querySelector('.aspect-frame')).not.toBeNull());
    const last = players[0]!.setEditorCamera!.mock.calls.at(-1)![0] as { position: number[] };
    expect(last.position).toEqual([0, 1, 6]);
    expect(
      (screen.getByRole('combobox', { name: 'View through camera' }) as HTMLSelectElement).value,
    ).toBe('n_cam');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(useScene3d.getState().viewThrough[DOC]).toBeNull();
  });

  it('adds nodes from the Add menu', async () => {
    const { actions } = setup();
    await ready();
    const add = screen.getByRole('combobox', { name: 'Add node' });
    fireEvent.change(add, { target: { value: 'directional' } });
    expect(actions.insertNode).toHaveBeenCalledWith(
      'n_scene',
      expect.objectContaining({
        type: 'light',
        name: 'sun',
        props: expect.objectContaining({ kind: 'directional' }),
      }),
    );
    fireEvent.change(add, { target: { value: 'model:ast_car' } });
    expect(actions.insertNode).toHaveBeenLastCalledWith(
      'n_scene',
      expect.objectContaining({ type: 'model', props: { asset: 'ast_car' } }),
    );
  });

  it('lays the scene out at the new tab size at once, without reloading', async () => {
    const { players } = setup({ profile: true });
    await ready();
    resizeTo(640, 360);
    expect(players[0]!.setDeviceProfile).toHaveBeenCalledWith({
      ...DEVICE,
      width: 640,
      height: 360,
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(players).toHaveLength(1);
    expect(overlay().getAttribute('width')).toBe('640');
  });

  it('reloads at the new size when the player cannot re-layout', async () => {
    const { players } = setup();
    await ready();
    resizeTo(640, 360);
    expect(players).toHaveLength(1);
    await waitFor(() => expect(players).toHaveLength(2));
  });

  it('selects with a marquee drawn on the overlay', async () => {
    setup();
    await ready();
    const from = at([-2, 1.5, 0]);
    const to = at([1, -1, 0]);
    fireEvent.pointerDown(overlay(), { ...from, button: 0 });
    fireEvent.pointerMove(overlay(), to);
    const rect = document.querySelector('.scene-marquee');
    expect(rect).not.toBeNull();
    expect(Number(rect!.getAttribute('width'))).toBeCloseTo(to.clientX - from.clientX);
    expect(useEditor.getState().docViews[DOC]?.selection).toEqual(['n_box']);
    fireEvent.pointerUp(overlay(), to);
    expect(document.querySelector('.scene-marquee')).toBeNull();
    expect(useEditor.getState().docViews[DOC]?.selection).toEqual(['n_box']);
  });

  it('opens the context menu on the node under the pointer', async () => {
    setup();
    await ready();
    picks = [`${ROOT}/n_box`];
    fireEvent.contextMenu(overlay(), { clientX: 120, clientY: 80 });
    expect(useEditor.getState().docViews[DOC]?.selection).toEqual(['n_box']);
    expect(useEditor.getState().contextMenu).toEqual({ x: 120, y: 80 });
  });

  it('copies, pastes and groups with the keyboard', async () => {
    const { actions } = setup({ selection: ['n_box'] });
    await ready();
    fireEvent.keyDown(document.body, { key: 'c', ctrlKey: true });
    expect(nodeClipboard()?.nodes.map((n) => n.id)).toEqual(['n_box']);
    fireEvent.keyDown(document.body, { key: 'v', ctrlKey: true });
    expect(actions.pasteNodes).toHaveBeenCalledWith('n_scene', [
      expect.objectContaining({ id: 'n_box', type: 'model' }),
    ]);
    expect(useEditor.getState().docViews[DOC]?.selection).toEqual(['n_pasted']);
    useEditor.getState().setSelection(DOC, ['n_box', 'n_cam']);
    fireEvent.keyDown(document.body, { key: 'g', ctrlKey: true });
    expect(actions.groupNodes).toHaveBeenCalledWith(
      ['n_box', 'n_cam'],
      expect.objectContaining({ type: 'group3d' }),
      [],
    );
    useEditor.getState().setSelection(DOC, ['n_cam']);
    fireEvent.keyDown(document.body, { key: 'x', ctrlKey: true });
    expect(nodeClipboard()?.nodes.map((n) => n.id)).toEqual(['n_cam']);
    expect(actions.removeNodes).toHaveBeenCalledWith(['n_cam']);
  });

  it('snaps the view to an axis from the triad', async () => {
    setup();
    await ready();
    act(() => {
      fireEvent.pointerDown(screen.getByRole('button', { name: 'View from +X' }));
    });
    const cam = useScene3d.getState().camera[DOC]!;
    expect(cam.position[0]).toBeCloseTo(10);
    expect(cam.position[2]).toBeCloseTo(0);
  });
});
