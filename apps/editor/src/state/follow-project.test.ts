/**
 * What the views show follows the project (state/follow-project.ts): the pinned state (07 § 7.5),
 * the animation on show (07 § 7.8) and the open tabs, whoever changes the project.
 */
import type { Command } from '@hmicraft/model';
import { afterEach, describe, expect, it } from 'vitest';

import { closeCanvas, layer, MODE, openCanvas, vehicleWith } from '../canvas/canvas-fixture';
import * as M from '../shell/model-commands';
import { useEditor } from './editor-store';
import { useTimeline } from './timeline-store';

afterEach(closeCanvas);

const DOC = 'scr_vehicle';
const pin = () => {
  const p = useEditor.getState().pinned[DOC];
  return p === undefined ? null : `${p.group}=${p.state}`;
};
const shown = () => useTimeline.getState().animation[DOC] ?? null;

const track = (prop: string) => ({
  target: 'n_a',
  prop,
  keys: [
    { t: 0, v: 0 },
    { t: 500, v: 1 },
  ],
});
const files = () =>
  vehicleWith([layer('rect', 'a', { x: 100, y: 100, width: 100, height: 100 })], {
    stateGroups: [
      {
        ...MODE,
        states: [
          { name: 'off' },
          { name: 'on', overrides: [{ target: 'n_a', prop: 'x', value: 200 }] },
        ],
      },
      { ...MODE, id: 'sg_other', name: 'other' },
    ],
    animations: [
      { name: 'intro', durationMs: 500, tracks: [track('opacity')] },
      { name: 'outro', durationMs: 500, tracks: [track('rotation')] },
    ],
  });
/** Several commands as one step, as Claude makes them. */
const together = (...commands: Command[]): Command => ({
  label: 'Several',
  run: (draft) => commands.forEach((c) => c.run(draft)),
});

describe('07.5 the pinned state', () => {
  it('goes on under its new name, also when the user takes that back', async () => {
    const { c, pin: pinState, props, overrides, drag } = await openCanvas(files());
    pinState('on');
    c.renameState(DOC, 'sg_mode', 'on', 'active');
    expect(pin()).toBe('mode=active');
    c.undo();
    expect(pin()).toBe('mode=on');
    drag([250, 150], [300, 150]);
    expect(overrides('on')).toEqual({ 'n_a.x': 250 });
    expect(props('n_a')['x']).toBe(100);
    c.undo();
    c.redo();
    c.renameStateGroup(DOC, 'sg_mode', 'drive');
    expect(pin()).toBe('drive=on');
    c.undo();
    expect(pin()).toBe('mode=on');
  });

  it('stays when a new name is refused', async () => {
    const { c } = await openCanvas(files());
    useEditor.getState().setPinned(DOC, { group: 'mode', state: 'on' });
    c.renameState(DOC, 'sg_mode', 'on', 'off');
    expect(pin()).toBe('mode=on');
    c.renameStateGroup(DOC, 'sg_mode', 'other');
    expect(pin()).toBe('mode=on');
    expect(useEditor.getState().toasts).toHaveLength(2);
  });

  it('is unpinned when the document does not have it any more', async () => {
    const { c } = await openCanvas(files());
    const pinned = (state: string) => useEditor.getState().setPinned(DOC, { group: 'mode', state });
    c.addState(DOC, 'sg_mode');
    pinned('state3');
    c.undo();
    expect(pin()).toBeNull();
    pinned('on');
    c.removeState(DOC, 'sg_mode', 'off');
    expect(pin()).toBe('mode=on');
    c.undo();
    c.session.store.apply(
      together(M.removeState(DOC, 'sg_mode', 'on'), M.addState(DOC, 'sg_mode', 'sport')),
    );
    expect(pin()).toBeNull();
    pinned('off');
    c.removeStateGroup(DOC, 'sg_mode');
    expect(pin()).toBeNull();
  });
});

describe('07.8 the animation on show', () => {
  it('goes on under its new name with its selected keys, also after Undo', async () => {
    const { c } = await openCanvas(files());
    const key = { target: 'n_a', prop: 'rotation', t: 500 };
    useTimeline.getState().setAnimation(DOC, 'outro');
    useTimeline.getState().select(DOC, [key]);
    c.renameAnimation(DOC, 'outro', 'fadeOut');
    expect(shown()).toBe('fadeOut');
    c.undo();
    expect(shown()).toBe('outro');
    expect(useTimeline.getState().selection[DOC]).toEqual([key]);
    c.renameAnimation(DOC, 'outro', 'intro');
    expect(shown()).toBe('outro');
  });

  it('is not shown any more once it is gone', async () => {
    const { c } = await openCanvas(files());
    const name = c.addAnimation(DOC);
    useTimeline.getState().setAnimation(DOC, name);
    c.undo();
    expect(shown()).toBeNull();
  });
});

describe('07.2 the tabs', () => {
  it('close with their document, also when the user takes back that it was made', async () => {
    const { c } = await openCanvas(files());
    useEditor.getState().openDoc(DOC);
    c.newDocument('screen');
    const made = useEditor.getState().activeDocId;
    expect(useEditor.getState().openDocs).toEqual([DOC, made]);
    c.undo();
    expect(useEditor.getState().openDocs).toEqual([DOC]);
    expect(useEditor.getState().activeDocId).toBe(DOC);
  });
});
