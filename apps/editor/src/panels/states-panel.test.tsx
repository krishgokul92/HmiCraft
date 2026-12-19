/**
 * States panel (07 § 7.5, 03 § 3.4): the default transition keeps easing and delay when its
 * duration changes (regression), easing through the easing editor, delay, the from → to table,
 * group order by dragging and with ↑/↓, auto-rule order, 3D scenes (07 § 7.14), recording
 * instance params while a state is pinned, and editing an override's value in place. Each
 * committed edit is one undo step. Transition previews: `states-preview.test.tsx`.
 */
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import type { EditorController } from '../shell/editor-controller';
import { useEditor } from '../state/editor-store';
import { closeController, openController } from './behavior-fixture';
import { InstanceSection } from './ParamsSection';
import { StatesPanel, type StateGroupDef } from './StatesPanel';

let controller: EditorController | null = null;

afterEach(() => {
  cleanup();
  closeController(controller);
  controller = null;
});

async function open(docId: string) {
  controller = await openController(docId);
  const c = controller;
  const store = c.session.store;
  return {
    c,
    store,
    group: (name: string) =>
      (store.getDoc(docId)!.data.stateGroups as unknown as StateGroupDef[]).find(
        (g) => g.name === name,
      )!,
    steps: () => store.history().applied,
    errors: () =>
      store
        .validate([docId])
        .filter((p) => p.severity === 'error')
        .map((p) => `${p.code} ${p.path}`),
  };
}

const section = (name: string) => screen.getByRole('region', { name: `State group ${name}` });

describe('03.4 default transition of a group', () => {
  it('changing the duration keeps easing and delay (regression)', async () => {
    const t = await open('s3d_car');
    t.c.setGroupTransition('s3d_car', 'sg_view', { delayMs: 100 });
    expect(t.group('view').transition).toEqual({
      durationMs: 600,
      easing: 'easeInOutCubic',
      delayMs: 100,
    });
    t.c.setGroupDuration('s3d_car', 'sg_view', 400);
    expect(t.group('view').transition).toEqual({
      durationMs: 400,
      easing: 'easeInOutCubic',
      delayMs: 100,
    });
    // 0 removes only the duration.
    t.c.setGroupDuration('s3d_car', 'sg_view', 0);
    expect(t.group('view').transition).toEqual({ easing: 'easeInOutCubic', delayMs: 100 });
  });

  it('shows the groups of a 3D scene and edits duration, easing and delay', async () => {
    const t = await open('s3d_car');
    render(<StatesPanel actions={t.c} />);
    const view = section('view');
    const duration = within(view).getByRole('spinbutton', {
      name: 'Transition of view duration (ms)',
    });
    expect((duration as HTMLInputElement).value).toBe('600');
    const before = t.steps();
    fireEvent.change(duration, { target: { value: '750' } });
    fireEvent.blur(duration);
    expect(t.group('view').transition).toEqual({ durationMs: 750, easing: 'easeInOutCubic' });
    expect(t.steps()).toBe(before + 1);

    const paint = section('paint');
    fireEvent.click(within(paint).getByRole('button', { name: 'Transition of paint easing' }));
    const dialog = screen.getByRole('dialog', { name: 'Transition of paint easing' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'easeOutCubic' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(t.group('paint').transition).toEqual({ easing: 'easeOutCubic' });
    const delay = within(paint).getByRole('spinbutton', { name: 'Transition of paint delay (ms)' });
    fireEvent.change(delay, { target: { value: '50' } });
    fireEvent.blur(delay);
    expect(t.group('paint').transition).toEqual({ easing: 'easeOutCubic', delayMs: 50 });
    expect(t.steps()).toBe(before + 3);

    // A spring (P1) sets its own duration.
    fireEvent.click(within(paint).getByRole('button', { name: 'Transition of paint easing' }));
    const again = screen.getByRole('dialog', { name: 'Transition of paint easing' });
    fireEvent.click(within(again).getByRole('button', { name: 'Spring' }));
    fireEvent.click(within(again).getByRole('button', { name: 'Apply' }));
    expect(t.group('paint').transition).toEqual({
      easing: { spring: { stiffness: 170, damping: 26, mass: 1 } },
      delayMs: 50,
    });
    expect(t.errors()).toEqual([]);
  });
});

describe('03.4 from → to transitions table', () => {
  it('adds, edits, reorders and removes rules, one undo step each', async () => {
    const t = await open('s3d_car');
    render(<StatesPanel actions={t.c} />);
    const view = section('view');
    fireEvent.click(within(view).getByRole('button', { name: 'Transitions from → to…' }));
    const table = within(view).getByRole('group', { name: 'Transitions of view' });
    const before = t.steps();
    fireEvent.click(within(table).getByRole('button', { name: '+ Transition' }));
    expect(t.group('view').transitions).toEqual([
      { from: '*', to: 'front', durationMs: 600, easing: 'easeInOutCubic' },
    ]);
    fireEvent.change(within(table).getByRole('combobox', { name: 'From of rule 1' }), {
      target: { value: 'rear' },
    });
    expect(t.group('view').transitions).toEqual([
      { from: 'rear', to: 'front', durationMs: 600, easing: 'easeInOutCubic' },
    ]);
    const duration = within(table).getByRole('spinbutton', {
      name: 'Transition rear → front duration (ms)',
    });
    fireEvent.change(duration, { target: { value: '900' } });
    fireEvent.blur(duration);
    const delay = within(table).getByRole('spinbutton', {
      name: 'Transition rear → front delay (ms)',
    });
    fireEvent.change(delay, { target: { value: '100' } });
    fireEvent.blur(delay);
    expect(t.group('view').transitions).toEqual([
      { from: 'rear', to: 'front', durationMs: 900, easing: 'easeInOutCubic', delayMs: 100 },
    ]);
    fireEvent.click(within(table).getByRole('button', { name: '+ Transition' }));
    expect(t.group('view').transitions!.map((r) => `${r.from}>${r.to}`)).toEqual([
      'rear>front',
      '*>front',
    ]);
    // A pair that is already in the table cannot be chosen again.
    const to2 = within(table).getByRole('combobox', {
      name: 'From of rule 2',
    }) as HTMLSelectElement;
    expect([...to2.options].find((o) => o.value === 'rear')!.disabled).toBe(true);
    fireEvent.click(within(table).getByRole('button', { name: 'Move * → front up' }));
    expect(t.group('view').transitions!.map((r) => `${r.from}>${r.to}`)).toEqual([
      '*>front',
      'rear>front',
    ]);
    fireEvent.click(within(table).getByRole('button', { name: 'Remove * → front' }));
    expect(t.group('view').transitions!.map((r) => `${r.from}>${r.to}`)).toEqual(['rear>front']);
    expect(t.steps()).toBe(before + 7);
    expect(t.errors()).toEqual([]);
    act(() => t.store.undo());
    expect(t.group('view').transitions).toHaveLength(2);
  });
});

describe('07.5 group priority order', () => {
  /** A drag's data, as the browser keeps it between dragstart and drop. */
  function dataTransfer() {
    const data = new Map<string, string>();
    return {
      effectAllowed: 'all',
      dropEffect: 'none',
      setData: (k: string, v: string) => void data.set(k, v),
      getData: (k: string) => data.get(k) ?? '',
      get types() {
        return [...data.keys()];
      },
    };
  }

  it('drags a group before another, one undo step each; dropping on itself does nothing', async () => {
    const t = await open('s3d_car');
    render(<StatesPanel actions={t.c} />);
    const names = () =>
      (t.store.getDoc('s3d_car')!.data.stateGroups as unknown as StateGroupDef[]).map(
        (g) => g.name,
      );
    expect(names()).toEqual(['view', 'paint']);
    const before = t.steps();
    let dt = dataTransfer();
    fireEvent.dragStart(screen.getByLabelText('Drag paint to reorder'), { dataTransfer: dt });
    expect(dt.effectAllowed).toBe('move');
    expect(section('paint').className).toContain('dragging');
    fireEvent.dragOver(section('view'), { dataTransfer: dt, clientY: 0 });
    expect(section('view').className).toContain('drop-before');
    fireEvent.drop(section('view'), { dataTransfer: dt });
    expect(names()).toEqual(['paint', 'view']);
    expect(t.steps()).toBe(before + 1);
    expect(section('view').className).not.toMatch(/drop-|dragging/);
    // Onto itself: no change, no undo step.
    dt = dataTransfer();
    fireEvent.dragStart(screen.getByLabelText('Drag view to reorder'), { dataTransfer: dt });
    fireEvent.dragOver(section('view'), { dataTransfer: dt, clientY: 0 });
    fireEvent.drop(section('view'), { dataTransfer: dt });
    expect(names()).toEqual(['paint', 'view']);
    expect(t.steps()).toBe(before + 1);
    // Back again by dropping paint on the lower half of view (after it), then undo.
    dt = dataTransfer();
    fireEvent.dragStart(screen.getByLabelText('Drag paint to reorder'), { dataTransfer: dt });
    // jsdom has no DragEvent, so the pointer's y is set by hand (the box is 0 px high there).
    const over = createEvent.dragOver(section('view'), { dataTransfer: dt });
    Object.defineProperty(over, 'clientY', { value: 1 });
    fireEvent(section('view'), over);
    expect(section('view').className).toContain('drop-after');
    fireEvent.drop(section('view'), { dataTransfer: dt });
    expect(names()).toEqual(['view', 'paint']);
    act(() => t.store.undo());
    expect(names()).toEqual(['paint', 'view']);
    // A drag that is not a group's (e.g. a file) is not accepted.
    fireEvent.dragEnd(screen.getByLabelText('Drag view to reorder'));
    fireEvent.dragOver(section('paint'), { dataTransfer: dataTransfer(), clientY: 0 });
    expect(section('paint').className).not.toContain('drop-');
  });

  it('↑ and ↓ move a group by one from the keyboard, one undo step each', async () => {
    const t = await open('s3d_car');
    render(<StatesPanel actions={t.c} />);
    const names = () =>
      (t.store.getDoc('s3d_car')!.data.stateGroups as unknown as StateGroupDef[]).map(
        (g) => g.name,
      );
    const before = t.steps();
    // ↓ on the first group (regression: it did nothing).
    fireEvent.click(within(section('view')).getByRole('button', { name: '↓' }));
    expect(names()).toEqual(['paint', 'view']);
    fireEvent.click(within(section('view')).getByRole('button', { name: '↑' }));
    expect(names()).toEqual(['view', 'paint']);
    expect(t.steps()).toBe(before + 2);
    expect(
      (within(section('view')).getByRole('button', { name: '↑' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      (within(section('paint')).getByRole('button', { name: '↓' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('03.4 automatic rules', () => {
  it('reorders rules, one undo step each', async () => {
    const t = await open('scr_vehicle');
    render(<StatesPanel actions={t.c} />);
    const playback = section('playback');
    fireEvent.click(within(playback).getByRole('button', { name: 'Automatic rules…' }));
    const rules = within(playback).getByRole('group', { name: 'Automatic rules of playback' });
    fireEvent.click(within(rules).getByRole('button', { name: '+ Rule' }));
    fireEvent.click(within(rules).getByRole('button', { name: '+ Rule' }));
    fireEvent.change(within(rules).getAllByRole('combobox', { name: 'Rule state' })[1]!, {
      target: { value: 'paused' },
    });
    expect(t.group('playback').auto).toEqual([
      { when: 'true', state: 'playing' },
      { when: 'true', state: 'paused' },
    ]);
    const before = t.steps();
    fireEvent.click(within(rules).getByRole('button', { name: 'Move rule 2 up' }));
    expect(t.group('playback').auto).toEqual([
      { when: 'true', state: 'paused' },
      { when: 'true', state: 'playing' },
    ]);
    expect(t.steps()).toBe(before + 1);
    fireEvent.click(within(rules).getByRole('button', { name: 'Move rule 1 down' }));
    expect(t.group('playback').auto![0]!.state).toBe('playing');
    expect(t.steps()).toBe(before + 2);
  });
});

describe('07.5 recording while a state is pinned', () => {
  it('records an instance param as a param override and shows it', async () => {
    const t = await open('scr_vehicle');
    act(() =>
      useEditor.getState().setPinned('scr_vehicle', { group: 'playback', state: 'paused' }),
    );
    const node = () =>
      (
        t.store.getDoc('scr_vehicle')!.data.root as {
          children: { id: string; params?: Record<string, unknown> }[];
        }
      ).children.find((n) => n.id === 'n_play')!;
    render(
      <InstanceSection docId="scr_vehicle" node={node() as never} readOnly={false} actions={t.c} />,
    );
    const before = t.steps();
    fireEvent.click(screen.getByRole('checkbox', { name: 'selected' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'variant' }), {
      target: { value: 'secondary' },
    });
    const paused = t.group('playback').states.find((s) => s.name === 'paused')!;
    expect(paused.overrides).toEqual([
      { target: 'n_play', param: 'selected', value: false },
      { target: 'n_play', param: 'variant', value: 'secondary' },
    ]);
    // The authored params are unchanged; the Inspector shows the pinned state's values.
    expect(node().params).toBeUndefined();
    expect((screen.getByRole('checkbox', { name: 'selected' }) as HTMLInputElement).checked).toBe(
      false,
    );
    expect(t.steps()).toBe(before + 2);
    expect(t.errors()).toEqual([]);
    // Unpinned, edits change the authored params again.
    act(() => useEditor.getState().setPinned('scr_vehicle', null));
    t.c.setParam('scr_vehicle', 'n_play', 'params', 'label', 'Play');
    expect(node().params).toEqual({ label: 'Play' });
  });

  it('lists overrides of a 3D scene state and edits a literal value in place', async () => {
    const t = await open('s3d_car');
    act(() => useEditor.getState().setPinned('s3d_car', { group: 'view', state: 'side' }));
    t.c.setProps('s3d_car', [{ nodeId: 'n_cam', prop: 'position', value: [5.6, 1.15, 0] }], 'Move');
    act(() => useEditor.getState().setPinned('s3d_car', null));
    render(<StatesPanel actions={t.c} />);
    const view = section('view');
    fireEvent.click(within(view).getByRole('button', { name: 'Edit mainCam.position in side' }));
    const input = within(view).getByRole('textbox', { name: 'mainCam.position in side' });
    fireEvent.change(input, { target: { value: '[5.6, 1.2, 0]' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    const side = t.group('view').states.find((s) => s.name === 'side')!;
    expect(side.overrides).toEqual([{ target: 'n_cam', prop: 'position', value: [5.6, 1.2, 0] }]);
    expect(t.errors()).toEqual([]);
  });
});
