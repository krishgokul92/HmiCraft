/**
 * 07 § 7.21: the steps that animate a node, done as their text says, in the real Timeline and with
 * the engine on the canvas. In Play, the node must be there in the end.
 */
import { createPlayer } from '@hmicraft/logic-native/node';
import { NullRenderBackend, type Bundle } from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';

import { CanvasEngine } from '../canvas/engine';
import { registerEngine } from '../canvas/registry';
import { closeController, openController } from '../panels/behavior-fixture';
import { TimelinePanel } from '../panels/TimelinePanel';
import { templateFiles, type TemplateId } from '../project/templates';
import type { EditorController } from '../shell/editor-controller';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { useTimeline } from '../state/timeline-store';
import { lessonOf } from './lessons';

const DEVICE: DeviceProfile = {
  id: 'dev_d',
  name: 'D',
  width: 1280,
  height: 720,
  class: 'desktop',
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  cleanup();
  for (const fn of cleanups.splice(0).reverse()) fn();
});

/** Opens a lesson's project with one of its screens on the canvas. */
async function open(template: TemplateId, screenId?: string) {
  let n = 0;
  const files = templateFiles(template, 'Lesson', (p) => `${p}_t${++n}`);
  const docId = screenId ?? String(files.find((f) => f.kind === 'screen')!.data['id']);
  const c = await openController(docId, Object.fromEntries(files.map((f) => [f.path, f.data])));
  cleanups.push(() => closeController(c));
  const backend = Object.assign(new NullRenderBackend(), {
    canvas: document.createElement('canvas'),
    resize: () => {},
    setView: () => {},
    setPasteboard: () => {},
  });
  const engine = new CanvasEngine(
    c.session.store,
    docId,
    {
      createPlayer,
      createBackend: () => Promise.resolve(backend) as never,
      buildBundle: (s) => M.bundle(s, () => 'about:blank'),
    },
    () => DEVICE,
  );
  await engine.init(document.createElement('div'), DEVICE.width, DEVICE.height, 1);
  registerEngine(docId, engine);
  // As in CanvasView: the canvas shows the animation at the playhead.
  const off = useTimeline.subscribe((s) =>
    engine.scrub(s.animation[docId] ?? null, s.playhead[docId] ?? 0),
  );
  cleanups.push(() => {
    off();
    useTimeline.getState().reset();
    registerEngine(docId, null);
    engine.dispose();
  });
  return { c, docId };
}

const button = (name: string, within_ = screen.queryAllByRole('button', { name })) =>
  act(async () => fireEvent.click(within_[0]!));

/** Types a value for the key that is selected. */
async function setValue(value: string): Promise<void> {
  const field = within(screen.getByRole('region', { name: 'Selected keys' })).getByLabelText(
    'Value',
  );
  await act(async () => {
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  });
}

const addTrack = (prop: string) =>
  act(async () =>
    fireEvent.change(screen.getByRole('combobox', { name: 'Add track' }), {
      target: { value: prop },
    }),
  );

/** ◇ of the last track, with the playhead at `t`. */
async function addKey(docId: string, t: number): Promise<void> {
  act(() => useTimeline.getState().setPlayhead(docId, t));
  await button(
    '',
    screen.getAllByRole('button', { name: 'Add opacity key at playhead' }).slice(-1),
  );
}

/** What Play shows after some seconds. */
function played(c: EditorController, path: string): unknown {
  const bundle = JSON.parse(JSON.stringify(M.bundle(c.session.store, () => ''))) as Bundle;
  const p = createPlayer();
  p.load(bundle, {
    mode: 'play',
    deviceProfile: DEVICE,
    locale: 'en-US',
    theme: String(bundle.project['defaultTheme']),
    seed: 0,
    backend: new NullRenderBackend(),
  });
  for (let t = 0; t < 4000; t += 16) p.step(16);
  return p.getDisplayedValue(path, 'opacity')?.value;
}

const stepOf = (lesson: string, id: string) => lessonOf(lesson).steps.find((s) => s.id === id)!;
const isDone = (c: EditorController, lesson: string, id: string): boolean =>
  stepOf(lesson, id).check(c.session.store, { played: true, errors: 0 });

it('the first lesson: an intro that fades the gauge in', async () => {
  const { c, docId } = await open('center');
  const root = c.session.store.getDoc(docId)!.data['root'] as { id: string };
  c.session.store.apply(
    M.insertNode(docId, root.id, 0, {
      id: 'n_gauge',
      type: 'instance',
      name: 'gauge',
      component: 'cmp_stdRadialGauge',
      params: { value: 60 },
    }),
  );
  act(() => useEditor.getState().setSelection(docId, ['n_gauge']));
  render(<TimelinePanel actions={c} />);
  await button('New animation');
  await button('Go to start');
  await addTrack('opacity');
  await setValue('0');
  await addKey(docId, 500);
  await act(async () => fireEvent.click(screen.getByLabelText('Autoplay')));
  // Both keys are 0 so far: the gauge would never show.
  expect(isDone(c, 'first-screens', 'animation')).toBe(false);
  await setValue('1');
  expect(isDone(c, 'first-screens', 'animation')).toBe(true);
  const [track] = (c.session.store.getDoc(docId)!.data['animations'] as { tracks: unknown[] }[])[0]!
    .tracks;
  expect(track).toEqual({
    target: 'n_gauge',
    prop: 'opacity',
    keys: [
      { t: 0, v: 0 },
      { t: 500, v: 1 },
    ],
  });
  expect(played(c, `root/${docId}@0/n_gauge`)).toBe(1);
});

it('the animation lesson: one more track', async () => {
  const { c, docId } = await open('lesson-animation', 'scr_welcome');
  act(() => useEditor.getState().setSelection(docId, ['n_battery']));
  render(<TimelinePanel actions={c} />);
  await button('Go to start');
  await addTrack('opacity');
  await setValue('0');
  await addKey(docId, 1500);
  expect(isDone(c, 'animation', 'track')).toBe(false);
  await setValue('1');
  expect(isDone(c, 'animation', 'track')).toBe(true);
  expect(played(c, `root/${docId}@0/n_battery`)).toBe(1);
});
