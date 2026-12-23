import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { useTimeline } from '../state/timeline-store';
import { TimelinePanel, type TimelineActions } from './TimelinePanel';
import {
  DEFAULT_PX_PER_MS,
  LABEL_WIDTH_PX,
  ROW_HEIGHT_PX,
  RULER_HEIGHT_PX,
  timeToX,
} from './timeline-geometry';

const DOC = 'scr_home';

const ANIMS = [
  {
    name: 'intro',
    durationMs: 1000,
    tracks: [
      {
        target: 'n_logo',
        prop: 'opacity',
        keys: [
          { t: 0, v: 0 },
          { t: 500, v: 1, easing: 'easeOutCubic' },
        ],
      },
      {
        target: 'n_arc',
        prop: 'endAngle',
        keys: [
          { t: 200, v: -135 },
          { t: 800, v: 135 },
        ],
      },
    ],
  },
  { name: 'outro', durationMs: 400, tracks: [] },
];

interface FakeDoc {
  id: string;
  kind: string;
  path: string;
  data: Record<string, unknown>;
}

let doc: FakeDoc;

function makeDoc(animations: unknown[]): FakeDoc {
  return {
    id: DOC,
    kind: 'screen',
    path: 'screens/home.screen.json',
    data: {
      root: {
        id: 'n_root',
        type: 'group',
        name: 'root',
        children: [
          { id: 'n_logo', type: 'rect', name: 'Logo' },
          { id: 'n_arc', type: 'arc', name: 'Arc' },
        ],
      },
      animations,
    },
  };
}

const LABELS: Record<string, string> = { n_logo: 'Logo', n_arc: 'Arc' };

function fakeActions(): TimelineActions {
  return {
    addAnimation: vi.fn(() => {
      const list = doc.data.animations as { name: string }[];
      const name = `animation${list.length + 1}`;
      doc = {
        ...doc,
        data: { ...doc.data, animations: [...list, { name, durationMs: 1000, tracks: [] }] },
      };
      useEditor.getState().bump();
      return name;
    }),
    renameAnimation: vi.fn(),
    removeAnimation: vi.fn(),
    setAnimationSettings: vi.fn(),
    addTrack: vi.fn(),
    removeTrack: vi.fn(),
    setKeys: vi.fn(),
    updateKeys: vi.fn(),
    moveKeys: vi.fn(),
    removeKeys: vi.fn(),
    setLeadEasing: vi.fn(),
    animatableProps: vi.fn((_docId: string, nodeId: string) =>
      nodeId === 'n_logo'
        ? [
            { name: 'opacity', type: 'number' },
            { name: 'fill', type: 'paint' },
            { name: 'x', type: 'number' },
          ]
        : [{ name: 'endAngle', type: 'number' }],
    ),
    valueAt: vi.fn(() => 0.5),
    nodeLabel: vi.fn((_docId: string, id: string) => LABELS[id] ?? id),
    selectNode: vi.fn(),
    addAnimationLayer: vi.fn(() => 'layer1'),
    setAnimationLayer: vi.fn(),
    renameAnimationLayer: vi.fn(),
    removeAnimationLayer: vi.fn(),
    moveAnimationLayer: vi.fn(),
    valueKindSources: () => ({
      tokensFor: () => [],
      stringKeys: () => [],
      addStringKey: vi.fn(),
      checkBinding: () => [],
    }),
  };
}

function setup(opts: { readOnly?: boolean; animations?: unknown[]; selected?: string[] } = {}) {
  doc = makeDoc(opts.animations ?? ANIMS);
  const session = {
    store: {
      readOnly: opts.readOnly ?? false,
      getDoc: (id: string) => (id === doc.id ? doc : undefined),
    },
  } as unknown as ProjectSession;
  useEditor.setState({
    session,
    activeDocId: DOC,
    revision: 0,
    docViews: { [DOC]: { view: null, selection: opts.selected ?? [], scope: null } },
  });
  const actions = fakeActions();
  const view = render(<TimelinePanel actions={actions} />);
  return { actions, ...view };
}

/** Content coordinates of a key: rows are node, opacity, node, endAngle. */
const keyX = (t: number) => LABEL_WIDTH_PX + timeToX(t, DEFAULT_PX_PER_MS);
const rowY = (row: number) => RULER_HEIGHT_PX + row * ROW_HEIGHT_PX + ROW_HEIGHT_PX / 2;

const keyEl = (prop: string, t: number) =>
  screen.getByRole('option', { name: `${prop} key at ${t === 0 ? '0' : `${t}ms`}` });
const content = () => document.querySelector('.tl-content') as HTMLElement;
const selection = () => useTimeline.getState().selection[DOC] ?? [];
const keyCount = () => document.querySelectorAll('.tl-key[role="option"]').length;

function click(el: Element, x: number, y: number, mods: { shiftKey?: boolean } = {}) {
  fireEvent.pointerDown(el, { clientX: x, clientY: y, button: 0, ...mods });
  fireEvent.pointerUp(content(), { clientX: x, clientY: y, button: 0 });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useTimeline.getState().reset();
  useEditor.setState({ session: null, activeDocId: null, docViews: {}, revision: 0 });
});

describe('07.8 Timeline panel', () => {
  it('explains itself without a document', () => {
    useEditor.setState({ session: null, activeDocId: null });
    render(<TimelinePanel actions={fakeActions()} />);
    expect(screen.getByText(/Open a screen, component or 3D scene/)).toBeTruthy();
  });

  it('creates the first animation from the empty state and shows it', () => {
    const { actions } = setup({ animations: [] });
    expect(screen.getByText(/No animations yet/)).toBeTruthy();
    const buttons = screen.getAllByRole('button', { name: 'New animation' });
    fireEvent.click(buttons[buttons.length - 1]!);
    expect(actions.addAnimation).toHaveBeenCalledWith(DOC);
    expect(useTimeline.getState().animation[DOC]).toBe('animation1');
    expect(
      screen.getByText('Select a node and add a track, or turn on auto-key and edit a property.'),
    ).toBeTruthy();
    expect((screen.getByRole('combobox', { name: 'Animation' }) as HTMLSelectElement).value).toBe(
      'animation1',
    );
  });

  it('picks, renames and deletes animations', () => {
    const { actions } = setup();
    const picker = screen.getByRole('combobox', { name: 'Animation' }) as HTMLSelectElement;
    expect(picker.value).toBe('intro');
    // Nothing is shown on the canvas until asked.
    expect(useTimeline.getState().animation[DOC]).toBeUndefined();
    fireEvent.change(picker, { target: { value: 'outro' } });
    expect(useTimeline.getState().animation[DOC]).toBe('outro');

    fireEvent.click(screen.getByRole('button', { name: 'Rename animation' }));
    const input = screen.getByRole('textbox', { name: 'Animation name' });
    fireEvent.change(input, { target: { value: 'fadeOut' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(actions.renameAnimation).toHaveBeenCalledWith(DOC, 'outro', 'fadeOut');

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.change(screen.getByRole('combobox', { name: 'Animation' }), {
      target: { value: 'intro' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Delete animation' }));
    expect(window.confirm).toHaveBeenCalledWith('Delete animation intro?');
    expect(actions.removeAnimation).toHaveBeenCalledWith(DOC, 'intro');
    expect(useTimeline.getState().animation[DOC]).toBeNull();
  });

  it('edits animation settings', () => {
    const { actions } = setup();
    const duration = screen.getByRole('textbox', { name: 'Duration' });
    fireEvent.focus(duration);
    fireEvent.change(duration, { target: { value: '2000' } });
    fireEvent.blur(duration);
    expect(actions.setAnimationSettings).toHaveBeenLastCalledWith(
      DOC,
      'intro',
      { durationMs: 2000 },
      expect.stringContaining('durationMs'),
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Loop' }), {
      target: { value: 'pingpong' },
    });
    expect(actions.setAnimationSettings).toHaveBeenLastCalledWith(
      DOC,
      'intro',
      { loop: 'pingpong' },
      expect.any(String),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Autoplay' }));
    expect(actions.setAnimationSettings).toHaveBeenLastCalledWith(
      DOC,
      'intro',
      { autoplay: true },
      expect.any(String),
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Fill' }), {
      target: { value: 'release' },
    });
    expect(actions.setAnimationSettings).toHaveBeenLastCalledWith(
      DOC,
      'intro',
      { fill: 'release' },
      expect.any(String),
    );
    // Repeat only applies to looping animations.
    expect((screen.getByRole('textbox', { name: 'Repeat' }) as HTMLInputElement).disabled).toBe(
      true,
    );
  });

  it('groups tracks by node: labels select the node, rows collapse', () => {
    const { actions } = setup({ selected: ['n_arc'] });
    fireEvent.click(screen.getByRole('button', { name: 'Logo' }));
    expect(actions.selectNode).toHaveBeenCalledWith(DOC, 'n_logo');
    // The node selected in the editor is highlighted.
    const arcRow = screen.getByRole('button', { name: 'Arc' }).closest('.tl-node-row');
    expect(arcRow?.classList.contains('is-selected')).toBe(true);
    expect(keyCount()).toBe(4);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Logo' }));
    expect(screen.queryByRole('option', { name: 'opacity key at 0' })).toBeNull();
    expect(keyCount()).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Expand Logo' }));
    expect(keyCount()).toBe(4);
  });

  it('selects keys by click, Shift+click and marquee', () => {
    setup();
    click(keyEl('opacity', 500), keyX(500), rowY(1));
    expect(selection()).toEqual([{ target: 'n_logo', prop: 'opacity', t: 500 }]);
    expect(keyEl('opacity', 500).getAttribute('aria-selected')).toBe('true');

    click(keyEl('endAngle', 200), keyX(200), rowY(3), { shiftKey: true });
    expect(selection()).toHaveLength(2);
    // Shift+click again deselects.
    click(keyEl('endAngle', 200), keyX(200), rowY(3), { shiftKey: true });
    expect(selection()).toEqual([{ target: 'n_logo', prop: 'opacity', t: 500 }]);

    // A press near (not on) a diamond still hits it.
    const lane = screen.getByRole('listbox', { name: 'Arc endAngle keys' });
    click(lane, keyX(800) + 4, rowY(3));
    expect(selection()).toEqual([{ target: 'n_arc', prop: 'endAngle', t: 800 }]);

    // Marquee from an empty spot of the opacity lane down over the arc keys.
    const opacityLane = screen.getByRole('listbox', { name: 'Logo opacity keys' });
    fireEvent.pointerDown(opacityLane, { clientX: keyX(300), clientY: rowY(1), button: 0 });
    fireEvent.pointerMove(content(), { clientX: keyX(900), clientY: rowY(3) + 4 });
    fireEvent.pointerUp(content(), { clientX: keyX(900), clientY: rowY(3) + 4 });
    expect(selection()).toEqual([
      { target: 'n_logo', prop: 'opacity', t: 500 },
      { target: 'n_arc', prop: 'endAngle', t: 800 },
    ]);

    // A click on an empty spot clears the selection; so does Escape.
    click(opacityLane, keyX(300), rowY(1));
    expect(selection()).toEqual([]);
    click(keyEl('opacity', 0), keyX(0), rowY(1));
    fireEvent.keyDown(keyEl('opacity', 0), { key: 'Escape' });
    expect(selection()).toEqual([]);
  });

  it('selects keys from the keyboard', () => {
    setup();
    fireEvent.keyDown(keyEl('opacity', 500), { key: 'Enter' });
    fireEvent.keyDown(keyEl('endAngle', 800), { key: ' ', ctrlKey: true });
    expect(selection()).toHaveLength(2);
    fireEvent.keyDown(keyEl('endAngle', 800), { key: 'a', ctrlKey: true });
    expect(selection()).toHaveLength(4);
  });

  it('deletes the selected keys with Delete or Backspace, only while the panel has focus', () => {
    const { actions } = setup();
    click(keyEl('opacity', 500), keyX(500), rowY(1));
    // Typing in a field does not delete keys.
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Duration' }), { key: 'Delete' });
    expect(actions.removeKeys).not.toHaveBeenCalled();
    fireEvent.keyDown(keyEl('opacity', 500), { key: 'Delete' });
    expect(actions.removeKeys).toHaveBeenCalledWith(DOC, 'intro', [
      { target: 'n_logo', prop: 'opacity', t: 500 },
    ]);
    expect(selection()).toEqual([]);

    // Keys outside the panel never see the shortcut.
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    click(keyEl('opacity', 0), keyX(0), rowY(1));
    fireEvent.keyDown(outside, { key: 'Backspace' });
    expect(actions.removeKeys).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(keyEl('opacity', 0), { key: 'Backspace' });
    expect(actions.removeKeys).toHaveBeenCalledTimes(2);
    outside.remove();
  });

  it('drags keys with snapping: one moveKeys call per drag, with a coalesce key', () => {
    const { actions } = setup();
    const key = keyEl('opacity', 500);
    fireEvent.pointerDown(key, { clientX: keyX(500), clientY: rowY(1), button: 0 });
    fireEvent.pointerMove(content(), { clientX: keyX(500) + 20, clientY: rowY(1) });
    // 41 px = 205 ms → 705 → the 10 ms grid → 710.
    fireEvent.pointerMove(content(), { clientX: keyX(500) + 41, clientY: rowY(1) });
    expect(actions.moveKeys).not.toHaveBeenCalled();
    fireEvent.pointerUp(content(), { clientX: keyX(500) + 41, clientY: rowY(1) });
    expect(actions.moveKeys).toHaveBeenCalledTimes(1);
    expect(actions.moveKeys).toHaveBeenCalledWith(
      DOC,
      'intro',
      [{ target: 'n_logo', prop: 'opacity', fromT: 500, toT: 710 }],
      expect.stringMatching(/^timeline:drag:/),
    );
    expect(selection()).toEqual([{ target: 'n_logo', prop: 'opacity', t: 710 }]);

    // A second drag snaps to another key (opacity at 500) and gets its own coalesce key.
    const arc = keyEl('endAngle', 200);
    fireEvent.pointerDown(arc, { clientX: keyX(200), clientY: rowY(3), button: 0 });
    fireEvent.pointerMove(content(), { clientX: keyX(488), clientY: rowY(3) });
    fireEvent.pointerUp(content(), { clientX: keyX(488), clientY: rowY(3) });
    expect(actions.moveKeys).toHaveBeenCalledTimes(2);
    const [first, second] = vi.mocked(actions.moveKeys).mock.calls;
    expect(second?.[2]).toEqual([{ target: 'n_arc', prop: 'endAngle', fromT: 200, toT: 500 }]);
    expect(second?.[3]).not.toBe(first?.[3]);
  });

  it('moves the whole selection when dragging one of its keys; a plain click narrows it', () => {
    const { actions } = setup();
    fireEvent.keyDown(keyEl('opacity', 0), { key: 'a', ctrlKey: true });
    fireEvent.pointerDown(keyEl('opacity', 500), { clientX: keyX(500), clientY: rowY(1) });
    fireEvent.pointerMove(content(), { clientX: keyX(500) - 20, clientY: rowY(1) });
    fireEvent.pointerUp(content(), { clientX: keyX(500) - 20, clientY: rowY(1) });
    // The earliest key is at 0: the selection cannot move earlier.
    expect(actions.moveKeys).not.toHaveBeenCalled();
    click(keyEl('opacity', 500), keyX(500), rowY(1));
    expect(selection()).toEqual([{ target: 'n_logo', prop: 'opacity', t: 500 }]);
  });

  it('nudges selected keys with the arrow keys', () => {
    const { actions } = setup();
    click(keyEl('endAngle', 200), keyX(200), rowY(3));
    fireEvent.keyDown(keyEl('endAngle', 200), { key: 'ArrowRight', shiftKey: true });
    expect(actions.moveKeys).toHaveBeenCalledWith(
      DOC,
      'intro',
      [{ target: 'n_arc', prop: 'endAngle', fromT: 200, toT: 300 }],
      expect.stringMatching(/^timeline:nudge:/),
    );
  });

  it('toggles auto-key with the record button', () => {
    setup();
    const rec = screen.getByRole('button', { name: 'Auto-key' });
    expect(rec.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(rec);
    expect(useTimeline.getState().autoKey).toBe(true);
    expect(rec.getAttribute('aria-pressed')).toBe('true');
    // Auto-key records into the shown animation, so turning it on shows the current one.
    expect(useTimeline.getState().animation[DOC]).toBe('intro');
    fireEvent.click(rec);
    expect(useTimeline.getState().autoKey).toBe(false);
  });

  it('applies a preset easing to all selected keys', () => {
    const { actions } = setup();
    click(keyEl('opacity', 0), keyX(0), rowY(1));
    click(keyEl('endAngle', 200), keyX(200), rowY(3), { shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: 'Edit easing' }));
    const dialog = screen.getByRole('dialog', { name: 'Easing of 2 keys' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'easeOutBack' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(actions.updateKeys).toHaveBeenCalledWith(DOC, 'intro', [
      { target: 'n_logo', prop: 'opacity', t: 0, easing: 'easeOutBack' },
      { target: 'n_arc', prop: 'endAngle', t: 200, easing: 'easeOutBack' },
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('edits a cubic-bezier easing by dragging a control point', () => {
    const { actions } = setup();
    click(keyEl('opacity', 0), keyX(0), rowY(1));
    fireEvent.click(screen.getByRole('button', { name: 'Edit easing' }));
    const dialog = screen.getByRole('dialog');
    const handle = within(dialog).getByRole('button', { name: /^Control point 1/ });
    const svg = within(dialog).getByRole('group', { name: 'Cubic-bezier curve' });
    // The SVG has no layout in jsdom: client px = user units. x = 30 + 0.4·160, y(-0.2) = 180.
    fireEvent.pointerDown(handle, { clientX: 70, clientY: 100, button: 0 });
    fireEvent.pointerMove(svg, { clientX: 94, clientY: 180 });
    fireEvent.pointerUp(svg, { clientX: 94, clientY: 180 });
    expect((within(dialog).getByRole('textbox', { name: 'y1' }) as HTMLInputElement).value).toBe(
      '-0.2',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(actions.updateKeys).toHaveBeenCalledWith(DOC, 'intro', [
      {
        target: 'n_logo',
        prop: 'opacity',
        t: 0,
        easing: { cubicBezier: [0.4, -0.2, 0.75, 0.75] },
      },
    ]);
  });

  it('cancels the easing popover with Escape', () => {
    const { actions } = setup();
    click(keyEl('opacity', 500), keyX(500), rowY(1));
    fireEvent.click(screen.getByRole('button', { name: 'Edit easing' }));
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByRole('button', { name: 'easeOutCubic' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(actions.updateKeys).not.toHaveBeenCalled();
  });

  it('sets the lead-in easing of a track', () => {
    const { actions } = setup();
    click(keyEl('endAngle', 200), keyX(200), rowY(3));
    fireEvent.click(screen.getByRole('button', { name: 'Edit lead-in easing' }));
    const dialog = screen.getByRole('dialog', { name: 'Lead-in easing of endAngle' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'easeInSine' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(actions.setLeadEasing).toHaveBeenCalledWith(
      DOC,
      'intro',
      'n_arc',
      'endAngle',
      'easeInSine',
    );
  });

  it('edits and scales the values of selected keys', () => {
    const { actions } = setup();
    click(keyEl('opacity', 500), keyX(500), rowY(1));
    const value = screen.getByRole('textbox', { name: 'Value' });
    fireEvent.focus(value);
    fireEvent.change(value, { target: { value: '0.8' } });
    fireEvent.blur(value);
    expect(actions.updateKeys).toHaveBeenLastCalledWith(
      DOC,
      'intro',
      [{ target: 'n_logo', prop: 'opacity', t: 500, v: 0.8 }],
      expect.any(String),
    );

    click(keyEl('endAngle', 200), keyX(200), rowY(3));
    click(keyEl('endAngle', 800), keyX(800), rowY(3), { shiftKey: true });
    const scale = screen.getByRole('textbox', { name: 'Scale' });
    fireEvent.focus(scale);
    fireEvent.change(scale, { target: { value: '50' } });
    fireEvent.blur(scale);
    fireEvent.click(screen.getByRole('button', { name: 'Scale values' }));
    expect(actions.updateKeys).toHaveBeenLastCalledWith(
      DOC,
      'intro',
      [
        { target: 'n_arc', prop: 'endAngle', t: 200, v: -67.5 },
        { target: 'n_arc', prop: 'endAngle', t: 800, v: 67.5 },
      ],
      expect.any(String),
    );
  });

  it('copies keys and pastes them at the playhead', () => {
    const { actions } = setup();
    click(keyEl('opacity', 0), keyX(0), rowY(1));
    click(keyEl('opacity', 500), keyX(500), rowY(1), { shiftKey: true });
    fireEvent.keyDown(keyEl('opacity', 500), { key: 'c', ctrlKey: true });
    act(() => useTimeline.getState().setPlayhead(DOC, 1000));
    fireEvent.keyDown(keyEl('opacity', 500), { key: 'v', ctrlKey: true });
    expect(actions.setKeys).toHaveBeenCalledWith(
      DOC,
      'intro',
      [
        { target: 'n_logo', prop: 'opacity', t: 1000, v: 0 },
        { target: 'n_logo', prop: 'opacity', t: 1500, v: 1, easing: 'easeOutCubic' },
      ],
      expect.any(String),
    );
    expect(selection()).toEqual([
      { target: 'n_logo', prop: 'opacity', t: 1000 },
      { target: 'n_logo', prop: 'opacity', t: 1500 },
    ]);
  });

  it('adds a track for the selected node at the playhead, and keys on a track', () => {
    const { actions } = setup({ selected: ['n_logo'] });
    act(() => useTimeline.getState().setPlayhead(DOC, 250));
    const add = screen.getByRole('combobox', { name: 'Add track' }) as HTMLSelectElement;
    const options = within(add)
      .getAllByRole('option')
      .map((o) => [o.textContent, (o as HTMLOptionElement).disabled]);
    expect(options).toEqual([
      ['+ Track', false],
      ['opacity (has track)', true],
      ['fill', false],
      ['x', false],
    ]);
    fireEvent.change(add, { target: { value: 'x' } });
    expect(actions.addTrack).toHaveBeenCalledWith(DOC, 'intro', 'n_logo', 'x', 250);
    // The animation was not on show before; now it is, with the new key selected.
    expect(useTimeline.getState().animation[DOC]).toBe('intro');
    expect(selection()).toEqual([{ target: 'n_logo', prop: 'x', t: 250 }]);

    fireEvent.click(screen.getByRole('button', { name: 'Add opacity key at playhead' }));
    expect(actions.valueAt).toHaveBeenCalledWith(DOC, 'n_logo', 'opacity');
    expect(actions.setKeys).toHaveBeenCalledWith(DOC, 'intro', [
      { target: 'n_logo', prop: 'opacity', t: 250, v: 0.5 },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove endAngle track' }));
    expect(actions.removeTrack).toHaveBeenCalledWith(DOC, 'intro', 'n_arc', 'endAngle');
  });

  it('scrubs the playhead on the ruler with snapping, showing the animation', () => {
    setup();
    const ruler = screen.getByRole('slider', { name: 'Playhead' });
    fireEvent.pointerDown(ruler, { clientX: keyX(123), clientY: 10, button: 0 });
    expect(useTimeline.getState().playhead[DOC]).toBe(120);
    expect(useTimeline.getState().animation[DOC]).toBe('intro');
    fireEvent.pointerMove(content(), { clientX: keyX(482), clientY: 10 });
    expect(useTimeline.getState().playhead[DOC]).toBe(500);
    fireEvent.pointerMove(content(), { clientX: keyX(482), clientY: 10, altKey: true });
    expect(useTimeline.getState().playhead[DOC]).toBe(482);
    fireEvent.pointerUp(content(), { clientX: keyX(482), clientY: 10 });
    fireEvent.keyDown(ruler, { key: 'ArrowRight' });
    expect(useTimeline.getState().playhead[DOC]).toBe(492);
    fireEvent.keyDown(ruler, { key: 'End' });
    expect(useTimeline.getState().playhead[DOC]).toBe(1000);
  });

  it('shows and hides the animation on the canvas', () => {
    setup();
    const show = screen.getByRole('button', { name: 'Show on canvas' });
    fireEvent.click(show);
    expect(useTimeline.getState().animation[DOC]).toBe('intro');
    expect(show.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(show);
    expect(useTimeline.getState().animation[DOC]).toBeNull();
    // The panel keeps showing the animation it was on.
    expect((screen.getByRole('combobox', { name: 'Animation' }) as HTMLSelectElement).value).toBe(
      'intro',
    );
  });

  it('plays the preview with requestAnimationFrame and stops at the end', () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const { unmount } = setup();
    act(() => useTimeline.getState().setPlayhead(DOC, 700));
    fireEvent.click(screen.getByRole('button', { name: 'Play preview' }));
    expect(useTimeline.getState().previewing).toEqual({ docId: DOC, loop: false });
    expect(useTimeline.getState().animation[DOC]).toBe('intro');
    let now = 0;
    const step = () =>
      act(() => {
        const cb = frames.shift();
        now += 100;
        cb?.(now);
      });
    step(); // first frame: no time passes
    step();
    expect(useTimeline.getState().playhead[DOC]).toBe(800);
    step();
    step();
    step();
    expect(useTimeline.getState().playhead[DOC]).toBe(1000);
    expect(useTimeline.getState().previewing).toBeNull();
    expect(screen.getByRole('button', { name: 'Play preview' })).toBeTruthy();

    // Loop wraps; unmounting stops the preview and its frames.
    fireEvent.click(screen.getByRole('button', { name: 'Loop preview' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play preview' }));
    expect(useTimeline.getState().previewing).toEqual({ docId: DOC, loop: true });
    step();
    step();
    expect(useTimeline.getState().playhead[DOC]).toBe(100);
    unmount();
    expect(cancel).toHaveBeenCalled();
    expect(useTimeline.getState().previewing).toBeNull();
  });

  it('zooms with the controls and Ctrl+wheel', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(useTimeline.getState().zoom[DOC]).toBeCloseTo(DEFAULT_PX_PER_MS * 1.5, 9);
    const scroller = document.querySelector('.tl-scroll') as HTMLElement;
    fireEvent.wheel(scroller, { deltaY: -200, ctrlKey: true, clientX: 300 });
    expect(useTimeline.getState().zoom[DOC]).toBeGreaterThan(DEFAULT_PX_PER_MS * 1.5);
    const before = useTimeline.getState().zoom[DOC];
    fireEvent.wheel(scroller, { deltaY: -200 });
    expect(useTimeline.getState().zoom[DOC]).toBe(before);
  });

  it('is read-only when the project is', () => {
    const { actions } = setup({ readOnly: true });
    expect(
      (screen.getByRole('button', { name: 'New animation' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect((screen.getByRole('button', { name: 'Auto-key' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole('textbox', { name: 'Duration' }) as HTMLInputElement).disabled).toBe(
      true,
    );
    // Selection and scrubbing still work; edits do not.
    click(keyEl('opacity', 500), keyX(500), rowY(1));
    expect(selection()).toHaveLength(1);
    fireEvent.keyDown(keyEl('opacity', 500), { key: 'Delete' });
    fireEvent.pointerDown(keyEl('opacity', 500), { clientX: keyX(500), clientY: rowY(1) });
    fireEvent.pointerMove(content(), { clientX: keyX(700), clientY: rowY(1) });
    fireEvent.pointerUp(content(), { clientX: keyX(700), clientY: rowY(1) });
    expect(actions.removeKeys).not.toHaveBeenCalled();
    expect(actions.moveKeys).not.toHaveBeenCalled();
  });
});
