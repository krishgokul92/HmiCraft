/**
 * Import DBC through the app (07 § 7.10): the Data panel's button picks and reads the file, the
 * picker imports into a new data source in one undo step, badges show, a field's CAN signal is
 * changed in its form, and the CAN tab lists the messages (07 § 7.23).
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '../App';
import { MemoryPlatform } from '../platform/memory';
import { useDataSelection } from '../state/data-selection';
import { useEditor } from '../state/editor-store';
import { createProject } from '../test-app';
import { DBC } from './test-dbc';
import { useDbcImport } from './dbc-import';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useDbcImport.getState().close();
  useDataSelection.getState().select(null);
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
});

it('imports a DBC into a new data source and links a field', { timeout: 60_000 }, async () => {
  const platform = new MemoryPlatform({
    pickFilesResult: ['/inbox/vehicle.dbc'],
    files: { '/inbox/vehicle.dbc': DBC },
  });
  render(<App platform={platform} sampleRoot={null} />);
  await createProject('Bus Demo', 'Center display');
  await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 15_000 });
  act(() => useEditor.getState().showPanel('data'));
  await screen.findByText('This project has no data sources.');
  const store = useEditor.getState().session!.store;

  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Import DBC…' }));
  });
  const dialog = await screen.findByRole('dialog', { name: 'Import DBC' });
  expect(within(dialog).getByText('vehicle.dbc · 3 messages, 5 signals')).toBeTruthy();
  // No data source yet: a new one named after the file.
  expect(
    (within(dialog).getByRole('textbox', { name: 'New data source name' }) as HTMLInputElement)
      .value,
  ).toBe('vehicle');
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'All signals of VehicleStatus' }));
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Field for VehSpd_Kph' }), {
    target: { value: 'speed' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Import' }));
  expect(screen.queryByRole('dialog', { name: 'Import DBC' })).toBeNull();

  const doc = store.listDocs('data').find((d) => d.data['name'] === 'vehicle')!;
  expect(doc.data['fields']).toEqual({
    speed: {
      kind: 'value',
      type: 'number',
      value: 0,
      can: { message: 'VehicleStatus', signal: 'VehSpd_Kph' },
    },
    gear: {
      kind: 'value',
      type: 'string',
      value: 'P',
      can: { message: 'VehicleStatus', signal: 'Gear' },
    },
  });
  expect((doc.data['can'] as { catalog: string }).catalog).toBe('vehicle.dbc');
  expect(store.undoLabel()).toBe('Import CAN signals');

  // Badges on the source and its fields.
  const tree = screen.getByRole('tree', { name: 'Data sources' });
  expect(
    within(within(tree).getByRole('treeitem', { name: 'data.vehicle' })).getByText('CAN · 1'),
  ).toBeTruthy();
  const speedRow = within(tree).getByRole('treeitem', { name: 'data.vehicle.speed' });
  expect(within(speedRow).getByText('CAN').getAttribute('title')).toBe(
    'Reads CAN signal VehicleStatus.VehSpd_Kph',
  );

  // The field's form changes which signal it reads.
  fireEvent.click(speedRow);
  const form = screen.getByLabelText('Field data.vehicle.speed');
  const choice = within(form).getByRole('combobox', { name: 'CAN signal' }) as HTMLSelectElement;
  expect(choice.value).toBe('VehicleStatus\u0000VehSpd_Kph');
  fireEvent.change(choice, { target: { value: '' } });
  expect(
    (store.getDoc(doc.id)!.data['fields'] as Record<string, { can?: unknown }>)['speed']!.can,
  ).toBeUndefined();
  expect(store.undoLabel()).toBe('Unlink CAN signal');

  // The CAN tab lists the messages.
  act(() => useEditor.getState().showPanel('can'));
  expect(await screen.findByRole('region', { name: 'Message VehicleStatus' })).toBeTruthy();
  expect(screen.getByText('Press Play to see the bus.')).toBeTruthy();

  // One undo step each.
  act(() => {
    store.undo();
    store.undo();
  });
  expect(store.listDocs('data')).toHaveLength(0);
});
