/**
 * Authoring data in the editor (07 § 7.10, 07 § 7.12, 02 § 2.13), in a new project on the memory
 * platform: creating, renaming and deleting data sources, fields of every kind and value type,
 * list items in the table editor, signal parameters with the sparkline, inline validation and one
 * undo step per committed edit.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { App } from '../App';
import { MemoryPlatform } from '../platform/memory';
import * as M from '../shell/model-commands';
import { useDataSelection } from '../state/data-selection';
import { useEditor } from '../state/editor-store';
import { useReveal } from '../state/reveal-request';
import { createProject } from '../test-app';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useDataSelection.getState().select(null);
  useEditor.getState().session?.dispose();
  useEditor.getState().setSession(null);
});

const CSV_PATH = '/inbox/drive-cycle.csv';
const CSV = 't_s,speed_kmh,rpm\n0,0,800\n0.5,12,1500\n1,20,1900\n';

/** A new project from the Center display template, with the Data panel in front. */
async function newProject() {
  const platform = new MemoryPlatform({
    pickFilesResult: [CSV_PATH],
    files: { [CSV_PATH]: CSV },
  });
  render(<App platform={platform} sampleRoot={null} />);
  await createProject('Drive Demo', 'Center display');
  await screen.findByRole('toolbar', { name: 'Main toolbar' }, { timeout: 15_000 });
  act(() => useEditor.getState().showPanel('data'));
  await screen.findByText('This project has no data sources.');
  return { platform, store: useEditor.getState().session!.store };
}

type Store = Awaited<ReturnType<typeof newProject>>['store'];

const dataDoc = (store: Store, name: string) =>
  store.listDocs('data').find((d) => d.data['name'] === name);
const fieldsOf = (store: Store, name: string) =>
  (dataDoc(store, name)?.data['fields'] ?? {}) as Record<string, Record<string, unknown>>;
const undoLabel = (store: Store) => store.undoLabel();

/** Types into an input and commits it (blur), as a designer does. */
function commit(input: HTMLElement, value: string) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

function createSource(name: string) {
  fireEvent.click(screen.getByRole('button', { name: '+ Data source' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'Data source name' }), {
    target: { value: name },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create source' }));
}

/** Selects a tree row (source or field) by its data path. */
const pick = (path: string) => fireEvent.click(screen.getByRole('treeitem', { name: path }));

function addField(source: string, name: string, kind: string, type?: string) {
  pick(source);
  const editor = screen.getByLabelText(
    new RegExp(`^(Source|Field) ${source.replace(/\./g, '\\.')}$`),
  );
  fireEvent.click(within(editor).getByRole('button', { name: '+ Field' }));
  fireEvent.change(within(editor).getByRole('textbox', { name: 'Field name' }), {
    target: { value: name },
  });
  fireEvent.change(within(editor).getByRole('combobox', { name: 'Field kind' }), {
    target: { value: kind },
  });
  if (type !== undefined)
    fireEvent.change(within(editor).getByRole('combobox', { name: 'Field type' }), {
      target: { value: type },
    });
  fireEvent.click(within(editor).getByRole('button', { name: 'Add field' }));
  return screen.getByLabelText(`Field ${source}.${name}`);
}

describe('07.10 / 07.12 data sources in a new project', { timeout: 60_000 }, () => {
  it('creates a source from the empty Data panel; names are checked inline', async () => {
    const { store } = await newProject();
    createSource('my data');
    const form = () => within(screen.getByLabelText('New data source'));
    expect(form().getByRole('alert').textContent).toMatch(/"my data" is not a valid name/);
    expect(store.listDocs('data')).toHaveLength(0);
    fireEvent.change(screen.getByRole('textbox', { name: 'Data source name' }), {
      target: { value: 'vehicle' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create source' }));
    const doc = dataDoc(store, 'vehicle');
    expect(doc?.path).toBe('data/vehicle.data.json');
    expect(doc?.data).toMatchObject({ format: 'hmicraft.data', name: 'vehicle', fields: {} });
    expect(undoLabel(store)).toBe('New data source vehicle');
    // The new source is selected, ready for fields.
    expect(screen.getByLabelText('Source data.vehicle')).toBeTruthy();

    // A second one from the toolbar; a taken name is refused inline.
    fireEvent.click(screen.getByRole('button', { name: '+ Source' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Data source name' }), {
      target: { value: 'vehicle' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create source' }));
    expect(form().getByRole('alert').textContent).toBe('data.vehicle already exists.');

    // Rename (the file follows) and delete, from the source's form.
    pick('data.vehicle');
    const source = screen.getByLabelText('Source data.vehicle');
    fireEvent.click(within(source).getByRole('button', { name: 'Rename' }));
    const rename = screen.getByLabelText('Rename data.vehicle');
    fireEvent.change(within(rename).getByRole('textbox', { name: 'New name' }), {
      target: { value: 'car' },
    });
    fireEvent.click(within(rename).getByRole('button', { name: 'Rename' }));
    expect(dataDoc(store, 'car')?.path).toBe('data/car.data.json');
    expect(undoLabel(store)).toBe('Rename data source vehicle to car');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(
      within(screen.getByLabelText('Source data.car')).getByRole('button', {
        name: 'Delete data source',
      }),
    );
    expect(store.listDocs('data')).toHaveLength(0);
    expect(await screen.findByText('This project has no data sources.')).toBeTruthy();
    act(() => void store.undo());
    expect(dataDoc(store, 'car')).toBeDefined();
  });

  it('07.12 the Project panel creates, names in place, shows, renames and duplicates data sources', async () => {
    const { store } = await newProject();
    const prompt = vi.spyOn(window, 'prompt');
    // Made at once with a free name, which waits in the Project panel, selected, to be typed over.
    fireEvent.click(screen.getByRole('button', { name: '+ Data' }));
    expect(dataDoc(store, 'data')?.path).toBe('data/data.data.json');
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' });
    expect(field.value).toBe('data');
    fireEvent.change(field, { target: { value: 'settings' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(dataDoc(store, 'settings')?.path).toBe('data/settings.data.json');
    expect(useDataSelection.getState().path).toBe('data.settings');
    expect(await screen.findByLabelText('Source data.settings')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();

    // A bad name is refused with a toast and the field stays; Escape keeps the free name.
    fireEvent.click(screen.getByRole('button', { name: '+ Data' }));
    const second = screen.getByRole('textbox', { name: 'Name' });
    fireEvent.change(second, { target: { value: '2fast' } });
    fireEvent.keyDown(second, { key: 'Enter' });
    expect(await screen.findByText('"2fast" is not a valid data source name')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name' }), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(store.listDocs('data').map((d) => d.data['name'])).toEqual(['data', 'settings']);
    expect(prompt).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /^▸ Data/ }));
    const item = screen.getByTitle('data/settings.data.json');
    act(() => useDataSelection.getState().select(null));
    fireEvent.click(item);
    expect(useDataSelection.getState().path).toBe('data.settings');
    fireEvent.contextMenu(item);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const renamed = screen.getByRole('textbox', { name: 'Name' });
    fireEvent.change(renamed, { target: { value: 'prefs' } });
    fireEvent.keyDown(renamed, { key: 'Enter' });
    expect(dataDoc(store, 'prefs')?.path).toBe('data/prefs.data.json');
    fireEvent.contextMenu(screen.getByTitle('data/prefs.data.json'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Duplicate' }));
    expect(store.listDocs('data').map((d) => d.data['name'])).toHaveLength(3);
  });

  it('02.13 adds fields of every kind and value type, and edits them', async () => {
    const { store } = await newProject();
    createSource('vehicle');
    const v = () => fieldsOf(store, 'vehicle');

    // Field names are checked inline.
    const source = screen.getByLabelText('Source data.vehicle');
    fireEvent.click(within(source).getByRole('button', { name: '+ Field' }));
    fireEvent.change(within(source).getByRole('textbox', { name: 'Field name' }), {
      target: { value: 'top speed' },
    });
    fireEvent.click(within(source).getByRole('button', { name: 'Add field' }));
    expect(within(source).getByRole('alert').textContent).toMatch(/not a valid name/);
    fireEvent.click(within(source).getByRole('button', { name: 'Cancel' }));

    let f = addField('data.vehicle', 'gear', 'value', 'string');
    expect(v()['gear']).toEqual({ kind: 'value', type: 'string', value: '' });
    commit(within(f).getByRole('textbox', { name: 'Value' }), 'P');
    expect(v()['gear']).toEqual({ kind: 'value', type: 'string', value: 'P' });
    fireEvent.click(within(f).getByRole('checkbox', { name: 'Writable' }));
    expect(v()['gear']?.['writable']).toBe(false);
    fireEvent.click(within(f).getByRole('checkbox', { name: 'Own design value' }));
    expect(v()['gear']?.['designValue']).toBe('P');
    commit(within(f).getByRole('textbox', { name: 'Design value' }), 'D');
    expect(v()['gear']).toEqual({
      kind: 'value',
      type: 'string',
      value: 'P',
      writable: false,
      designValue: 'D',
    });
    expect(screen.getByRole('treeitem', { name: 'data.vehicle.gear' }).textContent).toContain(
      '"D"',
    );

    f = addField('data.vehicle', 'rangeKm', 'value', 'number');
    const before = store.history().applied;
    commit(within(f).getByRole('textbox', { name: 'Value' }), '400 + 12');
    commit(within(f).getByRole('textbox', { name: 'Value' }), '412');
    expect(v()['rangeKm']?.['value']).toBe(412);
    // Each committed edit is its own undo step, even on the same input.
    expect(store.history().applied).toBe(before + 1);
    commit(within(f).getByRole('textbox', { name: 'Value' }), '413');
    expect(store.history().applied).toBe(before + 2);
    act(() => void store.undo());
    expect(v()['rangeKm']?.['value']).toBe(412);
    commit(within(f).getByRole('textbox', { name: 'Value' }), 'fast');
    expect(within(f).getByRole('alert').textContent).toBe('"fast" is not a number');
    expect(v()['rangeKm']?.['value']).toBe(412);

    f = addField('data.vehicle', 'currentIndex', 'value', 'integer');
    commit(within(f).getByRole('textbox', { name: 'Value' }), '2.5');
    expect(within(f).getByRole('alert').textContent).toBe('Value must be a whole number');
    commit(within(f).getByRole('textbox', { name: 'Value' }), '3');
    expect(v()['currentIndex']?.['value']).toBe(3);

    f = addField('data.vehicle', 'doorsOpen', 'value', 'boolean');
    fireEvent.click(within(f).getByRole('checkbox', { name: 'Value' }));
    expect(v()['doorsOpen']?.['value']).toBe(true);

    f = addField('data.vehicle', 'accent', 'value', 'color');
    commit(within(f).getByRole('textbox', { name: 'Value' }), '#3366ff');
    expect(v()['accent']?.['value']).toBe('#3366FFFF');
    const picker = within(f).getByLabelText('Value picker');
    const steps = store.history().applied;
    fireEvent.change(picker, { target: { value: '#ff0000' } });
    fireEvent.change(picker, { target: { value: '#00ff00' } });
    fireEvent.blur(picker);
    expect(v()['accent']?.['value']).toBe('#00FF00FF');
    expect(store.history().applied).toBe(steps + 1);

    // Changing the type converts the value (and the design value) in one step.
    pick('data.vehicle.rangeKm');
    f = screen.getByLabelText('Field data.vehicle.rangeKm');
    fireEvent.change(within(f).getByRole('combobox', { name: 'Type' }), {
      target: { value: 'string' },
    });
    expect(v()['rangeKm']).toEqual({ kind: 'value', type: 'string', value: '412' });
    expect(undoLabel(store)).toBe('Change data field rangeKm');

    f = addField('data.vehicle', 'meta', 'value', 'object');
    fireEvent.click(within(f).getByRole('button', { name: '+ Entry' }));
    expect(v()['meta']?.['value']).toEqual({ key1: '' });
    commit(within(f).getByRole('textbox', { name: 'Value key 1' }), 'unit');
    commit(within(f).getByRole('textbox', { name: 'Value unit' }), 'km');
    expect(v()['meta']?.['value']).toEqual({ unit: 'km' });

    // Object fields hold nested fields.
    addField('data.vehicle', 'doors', 'object');
    expect(v()['doors']).toEqual({ kind: 'object', fields: {} });
    addField('data.vehicle.doors', 'frontLeft', 'value', 'boolean');
    expect(v()['doors']).toEqual({
      kind: 'object',
      fields: { frontLeft: { kind: 'value', type: 'boolean', value: false } },
    });
    expect(screen.getByRole('treeitem', { name: 'data.vehicle.doors.frontLeft' })).toBeTruthy();

    // Rename (references are rewritten by the model) and delete.
    pick('data.vehicle.gear');
    f = screen.getByLabelText('Field data.vehicle.gear');
    fireEvent.click(within(f).getByRole('button', { name: 'Rename' }));
    const rename = screen.getByLabelText('Rename data.vehicle.gear');
    fireEvent.change(within(rename).getByRole('textbox', { name: 'New name' }), {
      target: { value: 'doors' },
    });
    fireEvent.click(within(rename).getByRole('button', { name: 'Rename' }));
    expect(within(rename).getByRole('alert').textContent).toBe('doors already exists.');
    fireEvent.change(within(rename).getByRole('textbox', { name: 'New name' }), {
      target: { value: 'selector' },
    });
    fireEvent.click(within(rename).getByRole('button', { name: 'Rename' }));
    expect(Object.keys(v())).toContain('selector');
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(
      within(screen.getByLabelText('Field data.vehicle.selector')).getByRole('button', {
        name: 'Delete field',
      }),
    );
    expect(Object.keys(v())).not.toContain('selector');
    expect(store.validate().filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('05.9 edits every signal parameter with a live sparkline', async () => {
    const { store } = await newProject();
    createSource('vehicle');
    const f = addField('data.vehicle', 'speed', 'signal');
    const speed = () => fieldsOf(store, 'vehicle')['speed'];
    expect(speed()).toEqual({
      kind: 'signal',
      type: 'number',
      wave: 'sine',
      min: 0,
      max: 100,
      periodMs: 10000,
    });
    const box = (name: string) => within(f).getByRole('textbox', { name });
    const preview = () => within(f).getByLabelText('Signal preview').textContent;
    expect(preview()).toBe('0 … 100 over 20 s');
    commit(box('Max'), '180');
    commit(box('Period ms'), '20000');
    commit(box('Design value'), '88');
    expect(preview()).toBe('0 … 180 over 40 s');
    commit(box('Phase'), '2');
    expect(within(f).getByRole('alert').textContent).toBe('The phase is between 0 and 1');
    commit(box('Phase'), '0.25');
    commit(box('Period ms'), '0');
    expect(speed()).toEqual({
      kind: 'signal',
      type: 'number',
      wave: 'sine',
      min: 0,
      max: 180,
      periodMs: 20000,
      phase: 0.25,
      designValue: 88,
    });
    expect(screen.getByRole('treeitem', { name: 'data.vehicle.speed' }).textContent).toContain(
      '88',
    );
    // A random walk has its own parameters.
    fireEvent.change(within(f).getByRole('combobox', { name: 'Wave' }), {
      target: { value: 'randomWalk' },
    });
    expect(within(f).queryByRole('textbox', { name: 'Phase' })).toBeNull();
    commit(box('Step per second'), '1500');
    commit(box('Seed'), '7');
    fireEvent.click(within(f).getByRole('checkbox', { name: 'Integer' }));
    commit(box('Design value'), '');
    expect(speed()).toEqual({
      kind: 'signal',
      type: 'number',
      wave: 'randomWalk',
      min: 0,
      max: 180,
      periodMs: 20000,
      phase: 0.25,
      stepPerSec: 1500,
      seed: 7,
      integer: true,
    });
    expect(preview()).toMatch(/over 10 s$/);
    expect(within(f).getByRole('img', { name: 'Sparkline' })).toBeTruthy();
    // A signal can become a value again (and back); the kind keeps the design value.
    fireEvent.change(within(f).getByRole('combobox', { name: 'Kind' }), {
      target: { value: 'value' },
    });
    expect(speed()).toEqual({ kind: 'value', type: 'integer', value: 90 });
    expect(store.validate().filter((p) => p.severity === 'error')).toEqual([]);
  });

  it('02.13 edits list items as a table: paste rows, edit, move, delete, apply in one step', async () => {
    const { store } = await newProject();
    createSource('media');
    addField('data.media', 'tracks', 'value', 'list');
    fireEvent.click(screen.getByRole('button', { name: 'Edit value items' }));
    const dialog = screen.getByRole('dialog', { name: 'Items of data.media.tracks' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Paste rows…' }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Rows to paste' }), {
      target: {
        value:
          'id\ttitle\tartist\tdurationMs\tduration\n' +
          't01\tCoastal Lights\tThe Night Ferries\t150000\t2:30\n' +
          't02\tMidnight Harbor\tLumen Atlas\t187123\t3:07\n' +
          't03\tAmber Engines\tQuiet Parade\t224246\t3:44\n',
      },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add rows' }));
    expect(within(dialog).getByLabelText('List size').textContent).toBe('3 items · 5 columns');
    commit(within(dialog).getByRole('textbox', { name: 'Item 0 title' }), 'Coastal Light');
    commit(within(dialog).getByRole('textbox', { name: 'Item 1 durationMs' }), 'long');
    expect(within(dialog).getByRole('alert').textContent).toBe(
      'Row 2, durationMs: "long" is not a number.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: '+ Item' }));
    commit(within(dialog).getByRole('textbox', { name: 'Item 3 id' }), 't04');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Move item 3 up' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete item 1' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '+ Column…' }));
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Column name' }), {
      target: { value: 'favorite' },
    });
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Column type' }), {
      target: { value: 'boolean' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add column' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Item 0 favorite' }));
    // Nothing is written until Apply.
    expect(fieldsOf(store, 'media')['tracks']?.['value']).toEqual([]);
    const before = store.history().applied;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Apply' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    const row = (
      id: string,
      title: string,
      artist: string,
      ms: number,
      d: string,
      fav = false,
    ) => ({
      id,
      title,
      artist,
      durationMs: ms,
      duration: d,
      favorite: fav,
    });
    expect(fieldsOf(store, 'media')['tracks']?.['value']).toEqual([
      row('t01', 'Coastal Light', 'The Night Ferries', 150000, '2:30', true),
      row('t04', '', '', 0, ''),
      row('t03', 'Amber Engines', 'Quiet Parade', 224246, '3:44'),
    ]);
    expect(store.history().applied).toBe(before + 1);
    expect(screen.getByRole('treeitem', { name: 'data.media.tracks' }).textContent).toContain(
      '[3 items]',
    );
    act(() => void store.undo());
    expect(fieldsOf(store, 'media')['tracks']?.['value']).toEqual([]);
  });

  it('07.9 shows the source’s and field’s problems inline', async () => {
    const { store } = await newProject();
    createSource('vehicle');
    const f = addField('data.vehicle', 'rangeKm', 'value', 'number');
    const id = dataDoc(store, 'vehicle')!.id;
    // A value that does not fit the type, e.g. from an edit outside the editor.
    act(() => void store.apply(M.updateDataField(id, 'rangeKm', { value: 'far' })));
    const problems = await within(f).findByRole('list', { name: 'Problems' }, { timeout: 3000 });
    expect(problems.textContent).toMatch(/number/);
    expect(
      within(screen.getByRole('treeitem', { name: 'data.vehicle.rangeKm' })).getByText('⛔'),
    ).toBeTruthy();
    // The Problems panel reveals a data field (07.9): the row is selected, its form opens.
    pick('data.vehicle');
    act(() => useReveal.getState().reveal('data', 'data.vehicle.rangeKm'));
    expect(useDataSelection.getState().path).toBe('data.vehicle.rangeKm');
    expect(screen.getByLabelText('Field data.vehicle.rangeKm')).toBeTruthy();
  });

  it('07.10 imports a CSV into a new source from the empty Data panel, in one step', async () => {
    const { store } = await newProject();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Import CSV…' }));
      await Promise.resolve();
    });
    const panel = await screen.findByLabelText('Bind data/drive-cycle.csv');
    expect(within(panel).getByRole('combobox', { name: 'Into' })).toBeTruthy();
    expect(
      within(panel).getByRole<HTMLInputElement>('textbox', { name: 'New data source name' }).value,
    ).toBe('driveCycle');
    fireEvent.change(within(panel).getByRole('textbox', { name: 'New data source name' }), {
      target: { value: 'vehicle' },
    });
    fireEvent.click(within(panel).getByLabelText('Bind speed_kmh'));
    fireEvent.click(within(panel).getByLabelText('Bind rpm'));
    const before = store.history().applied;
    fireEvent.click(within(panel).getByRole('button', { name: 'Create 2 sequences' }));
    expect(store.history().applied).toBe(before + 1);
    expect(undoLabel(store)).toBe('New data source vehicle');
    expect(Object.keys(fieldsOf(store, 'vehicle'))).toEqual(['speedKmh', 'rpm']);
    expect(fieldsOf(store, 'vehicle')['rpm']).toMatchObject({
      kind: 'sequence',
      column: 'rpm',
      timeColumn: 't_s',
      timeUnit: 's',
      loop: true,
    });
    expect(store.validate().filter((p) => p.severity === 'error')).toEqual([]);
  });
});
