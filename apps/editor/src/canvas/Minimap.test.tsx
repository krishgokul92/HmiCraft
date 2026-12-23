/** 07 § 7.3, § 7.22: the minimap of an infinite canvas, as the user works it. */
import type { DeviceProfile } from '@hmicraft/schema';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { drawThumbnail } from '../agent/render';
import type { ProjectSession } from '../project/session';
import { useCanvasPrefs } from '../state/canvas-prefs';
import { useEditor } from '../state/editor-store';
import type { CanvasController } from './controller';
import type { CanvasEngine, EngineDeps } from './engine';
import { CanvasMinimap, Minimap, type MapShape } from './Minimap';
import { centerAt, mapFrame, viewCenter, visibleRect, type MapFrame } from './map-geometry';
import type { ViewState } from './viewport';

vi.mock('../agent/render', () => ({
  drawThumbnail: vi.fn(async () => ({ toDataURL: () => 'data:image/png;base64,AA==' })),
}));

const SIZE = { width: 900, height: 520 };
const CONTENT = { x: -700, y: 0, width: 2620, height: 1400 };
const SHAPES: MapShape[] = [{ x: 0, y: 0, width: 1920, height: 1080, kind: 'screen' }];
const VIEW: ViewState = { scale: 0.5, x: 0, y: 0 };
/** Where the map lies on the page in these tests. */
const LEFT = 100;
const TOP = 50;

beforeAll(() => {
  // jsdom has no pointer capture.
  const stubs = {
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    hasPointerCapture: () => true,
  };
  for (const [name, value] of Object.entries(stubs))
    if (!(name in HTMLElement.prototype))
      Object.defineProperty(HTMLElement.prototype, name, { value, configurable: true });
});
beforeEach(() => useCanvasPrefs.setState({ minimap: true }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function setup(view: ViewState = VIEW, size = SIZE) {
  const onView = vi.fn<(v: ViewState) => void>();
  const onFit = vi.fn();
  const canvasDown = vi.fn();
  const ui = (v: ViewState) => (
    <div onPointerDown={canvasDown}>
      <Minimap
        content={CONTENT}
        view={v}
        size={size}
        shapes={SHAPES}
        onView={onView}
        onFit={onFit}
      />
    </div>
  );
  const r = render(ui(view));
  const box = document.querySelector<HTMLElement>('.canvas-minimap-map');
  let map: MapFrame = mapFrame(CONTENT, view, size);
  if (box !== null)
    vi.spyOn(box, 'getBoundingClientRect').mockImplementation(
      () =>
        ({
          left: LEFT,
          top: TOP,
          width: map.width,
          height: map.height,
        }) as DOMRect,
    );
  /** The pointer over a canvas point, on the map as it is now. */
  const at = (p: [number, number]) => ({
    clientX: LEFT + ((p[0] - map.world.x) / map.world.width) * map.width,
    clientY: TOP + ((p[1] - map.world.y) / map.world.height) * map.height,
    button: 0,
    pointerId: 1,
  });
  return {
    onView,
    onFit,
    canvasDown,
    box: box!,
    at,
    rerender(v: ViewState) {
      r.rerender(ui(v));
    },
    /** The map as drawn now (after a rerender the next pointer positions follow it). */
    remap(v: ViewState) {
      map = mapFrame(CONTENT, v, size);
    },
  };
}

const viewBox = () => document.querySelector('.canvas-minimap-map svg')!.getAttribute('viewBox');
const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)![0] as ViewState;

describe('07.3 the minimap of the infinite canvas', () => {
  it('frames the part of the canvas the view shows', () => {
    setup();
    const frame = screen.getByTestId('minimap-view');
    const v = visibleRect(VIEW, SIZE);
    expect(Number(frame.getAttribute('x'))).toBeCloseTo(v.x);
    expect(Number(frame.getAttribute('width'))).toBeCloseTo(v.width);
    expect(Number(frame.getAttribute('height'))).toBeCloseTo(v.height);
    expect(document.querySelector('.mm-screen')).not.toBeNull();
  });

  it('goes where you click, at the same zoom, and keeps the click from the canvas', () => {
    const { onView, canvasDown, box, at } = setup();
    fireEvent.pointerDown(box, at([-500, 1300]));
    const next = last(onView);
    expect(next.scale).toBe(VIEW.scale);
    const c = viewCenter(next, SIZE);
    expect(c[0]).toBeCloseTo(-500, 0);
    expect(c[1]).toBeCloseTo(1300, 0);
    expect(canvasDown).not.toHaveBeenCalled();
  });

  it('takes the view along with the frame, and holds still while it does', () => {
    const { onView, box, at, rerender, remap } = setup();
    // The view shows 0..1800 × 0..1040; take hold of it 20 px above its middle.
    fireEvent.pointerDown(box, at([900, 500]));
    expect(onView).not.toHaveBeenCalled();
    const held = viewBox();
    fireEvent.pointerMove(box, at([1000, 600]));
    const moved = last(onView);
    const c = viewCenter(moved, SIZE);
    expect(c[0]).toBeCloseTo(1000, 0);
    expect(c[1]).toBeCloseTo(620, 0);
    // The canvas follows; the map does not grow or shrink under the pointer.
    rerender(moved);
    expect(viewBox()).toBe(held);
    fireEvent.pointerUp(box, at([1000, 600]));
    remap(moved);
    rerender(centerAt(moved, SIZE, [6000, 4000]));
    expect(viewBox()).not.toBe(held);
  });

  it('zooms the canvas with the wheel, around the middle of the view', () => {
    const { onView, box } = setup();
    fireEvent.wheel(box, { deltaY: -100 });
    const next = last(onView);
    expect(next.scale).toBeGreaterThan(VIEW.scale);
    const before = viewCenter(VIEW, SIZE);
    const after = viewCenter(next, SIZE);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });

  it('shows everything on a double-click or its button, and hides', () => {
    const { onFit, box } = setup();
    fireEvent.doubleClick(box);
    fireEvent.click(screen.getByRole('button', { name: 'Show everything' }));
    expect(onFit).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Hide the minimap' }));
    expect(useCanvasPrefs.getState().minimap).toBe(false);
    expect(screen.queryByRole('group', { name: 'Minimap' })).toBeNull();
  });

  it('stays away from a canvas too small to have room for it', () => {
    setup(VIEW, { width: 320, height: 200 });
    expect(screen.queryByRole('group', { name: 'Minimap' })).toBeNull();
  });
});

describe("the picture in the canvas's map", () => {
  const FRAME = { x: 0, y: 0, width: 1920, height: 1080 };
  const engine = { frameRect: () => FRAME, worldQuad: () => null } as unknown as CanvasEngine;
  const controller = {
    contentBounds: () => CONTENT,
    parkedBoxes: () => [],
  } as unknown as CanvasController;
  const deps = {} as EngineDeps;
  const device = () => ({ width: 1920, height: 1080 }) as DeviceProfile;
  const map = (size: { width: number; height: number }) => (
    <CanvasMinimap
      docId="scr_main"
      engine={engine}
      controller={controller}
      selection={[]}
      view={VIEW}
      size={size}
      deps={deps}
      device={device}
    />
  );
  const HIDDEN = { width: 0, height: 0 };
  const later = () => act(() => vi.advanceTimersByTimeAsync(2000));
  const edit = () => act(() => useEditor.setState((s) => ({ revision: s.revision + 1 })));
  const drawings = () => vi.mocked(drawThumbnail).mock.calls.length;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(drawThumbnail).mockClear();
    useEditor.setState({ session: { store: {} } as unknown as ProjectSession, revision: 1 });
  });
  afterEach(() => {
    vi.useRealTimers();
    useEditor.setState({ session: null, revision: 0 });
  });

  it('is drawn once, and once after a run of changes', async () => {
    render(map(SIZE));
    await later();
    expect(drawings()).toBe(1);
    expect(document.querySelector('image')?.getAttribute('href')).toContain('data:image/png');
    for (let i = 0; i < 5; i++) edit();
    await later();
    expect(drawings()).toBe(2);
  });

  it('is not drawn while the tab is behind another one', async () => {
    const ui = render(map(HIDDEN));
    await later();
    edit();
    await later();
    expect(drawings()).toBe(0);
    ui.rerender(map(SIZE));
    await later();
    expect(drawings()).toBe(1);
  });

  it('is kept when the tab comes back and nothing changed, else drawn again', async () => {
    const ui = render(map(SIZE));
    await later();
    ui.rerender(map(HIDDEN));
    await later();
    ui.rerender(map(SIZE));
    await later();
    expect(drawings()).toBe(1);
    expect(document.querySelector('image')).not.toBeNull();
    ui.rerender(map(HIDDEN));
    edit();
    ui.rerender(map(SIZE));
    await later();
    expect(drawings()).toBe(2);
  });
});
