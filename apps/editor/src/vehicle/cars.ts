/**
 * The vehicles of the in-vehicle view (07 § 7.15): cars, and those with a handlebar, on two wheels or, with
 * a roof and a bench, on three. They are made by `tools/cabins`; what is known about each (seats, displays,
 * light, colors) lies beside its model.
 */
import type { CabinInfo } from './cabin-look';
import coupe from './cabins/coupe/coupe.json';
import motorcycle from './cabins/motorcycle/motorcycle.json';
import scooter from './cabins/scooter/scooter.json';
import sedan from './cabins/sedan/sedan.json';
import suv from './cabins/suv/suv.json';
import threeWheeler from './cabins/three-wheeler/three-wheeler.json';

export const VEHICLES = [
  'sedan',
  'suv',
  'coupe',
  'motorcycle',
  'scooter',
  'three-wheeler',
] as const;
/** `own`: a cabin model of one's own (`own-model.ts`). */
export type VehicleId = (typeof VEHICLES)[number] | 'own';
/** The side the driver sits on. */
export type Steering = 'left' | 'right';
export type Trim =
  'light' | 'dark' | 'cognac' | 'graphite' | 'red' | 'white' | 'mint' | 'yellow' | 'green';

export interface Car {
  label: string;
  /** Its colors; the first is the one it starts with. */
  trims: readonly Trim[];
  info: CabinInfo;
}

export const CARS: Readonly<Record<(typeof VEHICLES)[number], Car>> = {
  sedan: {
    label: 'Sedan',
    trims: ['light', 'dark', 'cognac'],
    info: sedan as unknown as CabinInfo,
  },
  suv: { label: 'SUV', trims: ['light', 'dark', 'cognac'], info: suv as unknown as CabinInfo },
  coupe: {
    label: 'Coupe',
    trims: ['dark', 'light', 'cognac'],
    info: coupe as unknown as CabinInfo,
  },
  motorcycle: {
    label: 'Motorcycle',
    trims: ['graphite', 'red', 'white'],
    info: motorcycle as unknown as CabinInfo,
  },
  scooter: {
    label: 'Scooter',
    trims: ['light', 'mint', 'graphite'],
    info: scooter as unknown as CabinInfo,
  },
  'three-wheeler': {
    label: 'Three-wheeler',
    trims: ['yellow', 'green', 'white'],
    info: threeWheeler as unknown as CabinInfo,
  },
};

const SPOT = { center: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0] };
/** Until the model of one's own is read: a cluster in front of nothing. */
const NOT_READ: Car = {
  label: 'Your own model',
  trims: [],
  info: {
    ...CARS.sedan.info,
    seats: { driver: { eye: [0, 0.25, 0.69] } },
    look: {},
    trims: {},
    materials: [],
    light: {},
    marks: { left: [], right: [] },
    displays: { Ic: SPOT },
  },
};

/** The model of one's own that was read last: there is one project per window. */
let own: Car = NOT_READ;
let ownRead = 0;
export const setOwnCar = (car: Car | null): void => {
  own = car ?? NOT_READ;
  ownRead++;
};
/** Tells the models apart that were read one after the other. */
export const ownNumber = (): number => ownRead;

export const carOf = (vehicle: VehicleId): Car => (vehicle === 'own' ? own : CARS[vehicle]);
export const isOwn = (vehicle: VehicleId): boolean => vehicle === 'own';

/** Whether it has two or three wheels: a handlebar, one display, no side for the driver, no light lines. */
export const isCycle = (vehicle: VehicleId): boolean => carOf(vehicle).info.kind === 'cycle';

/** Whether it has two wheels: no roof, and nobody else sits on it. */
export const isOpen = (vehicle: VehicleId): boolean =>
  isCycle(vehicle) && carOf(vehicle).info.roof !== true;

/** Whether it has a place for a center screen. */
export const hasCenter = (vehicle: VehicleId): boolean =>
  isOwn(vehicle) ? carOf(vehicle).info.displays['Ivi'] !== undefined : !isCycle(vehicle);

/** Whether the driver can sit on either side: a cabin of HmiCraft is turned round for it. */
export const hasSides = (vehicle: VehicleId): boolean => !isCycle(vehicle) && !isOwn(vehicle);

/** Whether somebody else looks at the displays, too. */
export const hasPassenger = (vehicle: VehicleId): boolean =>
  carOf(vehicle).info.seats['passenger'] !== undefined;

/** Who looks from the two places. */
export const peopleOf = (vehicle: VehicleId): { driver: string; passenger: string } =>
  isOpen(vehicle)
    ? { driver: 'rider', passenger: 'someone beside it' }
    : { driver: 'driver', passenger: 'passenger' };

/** The car of this name; an unknown one (from a newer version) is shown as the sedan. */
export const vehicleOf = (name: unknown): VehicleId =>
  name === 'own' ? 'own' : (VEHICLES.find((v) => v === name) ?? 'sedan');

/** A car's name inside a sentence. */
export const carName = (vehicle: VehicleId): string => {
  if (isOwn(vehicle)) return 'cabin model';
  const { label } = CARS[vehicle as keyof typeof CARS];
  return label === label.toUpperCase() ? label : label.toLowerCase();
};
