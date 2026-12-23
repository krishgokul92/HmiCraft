/**
 * The engines of the open tabs (07 § 7.3): a page has room for few WebGL contexts, so a tab has an
 * engine while it is in front, and only the ones seen last keep theirs behind other tabs.
 */
import type { Player, PlayerOptions } from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import { sceneEngineFor } from '../scene3d/scene-registry';
import { docView, useEditor } from '../state/editor-store';
import type { CanvasActions } from './controller';
import { CanvasView } from './CanvasView';
import type { EngineDeps } from './engine';
import { KEPT_TABS, useLiveTabs } from './live-tabs';
import { controllerFor, engineFor } from './registry';

const DEVICE: DeviceProfile = {
  id: 'dev',
  name: 'Center',
  width: 1920,
  height: 720,
  class: 'desktop',
};
const SCREENS = Array.from({ length: KEPT_TABS + 4 }, (_, i) => `scr_${i}`);
const SCENE = 's3d_car';
const docs = [
  ...SCREENS.map((id) => ({ id, kind: 'screen', path: `screens/${id}.screen.json`, data: {} })),
  { id: SCENE, kind: 'scene3d', path: 'scenes/car.scene3d.json', data: {} },
];
const session = {
  store: {
    readOnly: false,
    getDoc: (id: string) => docs.find((d) => d.id === id),
    listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
    subscribe: () => () => {},
  },
} as unknown as ProjectSession;

/** Documents that were given an engine, in order, and how many engines there are now. */
let started: string[] = [];
let engines = 0;
let loads = 0;

const deps: EngineDeps = {
  createPlayer: () => {
    let options: PlayerOptions | null = null;
    return {
      load: (_b: unknown, o: PlayerOptions) => {
        options = o;
        loads++;
        started.push(o.rootDocId!);
      },
      step: () => ({ t: 0, layoutNodes: 0, renderUpdates: 0 }),
      setClock: () => {},
      applyDocChange: () => ({ ok: true, rebuilt: false }),
      pinState: () => {},
      scrubAnimation: () => {},
      rootInstancePath: () => `root/${options?.rootDocId}@0`,
      dispose: () => {},
    } as unknown as Player;
  },
  createBackend: async () => {
    engines++;
    return {
      canvas: document.createElement('canvas'),
      resize: vi.fn(),
      setView: vi.fn(),
      setPasteboard: vi.fn(),
      dispose: () => engines--,
      render: () => ({ nodes: 0, updates: 0 }),
    } as unknown as Awaited<ReturnType<EngineDeps['createBackend']>>;
  },
  buildBundle: () => ({}) as ReturnType<EngineDeps['buildBundle']>,
};

/** The document whose tab is in front: the others have no size, as with the docking library. */
let front: string | null = null;
let watching: TestResizeObserver[] = [];
/** Reports the size when it starts and when it changes, as a real one. */
class TestResizeObserver {
  docId = '';
  private last = '';
  constructor(private readonly fn: ResizeObserverCallback) {}
  observe(el: Element): void {
    this.docId = el.closest('[data-doc]')?.getAttribute('data-doc') ?? '';
    watching.push(this);
    queueMicrotask(() => this.report());
  }
  report(): void {
    const [width, height] = this.docId === front ? [900, 500] : [0, 0];
    if (!watching.includes(this) || this.last === `${width}`) return;
    this.last = `${width}`;
    this.fn(
      [{ contentRect: { width, height } } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
  unobserve(): void {}
  disconnect(): void {
    watching = watching.filter((w) => w !== this);
  }
}
const realResizeObserver = globalThis.ResizeObserver;

async function show(docId: string | null): Promise<void> {
  await act(async () => {
    front = docId;
    for (const w of [...watching]) w.report();
    await vi.waitFor(() => expect(docId === null || hasEngine(docId)).toBe(true));
  });
}

const hasEngine = (docId: string) =>
  (docId === SCENE ? sceneEngineFor(docId) : engineFor(docId)) !== undefined;

const device = () => DEVICE;
const pickImage = async () => null;
const canvas = (docId: string) => (
  <CanvasView
    key={docId}
    docId={docId}
    deps={deps}
    actions={{} as CanvasActions}
    device={device}
    pickImage={pickImage}
  />
);

beforeEach(() => {
  started = [];
  engines = loads = 0;
  watching = [];
  front = null;
  globalThis.ResizeObserver = TestResizeObserver;
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  useEditor.getState().setSession(session);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  globalThis.ResizeObserver = realResizeObserver;
  useEditor.getState().setSession(null);
});

describe('the engines of the open tabs', () => {
  it('start when a tab is seen, not when it opens behind another one', async () => {
    render(<>{SCREENS.map(canvas)}</>);
    await show(null);
    expect(engines).toBe(0);
    await show(SCREENS[2]!);
    expect(engines).toBe(1);
    expect(hasEngine(SCREENS[2]!)).toBe(true);
    // Its size when the engine started, so the design is fitted.
    expect(docView(useEditor.getState(), SCREENS[2]!).view).not.toBeNull();
  });

  it('are there for the active document, also behind another tab', async () => {
    useEditor.getState().openDoc(SCREENS[1]!);
    render(<>{SCREENS.map(canvas)}</>);
    await show(null);
    expect(started).toEqual([SCREENS[1]]);
    expect(controllerFor(SCREENS[1]!)).toBeDefined();
  });

  it('stay with the tabs seen last; the others get a new one when they are seen again', async () => {
    render(<>{SCREENS.map(canvas)}</>);
    for (const id of SCREENS) await show(id);
    expect(started).toEqual(SCREENS);
    expect(engines).toBe(KEPT_TABS + 1);
    expect(SCREENS.filter(hasEngine)).toEqual(SCREENS.slice(-(KEPT_TABS + 1)));

    // One of those seen last: nothing starts.
    await show(SCREENS.at(-2)!);
    expect(started).toHaveLength(SCREENS.length);
    // The first one starts again, with the view it had.
    const view = { scale: 2, x: 10, y: 20 };
    act(() => useEditor.getState().setView(SCREENS[0]!, view));
    await show(SCREENS[0]!);
    expect(started.at(-1)).toBe(SCREENS[0]);
    expect(engineFor(SCREENS[0]!)!.getView()).toEqual(view);
    expect(engines).toBe(KEPT_TABS + 1);
  });

  it('go with their tab, 2D and 3D', async () => {
    const ui = render(
      <>
        {canvas(SCREENS[0]!)}
        {canvas(SCENE)}
      </>,
    );
    await show(SCREENS[0]!);
    await show(SCENE);
    expect([SCREENS[0]!, SCENE].map(hasEngine)).toEqual([true, true]);
    ui.rerender(<>{canvas(SCENE)}</>);
    expect(engines).toBe(1);
    ui.unmount();
    expect(engines).toBe(0);
    expect(useLiveTabs.getState()).toMatchObject({ front: [], kept: [] });
  });

  it('load the project once, and again for another theme', async () => {
    render(canvas(SCREENS[0]!));
    await show(SCREENS[0]!);
    expect(loads).toBe(1);
    await act(async () => useEditor.setState({ previewTheme: 'night' }));
    expect(loads).toBe(2);
    await act(async () => useEditor.setState({ previewTheme: null }));
    expect(loads).toBe(3);
  });
});
