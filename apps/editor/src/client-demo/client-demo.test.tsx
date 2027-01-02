/** 07 § 7.25: the window of the client demo, its list and the file it saves. */
import { resultPage, type DemoResult } from '@hmicraft/player';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as DemoFile from '../export/client-demo';
import { WebExporter } from '../export/exporter';
import { demoPlatform, demoStore, fakePlayerWeb } from '../export/test-fixtures';
import { DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { useEditor } from '../state/editor-store';
import { ClientDemoDialog } from './ClientDemoDialog';
import { logoFileName } from './client-logo';
import { ClientDemoExporter, useClientDemo } from './demo-exporter';
import { addControls, demoView, regroup, savedDemo } from './demo-list';

// The page itself has its own tests; jsdom has no streams.
vi.mock('../export/client-demo', async (original) => ({
  ...(await original<typeof DemoFile>()),
  buildClientDemo: vi.fn(() => Promise.resolve('<!doctype html><title>demo</title>')),
}));

afterEach(() => {
  cleanup();
  useClientDemo.getState().setOpen(false);
});

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await act(() => new Promise((r) => setTimeout(r, 0)));
};

function setup() {
  const store = demoStore();
  // As the app does it: a change draws the windows again.
  store.subscribe(() => useEditor.setState((s) => ({ revision: s.revision + 1 })));
  const platform = demoPlatform();
  const deps = {
    platform,
    store: () => store,
    root: DRIVE_DEMO_ROOT,
    playerWeb: () => Promise.resolve(fakePlayerWeb()),
  };
  const exporter = new ClientDemoExporter(deps);
  render(<ClientDemoDialog exporter={exporter} choices={new WebExporter(deps)} />);
  act(() => useClientDemo.getState().setOpen(true));
  const dialog = screen.getByRole('dialog', { name: 'Client demo' });
  const group = (name: string) => within(within(dialog).getByRole('region', { name }));
  const names = () => savedDemo(store)?.groups?.map((g) => [g.name, g.controls.map((c) => c.name)]);
  return { store, platform, dialog, group, names, exporter };
}

const type = (field: HTMLElement, text: string): void => {
  fireEvent.change(field, { target: { value: text } });
  fireEvent.blur(field);
};

describe('07.25 Client demo window', () => {
  it('starts with suggestions, and keeps nothing in the project until something changes', () => {
    const { dialog, store, names } = setup();
    expect(within(dialog).getByText(/14 buttons suggested from your project/)).toBeTruthy();
    expect(savedDemo(store)).toBeNull();
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Gear in the demo' }));
    expect(names()?.map(([g]) => g)).toEqual(['General', 'Use cases', 'Settings', 'Vehicle']);
    // Unticked, it keeps its place and its name.
    const gear = savedDemo(store)?.groups?.[3]?.controls[1];
    expect(gear).toMatchObject({ name: 'Gear', off: true });
    expect(within(dialog).getByText(/^13 buttons/)).toBeTruthy();
    store.undo();
    expect(savedDemo(store)).toBeNull();
  });

  it('names, ranges, options, order and groups', () => {
    const { dialog, group, names, store } = setup();
    type(within(dialog).getByRole('textbox', { name: 'Name of Speed' }), 'Tempo');
    type(within(dialog).getByRole('textbox', { name: 'Name of group Vehicle' }), 'Car');
    fireEvent.click(group('Car').getByRole('button', { name: 'Details of Tempo' }));
    type(group('Car').getByRole('spinbutton', { name: 'Highest Tempo' }), '260');
    type(group('Car').getByRole('textbox', { name: 'Unit of Tempo' }), 'km/h');
    // A range that ends before it starts is not taken.
    type(group('Car').getByRole('spinbutton', { name: 'Lowest Tempo' }), '300');
    expect(savedDemo(store)?.groups?.[3]?.controls[0]).toMatchObject({
      name: 'Tempo',
      min: 0,
      max: 260,
      unit: 'km/h',
    });
    fireEvent.click(group('Car').getByRole('button', { name: 'Move Tempo down' }));
    expect(names()?.[3]?.[1]).toEqual(['Gear', 'Tempo', 'Doors open']);
    fireEvent.change(group('Car').getByRole('combobox', { name: 'Group of Tempo' }), {
      target: { value: 'new' },
    });
    expect(names()?.slice(3)).toEqual([
      ['Car', ['Gear', 'Doors open']],
      ['New group', ['Tempo']],
    ]);
  });

  it('adds what was not suggested as likely, also of a document that is not in the list', () => {
    const { group, names } = setup();
    fireEvent.click(group('Vehicle').getByRole('button', { name: '3 more for Vehicle' }));
    fireEvent.click(group('Vehicle').getByRole('checkbox', { name: 'Add Range' }));
    fireEvent.click(group('Media').getByRole('button', { name: /more for Media/ }));
    fireEvent.click(group('Media').getByRole('checkbox', { name: 'Add Progress' }));
    expect(names()?.slice(3)).toEqual([
      ['Vehicle', ['Speed', 'Gear', 'Doors open', 'Range']],
      ['Media', ['Progress']],
    ]);
  });

  it('another start screen brings its own buttons, as long as there is no list of one’s own', () => {
    const { dialog, group, names, store } = setup();
    const start = (value: string) =>
      fireEvent.change(within(dialog).getByRole('combobox', { name: 'Starts with' }), {
        target: { value },
      });
    start('scr_vehicle');
    expect(savedDemo(store)).toEqual({ startScreen: 'scr_vehicle' });
    expect(within(dialog).getByText(/suggested from your project/)).toBeTruthy();
    // The vehicle screen shows the doors, and neither speed nor gear.
    expect(group('Vehicle').getByRole('checkbox', { name: 'Doors open in the demo' })).toBeTruthy();
    expect(within(dialog).queryByRole('checkbox', { name: 'Gear in the demo' })).toBeNull();

    type(group('Vehicle').getByRole('textbox', { name: 'Name of Doors open' }), 'Doors');
    expect(names()?.at(-1)).toEqual(['Vehicle', ['Doors']]);
    // Now the list stays, and says which of its buttons nothing shows.
    start('scr_library');
    expect(names()?.at(-1)).toEqual(['Vehicle', ['Doors']]);
    expect(within(dialog).getByText('not used on the screens of this demo')).toBeTruthy();
    // "Suggest again" keeps the start screen.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Suggest again' }));
    expect(savedDemo(store)).toEqual({ startScreen: 'scr_library' });
  });

  it('a button whose field is gone says so, and can be removed', () => {
    const { dialog, store } = setup();
    const id = store.listDocs('project')[0]!.id;
    const exporter = new ClientDemoExporter({
      platform: demoPlatform(),
      store: () => store,
      root: DRIVE_DEMO_ROOT,
    });
    act(() =>
      exporter.change({
        groups: [
          {
            name: 'Car',
            controls: [
              { kind: 'switch', name: 'Roof', path: 'data.vehicle.roof' },
              { kind: 'start', name: 'Again' },
            ],
          },
        ],
      }),
    );
    expect(id).toBeTruthy();
    expect(within(dialog).getByText(/This data field does not exist any more/)).toBeTruthy();
    expect(within(dialog).getByText(/1 left out because/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    expect(savedDemo(store)?.groups?.[0]?.controls.map((c) => c.name)).toEqual(['Again']);
  });

  it('a use case: its steps, their values and times', () => {
    const { group, store } = setup();
    const cases = group('Use cases');
    const mine = () =>
      savedDemo(store)
        ?.groups?.[1]?.controls.filter((c) => c.kind === 'case')
        .at(-1);
    fireEvent.click(cases.getByRole('button', { name: '+ New use case' }));
    expect(mine()).toEqual({
      kind: 'case',
      id: expect.stringMatching(/^case_/) as string,
      name: 'Use case 1',
      steps: [],
    });
    expect(cases.getByText(/It has no steps yet/)).toBeTruthy();
    // Its details are open at once.
    fireEvent.click(cases.getByRole('button', { name: '+ Step' }));
    const choose = (name: string, value: string) =>
      fireEvent.change(cases.getByRole('combobox', { name }), { target: { value } });
    choose('Step 1 of Use case 1', 'data.vehicle.gear');
    choose('Value of step 1', '1');
    fireEvent.click(cases.getByRole('button', { name: '+ Wait' }));
    type(cases.getByRole('spinbutton', { name: 'Seconds of step 2' }), '2.5');
    fireEvent.click(cases.getByRole('button', { name: '+ Step' }));
    choose('Step 3 of Use case 1', 'data.vehicle.speed');
    type(cases.getByRole('spinbutton', { name: 'Value of step 3' }), '90');
    type(cases.getByRole('spinbutton', { name: 'Seconds of step 3' }), '4');
    fireEvent.click(cases.getByRole('checkbox', { name: 'Start the prototype over first' }));
    expect(mine()).toMatchObject({
      fresh: true,
      steps: [
        { do: 'set', path: 'data.vehicle.gear', value: 'R' },
        { do: 'wait', ms: 2500 },
        { do: 'set', path: 'data.vehicle.speed', value: 90, overMs: 4000 },
      ],
    });
    expect(cases.getByText('plays 3 steps, 6.5 s')).toBeTruthy();
    // By itself again: no time any more.
    choose('Who sets step 3', 'auto');
    expect(mine()).toMatchObject({ steps: [{}, {}, { value: null }] });
    fireEvent.click(cases.getByRole('button', { name: 'Move step 3 up' }));
    fireEvent.click(cases.getByRole('button', { name: 'Remove step 1' }));
    expect(mine()).toMatchObject({
      steps: [
        { do: 'set', path: 'data.vehicle.speed', value: null },
        { do: 'wait', ms: 2500 },
      ],
    });
  });

  it('one of one’s own can go again; a suggested one goes back to its suggestion', () => {
    const { group, names } = setup();
    const cases = group('Use cases');
    fireEvent.click(cases.getByRole('button', { name: '+ New use case' }));
    expect(names()?.[1]?.[1]).toHaveLength(5);
    // The details of the new one are open.
    const remove = cases.getAllByRole('button', { name: 'Remove' });
    fireEvent.click(remove.at(-1)!);
    expect(names()?.[1]?.[1]).toHaveLength(4);
    type(cases.getByRole('textbox', { name: 'Name of Start and drive off' }), 'Go');
    fireEvent.click(cases.getByRole('button', { name: 'Details of Go' }));
    fireEvent.click(cases.getByRole('button', { name: 'Remove step 1' }));
    fireEvent.click(cases.getByRole('button', { name: 'As suggested' }));
    expect(names()?.[1]?.[1]?.[0]).toBe('Start and drive off');
  });

  it('a field for whole numbers takes no part of one', () => {
    const { group, store } = setup();
    const cases = group('Use cases');
    fireEvent.click(cases.getByRole('button', { name: '+ New use case' }));
    fireEvent.click(cases.getByRole('button', { name: '+ Step' }));
    fireEvent.change(cases.getByRole('combobox', { name: 'Step 1 of Use case 1' }), {
      target: { value: 'data.media.currentIndex' },
    });
    type(cases.getByRole('spinbutton', { name: 'Value of step 1' }), '2.5');
    expect(savedDemo(store)?.groups?.[1]?.controls.at(-1)).toMatchObject({ steps: [{ value: 3 }] });
  });

  it('a use case of what was set in the preview', async () => {
    const { dialog, store } = setup();
    const make = within(dialog).getByRole('button', { name: 'Make a use case of these values' });
    expect(make).toHaveProperty('disabled', true);
    const panel = dialog.querySelector('.cd-panel > div:last-child')!.shadowRoot!;
    const press = (name: string) =>
      [...panel.querySelectorAll('button')].find((b) => b.textContent === name)!.click();
    press('Doors open');
    press('Day');
    press('R');
    press('P');
    await act(() => new Promise((r) => setTimeout(r, 200)));
    fireEvent.click(make);
    // P is the gear at the start: nothing to set.
    expect(savedDemo(store)?.groups?.[1]?.controls.at(-1)).toEqual({
      kind: 'case',
      id: expect.stringMatching(/^case_/) as string,
      name: 'Use case 1',
      steps: [
        { do: 'set', path: 'data.vehicle.doorsOpen', value: true },
        { do: 'set', path: 'theme', value: 'day' },
      ],
    });
  });

  it('saves one file, and never over an earlier one', async () => {
    const { dialog, platform } = setup();
    platform.dialogs.pickExportFolder = () => Promise.resolve('/out');
    await platform.fs.writeTextAtomic('/out/other.txt', '');
    for (const name of ['drive-demo.html', 'drive-demo-2.html']) {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save as one file…' }));
      await settle();
      expect(within(dialog).getByText(`/out/${name}`)).toBeTruthy();
      expect(await platform.fs.readText(`/out/${name}`)).toMatch(/^<!doctype html>/);
    }
  });

  it('writes beside an earlier one in a folder that cannot be listed', async () => {
    const { dialog, platform } = setup();
    platform.dialogs.pickExportFolder = () => Promise.resolve('/out');
    await platform.fs.writeTextAtomic('/out/drive-demo.html', 'the one the client has');
    platform.fs.list = () => Promise.reject(new Error('Access is denied'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save as one file…' }));
    await settle();
    expect(within(dialog).getByText(/^\/out\/drive-demo-\d{14}\.html$/)).toBeTruthy();
    expect(await platform.fs.readText('/out/drive-demo.html')).toBe('the one the client has');
  });

  it('the client: a name, a logo in the project folder, and whether there is a checklist', async () => {
    const { dialog, store, platform } = setup();
    type(within(dialog).getByRole('textbox', { name: 'Client' }), 'Northfield');
    const folder = `${DRIVE_DEMO_ROOT}/design/client`;
    const choose = async (path: string, name: string): Promise<void> => {
      platform.dialogs.pickFiles = () => Promise.resolve([path]);
      fireEvent.click(within(dialog).getByRole('button', { name }));
      await settle();
    };
    await platform.fs.writeBinaryAtomic('/in/Our Logo.PNG', new Uint8Array([1]));
    await platform.fs.writeBinaryAtomic('/other/our-logo.png', new Uint8Array([2]));
    await choose('/in/Our Logo.PNG', 'Choose…');
    expect(savedDemo(store)).toEqual({ client: 'Northfield', logo: 'design/client/our-logo.png' });
    expect(within(dialog).getByRole('img', { name: 'Logo of the client' })).toBeTruthy();
    // The same one again is the same file; another one of that name is never put in its place.
    await choose('/in/Our Logo.PNG', 'Change…');
    expect(savedDemo(store)?.logo).toBe('design/client/our-logo.png');
    await choose('/other/our-logo.png', 'Change…');
    expect(savedDemo(store)?.logo).toBe('design/client/our-logo-2.png');
    expect([...(await platform.fs.readBinary(`${folder}/our-logo.png`))]).toEqual([1]);
    const panel = () => dialog.querySelectorAll('.cd-panel > div');
    expect(panel()[0]!.shadowRoot!.textContent).toContain('for Northfield');
    expect(panel()[1]!.shadowRoot!.querySelectorAll('.check')).toHaveLength(4);
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /^Your client marks/ }));
    expect(savedDemo(store)?.checklist).toBe(false);
    expect(panel()[1]!.shadowRoot!.querySelectorAll('.check')).toHaveLength(0);
    // Still only suggested: these are no buttons.
    expect(savedDemo(store)?.groups).toBeUndefined();
    await platform.fs.writeBinaryAtomic('/in/big.png', new Uint8Array(3 * 1024 * 1024));
    await choose('/in/big.png', 'Change…');
    expect(within(dialog).getByRole('alert').textContent).toMatch(/big\.png is larger than 2 MB/);
  });

  it('a logo that is gone says so', async () => {
    const { dialog, store, exporter } = setup();
    act(() => exporter.change({ logo: 'design/client/gone.png' }));
    await settle();
    expect(within(dialog).getByText('The file is gone.')).toBeTruthy();
    fireEvent.click(
      within(within(dialog).getByRole('group', { name: 'Logo of the client' })).getByRole(
        'button',
        {
          name: 'Remove',
        },
      ),
    );
    expect(savedDemo(store)).toBeNull();
  });

  it('opens what clients sent back, at the use cases', async () => {
    const { dialog, store, platform, group } = setup();
    const result = (by: string, project = store.listDocs('project')[0]!.id): DemoResult => ({
      format: 'hmicraft.demo-result',
      version: 1,
      demo: { project, title: 'Drive Demo' },
      by,
      at: '2027-01-02T12:30:00.000Z',
      comment: `From ${by}`,
      cases: [
        { id: 'driveOff', name: 'Drive away', mark: 'notOk', comment: `Slow, ${by}` },
        { id: 'old', name: 'An old one', mark: 'ok' },
      ],
    });
    await platform.fs.writeTextAtomic('/in/anna.html', resultPage(result('Anna')));
    await platform.fs.writeTextAtomic('/in/ben.html', resultPage(result('Ben')));
    await platform.fs.writeTextAtomic('/in/other.html', resultPage(result('Cleo', 'prj_other')));
    await platform.fs.writeTextAtomic('/in/demo.html', '<!doctype html>');
    platform.dialogs.pickFiles = () =>
      Promise.resolve(['/in/anna.html', '/in/ben.html', '/in/other.html', '/in/demo.html']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open results…' }));
    await settle();
    const row = group('Use cases')
      .getByRole('textbox', { name: 'Name of Start and drive off' })
      .closest('li')!;
    expect(within(row).getByText('Slow, Anna')).toBeTruthy();
    expect(within(row).getByText('Slow, Ben')).toBeTruthy();
    // It had another name then.
    expect(within(row).getByText('Anna, as “Drive away”')).toBeTruthy();
    // One of another project, and one that is not in the list, are above it.
    expect(within(row).queryByText('Slow, Cleo')).toBeNull();
    expect(group('Results').getByText('Slow, Cleo')).toBeTruthy();
    expect(group('Results').getByText('From another project: Drive Demo')).toBeTruthy();
    expect(group('Results').getAllByText('An old one')).toHaveLength(3);
    expect(within(dialog).getByRole('alert').textContent).toMatch(
      /^The result was not opened: demo\.html is not a file that a client saved/,
    );
    fireEvent.click(group('Results').getByRole('button', { name: 'Close the result of Ben' }));
    expect(within(row).queryByText('Slow, Ben')).toBeNull();
    // Nothing of it goes into the project.
    expect(savedDemo(store)).toBeNull();
  });

  it('Escape closes it', () => {
    setup();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('07.25 the logo file', () => {
  it('gets a name that works everywhere', () => {
    expect(logoFileName('C:/x/Our Logo (2).SVG')).toBe('our-logo-2.svg');
    expect(logoFileName('標誌.png')).toBe('logo.png');
  });
});

describe('07.25 the list', () => {
  it('a group that becomes empty goes; a renamed one keeps its suggestions', () => {
    const store = demoStore();
    const { demo } = demoView(store);
    const settings = demo.groups.findIndex((g) => g.name === 'Settings');
    let next = demo;
    for (let n = demo.groups[settings]!.controls.length; n > 0; n--)
      next = regroup(next, settings, 0, 'General');
    expect(next.groups.map((g) => g.name)).toEqual(['General', 'Use cases', 'Vehicle']);
    expect(addControls(next, 'Extra', [{ kind: 'start', name: 'x' }]).groups.at(-1)?.name).toBe(
      'Extra',
    );
  });
});
