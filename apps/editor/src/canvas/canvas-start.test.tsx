/**
 * The start of a canvas (07 § 7.3): a tab that opens behind another one has no size until it
 * comes to the front, and one that is laid out while its drawing engine starts gets its size
 * late. Both must show the design, fitted.
 */
import type { Player, PlayerOptions } from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import { SceneEngine } from '../scene3d/scene-engine';
import { docView, useEditor } from '../state/editor-store';
import { useUiRequests } from '../state/ui-requests';
import type { CanvasActions } from './controller';
import { CanvasEngine, type EngineDeps } from './engine';
import { CanvasView } from './CanvasView';
import { fitView } from './viewport';

const DOC = 'scr_main';
const DEVICE: DeviceProfile = {
  id: 'dev',
  name: 'Center',
  width: 1920,
  height: 720,
  class: 'desktop',
};
const FRAME = { x: 0, y: 0, width: 1920, height: 720 };

type Backend = Awaited<ReturnType<EngineDeps['createBackend']>>;

/** Deps whose backend appears when `ready()` is called. */
function slowDeps() {
  const resize = vi.fn();
  let made: { width: number; height: number; resolution: number } | null = null;
  let ready!: () => void;
  const wait = new Promise<void>((r) => (ready = r));
  const deps: EngineDeps = {
    createPlayer: () => {
      let options: PlayerOptions | null = null;
      return {
        load: (_b: unknown, o: PlayerOptions) => {
          options = o;
        },
        step: () => {
          options?.backend.render();
          return { t: 0, layoutNodes: 0, renderUpdates: 0 };
        },
        setClock: () => {},
        applyDocChange: () => ({ ok: true, rebuilt: false }),
        pinState: () => {},
        scrubAnimation: () => {},
        rootInstancePath: () => `root/${DOC}@0`,
        dispose: () => {},
      } as unknown as Player;
    },
    createBackend: async (opts) => {
      made = opts;
      await wait;
      return {
        canvas: document.createElement('canvas'),
        resize,
        setView: vi.fn(),
        setPasteboard: vi.fn(),
        dispose: vi.fn(),
        render: () => ({ nodes: 0, updates: 0 }),
      } as unknown as Backend;
    },
    buildBundle: () => ({}) as ReturnType<EngineDeps['buildBundle']>,
  };
  return { deps, resize, ready, madeWith: () => made };
}

const docs = [
  { id: DOC, kind: 'screen', path: 'screens/main.screen.json', data: { name: 'Main' } },
];
const session = {
  store: {
    readOnly: false,
    getDoc: (id: string) => docs.find((d) => d.id === id),
    listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
    subscribe: () => () => {},
  },
} as unknown as ProjectSession;

/** A ResizeObserver that reports when the test says so. */
let observers: ((width: number, height: number) => void)[] = [];
class TestResizeObserver {
  constructor(private readonly fn: ResizeObserverCallback) {
    observers.push((width, height) =>
      this.fn(
        [{ contentRect: { width, height } } as ResizeObserverEntry],
        this as unknown as ResizeObserver,
      ),
    );
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
const layOut = (width: number, height: number) =>
  act(async () => {
    for (const fn of observers) fn(width, height);
    await Promise.resolve();
  });

const realResizeObserver = globalThis.ResizeObserver;

beforeEach(() => {
  observers = [];
  globalThis.ResizeObserver = TestResizeObserver;
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  useEditor.getState().setSession(session);
  useEditor.getState().openDoc(DOC);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  globalThis.ResizeObserver = realResizeObserver;
  useEditor.getState().setSession(null);
});

describe('a canvas laid out while its drawing engine starts', () => {
  it.each([
    ['2D', CanvasEngine],
    ['3D', SceneEngine],
  ])('draws at the size it has when the engine is there (%s)', async (_, Engine) => {
    const { deps, resize, ready, madeWith } = slowDeps();
    const e = new Engine(session.store, DOC, deps, () => DEVICE);
    const started = e.init(document.createElement('div'), 1, 1, 1);
    e.resize(900, 500, 1.5);
    ready();
    await started;
    expect(madeWith()).toEqual({ width: 1, height: 1, resolution: 1 });
    expect(resize).toHaveBeenLastCalledWith(900, 500, 1.5);
    e.dispose();
  });

  it('is not resized again when nothing changed', async () => {
    const { deps, resize, ready } = slowDeps();
    const e = new CanvasEngine(session.store, DOC, deps, () => DEVICE);
    const started = e.init(document.createElement('div'), 900, 500, 1);
    ready();
    await started;
    expect(resize).not.toHaveBeenCalled();
    e.dispose();
  });
});

describe('the first view of a document', () => {
  const show = (deps: EngineDeps) =>
    render(
      <CanvasView
        docId={DOC}
        deps={deps}
        actions={{} as CanvasActions}
        device={() => DEVICE}
        pickImage={async () => null}
      />,
    );
  const view = () => docView(useEditor.getState(), DOC).view;

  it('waits for the size of a tab that opened behind another one', async () => {
    const { deps, ready } = slowDeps();
    show(deps);
    ready();
    await layOut(0, 0);
    expect(view()).toBeNull();
    await layOut(1000, 600);
    expect(view()).toEqual(fitView(FRAME, { width: 1000, height: 600 }));
  });

  it('fits when the engine is ready after the tab got its size', async () => {
    const { deps, ready } = slowDeps();
    show(deps);
    await layOut(1000, 600);
    expect(view()).toBeNull();
    await act(async () => {
      ready();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(view()).toEqual(fitView(FRAME, { width: 1000, height: 600 }));
  });

  it('is kept when the tab changes its size later', async () => {
    const { deps, ready } = slowDeps();
    show(deps);
    ready();
    await layOut(1000, 600);
    await layOut(1000, 600);
    const first = view();
    expect(first).not.toBeNull();
    await layOut(400, 300);
    expect(view()).toBe(first);
  });
});

describe('a new project', () => {
  it('does not open what was asked for in the last one', () => {
    const ui = useEditor.getState();
    ui.openAux('tokens');
    ui.showPanel('history');
    ui.setPalette('commands');
    ui.setTool('rect');
    ui.setCursor([10, 20]);
    ui.setContextMenu({ x: 1, y: 2 });
    ui.setSession(session);
    expect(useEditor.getState()).toMatchObject({
      auxRequest: null,
      panelRequest: null,
      palette: null,
      tool: 'select',
      cursor: null,
      contextMenu: null,
    });
    // The History request lives with the other panel requests; App resets it on close.
    expect(useUiRequests.getState().historySeq).toBe(0);
  });
});
