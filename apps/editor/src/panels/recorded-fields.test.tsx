/**
 * Inspector fields on the real engine and controller: params of a placed component and axes of a
 * 3D position while they are dragged or recorded in a state (07 § 7.5, § 7.6), and "Literal" on
 * several layers, where each one keeps what it shows.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  closeCanvas,
  layer,
  MODE,
  openCanvas,
  vehicleWith,
  type CanvasBench,
} from '../canvas/canvas-fixture';
import { findNode, rootNode } from '../project/nodes';
import type { EditorController } from '../shell/editor-controller';
import { useEditor } from '../state/editor-store';
import { behaviorFiles, closeController, openController } from './behavior-fixture';
import { Inspector } from './Inspector';

afterEach(() => {
  cleanup();
  closeCanvas();
});

const CHIP = {
  format: 'hmicraft.component',
  formatVersion: 1,
  id: 'cmp_chip',
  name: 'Chip',
  params: {
    tint: { type: 'color', default: '#FFFFFFFF' },
    size: { type: 'number', default: 10 },
    wide: { type: 'size', default: 'hug' },
  },
  root: { id: 'n_chipRoot', type: 'group', name: 'root', props: { width: 100, height: 50 } },
};

/** Opens a screen with these layers, a component "Chip" and the Inspector on the given layers. */
async function inspect(children: unknown[], selected: string[]): Promise<CanvasBench> {
  const files = vehicleWith(children, { stateGroups: [MODE] });
  files['components/chip.component.json'] = CHIP;
  const b = await openCanvas(files);
  b.select(...selected);
  render(<Inspector actions={b.c} />);
  return b;
}

const chip = (params?: Record<string, unknown>) =>
  layer(
    'instance',
    'i',
    { x: 10, y: 10 },
    { component: 'cmp_chip', ...(params ? { params } : {}) },
  );

function type(field: HTMLElement, text: string): void {
  act(() => field.focus());
  fireEvent.change(field, { target: { value: text } });
  act(() => field.blur());
}

/** Drags the label of a field by steps of 10 px. */
function scrub(label: HTMLElement, by: number): void {
  label.setPointerCapture ??= () => {};
  fireEvent.pointerDown(label, { clientX: 0, pointerId: 1 });
  for (let x = 10; x <= by; x += 10) fireEvent.pointerMove(label, { clientX: x, pointerId: 1 });
  fireEvent.pointerUp(label, { clientX: by, pointerId: 1 });
}

function literal(kind: string, index = 0): void {
  fireEvent.click(screen.getAllByTitle(`${kind} value — click to change`)[index]!);
  fireEvent.click(within(screen.getByRole('menu')).getByText(/Literal/));
}

const undoSteps = (c: EditorController) => c.session.store.history().entries.length;

describe('07.6 params of a placed component', () => {
  const params = (b: CanvasBench) => b.node('n_i')['params'];

  it('dragging the label of a number changes it with every step, as one undo step', async () => {
    const b = await inspect([chip()], ['n_i']);
    const before = undoSteps(b.c);
    const label = screen.getByText('size', { selector: '.field-label' });
    label.setPointerCapture ??= () => {};
    fireEvent.pointerDown(label, { clientX: 0, pointerId: 1 });
    fireEvent.pointerMove(label, { clientX: 20, pointerId: 1 });
    expect(params(b)).toEqual({ size: 30 });
    fireEvent.pointerMove(label, { clientX: 40, pointerId: 1 });
    fireEvent.pointerUp(label, { clientX: 40, pointerId: 1 });
    expect(params(b)).toEqual({ size: 50 });
    expect(undoSteps(b.c)).toBe(before + 1);
    // The next drag is a step of its own.
    scrub(screen.getByText('size', { selector: '.field-label' }), 10);
    expect(params(b)).toEqual({ size: 60 });
    act(() => b.c.undo());
    expect(params(b)).toEqual({ size: 50 });
  });

  it('a color picked for a param stays, as one undo step', async () => {
    const b = await inspect([chip()], ['n_i']);
    const picker = screen.getByLabelText<HTMLInputElement>('tint color');
    act(() => picker.focus());
    for (const c of ['#200000', '#800000', '#ff0000'])
      fireEvent.input(picker, { target: { value: c } });
    expect(params(b)).toEqual({ tint: '#FF0000FF' });
    act(() => picker.blur());
    expect(params(b)).toEqual({ tint: '#FF0000FF' });
    act(() => b.c.undo());
    expect(params(b) ?? {}).toEqual({});
  });

  it('a color picker that is only opened and left stores nothing', async () => {
    const b = await inspect([chip()], ['n_i']);
    const before = undoSteps(b.c);
    const picker = screen.getByLabelText('tint color');
    act(() => picker.focus());
    act(() => picker.blur());
    expect(params(b)).toBeUndefined();
    expect(undoSteps(b.c)).toBe(before);
  });

  it('while a state is pinned, params are recorded in it and go on from there', async () => {
    const b = await inspect([chip({ size: 20 })], ['n_i']);
    act(() => b.pin('on'));
    scrub(screen.getByText('size', { selector: '.field-label' }), 30);
    expect(b.overrides('on')).toEqual({ 'n_i.size': 50 });
    scrub(screen.getByText('size', { selector: '.field-label' }), 10);
    expect(b.overrides('on')).toEqual({ 'n_i.size': 60 });
    expect(params(b)).toEqual({ size: 20 });
    act(() => b.c.undo());
    act(() => b.c.undo());
    expect(b.overrides('on')).toEqual({});
  });

  it('a size param is a number, hug or fill', async () => {
    const b = await inspect([chip()], ['n_i']);
    fireEvent.change(screen.getByLabelText('wide mode'), { target: { value: 'fill' } });
    expect(params(b)).toEqual({ wide: 'fill' });
  });
});

describe('07.6 "Literal" keeps what a layer shows', () => {
  const RECT = { x: 0, y: 0, width: 50, height: 50 };

  it('on several layers, each its own value', async () => {
    const accent = { $token: 'color.accent' };
    const b = await inspect(
      [
        layer('rect', 'a', { ...RECT, fill: accent }),
        layer('ellipse', 'b', { ...RECT, x: 100, fill: accent }),
        layer('rect', 'c', { ...RECT, opacity: { $bind: 'self.x / 100', fallback: 1 }, x: 25 }),
        layer('rect', 'd', { ...RECT, opacity: { $bind: 'self.x / 100', fallback: 1 }, x: 75 }),
      ],
      ['n_a', 'n_b'],
    );
    literal('token');
    expect([b.props('n_a')['fill'], b.props('n_b')['fill']]).toEqual(['#0A66D9FF', '#0A66D9FF']);
    act(() => b.c.undo());
    expect(b.props('n_a')['fill']).toEqual(accent);
    act(() => b.select('n_c', 'n_d'));
    literal('binding');
    expect([b.props('n_c')['opacity'], b.props('n_d')['opacity']]).toEqual([0.25, 0.75]);
  });

  it('on several translated texts', async () => {
    const text = { $t: 'settings.resetTitle' };
    const b = await inspect(
      [layer('text', 't1', { text }), layer('text', 't2', { y: 40, text })],
      ['n_t1', 'n_t2'],
    );
    literal('translated');
    for (const id of ['n_t1', 'n_t2']) expect(b.props(id)['text']).toBe('Reset the demo?');
  });

  it('on a param, which the canvas cannot tell', async () => {
    const b = await inspect([chip({ tint: { $token: 'color.accent' } })], ['n_i']);
    literal('token');
    expect(b.node('n_i')['params']).toEqual({ tint: '#0A66D9FF' });
  });

  it('and a plain value stays as it is', async () => {
    const b = await inspect([layer('rect', 'a', { ...RECT, opacity: 0.123456 })], ['n_a']);
    const before = undoSteps(b.c);
    literal('literal');
    expect(undoSteps(b.c)).toBe(before);
  });
});

describe('07.6 width and height', () => {
  it('"Fixed" keeps the size of each layer; ↺ goes back to the default', async () => {
    const b = await inspect(
      [layer('text', 't1', { text: 'Hi' }), layer('text', 't2', { y: 40, text: 'Hello there' })],
      ['n_t1', 'n_t2'],
    );
    const measured = ['n_t1', 'n_t2'].map((id) => Math.round(b.engine.layoutBox(id)!.width));
    expect(measured[0]).not.toBe(measured[1]);
    fireEvent.change(screen.getByLabelText('width mode'), { target: { value: 'fixed' } });
    expect([b.props('n_t1')['width'], b.props('n_t2')['width']]).toEqual(measured);
    act(() => b.select('n_t1'));
    fireEvent.click(screen.getByRole('button', { name: 'Reset width to default' }));
    expect(b.props('n_t1')).toEqual({ text: 'Hi' });
  });

  it('a bound width shows its binding', async () => {
    const width = { $bind: '40 + 2', fallback: 10 };
    await inspect([layer('rect', 'a', { x: 0, y: 0, width, height: 50 })], ['n_a']);
    const row = screen.getByText('width', { selector: '.field-label' }).closest('.prop-row');
    expect(row?.textContent).toContain('40 + 2 = 42');
    expect(screen.queryByLabelText('width mode')).toBeNull();
  });
});

describe('07.6 a 3D position while a state is pinned', () => {
  let c: EditorController | null = null;
  afterEach(() => {
    closeController(c);
    c = null;
  });
  const field = (axis: string) =>
    within(document.querySelector<HTMLElement>('[data-prop="position"]')!).getByLabelText(axis);
  const doc = () => c!.session.store.getDoc('s3d_car')!;
  const side = () =>
    (doc().data['stateGroups'] as { states: { overrides?: { value: unknown }[] }[] }[])[0]!
      .states[1]!.overrides;

  it('one axis after the other: each keeps what the others were set to', async () => {
    c = await openController('s3d_car', behaviorFiles());
    useEditor.getState().setSelection('s3d_car', ['n_cam']);
    useEditor.getState().setPinned('s3d_car', { group: 'view', state: 'side' });
    render(<Inspector actions={c} />);
    type(field('X'), '10');
    type(field('Y'), '4');
    type(field('Z'), '-7');
    expect(side()).toEqual([{ target: 'n_cam', prop: 'position', value: [10, 4, -7] }]);
    const base = findNode(rootNode(doc()), 'n_cam')!.node.props;
    expect(base).toEqual({ position: [3.1, 1.45, 5] });

    fireEvent.click(screen.getByRole('button', { name: 'Remove position from state side' }));
    expect(side() ?? []).toEqual([]);
  });
});

describe('07.5 a value that is taken away in a state or at a key', () => {
  const RECT = { x: 0, y: 0, width: 50, height: 50 };
  const SHADOW = { offsetX: 0, offsetY: 4, blur: 8, spread: 0, color: '#000000FF' };
  const errors = (b: CanvasBench) =>
    b.c.session.store.validate().filter((p) => p.severity === 'error' && p.docId === 'scr_vehicle');
  const remove = () => fireEvent.click(screen.getByText('Remove'));

  it('a shadow: there is none in the state, the design keeps its own', async () => {
    const b = await inspect([layer('rect', 'a', { ...RECT, shadow: SHADOW })], ['n_a']);
    act(() => b.pin('on'));
    remove();
    expect(b.overrides('on')).toEqual({ 'n_a.shadow': null });
    expect(b.shown('n_a', 'shadow')).toEqual([null]);
    expect(b.props('n_a')['shadow']).toEqual(SHADOW);
    expect(errors(b)).toEqual([]);
    // In the design nothing is stored for it.
    act(() => b.c.undo());
    act(() => b.pin(null));
    remove();
    expect(b.props('n_a')).toEqual(RECT);
  });

  it('the columns of a grid, and the place of a layer in it', async () => {
    const cell = layer('rect', 'c', { width: 10, height: 10, gridColumn: 2 });
    const grid = layer(
      'group',
      'g',
      { width: 300, height: 100, layout: 'grid', gridColumns: ['100', '200'] },
      { children: [cell] },
    );
    const b = await inspect([grid], ['n_c']);
    act(() => b.pin('on'));
    expect(b.engine.layoutBox('n_c')!.x).toBe(100);
    fireEvent.click(screen.getByRole('checkbox', { name: 'column auto' }));
    expect(b.overrides('on')).toEqual({ 'n_c.gridColumn': null });
    expect(b.engine.layoutBox('n_c')!.x).toBe(0);
    expect(errors(b)).toEqual([]);
  });

  it('a guide', async () => {
    const line = layer('path', 'line', { x: 0, y: 200, width: 300, height: 1, d: 'M0 0 H300' });
    const dot = { ...RECT, guide: 'n_line', guideProgress: 0.5 };
    const b = await inspect([line, layer('rect', 'a', dot)], ['n_a']);
    act(() => b.pin('on'));
    expect(b.engine.guideOf('n_a')).not.toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'guide' }), { target: { value: '' } });
    expect(b.overrides('on')).toEqual({ 'n_a.guide': null });
    expect(b.engine.guideOf('n_a')).toBeNull();
    expect(errors(b)).toEqual([]);
  });

  it('a shadow at a key of an animation', async () => {
    const intro = { name: 'intro', durationMs: 1000, tracks: [] };
    const files = vehicleWith([layer('rect', 'a', { ...RECT, shadow: SHADOW })], {
      animations: [intro],
    });
    const b = await openCanvas(files);
    b.select('n_a');
    act(() => b.autoKey('intro', 500));
    render(<Inspector actions={b.c} />);
    remove();
    expect(b.keys('intro')['n_a.shadow']).toContainEqual([500, null]);
    expect(b.shown('n_a', 'shadow')).toEqual([null]);
    expect(b.props('n_a')['shadow']).toEqual(SHADOW);
    expect(errors(b)).toEqual([]);
  });
});
