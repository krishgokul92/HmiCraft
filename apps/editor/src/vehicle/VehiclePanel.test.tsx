/** 07 § 7.15 the switch in the Play toolbar and the settings of the in-vehicle view. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PlayView } from '../play/PlayView';
import { inVehicle, type Screen, type VehiclePlan } from './displays';
import { setOwnCar } from './cars';
import { useOtherProjects } from './other-projects';
import { readOwnModel } from './own-model';
import { measuredPlaces } from './places';
import { arrangementKey, useSeen } from './seen-store';
import type { VehicleHost } from './vehicle-host';
import { useVehicleLink, type VehicleConnection } from './vehicle-link';
import { VehiclePanel } from './VehiclePanel';
import { readPrefs, useVehicle } from './vehicle-store';

const device = (width: number, height: number) =>
  ({ id: 'dev_x', name: 'X', width, height, class: 'embedded' }) as const;

const SCREENS: Screen[] = [
  { id: 'scr_cluster', name: 'Cluster', width: 1920, height: 720, board: false },
  { id: 'scr_small', name: 'Small', width: 800, height: 480, board: false },
  { id: 'scr_center', name: 'Center', width: 1920, height: 1200, board: false },
];
const PLAN: VehiclePlan = {
  vehicle: 'sedan',
  steering: 'left',
  cluster: {
    role: 'cluster',
    screen: 'scr_cluster',
    device: device(1920, 720),
    width: 292.03,
    height: 109.51,
    wanted: { width: 292.03, height: 109.51 },
  },
  center: {
    role: 'center',
    screen: 'scr_center',
    device: device(1920, 1200),
    width: 331.3,
    height: 207.1,
    wanted: { width: 331.3, height: 207.1 },
  },
  places: null,
};

beforeEach(() => useVehicle.getState().set(readPrefs(null)));
afterEach(cleanup);

const files = {
  useModel: vi.fn<VehicleHost['useModel']>(() => Promise.resolve()),
  otherProjects: vi.fn<VehicleHost['otherProjects']>(() => Promise.resolve([])),
  pickProject: vi.fn<VehicleHost['pickProject']>(() => Promise.resolve(null)),
  readProject: vi.fn<VehicleHost['readProject']>(),
};

function panel(plan: VehiclePlan = PLAN, readOnly = false) {
  const change = vi.fn<(plan: VehiclePlan, label: string) => void>();
  render(
    <VehiclePanel
      plan={plan}
      screens={SCREENS}
      readOnly={readOnly}
      change={change}
      savePicture={null}
      files={files}
    />,
  );
  const section = (name: string | RegExp) => within(screen.getByRole('region', { name }));
  return { change, section };
}

describe('07.15 settings of the in-vehicle view', () => {
  it('a panel of the list sets the visible area', () => {
    const { change, section } = panel();
    const size = section('Instrument cluster').getByLabelText('Size');
    fireEvent.change(size, { target: { value: '7' } });
    expect(change).toHaveBeenCalledOnce();
    expect(change.mock.calls[0]![0].cluster).toMatchObject({ width: 154.21, height: 85.92 });
    expect(change.mock.calls[0]![0].center).toEqual(PLAN.center);
  });

  it('another size is typed in millimeters, within what the housing takes', () => {
    const { change, section } = panel();
    const center = section('Center screen');
    expect(center.queryByRole('spinbutton')).toBeNull();
    fireEvent.change(center.getByLabelText('Size'), { target: { value: 'custom' } });
    const width = center.getByRole('spinbutton', { name: /visible width/ });
    fireEvent.change(width, { target: { value: '250' } });
    fireEvent.blur(width);
    expect(change.mock.calls[0]![0].center).toMatchObject({ width: 250, height: 207.1 });
    fireEvent.change(width, { target: { value: '900' } });
    fireEvent.blur(width);
    expect(change).toHaveBeenCalledOnce();
  });

  it('a screen of another shape brings the panel it is made for', () => {
    const { change, section } = panel();
    fireEvent.change(section('Instrument cluster').getByLabelText('Shows'), {
      target: { value: '|scr_small' },
    });
    expect(change.mock.calls[0]![0].cluster).toMatchObject({
      screen: 'scr_small',
      width: 154.08,
      height: 85.92,
    });
    fireEvent.change(section('Center screen').getByLabelText('Shows'), { target: { value: '' } });
    expect(change.mock.calls[1]![0].center).toMatchObject({ screen: null, width: 331.3 });
  });

  it('another car keeps the sizes that were wanted, and says when it shows a smaller display', () => {
    const { change } = panel();
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'coupe' } });
    const [coupe, label] = change.mock.calls[0]!;
    expect(label).toBe('Change the vehicle');
    expect(coupe).toMatchObject({
      vehicle: 'coupe',
      cluster: { width: 292.03, height: 109.51 },
      center: { width: 216.96, height: 135.6, wanted: { width: 331.3, height: 207.1 } },
    });
    cleanup();
    const then = panel(coupe);
    expect(then.section('Center screen').getByRole('note').textContent).toBe(
      'The coupe takes up to 260 × 137 mm here. In another vehicle the display has its 15.4 inches again.',
    );
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'suv' } });
    expect(then.change.mock.calls[0]![0].center).toMatchObject({ width: 331.3, height: 207.1 });
    fireEvent.click(screen.getByRole('radio', { name: 'Right' }));
    expect(then.change.mock.calls[1]![0]).toMatchObject({ vehicle: 'coupe', steering: 'right' });
  });

  it('says how much a panel stretches the design', () => {
    const { section } = panel({
      ...PLAN,
      cluster: {
        ...PLAN.cluster,
        width: 154.21,
        height: 85.92,
        wanted: { width: 154.21, height: 85.92 },
      },
    });
    expect(section('Instrument cluster').getByRole('note').textContent).toBe(
      'Made for 1920 × 720 px: on this panel everything is 33 % narrower than designed.',
    );
    expect(section('Center screen').queryByRole('note')).toBeNull();
  });

  it('the center screen can go and come back', () => {
    const { change } = panel();
    fireEvent.click(screen.getByRole('switch', { name: 'Center screen' }));
    expect(change.mock.calls[0]![0].center).toBeNull();
    cleanup();
    const none = panel({ ...PLAN, center: null });
    fireEvent.click(screen.getByRole('switch', { name: 'Center screen' }));
    expect(none.change.mock.calls[0]![0].center).toMatchObject({
      screen: 'scr_center',
      width: 331.3,
      height: 207.1,
    });
  });

  it('eyes, light and trim are the choice of the person, also in a read-only project', () => {
    const { change } = panel(PLAN, true);
    const pick = (name: string): void => {
      fireEvent.click(screen.getByRole('radio', { name }));
    };
    expect(screen.queryByLabelText('Light lines')).toBeNull();
    pick('Tall');
    pick('Dusk');
    expect(screen.getByLabelText('Light lines')).toBeTruthy();
    pick('Night');
    pick('Cognac');
    fireEvent.change(screen.getByLabelText('Light lines'), { target: { value: 'off' } });
    expect(useVehicle.getState()).toMatchObject({
      eyes: 'tall',
      mood: 'night',
      trims: { sedan: 'cognac' },
      ambient: 'off',
    });
    expect(change).not.toHaveBeenCalled();
    const switches = screen.getAllByRole<HTMLInputElement>('switch');
    expect(switches.map((s) => s.disabled)).toEqual([true, true]);
    expect(screen.getByLabelText<HTMLSelectElement>('Type').disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('radio', { name: 'Right' }).disabled).toBe(true);
  });

  it('shows distance and angle for the seat', () => {
    panel();
    const seen = (): string[] =>
      ['Distance', 'Looking down'].map(
        (name) => screen.getAllByText(name)[0]?.nextElementSibling?.textContent ?? '',
      );
    expect(seen()).toEqual(['73 cm', '20°']);
    act(() => useVehicle.getState().set({ seat: 'passenger' }));
    expect(seen()).not.toEqual(['73 cm', '20°']);
    expect(screen.getByRole('heading', { name: "Seen from the passenger's seat" })).toBeTruthy();
  });
});

describe('07.15 numbers beside the view', () => {
  const text = (path: string, says: string, size: number) => ({
    path,
    text: says,
    size,
    family: 'Inter',
    quad: [
      [900, 300],
      [990, 300],
      [990, 320],
      [900, 320],
    ] as [number, number][],
  });
  afterEach(() => {
    useSeen.setState({ covers: {}, texts: {} });
    useVehicleLink.getState().connect(null);
  });

  it('what is covered for each driver, and for the passenger', () => {
    const { section } = panel({ ...PLAN, center: null });
    const covered = () =>
      section(/^Seen from/).getByText('Covered').nextElementSibling?.textContent ?? '';
    expect(covered()).toBe('… short… average… tall');
    act(() => {
      const share = { short: 0, average: 0.002, tall: 0.1, passenger: 0.24 };
      for (const [from, part] of Object.entries(share))
        useSeen
          .getState()
          .setCover(
            arrangementKey({ ...PLAN, center: null }),
            'cluster',
            from as keyof typeof share,
            { cols: 1, rows: 1, cells: [part] },
          );
    });
    expect(covered()).toBe('0 % short<1 % average10 % tall');
    act(() => useVehicle.getState().set({ seat: 'passenger' }));
    expect(covered()).toBe('24 %');
  });

  it('lists the texts that are hard to read, outlines them and opens them in the Inspector', () => {
    const highlight = vi.fn();
    const pick = vi.fn();
    act(() => {
      useVehicleLink.getState().connect({ highlight, pick } as unknown as VehicleConnection);
      useSeen.setState({
        texts: {
          cluster: [
            text('large', '128', 90),
            ...[1, 2, 3, 4, 5, 6].map((i) => text(`t${i}`, `km ${i}`, 14 + i)),
          ],
          center: [text('fine', 'Radio', 60)],
        },
      });
    });
    const { section } = panel();
    const seen = section(/^Seen from/);
    expect(seen.getByText('6 texts are hard to read from here:')).toBeTruthy();
    expect(seen.getByText('All texts on it can be read from here.')).toBeTruthy();
    expect(within(seen.getByRole('list')).getAllByRole('button')).toHaveLength(5);
    fireEvent.click(seen.getByRole('button', { name: 'Show all 6' }));
    expect(within(seen.getByRole('list')).getAllByRole('button')).toHaveLength(6);
    const first = within(seen.getByRole('list')).getAllByRole('button')[0]!;
    expect(first.textContent).toBe('km 17′');
    expect(first.title).toContain('Drawn at 15 px: at least 24 px, better 31 px');
    fireEvent.mouseEnter(first);
    expect(highlight).toHaveBeenLastCalledWith('t1');
    fireEvent.mouseLeave(first);
    expect(highlight).toHaveBeenLastCalledWith(null);
    fireEvent.click(first);
    expect(pick).toHaveBeenCalledWith('t1');
  });
});

describe('07.15 the settings of a two-wheeler', () => {
  const BIKE = inVehicle(PLAN, 'motorcycle');

  it('has a rider, one display, and neither light lines nor a side of the driver', () => {
    useVehicle.getState().set({ mood: 'night' });
    const { section } = panel(BIKE);
    expect(screen.queryByRole('radiogroup', { name: 'The driver sits on the' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Center screen' })).toBeNull();
    expect(screen.queryByLabelText('Light lines')).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Eyes of the rider' })).toBeTruthy();
    expect(
      section('Trim')
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['Graphite', 'Red', 'White']);
    const seen = section("Seen from the rider's seat");
    // 43° down: on two wheels nobody has set a limit.
    expect(seen.getByText('Looking down').nextElementSibling?.textContent).toBe('43°');
    act(() => useVehicle.getState().set({ seat: 'passenger' }));
    expect(screen.getByRole('heading', { name: 'Seen by someone beside it' })).toBeTruthy();
  });

  it('on three wheels there are a driver and a passenger', () => {
    const { section } = panel(inVehicle(PLAN, 'three-wheeler'));
    expect(screen.queryByRole('region', { name: 'Center screen' })).toBeNull();
    expect(screen.queryByRole('radiogroup', { name: 'The driver sits on the' })).toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Eyes of the driver' })).toBeTruthy();
    const trims = section('Trim').getAllByRole('radio');
    expect(trims.map((r) => r.textContent)).toEqual(['Yellow', 'Green', 'White']);
    act(() => useVehicle.getState().set({ seat: 'driver' }));
    expect(screen.getByRole('heading', { name: "Seen from the driver's seat" })).toBeTruthy();
    act(() => useVehicle.getState().set({ seat: 'passenger' }));
    expect(screen.getByRole('heading', { name: "Seen from the passenger's seat" })).toBeTruthy();
  });

  it('a car again has its center screen again', () => {
    const { change } = panel(BIKE);
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'sedan' } });
    expect(change.mock.calls[0]![0]).toMatchObject({ vehicle: 'sedan', center: PLAN.center });
  });
});

describe('07.15 colors of a car', () => {
  it('each car starts with its own and remembers what was chosen for it', () => {
    const chosen = () =>
      within(screen.getByRole('radiogroup', { name: 'Trim' }))
        .getAllByRole('radio')
        .find((b) => b.getAttribute('aria-checked') === 'true')?.textContent;
    panel();
    expect(chosen()).toBe('Light');
    fireEvent.click(screen.getByRole('radio', { name: 'Cognac' }));
    cleanup();
    panel({ ...PLAN, vehicle: 'coupe' });
    expect(chosen()).toBe('Dark');
    cleanup();
    panel();
    expect(chosen()).toBe('Cognac');
  });
});

describe('07.15 Flat and In vehicle in the Play toolbar', () => {
  const host: VehicleHost = {
    plan: () => PLAN,
    screens: () => SCREENS,
    readOnly: () => false,
    change: () => undefined,
    savePicture: () => Promise.resolve(),
    run: () => null,
    capHeights: () => Promise.resolve(() => 0.727),
    note: () => undefined,
    prepare: () => undefined,
    dispose: () => undefined,
    otherProject: () => Promise.resolve(null),
    ...files,
  };

  it('is flat first; the switch brings seats and settings, which can be put away', () => {
    render(<PlayView attach={() => () => undefined} vehicle={host} />);
    const view = within(screen.getByRole('radiogroup', { name: 'View' }));
    expect(view.getByRole('radio', { name: 'Flat' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByRole('radiogroup', { name: 'Seat' })).toBeNull();
    fireEvent.click(view.getByRole('radio', { name: 'In vehicle' }));
    expect(screen.getByRole('radiogroup', { name: 'Seat' })).toBeTruthy();
    expect(screen.getByRole('complementary', { name: 'In-vehicle view' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Vehicle…' }));
    expect(screen.queryByRole('complementary', { name: 'In-vehicle view' })).toBeNull();
    fireEvent.click(view.getByRole('radio', { name: 'Flat' }));
    expect(screen.queryByRole('radiogroup', { name: 'Seat' })).toBeNull();
  });

  it('names who looks at a two-wheeler', () => {
    act(() => useVehicle.getState().set({ on: true }));
    const bike = { ...host, plan: () => inVehicle(PLAN, 'scooter') };
    render(<PlayView attach={() => () => undefined} vehicle={bike} />);
    const seats = within(screen.getByRole('radiogroup', { name: 'Seat' }));
    expect(seats.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Rider', 'Beside it']);
  });

  it('names driver and passenger of a three-wheeler', () => {
    act(() => useVehicle.getState().set({ on: true }));
    const three = { ...host, plan: () => inVehicle(PLAN, 'three-wheeler') };
    render(<PlayView attach={() => () => undefined} vehicle={three} />);
    const seats = within(screen.getByRole('radiogroup', { name: 'Seat' }));
    expect(seats.getAllByRole('radio').map((r) => r.textContent)).toEqual(['Driver', 'Passenger']);
  });

  it('is not offered where there is no vehicle', () => {
    render(<PlayView attach={() => () => undefined} />);
    expect(screen.queryByRole('radiogroup', { name: 'View' })).toBeNull();
  });
});

describe('07.15 the numbers of one’s own vehicle in the panel', () => {
  const places = measuredPlaces('sedan');
  const type = (name: RegExp, value: string): void => {
    const field = screen.getByRole('spinbutton', { name });
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };
  const last = (change: ReturnType<typeof panel>['change']): VehiclePlan =>
    change.mock.calls.at(-1)![0];

  it('are switched on with those of the vehicle, and off again', () => {
    const { change } = panel();
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Numbers of your own vehicle' }));
    expect(last(change).places).toEqual(places);
    cleanup();
    const on = panel({ ...PLAN, places });
    expect(within(screen.getByRole('table')).getAllByRole('columnheader')).toHaveLength(4);
    fireEvent.click(screen.getByRole('switch', { name: 'Numbers of your own vehicle' }));
    expect(last(on.change).places).toBeNull();
  });

  it('are typed in from the eyes, within what the cabin can show', () => {
    const { change } = panel({ ...PLAN, places });
    type(/^Wheel: .* forward, mm/, '340');
    expect(last(change).places).toEqual({ ...places, wheel: { ...places.wheel, ahead: 340 } });
    type(/^Center: how far/, '14');
    expect(last(change).places!.center!.tilt).toBe(14);
    change.mockClear();
    type(/^Cluster: .* forward, mm/, '1500');
    expect(change).not.toHaveBeenCalled();
  });

  it('are typed in from the seat reference point', () => {
    const { change } = panel({ ...PLAN, places });
    fireEvent.click(screen.getByRole('radio', { name: 'Seat' }));
    const above = screen.getByRole<HTMLInputElement>('spinbutton', { name: /^Cluster: above/ });
    // 627 mm from the seat to the eyes, 252 down to the cluster.
    expect([above.value, above.min, above.max]).toEqual(['375', '275', '475']);
    type(/^Cluster: above/, '400');
    expect(last(change).places!.cluster).toEqual({ ...places.cluster, below: 227 });
    type(/^Cluster: .* forward, mm/, '600');
    expect(last(change).places!.cluster.ahead).toBe(668);
    type(/^How far the seat back leans/, '20');
    expect(last(change).places).toMatchObject({
      seatBack: 20,
      cluster: { ahead: 644, below: 263 },
    });
  });

  it('say when a cabin has no room for them', () => {
    panel({ ...PLAN, places: { ...places, wheel: { ...places.wheel!, ahead: 456 } } });
    expect(
      screen.getByText(/no room for the steering wheel.*sedan shows it 30 mm away/),
    ).toBeTruthy();
  });

  it('two wheels have a display only', () => {
    panel({ ...inVehicle(PLAN, 'motorcycle'), places: measuredPlaces('motorcycle') });
    const rows = within(screen.getByRole('table')).getAllByRole('rowheader');
    expect(rows.map((r) => r.textContent)).toEqual(['Ahead', 'Below', 'Tilt °']);
    expect(screen.queryByRole('radiogroup', { name: 'Measured from' })).toBeNull();
  });
});

describe('07.15 a cabin model of one’s own in the panel', () => {
  afterEach(() => setOwnCar(null));
  const own = (): VehiclePlan => {
    const file = join(__dirname, '../../../../samples/own-cabin/van.glb');
    setOwnCar(readOwnModel(new Uint8Array(readFileSync(file))).car);
    return { ...inVehicle(PLAN, 'own'), model: 'design/cabin/van.glb' };
  };

  it('is asked for when the project has none, and taken again when it has', () => {
    const list = (): HTMLElement => screen.getByLabelText('Type');
    panel();
    fireEvent.change(list(), { target: { value: 'own' } });
    expect(files.useModel).toHaveBeenLastCalledWith(PLAN, true);
    cleanup();
    const plan = { ...PLAN, model: 'design/cabin/van.glb' };
    panel(plan);
    expect(screen.getByRole('option', { name: 'Your own model (van.glb)' })).toBeTruthy();
    fireEvent.change(list(), { target: { value: 'own' } });
    expect(files.useModel).toHaveBeenLastCalledWith(plan, false);
  });

  it('says how large its displays are, and has neither trims nor sides', () => {
    const { section, change } = panel(own());
    expect(section('Instrument cluster').getByText(/244 × 91 mm/)).toBeTruthy();
    expect(section('Instrument cluster').queryByLabelText('Size')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Trim' })).toBeNull();
    expect(screen.queryByText('Driver sits')).toBeNull();
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'sedan' } });
    // The displays have their own sizes again.
    expect(change.mock.calls[0]![0]).toMatchObject({
      vehicle: 'sedan',
      model: 'design/cabin/van.glb',
      cluster: { width: 292.03 },
      center: { width: 331.3 },
    });
  });
});

describe('07.15 a screen of another project in the panel', () => {
  afterEach(() => useOtherProjects.setState({ projects: {} }));

  it('is chosen from a project that was opened before', async () => {
    files.otherProjects.mockResolvedValueOnce([{ folder: '../ivi', name: 'My center' }]);
    const { change, section } = panel();
    const center = section('Center screen');
    fireEvent.change(center.getByLabelText('Shows'), { target: { value: '*other' } });
    await screen.findByRole('option', { name: 'My center' });
    fireEvent.change(center.getByLabelText('Project'), { target: { value: '../ivi' } });
    expect(files.readProject).toHaveBeenCalledWith('../ivi');
    act(() =>
      useOtherProjects.setState({
        projects: {
          '../ivi': {
            state: 'ready',
            root: '/ivi',
            name: 'My center',
            version: 1,
            screens: [
              { id: 'scr_wide', name: 'Wide', width: 1920, height: 720, board: false },
              { id: 'scr_home', name: 'Home', width: 1280, height: 800, board: false },
            ],
          },
        },
      }),
    );
    expect(change.mock.calls[0]![0].center).toMatchObject({
      screen: 'scr_home',
      project: '../ivi',
      width: 216.96,
    });
    expect(center.queryByLabelText('Project')).toBeNull();
    const names = [...center.getByLabelText('Shows').querySelectorAll('optgroup option')];
    expect(names.map((o) => o.textContent)).toEqual(['Wide', 'Home']);
  });

  it('says why one cannot be shown', () => {
    useOtherProjects.setState({
      projects: {
        '../ivi': {
          state: 'missing',
          root: '/ivi',
          name: 'ivi',
          version: 1,
          screens: [],
          problem: 'The folder is not there',
        },
      },
    });
    const center = { ...PLAN.center!, project: '../ivi', waits: 'missing' as const };
    const { section } = panel({ ...PLAN, center });
    expect(section('Center screen').getByText(/\.\.\/ivi cannot be shown.*not there/)).toBeTruthy();
  });
});
