/** 07 § 7.15 the in-vehicle view: which screens its displays show, and how large they are. */
import type { ProjectStore } from '@hmicraft/model';
import { createValidator, type DeviceProfile } from '@hmicraft/schema';
import { afterEach, describe, expect, it } from 'vitest';

import * as M from '../shell/model-commands';
import { CARS, setOwnCar } from './cars';
import { inVehicle, runOf, savedView, screensOf, sizedFor, toSaved, vehiclePlan } from './displays';
import { fitted, panelOf, panelsFor, pixelStretch, proposedSize, shownIn } from './panels';
import { measuredPlaces } from './places';

const dev = (id: string, name: string, width: number, height: number, cls = 'embedded') =>
  ({ id: `dev_${id}`, name, width, height, class: cls }) as DeviceProfile;
const CLUSTER = dev('cluster', 'Instrument cluster', 1920, 720);
const CENTER = dev('center', 'Center display', 1920, 1200);
const BOARD = dev('board', 'Concept board', 2560, 1440, 'desktop');

type Screens = Record<string, [string, number, number] | [string]>;

function project(
  devices: DeviceProfile[],
  screens: Screens,
  settings?: Record<string, unknown>,
): ProjectStore {
  const files = [
    {
      path: 'project.hmc.json',
      text: JSON.stringify({
        format: 'hmicraft.project',
        formatVersion: 1,
        id: 'prj_test',
        name: 'Test',
        startScreen: `scr_${Object.keys(screens)[0]}`,
        locales: ['en-US'],
        defaultLocale: 'en-US',
        themes: ['day'],
        defaultTheme: 'day',
        deviceProfiles: devices,
        activeDeviceProfile: devices[0]!.id,
        ...(settings ? { settings } : {}),
      }),
    },
    ...Object.entries(screens).map(([id, [name, width, height]]) => ({
      path: `screens/${id}.screen.json`,
      text: JSON.stringify({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: `scr_${id}`,
        name,
        ...(width !== undefined ? { designSize: [width, height] } : {}),
        root: { id: `n_${id}`, type: 'group', name: 'root', props: {} },
      }),
    })),
  ];
  return M.modelApi.loadProject(files).store;
}

const shown = (store: ProjectStore, active: DeviceProfile) => {
  const { cluster, center } = vehiclePlan(store, active);
  const of = (d: typeof center) => d && [d.screen, d.device.width, d.device.height, d.width];
  return { cluster: of(cluster), center: of(center) };
};

describe('07.15 the proposal for a project', () => {
  it('a concept with cluster, center screen and board: both screens at their usual sizes', () => {
    const store = project([CENTER, CLUSTER, BOARD], {
      board: ['Concept board', 2560, 1440],
      center: ['Center', 1920, 1200],
      cluster: ['Cluster', 1920, 720],
    });
    expect(shown(store, BOARD)).toEqual({
      cluster: ['scr_cluster', 1920, 720, 292.03],
      center: ['scr_center', 1920, 1200, 331.3],
    });
  });

  it('a cluster alone: no center screen, though one of its pages is a map', () => {
    const store = project([CLUSTER], {
      shell: ['Cluster shell', 1920, 720],
      map: ['Map', 1920, 720],
      media: ['Media', 1920, 720],
    });
    expect(shown(store, CLUSTER)).toEqual({
      cluster: ['scr_shell', 1920, 720, 292.03],
      center: null,
    });
  });

  it('a center screen alone: the cluster is there, but off', () => {
    const device = dev('a', 'Center display', 1920, 1080);
    const store = project([device], { home: ['Home', 1920, 1080] });
    expect(shown(store, device)).toEqual({
      cluster: [null, 1920, 720, 292.03],
      center: ['scr_home', 1920, 1080, 294.5],
    });
  });

  it('a small display is a cluster of 7 inches', () => {
    const device = dev('a', 'Display', 800, 480);
    const store = project([device], { main: ['Main'] });
    expect(shown(store, device)).toEqual({
      cluster: ['scr_main', 800, 480, 154.08],
      center: null,
    });
  });

  it('devices named for their places win over design sizes that do not fit them', () => {
    const store = project([CENTER, CLUSTER, BOARD], {
      board: ['Concept board', 1920, 720],
      center: ['Center screen', 1920, 720],
      cluster: ['Cluster screen', 1920, 1080],
    });
    expect(shown(store, BOARD)).toEqual({
      cluster: ['scr_cluster', 1920, 720, 292.03],
      center: ['scr_center', 1920, 1200, 331.3],
    });
  });

  it('nothing looks like a display of a car: the start screen is the cluster', () => {
    const device = dev('a', 'Panel', 1280, 480);
    const store = project([device], { one: ['Style board', 3000, 2000] });
    expect(vehiclePlan(store, device)).toMatchObject({
      cluster: { screen: 'scr_one' },
      center: null,
    });
  });
});

describe('07.15 displays kept in the project', () => {
  const screens: Screens = {
    cluster: ['Cluster', 1920, 720],
    center: ['Center', 1920, 1200],
  };
  const view = {
    vehicle: 'sedan',
    cluster: { screen: 'scr_cluster', width: 243.8, height: 91.4 },
    center: null,
  };

  it('are what the view shows, and come back as they were saved', () => {
    const store = project([CLUSTER, CENTER], screens, { vehicleView: view });
    const plan = vehiclePlan(store, CLUSTER);
    expect(plan.center).toBeNull();
    expect(plan.cluster).toMatchObject({ screen: 'scr_cluster', width: 243.8, height: 91.4 });
    expect(toSaved(plan)).toEqual(view);
  });

  it('are valid in the project file', () => {
    const store = project([CLUSTER, CENTER], screens);
    const id = store.listDocs('project')[0]!.id;
    const plan = vehiclePlan(store, CLUSTER);
    store.apply(M.setDocField(id, '/settings/vehicleView', toSaved(plan), 'Change'));
    expect(createValidator().validate(store.getDoc(id)!.data)).toEqual([]);
    expect(savedView(store)).toEqual(toSaved(plan));
  });

  it('the car and the side of the driver are kept, too; an unknown car is shown as the sedan', () => {
    const suv = { ...view, vehicle: 'suv', steering: 'right' };
    const plan = vehiclePlan(project([CLUSTER, CENTER], screens, { vehicleView: suv }), CLUSTER);
    expect(plan).toMatchObject({ vehicle: 'suv', steering: 'right' });
    expect(toSaved(plan)).toEqual(suv);
    const store = project([CLUSTER, CENTER], screens, { vehicleView: suv });
    expect(createValidator().validate(store.listDocs('project')[0]!.data)).toEqual([]);
    const other = { ...view, vehicle: 'hovercraft' };
    expect(
      vehiclePlan(project([CLUSTER, CENTER], screens, { vehicleView: other }), CLUSTER),
    ).toMatchObject({ vehicle: 'sedan', steering: 'left' });
  });

  it('a car shows a display that is too large for it smaller, and does not forget its size', () => {
    const large = { screen: 'scr_center', width: 331.3, height: 207.1 };
    const store = project([CLUSTER, CENTER], screens, {
      vehicleView: { ...view, vehicle: 'coupe', center: large },
    });
    const plan = vehiclePlan(store, CLUSTER);
    // The usual panel of the same shape that fits.
    expect(plan.center).toMatchObject({ width: 216.96, height: 135.6 });
    expect(toSaved(plan).center).toEqual(large);
  });

  it('a screen that is gone leaves its display off; sizes stay within the housing', () => {
    const store = project([CLUSTER, CENTER], screens, {
      vehicleView: {
        vehicle: 'sedan',
        cluster: { screen: 'scr_gone', width: 900, height: 10 },
        center: { screen: 'scr_center', width: -1, height: 100 },
      },
    });
    const plan = vehiclePlan(store, CLUSTER);
    expect(plan.cluster).toMatchObject({ screen: null, width: 340, height: 55 });
    // Not a size at all: the proposal.
    expect(plan.center).toMatchObject({ screen: 'scr_center', width: 331.3 });
  });
});

describe('07.15 two wheels', () => {
  const screens: Screens = {
    cluster: ['Cluster', 1920, 720],
    center: ['Center', 1920, 1200],
  };
  const car = {
    vehicle: 'suv',
    steering: 'right',
    cluster: { screen: 'scr_cluster', width: 292.03, height: 109.51 },
    center: { screen: 'scr_center', width: 331.3, height: 207.1 },
  };

  it('have one display; what the project says about a car comes back with the car', () => {
    const plan = vehiclePlan(project([CLUSTER, CENTER], screens, { vehicleView: car }), CLUSTER);
    const bike = inVehicle(plan, 'motorcycle');
    expect(bike).toMatchObject({ vehicle: 'motorcycle', steering: 'left', center: null });
    // Its housing takes a smaller one, in the same shape.
    expect(bike.cluster.width).toBe(200);
    expect(bike.cluster.width / bike.cluster.height).toBeCloseTo(292.03 / 109.51, 2);
    expect(runOf(bike)?.roles).toEqual(['cluster']);

    // Saved and opened again, then in a car again.
    const saved = toSaved(bike);
    expect(saved).toEqual({ ...car, vehicle: 'motorcycle' });
    const store = project([CLUSTER, CENTER], screens, { vehicleView: saved });
    expect(createValidator().validate(store.listDocs('project')[0]!.data)).toEqual([]);
    const again = vehiclePlan(store, CLUSTER);
    expect(again).toMatchObject({ vehicle: 'motorcycle', steering: 'left', center: null });
    expect(toSaved(again)).toEqual(saved);
    expect(toSaved(inVehicle(again, 'suv'))).toEqual(car);
    expect(toSaved(inVehicle(inVehicle(again, 'scooter'), 'suv'))).toEqual(car);
    expect(inVehicle(again, 'suv')).not.toHaveProperty('aside');
  });

  it('a project that says nothing about a center screen still does not', () => {
    const view = {
      vehicle: 'scooter',
      cluster: { screen: 'scr_cluster', width: 108, height: 64.8 },
    };
    const store = project([CLUSTER, CENTER], screens, { vehicleView: view });
    const plan = vehiclePlan(store, CLUSTER);
    expect(toSaved(plan)).toEqual(view);
    // In a car the proposal is there again.
    const kept = project([CLUSTER, CENTER], screens, {
      vehicleView: { ...view, vehicle: 'sedan' },
    });
    expect(vehiclePlan(kept, CLUSTER).center).toMatchObject({ screen: 'scr_center' });
  });

  it('800 × 480 is 5 inches there and 7 inches in a car', () => {
    const small = dev('small', 'Display', 800, 480);
    const only: Screens = { main: ['Main', 800, 480] };
    const of = (vehicle: string) =>
      vehiclePlan(project([small], only, { vehicleView: { vehicle } }), small).cluster;
    expect(of('motorcycle')).toMatchObject({ screen: 'scr_main', width: 108, height: 64.8 });
    expect(of('sedan')).toMatchObject({ screen: 'scr_main', width: 154.08, height: 85.92 });
  });

  it('a project with only a center screen shows it on the handlebar', () => {
    const store = project(
      [CENTER],
      { center: ['Center', 1920, 1200] },
      { vehicleView: { vehicle: 'scooter' } },
    );
    const { cluster } = vehiclePlan(store, CENTER);
    expect(cluster.screen).toBe('scr_center');
    expect(cluster.width).toBeLessThanOrEqual(180);
    expect(cluster.width / cluster.height).toBeCloseTo(1.6, 1);
  });

  it('take the center screen of a project whose cluster is off, and give it back to a car', () => {
    const store = project([CENTER], { center: ['Center', 1920, 1200] });
    const sedan = vehiclePlan(store, CENTER);
    expect([sedan.cluster.screen, sedan.center?.screen]).toEqual([null, 'scr_center']);
    const bike = inVehicle(sedan, 'motorcycle');
    expect(bike.cluster).toMatchObject({ role: 'cluster', screen: 'scr_center' });
    expect(runOf(bike)?.displays).toEqual([{ deviceProfile: CENTER, startScreen: 'scr_center' }]);
    // The scooter keeps it, a car has it in the middle again.
    expect(inVehicle(bike, 'scooter').cluster.screen).toBe('scr_center');
    const again = inVehicle(bike, 'sedan');
    expect(again.cluster).toMatchObject({ screen: null, width: 292.03 });
    expect(toSaved(again)).toEqual(toSaved(sedan));
  });

  it('three wheels have one display, too, but 800 × 480 is 7 inches there', () => {
    const plan = vehiclePlan(project([CLUSTER, CENTER], screens, { vehicleView: car }), CLUSTER);
    const three = inVehicle(plan, 'three-wheeler');
    expect(three).toMatchObject({ vehicle: 'three-wheeler', steering: 'left', center: null });
    expect(toSaved(three)).toEqual({ ...car, vehicle: 'three-wheeler' });
    expect(toSaved(inVehicle(three, 'suv'))).toEqual(car);
    const small = dev('small', 'Display', 800, 480);
    const store = project(
      [small],
      { main: ['Main', 800, 480] },
      {
        vehicleView: { vehicle: 'three-wheeler' },
      },
    );
    expect(createValidator().validate(store.listDocs('project')[0]!.data)).toEqual([]);
    expect(vehiclePlan(store, small).cluster).toMatchObject({ width: 154.08, height: 85.92 });
  });

  it('take 5 to 8 inches', () => {
    for (const vehicle of ['motorcycle', 'scooter', 'three-wheeler'] as const)
      expect(panelsFor('cluster', CARS[vehicle].info.fits.cluster).map((p) => p.id)).toEqual([
        '4.3',
        '5',
        '7w',
        '7',
        '8',
      ]);
  });
});

describe('07.15 what Play runs', () => {
  const store = project([CLUSTER, CENTER], {
    cluster: ['Cluster', 1920, 720],
    sport: ['Sport', 1920, 720],
    center: ['Center', 1920, 1200],
  });

  it('a run for every display that shows something, the cluster first', () => {
    const plan = vehiclePlan(store, CLUSTER);
    expect(runOf(plan)).toEqual({
      roles: ['cluster', 'center'],
      displays: [
        { deviceProfile: CLUSTER, startScreen: 'scr_cluster' },
        { deviceProfile: CENTER, startScreen: 'scr_center' },
      ],
    });
    const off = { ...plan, cluster: { ...plan.cluster, screen: null } };
    expect(runOf(off)?.roles).toEqual(['center']);
    expect(runOf({ ...off, center: null })).toBeNull();
  });

  it('"Play this screen" opens it on the display of its size', () => {
    const plan = vehiclePlan(store, CLUSTER);
    const sport = screensOf(store, CLUSTER).find((s) => s.id === 'scr_sport')!;
    expect(runOf(plan, sport)?.displays.map((d) => d.startScreen)).toEqual([
      'scr_sport',
      'scr_center',
    ]);
  });
});

describe('07.15 panels', () => {
  it('knows its panels by their visible area', () => {
    expect(panelOf('cluster', { width: 154.08, height: 85.92 })?.id).toBe('7w');
    expect(panelOf('cluster', { width: 160, height: 85.92 })).toBeNull();
  });

  it('800 × 480 on the usual 7 inch panel has pixels 7.6 % wider than high', () => {
    const size = proposedSize('cluster', { width: 800, height: 480 });
    expect(pixelStretch(size, { width: 800, height: 480 })).toBeCloseTo(0.076, 3);
    expect(
      pixelStretch({ width: 292.03, height: 109.51 }, { width: 1920, height: 720 }),
    ).toBeCloseTo(0, 3);
  });

  it('every car offers only panels that fit, and shows larger ones in their shape', () => {
    const fits = CARS.coupe.info.fits as Required<typeof CARS.coupe.info.fits>;
    const ids = panelsFor('center', fits.center).map((p) => p.id);
    expect(ids).toContain('10.1');
    expect(ids).not.toContain('15.4');
    for (const p of panelsFor('center', fits.center))
      expect(shownIn('center', p, fits.center)).toEqual({ width: p.width, height: p.height });
    // No panel of 16:9 is near the largest that fits: the largest of its shape.
    const wide = sizedFor('coupe', 'center', { width: 294.5, height: 165.7 });
    expect(wide.height).toBe(fits.center.height[1]);
    expect(wide.width / wide.height).toBeCloseTo(294.5 / 165.7, 2);
    expect(wide.wanted).toEqual({ width: 294.5, height: 165.7 });
    // The sedan and the SUV take every panel of the list.
    for (const car of ['sedan', 'suv'] as const)
      expect(panelsFor('center', CARS[car].info.fits.center!)).toHaveLength(6);
  });

  it('proposes a size of the same shape for a design without a panel of its own', () => {
    const size = proposedSize('cluster', { width: 1280, height: 480 });
    expect(size.width / size.height).toBeCloseTo(1280 / 480, 2);
    expect(fitted('cluster', size)).toEqual(size);
  });
});

describe('07.15 numbers and a model of one’s own in the project', () => {
  const screens: Screens = { cluster: ['Cluster', 1920, 720], center: ['Center', 1920, 1200] };
  const VIEW = {
    vehicle: 'suv',
    steering: 'right',
    cluster: { screen: 'scr_cluster', width: 292.03, height: 109.51 },
    center: { screen: 'scr_center', width: 331.3, height: 207.1 },
    numbers: {
      car: { ...measuredPlaces('suv'), seatBack: 22 },
      handlebar: measuredPlaces('scooter'),
      own: { cluster: { ahead: 700, below: 200, tilt: 10 } },
    },
    model: 'design/cabin/van.glb',
  };
  const planOf = (view: object) =>
    vehiclePlan(project([CLUSTER, CENTER], screens, { vehicleView: view }), CLUSTER);
  afterEach(() => setOwnCar(null));

  it('are valid in a project file, and come back from every vehicle', () => {
    const store = project([CLUSTER, CENTER], screens, { vehicleView: VIEW });
    expect(createValidator().validate(store.listDocs('project')[0]!.data)).toEqual([]);
    const plan = planOf(VIEW);
    expect(plan.places).toEqual(VIEW.numbers.car);
    expect(toSaved(plan)).toEqual(VIEW);
    const moto = inVehicle(plan, 'motorcycle');
    expect(moto.places).toEqual(VIEW.numbers.handlebar);
    const own = inVehicle(moto, 'own');
    expect(own.places).toEqual(VIEW.numbers.own);
    // The model is not read here: it has one display then, and the center screen waits.
    expect([own.center, own.steering]).toEqual([null, 'left']);
    expect(toSaved(inVehicle(own, 'suv'))).toEqual(VIEW);
    expect(toSaved({ ...plan, places: null }).numbers).toEqual({
      handlebar: VIEW.numbers.handlebar,
      own: VIEW.numbers.own,
    });
  });

  it('a model says how large its displays are, and the project keeps their sizes', () => {
    const { info } = CARS.sedan;
    const modeled = { cluster: [243.8, 91.4], center: [294.5, 165.7] };
    setOwnCar({ label: 'Mine', trims: [], info: { ...info, modeled } });
    const plan = planOf({ ...VIEW, vehicle: 'own' });
    expect(plan.vehicle).toBe('own');
    expect(plan.cluster).toMatchObject({ width: 243.8, wanted: { width: 292.03 } });
    expect(plan.center).toMatchObject({ width: 294.5, height: 165.7 });
    expect(toSaved(plan)).toEqual({ ...VIEW, vehicle: 'own' });
  });

  it('without its file it is a sedan, and a path that leads elsewhere is none', () => {
    const { model: _, ...without } = VIEW;
    expect(planOf({ ...without, vehicle: 'own' }).vehicle).toBe('sedan');
    for (const model of ['../../secret.glb', 'design/cabin/../x.glb', 'design/cabin/a.exe', 4])
      expect(planOf({ ...VIEW, vehicle: 'own', model })).not.toHaveProperty('model');
  });
});
