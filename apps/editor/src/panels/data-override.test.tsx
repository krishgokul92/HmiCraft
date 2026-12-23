/**
 * Live data overrides in Play mode (07 § 7.10, 01 § 1.6 row "Live data scrubbing/overrides"):
 * the Data panel's `OverrideControl` on each field while a prototype runs. The Override switch
 * pins a field at its live value; then a slider (numbers, signals, sequences), a switch
 * (booleans) or a text box (strings) changes it, and every change goes to the run
 * (`setDataOverride`, 08 § 8.3 `dataOverride`). Unchecking, **Clear all** and stopping the run
 * clear overrides; **Pause signals** freezes the simulated fields.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectSession } from '../project/session';
import { useDataSelection } from '../state/data-selection';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { DataPanel, type DataActions } from './DataPanel';

const docs = [
  {
    id: 'ds_vehicle',
    kind: 'data',
    path: 'data/vehicle.data.json',
    data: {
      format: 'hmicraft.data',
      formatVersion: 1,
      id: 'ds_vehicle',
      name: 'vehicle',
      fields: {
        speed: { kind: 'signal', wave: 'sine', min: 0, max: 240, periodMs: 4000 },
        gear: { kind: 'value', type: 'string', value: 'P' },
        headlights: { kind: 'value', type: 'boolean', value: false },
        doors: { kind: 'value', type: 'integer', value: 4, min: 2, max: 5 },
        tracks: { kind: 'value', type: 'list', value: [] },
      },
    },
  },
];

const P = {
  speed: 'data.vehicle.speed',
  gear: 'data.vehicle.gear',
  headlights: 'data.vehicle.headlights',
  doors: 'data.vehicle.doors',
  tracks: 'data.vehicle.tracks',
};

beforeEach(() => {
  const session = {
    store: {
      readOnly: false,
      getDoc: (id: string) => docs.find((d) => d.id === id),
      listDocs: (kind?: string) => docs.filter((d) => !kind || d.kind === kind),
    },
  } as unknown as ProjectSession;
  useEditor.setState({ session, revision: 0, problems: [] });
});

afterEach(() => {
  cleanup();
  act(() => usePlay.getState().stop());
  useDataSelection.getState().select(null);
  useEditor.setState({ session: null });
});

function setup() {
  act(() => {
    usePlay.getState().start(null);
    usePlay.getState().setStatus('running');
    usePlay.getState().setLiveData({
      [P.speed]: 87.5,
      [P.gear]: 'D',
      [P.headlights]: true,
      [P.doors]: 4,
      [P.tracks]: [],
    });
  });
  const actions = { setDataOverride: vi.fn() } satisfies DataActions;
  render(<DataPanel actions={actions} />);
  const row = (path: string) => screen.getByRole('treeitem', { name: path });
  return {
    actions,
    row,
    toggle: (path: string) => within(row(path)).getByRole('checkbox', { name: 'Override' }),
    overrides: () => usePlay.getState().dataOverrides,
  };
}

describe('07.10 Play-mode data overrides (OverrideControl)', () => {
  it('a number is pinned at its live value, then scrubbed with a slider', () => {
    const t = setup();
    expect(within(t.row(P.speed)).queryByRole('slider')).toBeNull();
    fireEvent.click(t.toggle(P.speed));
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.speed, 87.5);
    expect(t.overrides()).toEqual({ [P.speed]: 87.5 });
    expect(t.row(P.speed).className).toContain('overridden');
    const slider = within(t.row(P.speed)).getByRole('slider', {
      name: 'Override value',
    }) as HTMLInputElement;
    // The field's own range; a signal is a number even without a type.
    expect([slider.min, slider.max, slider.value]).toEqual(['0', '240', '87.5']);
    fireEvent.change(slider, { target: { value: '120' } });
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.speed, 120);
    expect(t.overrides()[P.speed]).toBe(120);
    expect(within(t.row(P.speed)).getByText('120')).toBeTruthy();
  });

  it('an integer slider steps by 1 within min/max', () => {
    const t = setup();
    fireEvent.click(t.toggle(P.doors));
    const slider = within(t.row(P.doors)).getByRole('slider') as HTMLInputElement;
    expect([slider.min, slider.max, slider.step]).toEqual(['2', '5', '1']);
    fireEvent.change(slider, { target: { value: '2' } });
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.doors, 2);
  });

  it('a boolean gets a switch and a string a text box', () => {
    const t = setup();
    fireEvent.click(t.toggle(P.headlights));
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.headlights, true);
    const sw = within(t.row(P.headlights)).getByRole('checkbox', { name: 'Override value' });
    expect((sw as HTMLInputElement).checked).toBe(true);
    fireEvent.click(sw);
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.headlights, false);
    fireEvent.click(t.toggle(P.gear));
    const text = within(t.row(P.gear)).getByRole('textbox', { name: 'Override value' });
    expect((text as HTMLInputElement).value).toBe('D');
    fireEvent.change(text, { target: { value: 'R' } });
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.gear, 'R');
    expect(t.overrides()).toEqual({ [P.headlights]: false, [P.gear]: 'R' });
    // Other types (a list) can be pinned at their live value but have no editor.
    fireEvent.click(t.toggle(P.tracks));
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.tracks, []);
    expect(within(t.row(P.tracks)).queryByLabelText('Override value')).toBeNull();
  });

  it('unchecking clears one override; Clear all clears every one', () => {
    const t = setup();
    fireEvent.click(t.toggle(P.speed));
    fireEvent.click(t.toggle(P.gear));
    fireEvent.click(t.toggle(P.speed));
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.speed, null);
    expect(t.overrides()).toEqual({ [P.gear]: 'D' });
    expect(t.row(P.speed).className).not.toContain('overridden');
    fireEvent.click(t.toggle(P.headlights));
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(t.overrides()).toEqual({});
    expect(t.actions.setDataOverride).toHaveBeenCalledWith(P.gear, null);
    expect(t.actions.setDataOverride).toHaveBeenCalledWith(P.headlights, null);
    expect((screen.getByRole('button', { name: 'Clear all' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('Pause signals freezes simulated fields at their live values', () => {
    const t = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Pause signals' }));
    expect(t.overrides()).toEqual({ [P.speed]: 87.5 });
    expect(t.actions.setDataOverride).toHaveBeenCalledTimes(1);
  });

  it('without simulation a field may have no value; an override starts at its design value', () => {
    const t = setup();
    const simulation = screen.getByRole('checkbox', { name: 'Simulation' }) as HTMLInputElement;
    expect(simulation.checked).toBe(true);
    fireEvent.click(simulation);
    expect(usePlay.getState().simulation).toBe(false);
    act(() => usePlay.getState().setLiveData({ [P.speed]: null, [P.headlights]: null }));
    expect(within(t.row(P.speed)).getByText('no value')).toBeTruthy();
    expect(within(t.row(P.gear)).getByText('"D"')).toBeTruthy();
    // There is nothing to freeze.
    expect(
      (screen.getByRole('button', { name: 'Pause signals' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(t.toggle(P.speed));
    // A sine of 0 to 240 has the design value 120.
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.speed, 120);
    expect(within(t.row(P.speed)).getByRole('slider')).toBeTruthy();
    fireEvent.click(t.toggle(P.headlights));
    expect(t.actions.setDataOverride).toHaveBeenLastCalledWith(P.headlights, false);
    // A new run starts with simulation.
    act(() => usePlay.getState().start(null));
    expect(usePlay.getState().simulation).toBe(true);
  });

  it('design mode has no overrides; stopping the run clears them', () => {
    const t = setup();
    fireEvent.click(t.toggle(P.speed));
    act(() => usePlay.getState().stop());
    expect(t.overrides()).toEqual({});
    expect(screen.queryAllByRole('checkbox', { name: 'Override' })).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Pause signals' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Simulation' })).toBeNull();
  });
});
