/**
 * Which screens the displays of a vehicle show, and how large they are (in-vehicle view, 07 § 7.15):
 * what the project says (`settings.vehicleView`), else a proposal from its screens and devices, so
 * that the first picture needs no input.
 */
import type { ProjectStore } from '@hmicraft/model';
import type { DeviceProfile } from '@hmicraft/schema';

import {
  carOf,
  hasCenter,
  hasSides,
  isOpen,
  isOwn,
  vehicleOf,
  type Steering,
  type VehicleId,
} from './cars';
import { otherProject } from './other-projects';
import { fitted, LIMITS, proposedSize, shownIn, type DisplayRole, type Size } from './panels';
import { placeKind, readPlaces, type PlaceKind, type Places } from './places';

/** A display as the project keeps it, mm. */
export interface SavedDisplay {
  /** The screen it shows; null: it is there, but off. */
  screen: string | null;
  /** The folder of the project the screen belongs to; absent: this one. */
  project?: string;
  width: number;
  height: number;
}

export interface SavedVehicleView {
  vehicle: string;
  /** Absent: the driver sits on the left. */
  steering?: 'right';
  cluster: SavedDisplay | null;
  /** Null: the vehicle has no center screen. Absent: nobody has said it yet. */
  center?: SavedDisplay | null;
  /** Typed-in numbers, by the kind of vehicle they are for. Absent: as measured. */
  numbers?: Partial<Record<PlaceKind, Places>>;
  /** The file of a cabin model of one's own, in the project folder. */
  model?: string;
}

/** A display of the view: what it runs, and its size in this car, mm. */
export interface VehicleDisplayPlan extends SavedDisplay {
  role: DisplayRole;
  device: DeviceProfile;
  /** The size it is meant to have; this car may take only a smaller one. */
  wanted: Size;
  /** Of a screen of another project: how often that one was read, and why it cannot be shown. */
  version?: number;
  waits?: 'loading' | 'missing';
}

export interface VehiclePlan {
  vehicle: VehicleId;
  steering: Steering;
  cluster: VehicleDisplayPlan;
  center: VehicleDisplayPlan | null;
  /** The numbers somebody typed in for this kind of vehicle; null: as measured. */
  places: Places | null;
  /** A cabin model of one's own that the project knows, also while another vehicle is shown. */
  model?: string;
  /** What this vehicle does not have, for when the project is shown in another one again. */
  aside?: Aside;
}

interface Aside {
  /** With one display: the center screen. Absent then: the project says nothing about one. */
  center?: VehicleDisplayPlan | null;
  /** It has one display only. */
  solo: boolean;
  steering: Steering;
  /** Numbers for other kinds of vehicles. */
  numbers?: Partial<Record<PlaceKind, Places>>;
}

export interface Screen {
  id: string;
  name: string;
  width: number;
  height: number;
  board: boolean;
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function projectData(store: ProjectStore): Readonly<Record<string, unknown>> {
  return store.listDocs('project')[0]?.data ?? {};
}

function devicesOf(store: ProjectStore): DeviceProfile[] {
  const list = projectData(store)['deviceProfiles'];
  return Array.isArray(list) ? (list as DeviceProfile[]).filter((d) => d.width > 0) : [];
}

/** The project's screens with the size they are designed for. */
export function screensOf(store: ProjectStore, active: DeviceProfile): Screen[] {
  const devices = devicesOf(store);
  return store.listDocs('screen').map((doc) => {
    const design: readonly unknown[] = Array.isArray(doc.data['designSize'])
      ? doc.data['designSize']
      : [];
    const size =
      Number(design[0]) > 0 && Number(design[1]) > 0
        ? { width: Number(design[0]), height: Number(design[1]) }
        : { width: active.width, height: active.height };
    const device = devices.find((d) => d.width === size.width && d.height === size.height);
    const name = typeof doc.data['name'] === 'string' ? doc.data['name'] : doc.id;
    // A board that shows several screens side by side is not one display.
    const board = device?.class === 'desktop' || /\bboard\b/i.test(name);
    return { id: doc.id, name, ...size, board };
  });
}

const CLUSTER = /cluster|instrument|gauge|tacho|driver|\bic\b|\bdash/i;
const CENTER = /cent(er|re)|\bivi\b|infotain|head ?unit|media|\bnav|\bmap\b|console/i;
/** What names a place in the vehicle, and what names the other one. */
const NAMES: Readonly<Record<DisplayRole, readonly [RegExp, RegExp]>> = {
  cluster: [CLUSTER, CENTER],
  center: [CENTER, CLUSTER],
};
type ScreenSize = { width: number; height: number; name?: string };

/** How well a screen fits a place in the vehicle; 0: not at all. */
function fitness(role: DisplayRole, s: Screen): number {
  if (s.board) return 0;
  const aspect = s.width / s.height;
  const [own, other] = NAMES[role];
  const named = own.test(s.name) ? 4 : other.test(s.name) ? -4 : 0;
  const wide = aspect >= 2.2;
  // Small displays are clusters, large ones of the usual shapes are center screens.
  const shaped =
    role === 'cluster' ? (wide || s.width <= 1024 ? 2 : 0) : !wide && s.width > 1024 ? 2 : 0;
  return Math.max(0, named + shaped);
}

function best(role: DisplayRole, screens: readonly Screen[], start: string | null): Screen | null {
  let found: Screen | null = null;
  let most = 0;
  for (const s of screens) {
    const f = fitness(role, s) + (s.id === start ? 0.5 : 0);
    if (fitness(role, s) > 0 && f > most) [found, most] = [s, f];
  }
  return found;
}

/**
 * The device a screen runs on in the vehicle: the project's device of its size (the one named for
 * this place, if there are more), or the device named for this place if the screen is, too: its
 * design size may be another then. Else a device of the screen's own size.
 */
function deviceFor(store: ProjectStore, role: DisplayRole, s: ScreenSize): DeviceProfile {
  const devices = devicesOf(store);
  const [own, other] = NAMES[role];
  const named = devices.filter((d) => own.test(d.name) && !other.test(d.name));
  const sized = (d: DeviceProfile): boolean => d.width === s.width && d.height === s.height;
  const meant =
    named.length === 1 && s.name !== undefined && own.test(s.name) && !other.test(s.name);
  return (
    named.find(sized) ??
    (meant ? named[0] : undefined) ??
    devices.find(sized) ?? {
      id: `dev_vehicle_${role}`,
      name: role === 'cluster' ? 'Instrument cluster' : 'Center screen',
      width: s.width,
      height: s.height,
      class: 'embedded',
    }
  );
}

/** Where models of one's own are kept: no asset, so that nothing of them goes into a vehicle. */
export const MODEL_FOLDER = 'design/cabin';
const MODEL_FILE = /^design\/cabin\/[^/\\]+\.glb$/i;

/** `settings.vehicleView`, as far as it makes sense. */
export function savedView(store: ProjectStore): Partial<SavedVehicleView> {
  const settings = projectData(store)['settings'];
  const raw = isRecord(settings) ? settings['vehicleView'] : undefined;
  if (!isRecord(raw)) return {};
  const display = (role: DisplayRole): SavedDisplay | null | undefined => {
    const d = raw[role];
    if (d === null) return null;
    if (!isRecord(d) || !(Number(d['width']) > 0) || !(Number(d['height']) > 0)) return undefined;
    const { screen, project } = d;
    const other = typeof project === 'string' && project !== '';
    const known = typeof screen === 'string' && (other || store.getDoc(screen)?.kind === 'screen');
    return {
      screen: known ? screen : null,
      ...(known && other ? { project } : {}),
      ...fitted(role, { width: Number(d['width']), height: Number(d['height']) }),
    };
  };
  const out: Partial<SavedVehicleView> = {};
  if (typeof raw['vehicle'] === 'string') out.vehicle = raw['vehicle'];
  if (raw['steering'] === 'right') out.steering = 'right';
  const { model, numbers } = raw;
  if (typeof model === 'string' && MODEL_FILE.test(model)) out.model = model;
  if (isRecord(numbers)) {
    const kinds = (['car', 'handlebar', 'own'] as const).flatMap((kind) => {
      const places = readPlaces(numbers[kind]);
      return places === null ? [] : [[kind, places] as const];
    });
    if (kinds.length > 0) out.numbers = Object.fromEntries(kinds);
  }
  const cluster = display('cluster');
  const center = display('center');
  if (cluster !== undefined) out.cluster = cluster;
  if (center !== undefined) out.center = center;
  return out;
}

const OFF_SIZE = { cluster: { width: 1920, height: 720 }, center: { width: 1920, height: 1200 } };

/** A display of this size in a car. */
export function sizedFor(
  vehicle: VehicleId,
  role: DisplayRole,
  wanted: Size,
): Size & { wanted: Size } {
  const { width, height } = wanted;
  const { fits, modeled } = carOf(vehicle).info;
  if (isOwn(vehicle)) {
    // The model says how large its displays are.
    const [w = width, h = height] = modeled[role] ?? [];
    return { width: w, height: h, wanted: { width, height } };
  }
  const limits = fits[role] ?? LIMITS[role];
  const shown = shownIn(role, wanted, limits);
  return { ...shown, wanted: { width, height } };
}

/** What the in-vehicle view shows of a project. */
export function vehiclePlan(store: ProjectStore, active: DeviceProfile): VehiclePlan {
  const saved = savedView(store);
  const named = vehicleOf(saved.vehicle);
  const vehicle = isOwn(named) && saved.model === undefined ? 'sedan' : named;
  const screens = screensOf(store, active);
  const start = projectData(store)['startScreen'];
  const startId = typeof start === 'string' ? start : null;
  const make = (role: DisplayRole, screen: Screen | null, size?: SavedDisplay | null) => {
    const device = deviceFor(store, role, screen ?? OFF_SIZE[role]);
    return {
      role,
      screen: screen?.id ?? null,
      device,
      ...sizedFor(vehicle, role, size ?? proposedSize(role, device, isOpen(vehicle))),
    };
  };
  const kept = (role: DisplayRole, d: SavedDisplay): VehicleDisplayPlan => {
    if (d.project === undefined || d.screen === null) return make(role, byId(d.screen), d);
    return { role, ...foreign(role, d.project, d.screen), ...sizedFor(vehicle, role, d) };
  };
  const byId = (id: string | null) => screens.find((s) => s.id === id) ?? null;
  let cluster = best('cluster', screens, startId);
  let center = best('center', screens, startId);
  // A map or a player among screens of the cluster's size is a page of the cluster, unless the
  // project has a device for a center screen.
  const [own, other] = NAMES.center;
  if (
    cluster !== null &&
    center !== null &&
    center.width === cluster.width &&
    center.height === cluster.height &&
    !devicesOf(store).some((d) => own.test(d.name) && !other.test(d.name))
  ) {
    center = null;
  }
  // A project without a screen that looks like either: its start screen is the cluster.
  if (cluster === null && center === null) cluster = byId(startId) ?? screens[0] ?? null;
  // Two wheels have one display: what else the project has is shown on it.
  if (cluster === null && !hasCenter(vehicle)) cluster = center;
  const kind = placeKind(vehicle);
  const { [kind]: places, ...numbers } = saved.numbers ?? {};
  const plan: VehiclePlan = {
    vehicle,
    steering: saved.steering ?? 'left',
    cluster: saved.cluster ? kept('cluster', saved.cluster) : make('cluster', cluster),
    center:
      saved.center === null
        ? null
        : saved.center !== undefined
          ? kept('center', saved.center)
          : center !== null
            ? make('center', center)
            : null,
    places: places ?? null,
    ...(saved.model === undefined ? {} : { model: saved.model }),
  };
  return withAside(
    plan,
    saved.center === undefined ? undefined : plan.center,
    plan.steering,
    numbers,
  );
}

/** A screen of another project, as far as that one is there. */
function foreign(
  role: DisplayRole,
  project: string,
  screen: string,
): Pick<VehicleDisplayPlan, 'screen' | 'project' | 'device' | 'version' | 'waits'> {
  const other = otherProject(project);
  const found = other?.screens.find((s) => s.id === screen);
  const usual = { ...OFF_SIZE[role], id: `dev_vehicle_${role}`, class: 'embedded' as const };
  return {
    screen,
    project,
    device:
      other?.store && found
        ? deviceFor(other.store, role, found)
        : { ...usual, name: role === 'cluster' ? 'Instrument cluster' : 'Center screen' },
    version: other?.version ?? 0,
    ...(found !== undefined
      ? {}
      : { waits: other === undefined || other.state === 'loading' ? 'loading' : 'missing' }),
  };
}

/** Puts aside what the vehicle of a plan does not have. */
function withAside(
  plan: VehiclePlan,
  center: VehicleDisplayPlan | null | undefined,
  steering: Steering,
  numbers: Partial<Record<PlaceKind, Places>>,
): VehiclePlan {
  const { vehicle } = plan;
  const solo = !hasCenter(vehicle);
  const others = Object.keys(numbers).length > 0;
  if (!solo && hasSides(vehicle) && !others) return plan;
  return {
    ...plan,
    steering: hasSides(vehicle) ? steering : 'left',
    center: solo ? null : plan.center,
    aside: {
      steering,
      solo,
      ...(solo && center !== undefined ? { center } : {}),
      ...(others ? { numbers } : {}),
    },
  };
}

/** A cluster that shows nothing. */
const OFF = {
  screen: null,
  device: {
    id: 'dev_vehicle_cluster',
    name: 'Instrument cluster',
    ...OFF_SIZE.cluster,
    class: 'embedded' as const,
  },
  wanted: proposedSize('cluster', OFF_SIZE.cluster),
};

/** The same displays in another vehicle; what that one does not have waits (`aside`). */
export function inVehicle(plan: VehiclePlan, vehicle: VehicleId): VehiclePlan {
  const fit = <T extends VehicleDisplayPlan | null | undefined>(d: T): T =>
    d === null || d === undefined ? d : { ...d, ...sizedFor(vehicle, d.role, d.wanted) };
  const { aside, ...rest } = plan;
  const center = aside?.solo ? aside.center : plan.center;
  const steering = aside?.steering ?? plan.steering;
  const all = {
    ...aside?.numbers,
    ...(plan.places ? { [placeKind(plan.vehicle)]: plan.places } : {}),
  };
  const { [placeKind(vehicle)]: places, ...numbers } = all as Partial<Record<PlaceKind, Places>>;
  const next = { ...rest, vehicle, steering, places: places ?? null };
  if (!hasCenter(vehicle)) {
    // Its one display takes the center screen of a project whose cluster is off.
    const lent = plan.cluster.screen === null && center?.screen ? center : null;
    const cluster: VehicleDisplayPlan =
      lent === null
        ? fit(plan.cluster)
        : {
            ...lent,
            role: 'cluster',
            ...sizedFor(vehicle, 'cluster', proposedSize('cluster', lent.device, true)),
          };
    return withAside({ ...next, cluster, center: null }, center, steering, numbers);
  }
  // A car has room for both: what the one display took goes back to its place.
  const back =
    aside?.solo === true &&
    center?.screen &&
    center.screen === plan.cluster.screen &&
    center.project === plan.cluster.project;
  const cluster: VehicleDisplayPlan = back
    ? { role: 'cluster', ...OFF, ...sizedFor(vehicle, 'cluster', OFF.wanted) }
    : fit(plan.cluster);
  return withAside({ ...next, cluster, center: fit(center) ?? null }, undefined, steering, numbers);
}

/** The part of a plan that the project keeps. */
export function toSaved(plan: VehiclePlan): SavedVehicleView {
  const display = (d: VehicleDisplayPlan): SavedDisplay => ({
    screen: d.screen,
    ...(d.project !== undefined && d.screen !== null ? { project: d.project } : {}),
    ...d.wanted,
  });
  const { aside, places, model } = plan;
  const center = aside?.solo ? aside.center : plan.center;
  const numbers = {
    ...aside?.numbers,
    ...(places === null ? {} : { [placeKind(plan.vehicle)]: places }),
  };
  return {
    vehicle: plan.vehicle,
    ...((aside?.steering ?? plan.steering) === 'right' ? { steering: 'right' as const } : {}),
    cluster: display(plan.cluster),
    ...(center === undefined ? {} : { center: center === null ? null : display(center) }),
    ...(Object.keys(numbers).length === 0 ? {} : { numbers }),
    ...(model === undefined ? {} : { model }),
  };
}

export interface RunDisplay {
  deviceProfile: DeviceProfile;
  startScreen: string;
  /** The other project it runs, and how often that one was read. */
  project?: string;
  version?: number;
}

/** What a Play run needs: the first display that shows a screen, then the others, and their roles. */
export interface VehicleRun {
  /** Null: it runs, but no display of the vehicle shows it. */
  roles: (DisplayRole | null)[];
  displays: RunDisplay[];
}

/**
 * Null when no display shows anything. `from`: the screen that Play was started with ("Play this
 * screen"): it opens on the display of its size. `active`: what this project runs on when the
 * displays show other ones only.
 */
export function runOf(
  plan: VehiclePlan,
  from: Screen | null = null,
  active?: { device: DeviceProfile; startScreen: string | null },
): VehicleRun | null {
  const list = [plan.cluster, plan.center]
    .filter((d): d is VehicleDisplayPlan => d !== null && d.screen !== null && !d.waits)
    // The project of the editor comes first: its changes reach the running displays.
    .sort((a, b) => Number(a.project !== undefined) - Number(b.project !== undefined));
  if (list.length === 0) return null;
  const own =
    from === null || list.some((d) => d.project === undefined && d.screen === from.id)
      ? undefined
      : list.find(
          (d) =>
            d.project === undefined &&
            d.device.width === from.width &&
            d.device.height === from.height,
        );
  const run: VehicleRun = {
    roles: list.map((d) => d.role),
    displays: list.map((d) => ({
      deviceProfile: d.device,
      startScreen: (d === own ? from?.id : d.screen) ?? '',
      ...(d.project === undefined ? {} : { project: d.project, version: d.version ?? 0 }),
    })),
  };
  if (list[0]?.project === undefined || active === undefined) return run;
  return {
    roles: [null, ...run.roles],
    displays: [
      { deviceProfile: active.device, startScreen: active.startScreen ?? '' },
      ...run.displays,
    ],
  };
}
