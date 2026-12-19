/**
 * Previewing transitions (07 § 7.5): Alt-clicking a state animates the change from the pinned
 * (or current) state on the canvas, through the canvas engine and the design-mode player, with
 * the group's transition (default or from → to rule, easing, delay). The document and the pin
 * do not change; Esc, another click, a document edit or a new pin stops the preview and the
 * canvas shows the pinned state again.
 */
import { NullRenderBackend } from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import type { DeviceProfile } from '@hmicraft/schema';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CanvasEngine, type EngineDeps } from '../canvas/engine';
import type { EditorController } from '../shell/editor-controller';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { useStatePreview, useTransitionPreview } from '../state/state-preview';
import { behaviorFiles, closeController, openController } from './behavior-fixture';
import { StatesPanel } from './StatesPanel';

const DOC = 'scr_vehicle';
const DEVICE: DeviceProfile = {
  id: 'dev_d',
  name: 'D',
  width: 1920,
  height: 1080,
  class: 'desktop',
};

/** The fixture with a swatch that fades out in `paused`: 200 ms linear, and a faster way back. */
function files() {
  const f = behaviorFiles();
  const scr = f['screens/vehicle.screen.json'] as Record<string, unknown>;
  scr['stateGroups'] = [
    {
      id: 'sg_playback',
      name: 'playback',
      initial: 'playing',
      states: [
        { name: 'playing' },
        { name: 'paused', overrides: [{ target: 'n_swatch', prop: 'opacity', value: 0 }] },
      ],
      transition: { durationMs: 200, easing: 'linear' },
      transitions: [{ from: 'paused', to: 'playing', durationMs: 100, easing: 'linear' }],
    },
    {
      id: 'sg_alert',
      name: 'alert',
      initial: 'off',
      states: [
        { name: 'off' },
        { name: 'on', overrides: [{ target: 'n_swatch', prop: 'width', value: 128 }] },
      ],
      transition: { durationMs: 100, easing: 'linear', delayMs: 50 },
    },
  ];
  return f;
}

let controller: EditorController | null = null;
let engine: CanvasEngine | null = null;
let frameCallback: FrameRequestCallback | null = null;

beforeEach(() => {
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn((cb: FrameRequestCallback) => {
      frameCallback = cb;
      return 1;
    }),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});

afterEach(() => {
  cleanup();
  engine?.dispose();
  engine = null;
  frameCallback = null;
  act(() => useStatePreview.getState().stop());
  closeController(controller);
  controller = null;
  vi.unstubAllGlobals();
});

/** One display frame at time `t` ms (the engine steps the player by the time since the last). */
function frameAt(t: number) {
  act(() => frameCallback?.(t));
}

/** The canvas engine of the document on a headless backend, with the real design-mode player. */
async function canvasEngine(c: EditorController): Promise<CanvasEngine> {
  const backend = Object.assign(new NullRenderBackend(), {
    canvas: document.createElement('canvas'),
    resize: () => {},
    setView: () => {},
    setPasteboard: () => {},
  });
  const deps: EngineDeps = {
    createPlayer,
    createBackend: () => Promise.resolve(backend),
    buildBundle: (s) => M.bundle(s, () => 'about:blank'),
  };
  const e = new CanvasEngine(c.session.store, DOC, deps, () => DEVICE);
  await e.init(document.createElement('div'), 800, 600, 1);
  return e;
}

/** What the canvas view does with the engine: pins (as CanvasView does) and previews. */
function Canvas({ e }: { e: CanvasEngine }) {
  const pin = useEditor((s) => s.pinned[DOC] ?? null);
  const last = useRef<typeof pin>(null);
  useEffect(() => {
    const prev = last.current;
    if (prev && prev.group !== pin?.group) e.pinState(prev.group, null);
    if (pin) e.pinState(pin.group, pin.state);
    last.current = pin;
  }, [e, pin]);
  useTransitionPreview(DOC, e);
  return null;
}

async function open() {
  controller = await openController(DOC, files());
  const c = controller;
  engine = await canvasEngine(c);
  const e = engine;
  render(
    <>
      <StatesPanel actions={c} />
      <Canvas e={e} />
    </>,
  );
  frameAt(1000);
  const docText = () => JSON.stringify(c.session.store.getDoc(DOC)!.data);
  return {
    c,
    e,
    docText,
    opacity: () => e.displayed('n_swatch', 'opacity'),
    width: () => e.displayed('n_swatch', 'width'),
    chip: (group: string, state: string) =>
      within(screen.getByRole('group', { name: `States of ${group}` })).getByRole('button', {
        name: new RegExp(`^${state}`),
      }),
    status: () => screen.queryByRole('status'),
  };
}

describe('07.5 previewing transitions', () => {
  it('Alt-click animates from the current state with the group transition; Esc stops it', async () => {
    const t = await open();
    const before = t.docText();
    expect(t.opacity()).toBe(1);
    fireEvent.click(t.chip('playback', 'paused'), { altKey: true });
    expect(t.status()?.textContent).toMatch(/Previewing playing → paused/);
    expect(t.chip('playback', 'paused').className).toContain('previewing');
    // 200 ms linear from 1 to 0, as frames run.
    expect(t.opacity()).toBe(1);
    frameAt(1050);
    expect(t.opacity()).toBeCloseTo(0.75);
    frameAt(1150);
    expect(t.opacity()).toBeCloseTo(0.25);
    frameAt(1250);
    expect(t.opacity()).toBe(0);
    // It ends in the target state; nothing was pinned or written.
    expect(useEditor.getState().pinned[DOC]).toBeUndefined();
    expect(t.docText()).toBe(before);
    // Esc stops it (without unpinning anything): the canvas shows the current state again.
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(t.status()).toBeNull();
    expect(useStatePreview.getState().preview).toBeNull();
    expect(t.opacity()).toBe(1);
    expect(t.docText()).toBe(before);
  });

  it('starts from the pinned state, uses its from → to rule, and keeps the pin', async () => {
    const t = await open();
    act(() => useEditor.getState().setPinned(DOC, { group: 'playback', state: 'paused' }));
    frameAt(1016);
    expect(t.opacity()).toBe(0);
    // The pinned chip itself has nothing to preview.
    fireEvent.click(t.chip('playback', 'paused'), { altKey: true });
    expect(useStatePreview.getState().preview).toBeNull();
    fireEvent.click(t.chip('playback', 'playing'), { altKey: true });
    expect(t.status()?.textContent).toMatch(/Previewing paused → playing/);
    // The paused → playing rule: 100 ms.
    frameAt(1066);
    expect(t.opacity()).toBeCloseTo(0.5);
    frameAt(1166);
    expect(t.opacity()).toBe(1);
    expect(useEditor.getState().pinned[DOC]).toEqual({ group: 'playback', state: 'paused' });
    // Another click stops it: back to the pinned state at once.
    fireEvent.pointerDown(document.body);
    expect(t.status()).toBeNull();
    expect(t.opacity()).toBe(0);
    expect(useEditor.getState().pinned[DOC]).toEqual({ group: 'playback', state: 'paused' });
  });

  it('honors the delay, replays on a new Alt-click, and stops on an edit or a new pin', async () => {
    const t = await open();
    fireEvent.click(t.chip('alert', 'on'), { altKey: true });
    // 50 ms delay, then 100 ms linear from 64 to 128.
    frameAt(1040);
    expect(t.width()).toBe(64);
    frameAt(1100);
    expect(t.width()).toBeCloseTo(96);
    // Alt-clicking again replays from the start.
    fireEvent.click(t.chip('alert', 'on'), { altKey: true });
    expect(t.width()).toBe(64);
    frameAt(1150);
    expect(t.width()).toBe(64);
    // A document edit stops the preview.
    act(() => t.c.setProps(DOC, [{ nodeId: 'n_swatch', prop: 'height', value: 70 }], 'Resize'));
    expect(useStatePreview.getState().preview).toBeNull();
    expect(t.width()).toBe(64);
    // Pinning a state (a plain click) stops it too, and pins as usual.
    fireEvent.click(t.chip('alert', 'on'), { altKey: true });
    expect(t.status()).not.toBeNull();
    fireEvent.click(t.chip('playback', 'paused'));
    expect(t.status()).toBeNull();
    expect(useEditor.getState().pinned[DOC]).toEqual({ group: 'playback', state: 'paused' });
    expect(t.width()).toBe(64);
    expect(t.opacity()).toBe(0);
  });

  it('Alt+Enter previews from the keyboard; the Stop button ends it', async () => {
    const t = await open();
    fireEvent.keyDown(t.chip('playback', 'paused'), { key: 'Enter', altKey: true });
    expect(t.status()?.textContent).toMatch(/playing → paused/);
    frameAt(1100);
    expect(t.opacity()).toBeCloseTo(0.5);
    fireEvent.click(within(t.status()!).getByRole('button', { name: 'Stop' }));
    expect(t.status()).toBeNull();
    expect(t.opacity()).toBe(1);
  });
});
