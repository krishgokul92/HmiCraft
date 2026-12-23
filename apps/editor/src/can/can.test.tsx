/**
 * The CAN tab (07 § 7.23) and the Import DBC picker (07 § 7.10): cards from the project's
 * catalog, live values decoded from Play's bus log, sending a typed value, the simulated bus
 * switches, Hold, replaying a recording; the picker's targets, picks, names, links and unlinks.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  canEncode,
  canHex,
  classifyDocument,
  importCanCatalog,
  loadProject,
  parseDbc,
  type Store,
} from '@hmicraft/model';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import type { ProjectSession } from '../project/session';
import { useEditor } from '../state/editor-store';
import { usePlay } from '../state/play-store';
import { useCanLive, type CanPlayActions, type LiveFrame } from './can-live';
import { CanPanel } from './CanPanel';
import { DbcImportDialog, dbcSources } from './DbcImportDialog';
import { useDbcImport } from './dbc-import';
import { DBC } from './test-dbc';

const MESSAGES = parseDbc(DBC).messages;

function demo(): Store {
  const files = Object.entries(DRIVE_DEMO_FILES)
    .map(([p, text]) => ({ path: p.slice(DRIVE_DEMO_ROOT.length + 1), text }))
    .filter((f) => classifyDocument(f.path) !== null);
  return loadProject(files).store;
}

/** The demo with the catalog imported into `vehicle`. */
function withCan(): Store {
  const store = demo();
  store.apply(
    importCanCatalog('ds_vehicle', MESSAGES, {
      catalog: 'vehicle.dbc',
      picks: [
        { message: 'VehicleStatus', signal: 'VehSpd_Kph', field: 'speed' },
        { message: 'VehicleStatus', signal: 'Gear', field: 'gear' },
        { message: 'BodyStatus', signal: 'DoorOpen_FL', field: 'doorsOpen' },
        { message: 'ClimateCmd', signal: 'TempSet', field: 'cabinTemp' },
      ],
    }),
  );
  return store;
}

function setStore(store: Store) {
  useEditor.setState({ session: { store } as unknown as ProjectSession, revision: 1 });
}

const frame = (
  seq: number,
  t: number,
  dir: LiveFrame['dir'],
  id: number,
  data: string,
): LiveFrame => ({
  seq,
  t,
  dir,
  id,
  extended: false,
  data,
});

function fakeActions() {
  return {
    frame: vi.fn<CanPlayActions['frame']>(),
    replay: vi.fn<CanPlayActions['replay']>(),
    simulate: vi.fn<CanPlayActions['simulate']>(),
  };
}

afterEach(() => {
  cleanup();
  useCanLive.getState().clear();
  useDbcImport.getState().close();
  usePlay.setState({ status: 'stopped', liveData: {}, simulation: true });
  useEditor.setState({ session: null });
});

describe('CAN tab', () => {
  it('without a catalog offers Import DBC', () => {
    setStore(demo());
    const pickDbcFile = vi.fn(() => Promise.resolve(null));
    render(<CanPanel actions={{ pickDbcFile }} />);
    expect(screen.getByText('This project has no CAN signals.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import DBC…' }));
    expect(pickDbcFile).toHaveBeenCalled();
  });

  it('outside Play lists the catalog and the fields its signals feed', () => {
    setStore(withCan());
    render(<CanPanel actions={{}} />);
    expect(screen.getByText('Press Play to see the bus.')).toBeTruthy();
    const card = screen.getByRole('region', { name: 'Message VehicleStatus' });
    expect(within(card).getByText('0x123')).toBeTruthy();
    expect(within(card).getByText('→ data.vehicle.speed')).toBeTruthy();
    expect(within(card).getByText('→ data.vehicle.gear')).toBeTruthy();
    const body = screen.getByRole('region', { name: 'Message BodyStatus' });
    expect(within(body).getByText('→ not used')).toBeTruthy();
    expect(
      within(screen.getByRole('region', { name: 'Message ClimateCmd' })).getByText('on write', {
        selector: '.can-tag',
      }),
    ).toBeTruthy();
    // No switches outside Play.
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('shows and changes how long the values of a message stand', () => {
    const store = withCan();
    setStore(store);
    const setCanTimeout = vi.fn(() => null);
    render(<CanPanel actions={{ setCanTimeout }} />);
    const card = (name: string) => within(screen.getByRole('region', { name: `Message ${name}` }));
    const limit = (name: string) =>
      card(name).getByRole('textbox', { name: 'Time limit' }) as HTMLInputElement;
    // Five cycles, at least a second; the climate command has no cycle.
    expect(limit('VehicleStatus').value).toBe('1000');
    expect(limit('ClimateCmd').value).toBe('0');
    expect(card('ClimateCmd').getByText('no limit')).toBeTruthy();
    fireEvent.focus(limit('VehicleStatus'));
    fireEvent.change(limit('VehicleStatus'), { target: { value: '750' } });
    fireEvent.blur(limit('VehicleStatus'));
    expect(setCanTimeout).toHaveBeenCalledWith('ds_vehicle', 'VehicleStatus', 750);
  });

  describe('during Play', () => {
    let actions: ReturnType<typeof fakeActions>;
    beforeEach(() => {
      setStore(withCan());
      usePlay.setState({ status: 'running' });
      actions = fakeActions();
      act(() => {
        useCanLive.getState().connect(actions);
        useCanLive.getState().update({
          seq: 3,
          frames: [
            frame(1, 100, 'sim', 291, '2222030000000000'),
            frame(2, 150, 'in', 944, '0200'),
            frame(3, 180, 'out', 801, '7b00'),
          ],
          messages: [
            { source: 'vehicle', name: 'VehicleStatus', id: 291, simulated: true, frames: 1 },
            { source: 'vehicle', name: 'BodyStatus', id: 944, simulated: false, frames: 1 },
            { source: 'vehicle', name: 'ClimateCmd', id: 801, simulated: false, frames: 1 },
          ],
        });
      });
    });

    it('shows decoded values, where frames came from, and the bus log', () => {
      render(<CanPanel actions={{}} />);
      const status = screen.getByRole('region', { name: 'Message VehicleStatus' });
      expect(within(status).getByRole('button', { name: '87.38 km/h' })).toBeTruthy();
      expect(within(status).getByRole('button', { name: 'D (3)' })).toBeTruthy();
      expect(status.querySelector('footer')!.textContent).toBe(
        '22 22 03 00 00 00 00 00 · every 100 ms · simulated · 1 frame',
      );
      const body = screen.getByRole('region', { name: 'Message BodyStatus' });
      expect(within(body).getByRole('button', { name: '0' })).toBeTruthy();
      expect(within(body).getByRole('button', { name: '1' })).toBeTruthy();
      expect(body.querySelector('footer')!.textContent).toBe(
        '02 00 · every 200 ms · from elsewhere · 1 frame',
      );
      expect(
        within(screen.getByRole('region', { name: 'Message ClimateCmd' })).getByRole('button', {
          name: '21.5 degC',
        }),
      ).toBeTruthy();
      const log = screen.getAllByRole('listitem').map((r) => r.textContent);
      expect(log).toEqual([
        '0.180outClimateCmd7B 00',
        '0.150inBodyStatus02 00',
        '0.100simVehicleStatus22 22 03 00 00 00 00 00',
      ]);
    });

    it('sends a message with a typed value, keeping its other signals', () => {
      render(<CanPanel actions={{}} />);
      const status = screen.getByRole('region', { name: 'Message VehicleStatus' });
      fireEvent.click(within(status).getByRole('button', { name: 'D (3)' }));
      const input = within(status).getByRole('textbox', { name: 'Send Gear' });
      expect((input as HTMLInputElement).value).toBe('D');
      fireEvent.change(input, { target: { value: 'n' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(actions.frame).toHaveBeenCalledWith({
        id: 291,
        data: canHex(canEncode(MESSAGES[0]!, { VehSpd_Kph: 87.38, Gear: 'N' })),
      });
      expect(canHex(canEncode(MESSAGES[0]!, { VehSpd_Kph: 87.38, Gear: 'N' }))).toBe(
        '2222020000000000',
      );
      // A number goes in as it is.
      fireEvent.click(within(status).getByRole('button', { name: '87.38 km/h' }));
      const speed = within(status).getByRole('textbox', { name: 'Send VehSpd_Kph' });
      fireEvent.change(speed, { target: { value: '100 km/h' } });
      fireEvent.keyDown(speed, { key: 'Enter' });
      expect(actions.frame).toHaveBeenLastCalledWith({ id: 291, data: '1027030000000000' });
      // Escape sends nothing.
      fireEvent.click(within(status).getByRole('button', { name: 'D (3)' }));
      fireEvent.keyDown(within(status).getByRole('textbox', { name: 'Send Gear' }), {
        key: 'Escape',
      });
      expect(actions.frame).toHaveBeenCalledTimes(2);
    });

    it('takes a typed value only when all of it is one', () => {
      render(<CanPanel actions={{}} />);
      const status = within(screen.getByRole('region', { name: 'Message VehicleStatus' }));
      const type = (signal: string, text: string) => {
        const input = status.getByRole('textbox', { name: `Send ${signal}` });
        fireEvent.change(input, { target: { value: text } });
        fireEvent.keyDown(input, { key: 'Enter' });
      };
      fireEvent.click(status.getByRole('button', { name: '87.38 km/h' }));
      for (const text of ['20,5', '0x64', '20 mph', '1e999', '', 'fast']) {
        type('VehSpd_Kph', text);
        const input = status.getByRole('textbox', { name: 'Send VehSpd_Kph' });
        expect([text, input.getAttribute('aria-invalid')]).toEqual([text, 'true']);
      }
      expect(actions.frame).not.toHaveBeenCalled();
      type('VehSpd_Kph', '20.5km/h');
      expect(actions.frame).toHaveBeenLastCalledWith({ id: 291, data: '0208030000000000' });
      fireEvent.click(status.getByRole('button', { name: 'D (3)' }));
      type('Gear', 'Z');
      expect(status.getByRole('textbox', { name: 'Send Gear' }).title).toContain('P, R, N, D');
      type('Gear', '1');
      expect(actions.frame).toHaveBeenLastCalledWith({ id: 291, data: '2222010000000000' });
    });

    it('sends a multiplexed signal on its page, and the others with the bits they had', () => {
      const store = demo();
      const climate = {
        name: 'Climate',
        id: 512,
        length: 3,
        signals: [
          {
            name: 'Page',
            start: 0,
            length: 8,
            multiplexer: true,
            values: { '1': 'Left', '2': 'Right' },
          },
          { name: 'TempL', start: 8, length: 8, multiplexValue: 1 },
          { name: 'TempR', start: 8, length: 8, multiplexValue: 2 },
          { name: 'Fan', start: 16, length: 8, values: { '0': 'Off', '6': '-', '7': '-' } },
        ],
      };
      store.apply(
        importCanCatalog('ds_vehicle', [climate], {
          catalog: 'climate.dbc',
          picks: [{ message: 'Climate', signal: 'TempL', field: 'speed' }],
        }),
      );
      setStore(store);
      act(() =>
        useCanLive.getState().update({
          seq: 5,
          frames: [frame(4, 200, 'in', 512, '021507'), frame(5, 210, 'in', 512, '011407')],
          messages: [{ source: 'vehicle', name: 'Climate', id: 512, simulated: false, frames: 2 }],
        }),
      );
      render(<CanPanel actions={{}} />);
      const card = within(screen.getByRole('region', { name: 'Message Climate' }));
      const type = (signal: string, shown: string, text?: string) => {
        fireEvent.click(card.getByRole('button', { name: shown }));
        const input = card.getByRole('textbox', { name: `Send ${signal}` });
        if (text !== undefined) fireEvent.change(input, { target: { value: text } });
        fireEvent.keyDown(input, { key: 'Enter' });
      };
      // The last frame was of the left page.
      type('TempR', '21', '22');
      expect(actions.frame).toHaveBeenLastCalledWith({ id: 512, data: '021607' });
      type('TempL', '20', '19');
      expect(actions.frame).toHaveBeenLastCalledWith({ id: 512, data: '011307' });
      type('Page', 'Left (1)', 'right');
      expect(actions.frame).toHaveBeenLastCalledWith({ id: 512, data: '021507' });
      // Two raw values with one name: the one it had, or the one that is typed.
      type('Fan', '- (7)');
      expect(actions.frame).toHaveBeenLastCalledWith({ id: 512, data: '011407' });
      type('Fan', '- (7)', '6');
      expect(actions.frame).toHaveBeenLastCalledWith({ id: 512, data: '011406' });
    });

    it('switches the simulated bus per message and for all', () => {
      render(<CanPanel actions={{}} />);
      const sw = screen.getByRole('switch', { name: 'Simulate VehicleStatus' }) as HTMLInputElement;
      expect(sw.checked).toBe(true);
      fireEvent.click(sw);
      expect(actions.simulate).toHaveBeenCalledWith('vehicle', 'VehicleStatus', false);
      // A message only the HMI sends has no switch.
      expect(screen.queryByRole('switch', { name: 'Simulate ClimateCmd' })).toBeNull();
      fireEvent.click(screen.getByRole('switch', { name: 'Simulated bus' }));
      expect(actions.simulate).toHaveBeenCalledWith('vehicle', 'BodyStatus', false);
      expect(actions.simulate).toHaveBeenCalledTimes(3);
      // Without simulation there is no simulated bus to switch.
      act(() => usePlay.getState().setSimulation(false));
      for (const name of ['Simulated bus', 'Simulate VehicleStatus'])
        expect((screen.getByRole('switch', { name }) as HTMLInputElement).disabled).toBe(true);
    });

    it('says when a message stays away and its fields have no value', () => {
      const silent = (name: string, on: boolean) =>
        act(() => {
          const live = useCanLive.getState();
          live.update({
            seq: live.seq,
            frames: [],
            messages: live.messages.map((m) => (m.name === name ? { ...m, silent: on } : m)),
          });
        });
      render(<CanPanel actions={{}} />);
      const body = within(screen.getByRole('region', { name: 'Message BodyStatus' }));
      expect(body.queryByRole('status')).toBeNull();
      silent('BodyStatus', true);
      expect(body.getByRole('status').textContent).toBe(
        'No frame for 1000 ms: its fields have no value.',
      );
      silent('BodyStatus', false);
      expect(body.queryByRole('status')).toBeNull();
      // Its last frame was the simulated bus's.
      silent('VehicleStatus', true);
      const status = within(screen.getByRole('region', { name: 'Message VehicleStatus' }));
      expect(status.getByRole('status').textContent).toBe(
        'No frame comes now: its fields have no value.',
      );
      act(() => useCanLive.setState({ latest: {}, frames: [] }));
      expect(status.getByRole('status').textContent).toBe(
        'No frame yet: its fields have no value.',
      );
    });

    it('holds the picture and goes on', () => {
      render(<CanPanel actions={{}} />);
      fireEvent.click(screen.getByRole('button', { name: 'Hold' }));
      act(() =>
        useCanLive.getState().update({
          seq: 4,
          frames: [frame(4, 200, 'sim', 291, '0000000000000000')],
          messages: useCanLive.getState().messages,
        }),
      );
      expect(screen.getByRole('button', { name: '87.38 km/h' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Go on' }));
      act(() =>
        useCanLive.getState().update({
          seq: 4,
          frames: [frame(4, 200, 'sim', 291, '0000000000000000')],
          messages: useCanLive.getState().messages,
        }),
      );
      expect(screen.getByRole('button', { name: '0.00 km/h' })).toBeTruthy();
    });

    it('replays a recording, changes its speed and stops it', async () => {
      const pickCanLog = vi.fn(() =>
        Promise.resolve({
          name: 'drive.log',
          text: '(10.000) can0 123#0A00020000000000\n(10.050) can0 123#R\n(10.100) can0 3B0#0100\n',
        }),
      );
      render(<CanPanel actions={{ pickCanLog }} />);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Replay log…' }));
        await Promise.resolve();
      });
      const frames = [
        { t: 0, id: 0x123, extended: false, data: '0a00020000000000' },
        { t: 100, id: 0x3b0, extended: false, data: '0100' },
      ];
      expect(actions.replay).toHaveBeenCalledWith(frames, 1, false);
      const replay = screen.getByLabelText('Replay');
      expect(within(replay).getByText('▶ drive.log')).toBeTruthy();
      expect(within(replay).getByText('2 frames, 1 skipped')).toBeTruthy();
      fireEvent.change(within(replay).getByRole('combobox', { name: 'Replay speed' }), {
        target: { value: '5' },
      });
      expect(actions.replay).toHaveBeenLastCalledWith(frames, 5, false);
      fireEvent.click(within(replay).getByRole('checkbox'));
      expect(actions.replay).toHaveBeenLastCalledWith(frames, 5, true);
      fireEvent.click(within(replay).getByRole('button', { name: 'Stop' }));
      expect(actions.replay).toHaveBeenLastCalledWith(null, 1, false);
      expect(screen.queryByLabelText('Replay')).toBeNull();
    });
  });
});

describe('the live bus store', () => {
  it('takes in new frames only, keeps the newest of each id and at most 500', () => {
    const live = useCanLive.getState();
    const many = Array.from({ length: 520 }, (_, i) => frame(i + 1, i, 'sim', 291, '00'));
    live.update({ seq: 520, frames: many, messages: [] });
    expect(useCanLive.getState().frames).toHaveLength(500);
    expect(useCanLive.getState().frames[0]!.seq).toBe(21);
    live.update({
      seq: 521,
      frames: [frame(520, 0, 'sim', 291, '00'), frame(521, 1, 'in', 944, '01')],
      messages: [],
    });
    expect(useCanLive.getState().frames.at(-1)!.seq).toBe(521);
    expect(useCanLive.getState().seq).toBe(521);
    expect(Object.keys(useCanLive.getState().latest).sort()).toEqual(['s291', 's944']);
  });
});

describe('Import DBC picker', () => {
  const request = { ...parseDbc(DBC), fileName: 'vehicle.dbc' };

  function open(store: Store, importCanSignals = vi.fn(() => null)) {
    setStore(store);
    const onClose = vi.fn();
    render(
      <DbcImportDialog
        request={request}
        sources={dbcSources(store.listDocs('data'))}
        actions={{ importCanSignals }}
        onClose={onClose}
      />,
    );
    return { importCanSignals, onClose };
  }

  it('picks signals into the source named after the file, links existing fields and imports', () => {
    const { importCanSignals, onClose } = open(demo());
    expect(
      (screen.getByRole('combobox', { name: 'Into data source' }) as HTMLSelectElement).value,
    ).toBe('ds_vehicle');
    fireEvent.click(screen.getByRole('checkbox', { name: 'All signals of VehicleStatus' }));
    const speedField = screen.getByRole('textbox', {
      name: 'Field for VehSpd_Kph',
    }) as HTMLInputElement;
    expect(speedField.value).toBe('vehSpdKph');
    fireEvent.change(speedField, { target: { value: 'speed' } });
    expect(screen.getByText('2 signals in 1 message · 0 new fields, 2 linked')).toBeTruthy();
    fireEvent.click(screen.getByText('BodyStatus'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Import DoorOpen_FR' }));
    expect(screen.getByText('3 signals in 2 messages · 1 new field, 2 linked')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(importCanSignals).toHaveBeenCalledWith({ docId: 'ds_vehicle' }, request.messages, {
      catalog: 'vehicle.dbc',
      picks: [
        { message: 'VehicleStatus', signal: 'VehSpd_Kph', field: 'speed' },
        { message: 'VehicleStatus', signal: 'Gear', field: 'gear' },
        { message: 'BodyStatus', signal: 'DoorOpen_FR', field: 'doorOpenFr' },
      ],
      unlink: [],
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('starts with what fields read, and unchecking unlinks', () => {
    const { importCanSignals } = open(withCan());
    expect(
      (screen.getByRole('checkbox', { name: 'Import VehSpd_Kph' }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByRole('textbox', { name: 'Field for VehSpd_Kph' }) as HTMLInputElement).value,
    ).toBe('speed');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Import Gear' }));
    expect(screen.getByText(/1 unlinked/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const [, , opts] = importCanSignals.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { unlink: string[] },
    ];
    expect(opts.unlink).toEqual(['gear']);
  });

  it('imports into a new data source, and refuses bad names', () => {
    const { importCanSignals } = open(demo());
    fireEvent.change(screen.getByRole('combobox', { name: 'Into data source' }), {
      target: { value: '\u0000new' },
    });
    const name = screen.getByRole('textbox', { name: 'New data source name' }) as HTMLInputElement;
    expect(name.value).toBe('vehicle2');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Import Gear' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Field for Gear' }), {
      target: { value: 'bad name' },
    });
    expect(screen.getByRole('alert').textContent).toBe('"bad name" is not a valid field name');
    expect((screen.getByRole('button', { name: 'Import' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(screen.getByRole('textbox', { name: 'Field for Gear' }), {
      target: { value: 'gearName' },
    });
    fireEvent.change(name, { target: { value: 'vehicle' } });
    expect(screen.getByRole('alert').textContent).toBe('A data source "vehicle" exists already');
    fireEvent.change(name, { target: { value: 'bus' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(importCanSignals).toHaveBeenCalledWith({ newSource: 'bus' }, request.messages, {
      catalog: 'vehicle.dbc',
      picks: [{ message: 'VehicleStatus', signal: 'Gear', field: 'gearName' }],
      unlink: [],
    });
  });

  it('searches signals and lists lines it could not read', () => {
    setStore(demo());
    render(
      <DbcImportDialog
        request={{
          ...parseDbc(`${DBC}\nBO_ 5 Broken: 8 X\n SG_ Bad : nonsense\n`),
          fileName: 'x.dbc',
        }}
        sources={dbcSources(demo().listDocs('data'))}
        actions={{}}
        onClose={() => {}}
      />,
    );
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search signals' }), {
      target: { value: 'door' },
    });
    const list = screen.getByRole('list', { name: 'Messages' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['BodyStatus0x3B0']);
    expect(screen.getByText('1 line of the file could not be read')).toBeTruthy();
  });
});
