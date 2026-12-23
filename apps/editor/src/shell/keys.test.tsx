/**
 * Where a key press goes (07 § 7.18), in the whole workbench: a layer is selected on the canvas,
 * and the focus is somewhere else. Delete on an asset once deleted the asset's file and the layer.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { layer, MODE, NULL_ENGINE, vehicleWith } from '../canvas/canvas-fixture';
import { controllerFor } from '../canvas/registry';
import { closeController, openController } from '../panels/behavior-fixture';
import { findNode, rootNode } from '../project/nodes';
import { docView, useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { useUiRequests } from '../state/ui-requests';
import type { EditorController } from './editor-controller';
import { afterTyping } from './focus-watch';
import { Workbench } from './Workbench';

const DOC = 'scr_vehicle';
let c: EditorController | null = null;

const store = () => c!.session.store;
const root = () => rootNode(store().getDoc(DOC));
const layers = () => (root()?.children ?? []).map((n) => n.id);
const props = (id: string) => findNode(root(), id)!.node.props as Record<string, unknown>;
const st = useEditor.getState;

const GRADIENT = {
  type: 'linear',
  angle: 90,
  stops: [
    { at: 0, color: '#FF0000FF' },
    { at: 0.5, color: '#00FF00FF' },
    { at: 1, color: '#0000FFFF' },
  ],
};

/** The workbench with a selected layer `a`, at 100,100, and the layers `b` and `t`, a text. */
async function open(): Promise<HTMLElement> {
  c = await openController(
    DOC,
    vehicleWith(
      [
        layer('rect', 'a', { x: 100, y: 100, width: 100, height: 100, fill: GRADIENT }),
        layer('rect', 'b', { x: 300, y: 100, width: 100, height: 100 }),
        layer('text', 't', { x: 100, y: 300, width: 200, height: 40, text: 'Hello' }),
      ],
      { stateGroups: [MODE] },
    ),
  );
  Object.assign(c, { engineDeps: NULL_ENGINE });
  render(<Workbench controller={c} />);
  act(() => {
    st().openDoc(DOC);
    st().setActiveDoc(DOC);
  });
  await waitFor(() => expect(controllerFor(DOC)).toBeTruthy());
  act(() => st().setSelection(DOC, ['n_a']));
  return document.querySelector<HTMLElement>('.canvas-host')!;
}

/** Brings a panel to the front; gives the area that has the focus after a click into it. */
const panel = (id: string, title: string): HTMLElement => {
  act(() => st().showPanel(id));
  const tab = screen.getByRole('tab', { name: title });
  return document.getElementById(tab.getAttribute('aria-controls')!)!;
};

/** A key with the focus on `el`; true when nobody took it. */
const press = (el: Element, key: string, init: KeyboardEventInit = {}) => {
  act(() => (el as HTMLElement).focus());
  return fireEvent.keyDown(el, { key, ...init });
};

/** Text over all that a field holds, with the events that a browser sends for it. */
const typeText = (field: HTMLElement, text: string) => {
  act(() => field.focus());
  const inputType = 'insertText';
  fireEvent(field, new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType }));
  fireEvent.input(field, { target: { value: text }, inputType });
};

/** The browser's own undo, of which it has one for the whole page; false when it was stopped. */
const browserUndo = (field: HTMLElement, back: string): boolean => {
  const inputType = 'historyUndo';
  const asked = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType });
  if (!fireEvent(field, asked)) return false;
  fireEvent.input(field, { target: { value: back }, inputType });
  return true;
};

const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });

beforeEach(() => {
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => {
  cleanup();
  usePlay.setState({ status: 'stopped' });
  useEditor.setState({ docViews: {}, openDocs: [], panelRequest: null });
  closeController(c);
  c = null;
  vi.restoreAllMocks();
});

describe('07.18 a key belongs to the panel that has the focus', { timeout: 60_000 }, () => {
  it('Assets: Delete asks about the asset and leaves the layer alone', async () => {
    const canvas = await open();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const area = panel('assets', 'Assets');
    const list = within(area).getByRole('listbox', { name: 'Asset list' });
    const tile = within(list).getAllByRole('option')[0]!;
    fireEvent.click(tile);
    press(tile, 'Delete');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(store().getDoc('ast_car')).toBeTruthy();
    expect(layers()).toEqual(['n_a', 'n_b', 'n_t']);
    // The same from the panel's empty space, and with the arrow keys.
    press(area, 'Delete');
    press(tile, 'ArrowDown');
    press(tile, 'x', { ctrlKey: true });
    expect(layers()).toEqual(['n_a', 'n_b', 'n_t']);
    expect(props('n_a')['y']).toBe(100);
    // Zooming works from everywhere.
    expect(press(tile, '1', { ctrlKey: true })).toBe(false);
    // Back on the canvas the keys are for the layer.
    press(canvas, 'ArrowDown');
    expect(props('n_a')['y']).toBe(101);
    press(canvas, 'Delete');
    expect(layers()).toEqual(['n_b', 'n_t']);
  });

  it('a click on a tab goes into its panel', async () => {
    await open();
    panel('assets', 'Assets');
    fireEvent.click(screen.getByRole('tab', { name: 'Assets' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Delete' });
    expect(layers()).toEqual(['n_a', 'n_b', 'n_t']);
    fireEvent.click(screen.getByRole('tab', { name: 'Vehicle' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Delete' });
    expect(layers()).toEqual(['n_b', 'n_t']);
    // Neither tab was closed.
    for (const name of ['Assets', 'Vehicle'])
      expect(screen.getByRole('tab', { name })).toBeTruthy();
  });

  it('Layers and the Inspector work on the selected layer, and so do keys there', async () => {
    await open();
    press(panel('layers', 'Layers'), 'ArrowRight');
    expect(props('n_a')['x']).toBe(101);
    press(within(panel('inspector', 'Inspector')).getAllByRole('button')[0]!, 'ArrowRight');
    expect(props('n_a')['x']).toBe(102);
    press(panel('layers', 'Layers'), 'Delete');
    expect(layers()).toEqual(['n_b', 'n_t']);
  });

  it('States: a pinned state can be deleted too, only the arrows are the layer’s', async () => {
    await open();
    const area = panel('states', 'States');
    const chip = within(area).getByRole('button', { name: 'on' });
    fireEvent.click(chip);
    expect(st().pinned[DOC]).toEqual({ group: 'mode', state: 'on' });
    press(chip, 'Delete');
    expect(layers()).toEqual(['n_a', 'n_b', 'n_t']);
    press(chip, 'ArrowRight');
    const groups = store().getDoc(DOC)!.data['stateGroups'] as unknown as (typeof MODE)[];
    expect(groups[0]!.states[1]).toEqual({
      name: 'on',
      overrides: [{ target: 'n_a', prop: 'x', value: 101 }],
    });
  });

  it('History: the arrows go through the list and change nothing', async () => {
    await open();
    for (const y of [110, 120, 130]) {
      act(() => c!.setProps(DOC, [{ nodeId: 'n_a', prop: 'y', value: y }], `Move ${y}`));
      store().breakCoalescing();
    }
    act(() => useUiRequests.getState().showHistory());
    const area = panel('history', 'History');
    const row = within(area).getByRole('button', { name: /^Move 110/ });
    fireEvent.click(row);
    expect(props('n_a')['y']).toBe(110);
    press(row, 'ArrowDown');
    expect(document.activeElement?.textContent).toMatch(/^Move 120/);
    expect(props('n_a')['y']).toBe(110);
    expect(store().canRedo()).toBe(true);
  });

  it('a gradient stop takes the arrows and Delete itself', async () => {
    await open();
    const stops = () => (props('n_a')['fill'] as typeof GRADIENT).stops.map((s) => s.at);
    panel('inspector', 'Inspector');
    press(screen.getByRole('button', { name: 'Stop 2 at 50%' }), 'ArrowRight');
    expect([stops(), props('n_a')['x']]).toEqual([[0, 0.51, 1], 100]);
    press(screen.getByRole('button', { name: 'Stop 2 at 51%' }), 'Delete');
    expect([stops(), layers()]).toEqual([
      [0, 1],
      ['n_a', 'n_b', 'n_t'],
    ]);
    // A gradient has two stops at least.
    press(screen.getByRole('button', { name: 'Stop 2 at 100%' }), 'Delete');
    expect([stops(), layers()]).toEqual([
      [0, 1],
      ['n_a', 'n_b', 'n_t'],
    ]);
  });

  it('a gradient stop that was just added or is left over takes the next Delete', async () => {
    await open();
    panel('inspector', 'Inspector');
    const stops = () => (props('n_a')['fill'] as typeof GRADIENT).stops.map((s) => s.at);
    const focused = () => document.activeElement!.getAttribute('aria-label');
    const del = () => press(document.activeElement!, 'Delete');
    const ramp = document.querySelector('.paint-ramp')!;
    fireEvent.pointerDown(ramp);
    fireEvent.click(ramp);
    expect(stops()).toEqual([0, 0.5, 1, 0.5]);
    expect(focused()).toBe('Stop 4 at 50%');
    del();
    expect(stops()).toEqual([0, 0.5, 1]);
    fireEvent.click(screen.getByRole('button', { name: '+ Stop' }));
    del();
    expect(stops()).toEqual([0, 0.5, 1]);
    // Removed with its own button, the next one is selected.
    fireEvent.click(screen.getByRole('button', { name: 'Remove stop 1' }));
    expect(focused()).toBe('Stop 1 at 50%');
    del();
    del();
    expect(stops()).toEqual([0.5, 1]);
    expect(layers()).toEqual(['n_a', 'n_b', 'n_t']);
  });

  it('also when what had the focus is gone, or was left', async () => {
    const canvas = await open();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const list = within(panel('assets', 'Assets')).getByRole('listbox', { name: 'Asset list' });
    const tile = within(list).getAllByRole('option')[0]!;
    fireEvent.click(tile);
    press(tile, 'Delete');
    expect(store().getDoc('ast_car')).toBeUndefined();
    act(() => (document.activeElement as HTMLElement).blur());
    expect(document.activeElement).toBe(document.body);
    // The page has the focus now, but the user is still in Assets.
    for (const key of ['Delete', 'ArrowDown']) fireEvent.keyDown(document.body, { key });
    expect(layers()).toEqual(['n_a', 'n_b', 'n_t']);
    expect(props('n_a')['y']).toBe(100);
    // Until something else is pressed.
    fireEvent.pointerDown(canvas);
    fireEvent.pointerUp(canvas);
    act(() => st().setSelection(DOC, ['n_a']));
    fireEvent.keyDown(document.body, { key: 'Delete' });
    expect(layers()).toEqual(['n_b', 'n_t']);
  });

  it('nothing changes behind a dialog, or while Play runs', async () => {
    await open();
    const dialog = document.body.appendChild(document.createElement('div'));
    dialog.innerHTML = '<div role="dialog" aria-modal="true"><button>Close</button></div>';
    press(dialog.querySelector('button')!, 'ArrowDown');
    press(dialog.querySelector('button')!, 'Backspace');
    dialog.remove();
    act(() => usePlay.setState({ status: 'running' }));
    press(document.body, 'Delete');
    act(() => usePlay.setState({ status: 'stopped' }));
    expect(layers()).toEqual(['n_a', 'n_b', 'n_t']);
    expect(props('n_a')['y']).toBe(100);
    press(document.body, 'Delete');
    expect(layers()).toEqual(['n_b', 'n_t']);
  });

  it('Ctrl+C copies the text that is marked in a panel', async () => {
    const canvas = await open();
    const area = panel('inspector', 'Inspector');
    const text = within(area).getAllByText('opacity')[0]!;
    act(() => area.focus());
    window.getSelection()!.selectAllChildren(text);
    // Nobody took the key: the browser copies.
    expect(fireEvent.keyDown(area, { key: 'c', ctrlKey: true })).toBe(true);
    expect(press(canvas, 'c', { ctrlKey: true })).toBe(false);
    window.getSelection()!.removeAllRanges();
    expect(press(area, 'c', { ctrlKey: true })).toBe(false);
  });
});

describe('07.17 Ctrl+Z after a change in the Inspector', { timeout: 60_000 }, () => {
  it('works with the focus on the checkbox or the list that was changed', async () => {
    await open();
    panel('inspector', 'Inspector');
    const visible = screen.getByRole('checkbox', { name: 'visible' });
    act(() => visible.focus());
    fireEvent.click(visible);
    expect(props('n_a')['visible']).toBe(false);
    press(visible, 'z', { ctrlKey: true });
    expect(props('n_a')['visible']).toBeUndefined();
    press(visible, 'y', { ctrlKey: true });
    expect(props('n_a')['visible']).toBe(false);
    press(visible, 'z', { ctrlKey: true });

    const blend = screen.getByRole<HTMLSelectElement>('combobox', { name: 'blendMode' });
    fireEvent.change(blend, { target: { value: 'multiply' } });
    expect(props('n_a')['blendMode']).toBe('multiply');
    press(blend, 'z', { ctrlKey: true });
    expect(props('n_a')['blendMode']).toBeUndefined();
  });

  it('takes back the typing in a field, and the last change where nothing is typed yet', async () => {
    await open();
    panel('inspector', 'Inspector');
    const x = field('x');
    typeText(x, '140');
    // The browser's own undo.
    expect(press(x, 'z', { ctrlKey: true })).toBe(true);
    // With Tab to the next field: y.
    const y = field('y');
    act(() => y.focus());
    expect(props('n_a')['x']).toBe(140);
    press(y, 'z', { ctrlKey: true });
    expect(props('n_a')['x']).toBe(100);
    expect(docView(st(), DOC).selection).toEqual(['n_a']);
  });

  it('the browser’s undo stays in the field that was typed in', async () => {
    await open();
    panel('inspector', 'Inspector');
    typeText(field('x'), '140');
    expect(browserUndo(field('x'), '100')).toBe(true);
    // Nothing is left to take back here: it would go on in a field that was used before.
    expect(browserUndo(field('x'), '')).toBe(false);
    typeText(field('x'), '150');
    act(() => field('y').focus());
    act(() => st().setSelection(DOC, ['n_b']));
    expect(browserUndo(field('y'), '')).toBe(false);
    expect([props('n_a')['x'], props('n_b')['x']]).toEqual([150, 300]);
  });
});

describe('07.6 typed text and the press that follows', { timeout: 60_000 }, () => {
  it('counts before the press does anything', async () => {
    await open();
    panel('inspector', 'Inspector');
    typeText(field('x'), '140');
    const row = within(panel('layers', 'Layers')).getByText('b');
    expect(props('n_a')['x']).toBe(100);
    fireEvent.pointerDown(row);
    expect(props('n_a')['x']).toBe(140);
    fireEvent.click(row);
    expect(docView(st(), DOC).selection).toEqual(['n_b']);
    expect(props('n_b')['x']).toBe(300);
    // Also when the press closes the panel that the field is in.
    typeText(field('y'), '150');
    fireEvent.pointerDown(screen.getByRole('tab', { name: 'Inspector' }));
    expect(props('n_b')['y']).toBe(150);
  });

  it('dragging the name of a number goes on from what was typed', async () => {
    await open();
    panel('inspector', 'Inspector');
    typeText(field('x'), '140');
    const name = screen.getByText('x', { selector: '.field-label' });
    fireEvent.pointerDown(name, { clientX: 0, pointerId: 1 });
    fireEvent.pointerMove(name, { clientX: 20, pointerId: 1 });
    fireEvent.pointerUp(name, { clientX: 20, pointerId: 1 });
    expect(props('n_a')['x']).toBe(160);
  });

  it('what Claude shows waits until the field is left', async () => {
    await open();
    panel('inspector', 'Inspector');
    const show = (id: string) => act(() => afterTyping(() => st().setSelection(DOC, [id])));
    const selected = () => docView(st(), DOC).selection;
    typeText(field('x'), '140');
    show('n_b');
    expect(selected()).toEqual(['n_a']);
    act(() => field('x').blur());
    await waitFor(() => expect(selected()).toEqual(['n_b']));
    expect([props('n_a')['x'], props('n_b')['x']]).toEqual([140, 300]);
    // With only the focus in a field there is nothing to wait for.
    act(() => field('x').focus());
    show('n_a');
    expect(selected()).toEqual(['n_a']);
  });

  it('a press on what helps with the typing leaves the field open', async () => {
    await open();
    panel('inspector', 'Inspector');
    typeText(field('x'), '140');
    const help = document.body.appendChild(document.createElement('div'));
    help.dataset['keepsFocus'] = '';
    fireEvent.pointerDown(help);
    help.remove();
    expect(document.activeElement).toBe(field('x'));
    expect(props('n_a')['x']).toBe(100);
  });

  it('after editing a text on the canvas the field that was gone to keeps the focus', async () => {
    const canvas = await open();
    act(() => st().setView(DOC, { scale: 1, x: 0, y: 0 }));
    panel('inspector', 'Inspector');
    const edit = () => {
      fireEvent.doubleClick(canvas.querySelector('svg')!, { clientX: 110, clientY: 310 });
      return screen.getByRole('textbox', { name: 'Edit text' });
    };
    typeText(edit(), 'Hello there');
    act(() => field('x').focus());
    expect(props('n_t')['text']).toBe('Hello there');
    expect(document.activeElement).toBe(field('x'));
    // Ended with a key, the canvas goes on.
    fireEvent.keyDown(edit(), { key: 'Enter' });
    expect(screen.queryByRole('textbox', { name: 'Edit text' })).toBeNull();
    expect(document.activeElement?.contains(canvas)).toBe(true);
  });
});
