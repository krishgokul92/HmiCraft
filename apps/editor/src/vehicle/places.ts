/**
 * Where the displays and the steering wheel of a vehicle are for its driver (in-vehicle view, 07 § 7.15):
 * as they were measured for the vehicle, or as somebody typed them in for a vehicle of their own.
 *
 * The cabin stays around its cluster. Another distance to the cluster moves the eyes, and the wheel and
 * the center screen follow to their places in front of the eyes.
 */
import type { CabinInfo } from './cabin-look';
import { carOf, isCycle, isOwn, type VehicleId } from './cars';
import type { Vec3 } from './geometry';

/** For the eyes of an average driver, mm and degrees. */
export interface Spot {
  /** From the eyes forward. */
  ahead: number;
  /** From the eyes down. */
  below: number;
  /** How far its upper edge leans forward. */
  tilt: number;
}
export interface WheelSpot extends Spot {
  diameter: number;
}
export interface CenterSpot extends Spot {
  /** From the driver toward the middle of the car. */
  side: number;
  /** Turned toward the driver. */
  turn: number;
}

export interface Places {
  cluster: Spot;
  /** Absent: a handlebar. */
  wheel?: WheelSpot;
  /** Absent: a vehicle without a center screen. */
  center?: CenterSpot;
  /** How far the seat back leans, degrees, where it was typed in; 25 otherwise. */
  seatBack?: number;
}

export type PlaceName = 'cluster' | 'wheel' | 'center';
export type PlaceField = 'ahead' | 'below' | 'side' | 'tilt' | 'turn' | 'diameter';
export type Range = readonly [number, number];
export type PlaceLimits = Partial<Record<PlaceName, Partial<Record<PlaceField, Range>>>>;

/** The kinds of vehicles whose numbers have nothing to do with each other. */
export type PlaceKind = 'car' | 'handlebar' | 'own';
export const placeKind = (vehicle: VehicleId): PlaceKind =>
  isOwn(vehicle) ? 'own' : isCycle(vehicle) ? 'handlebar' : 'car';

/** What was measured for a vehicle. */
export function measuredPlaces(vehicle: VehicleId): Places {
  const { reach: _, ...places } = carOf(vehicle).info.numbers;
  return places;
}

/** Numbers from a project file, as far as they make sense. */
export function readPlaces(raw: unknown): Places | null {
  if (!isRecord(raw)) return null;
  const spot = (name: PlaceName, fields: readonly PlaceField[]): object | undefined => {
    const from = raw[name];
    if (!isRecord(from) || !fields.every((f) => Number.isFinite(from[f]))) return undefined;
    return Object.fromEntries(fields.map((f) => [f, Number(from[f])]));
  };
  const cluster = spot('cluster', ['ahead', 'below', 'tilt']) as Spot | undefined;
  if (cluster === undefined) return null;
  const wheel = spot('wheel', ['ahead', 'below', 'tilt', 'diameter']) as WheelSpot | undefined;
  const center = spot('center', ['ahead', 'below', 'side', 'tilt', 'turn']) as
    CenterSpot | undefined;
  const { seatBack } = raw;
  return {
    cluster,
    ...(wheel ? { wheel } : {}),
    ...(center ? { center } : {}),
    ...(typeof seatBack === 'number' ? { seatBack } : {}),
  };
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const tidy = (v: number): number => Math.round(v * 10) / 10;

/** How far a wheel or a center screen can move in its cabin, mm: forward, up and to the side. */
const ROOM = {
  wheel: { forward: [-140, 60], up: [-100, 70] },
  center: { forward: [-90, 30], up: [-40, 80], side: [-70, 70] },
} as const;

/** What can be typed in for this vehicle; it depends on where the eyes are in the cabin. */
export function placeLimits(vehicle: VehicleId, places: Places): PlaceLimits {
  const { info } = carOf(vehicle);
  const { reach, cluster: c, wheel: w, center: m } = info.numbers;
  const around = (v: number, [lo, hi]: readonly number[]): Range => [
    tidy(v + (lo ?? 0)),
    tidy(v + (hi ?? 0)),
  ];
  const cluster = {
    ahead: around(c.ahead, reach.ahead),
    below: around(c.below, reach.below),
    ...(reach.tilt === undefined ? {} : { tilt: around(c.tilt, reach.tilt) }),
  };
  if (w === undefined) return { cluster };
  const eyes = clampSpot(places.cluster, cluster);
  // The eyes went back by so much, and up.
  const back = eyes.ahead - c.ahead;
  const up = eyes.below - c.below;
  const inCabin = (at: Spot, room: { forward: Range; up: Range }) => ({
    ahead: around(at.ahead + back, room.forward),
    below: around(at.below + up, [-room.up[1], -room.up[0]]),
  });
  return {
    cluster,
    wheel: {
      ...inCabin(w, ROOM.wheel),
      tilt: [Math.max(5, w.tilt - 12), w.tilt + 20],
      diameter: [320, 420],
    },
    // One that is built into the console stays there.
    ...(m === undefined || info.builtIn === true
      ? {}
      : {
          center: {
            ...inCabin(m, ROOM.center),
            side: around(m.side, ROOM.center.side),
            tilt: [Math.max(0, m.tilt - 12), m.tilt + 15],
            turn: [-5, 20],
          },
        }),
  };
}

function clampSpot<T extends Spot>(spot: T, limits: Partial<Record<PlaceField, Range>>): T {
  const out = { ...spot } as T & Record<PlaceField, number>;
  for (const [field, [lo, hi]] of Object.entries(limits) as [PlaceField, Range][])
    if (typeof out[field] === 'number')
      (out as Record<PlaceField, number>)[field] = Math.min(hi, Math.max(lo, out[field]));
  return out;
}

/** The typed-in numbers as this vehicle can show them; what it does not know itself is as measured. */
export function shownPlaces(vehicle: VehicleId, typed: Places | null): Places {
  const own = measuredPlaces(vehicle);
  if (typed === null) return own;
  const limits = placeLimits(vehicle, { ...own, ...typed });
  const cluster = clampSpot(
    // A display in a cover of its own keeps the tilt of that.
    {
      ...own.cluster,
      ...typed.cluster,
      ...(limits.cluster?.tilt === undefined ? { tilt: own.cluster.tilt } : {}),
    },
    limits.cluster ?? {},
  );
  const { back, up } = eyesMoved(vehicle, cluster);
  return {
    cluster,
    ...(own.wheel === undefined
      ? {}
      : { wheel: clampSpot({ ...own.wheel, ...typed.wheel }, limits.wheel ?? {}) }),
    ...(own.center === undefined
      ? {}
      : {
          center:
            limits.center === undefined
              ? { ...own.center, ahead: own.center.ahead + back, below: own.center.below + up }
              : clampSpot({ ...own.center, ...typed.center }, limits.center),
        }),
    ...(typed.seatBack === undefined ? {} : { seatBack: typed.seatBack }),
  };
}

/** How far the eyes are from where they were measured, mm: to the back, and up. */
function eyesMoved(vehicle: VehicleId, cluster: Spot): { back: number; up: number } {
  const { cluster: c } = carOf(vehicle).info.numbers;
  return { back: cluster.ahead - c.ahead, up: cluster.below - c.below };
}

/** The same in the cabin's model, meters. */
export function eyeShift(vehicle: VehicleId, places: Places): Vec3 {
  const { back, up } = eyesMoved(vehicle, places.cluster);
  return [0, up / 1000, back / 1000];
}

// ------------------------------------------------------------------- turning, by rows of three

type Mat = readonly number[];
const RAD = Math.PI / 180;
const times = (a: Mat, b: Mat): Mat =>
  Array.from({ length: 9 }, (_, i) =>
    [0, 1, 2].reduce(
      (s, k) => s + (a[3 * Math.floor(i / 3) + k] ?? 0) * (b[3 * k + (i % 3)] ?? 0),
      0,
    ),
  );
const turnedBack = (m: Mat): Mat => [0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => m[i] ?? 0);
const at = (m: Mat, v: Vec3): Vec3 => {
  const row = (r: number): number =>
    (m[3 * r] ?? 0) * v[0] + (m[3 * r + 1] ?? 0) * v[1] + (m[3 * r + 2] ?? 0) * v[2];
  return [row(0), row(1), row(2)];
};

/** How something in front of the driver stands: leaning forward by `tilt`, turned to the left by `turn`. */
export function standing(tilt: number, turn = 0): Mat {
  const [c, s] = [Math.cos(tilt * RAD), Math.sin(tilt * RAD)];
  const [d, t] = [Math.cos(turn * RAD), Math.sin(turn * RAD)];
  return times([d, 0, -t, 0, 1, 0, t, 0, d], [1, 0, 0, 0, c, s, 0, -s, c]);
}

/** Degrees around x, y and z, as the engine turns the parts of a model. */
function degrees(m: Mat): [number, number, number] {
  const y = Math.asin(Math.min(1, Math.max(-1, m[2] ?? 0)));
  return [
    Math.atan2(-(m[5] ?? 0), m[8] ?? 1) / RAD,
    y / RAD,
    Math.atan2(-(m[1] ?? 0), m[0] ?? 1) / RAD,
  ];
}

const plus = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const still = (v: Vec3): boolean => Math.hypot(...v) < 1e-7;

interface Move {
  /** In the model, meters. */
  by: Vec3;
  /** In its own directions. */
  turn: Mat;
  /** How it stands in the model. */
  stands: Mat;
}

/** From where the model has it to where the numbers want it. */
function moveOf(info: CabinInfo, vehicle: VehicleId, places: Places, name: PlaceName): Move | null {
  const was = info.numbers[name];
  const is = places[name];
  if (was === undefined || is === undefined) return null;
  const eyes = eyeShift(vehicle, places);
  const side = ((is as Partial<CenterSpot>).side ?? 0) - ((was as Partial<CenterSpot>).side ?? 0);
  const by = plus(eyes, [
    side / 1000,
    (was.below - is.below) / 1000,
    (was.ahead - is.ahead) / 1000,
  ]);
  const stand = (p: Spot | CenterSpot): Mat => standing(p.tilt, 'turn' in p ? p.turn : 0);
  const stands = stand(was);
  return { by, turn: times(turnedBack(stands), stand(is)), stands };
}

/** From the middle of the wheel to the end of the column in the dashboard, meters. */
const COLUMN = 0.3;

/** Where a display is, as the model has it, moved to its numbers. */
export function movedPlane<T extends { center: Vec3; right: Vec3; up: Vec3 }>(
  plane: T,
  vehicle: VehicleId,
  places: Places,
  name: 'cluster' | 'center',
): T {
  const move = moveOf(carOf(vehicle).info, vehicle, places, name);
  if (move === null) return plane;
  // The directions of the model are those of `stands`, but for rounding.
  const is = times(move.stands, move.turn);
  const same = move.turn.every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) < 1e-9);
  return {
    ...plane,
    center: plus(plane.center, move.by),
    ...(same ? {} : { right: at(is, [1, 0, 0]), up: at(is, [0, 1, 0]) }),
  };
}

const CORNERS = [
  ['TR', 1, 1],
  ['TL', -1, 1],
  ['BL', -1, -1],
  ['BR', 1, -1],
] as const;

/**
 * The parts of the model for these numbers, added to `fitParts`: the housings are held by bones in their
 * corners, so what ties them to the dashboard stretches; column and stalks go with the wheel.
 */
export function placeParts(
  vehicle: VehicleId,
  places: Places,
  sizes: {
    cluster: { width: number; height: number };
    center: { width: number; height: number } | null;
  },
): Record<string, unknown> {
  const { info } = carOf(vehicle);
  const out: Record<string, unknown> = {};
  for (const [name, prefix] of [
    ['cluster', 'Ic'],
    ['center', 'Ivi'],
  ] as const) {
    const size = sizes[name];
    const move = size === null ? null : moveOf(info, vehicle, places, name);
    if (size === null || move === null) continue;
    const angles = degrees(move.turn);
    if (still(move.by) && still(angles)) continue;
    const [w0 = 0, h0 = 0] = info.modeled[name] ?? [];
    const inHousing = at(turnedBack(move.stands), move.by);
    for (const [corner, x, y] of CORNERS) {
      const rest: Vec3 = [(x * w0) / 2000, (y * h0) / 2000, 0];
      const fitted: Vec3 = [(x * size.width) / 2000, (y * size.height) / 2000, 0];
      out[`part.${prefix}${corner}.position`] = plus(
        plus(at(move.turn, fitted), inHousing),
        rest,
        -1,
      );
      out[`part.${prefix}${corner}.rotation`] = angles;
    }
    out[`part.${prefix}Glass.position`] = move.by;
    out[`part.${prefix}Glass.rotation`] = angles;
  }
  const move = moveOf(info, vehicle, places, 'wheel');
  const { wheel: was } = info.numbers;
  if (move !== null && was !== undefined && places.wheel !== undefined) {
    const k = places.wheel.diameter / was.diameter;
    if (!still(move.by) || !still(degrees(move.turn))) {
      out['part.Wheel.position'] = move.by;
      out['part.Wheel.rotation'] = degrees(move.turn);
      // The column still ends where it did in the dashboard: from the wheel there, in its directions.
      const [, y, z] = at(
        turnedBack(times(move.stands, move.turn)),
        plus(at(move.stands, [0, 0, -COLUMN]), move.by, -1),
      );
      out['part.Column.rotation'] = [Math.atan2(y, -z) / RAD, 0, 0];
      out['part.Column.scale'] = [1, 1, Math.hypot(y, z) / COLUMN];
    }
    if (Math.abs(k - 1) > 1e-6)
      for (const part of info.wheelParts ?? []) out[`part.${part}.scale`] = [k, k, k];
  }
  return out;
}

// ------------------------------------------------------------------- the seat reference point

/**
 * UN Regulation No. 125, table IV, for seat backs that do not lean by 25°: how much further back and
 * higher the eyes are, mm, from 5 to 40°.
 */
const FURTHER_BACK = [
  -186, -177, -167, -157, -147, -137, -128, -118, -109, -99, -90, -81, -72, -62, -53, -44, -35, -26,
  -18, -9, 0, 9, 17, 26, 34, 43, 51, 59, 67, 76, 84, 92, 100, 108, 115, 123,
];
const HIGHER = [
  28, 27, 27, 27, 26, 25, 24, 23, 22, 21, 20, 18, 17, 15, 13, 11, 9, 7, 5, 3, 0, -3, -5, -8, -11,
  -14, -18, -21, -24, -28, -32, -35, -39, -43, -48, -52,
];

export const SEAT_BACKS: Range = [5, 40];
/** For 25°: between the points V1 and V2 of the regulation. */
const EYES_BEHIND = 68;
const EYES_ABOVE = 627;

/** The eyes of an average driver from the seat reference point, mm: behind it and above it. */
export function eyesFromSeat(seatBack = 25): { behind: number; above: number } {
  const a = Math.min(SEAT_BACKS[1], Math.max(SEAT_BACKS[0], seatBack)) - SEAT_BACKS[0];
  const i = Math.floor(a);
  const between = (list: readonly number[]): number => {
    const from = list[i] ?? 0;
    return from + ((list[i + 1] ?? from) - from) * (a - i);
  };
  return { behind: EYES_BEHIND + between(FURTHER_BACK), above: EYES_ABOVE + between(HIGHER) };
}

/** The same places in front of the seat when its back leans differently: the eyes are elsewhere then. */
export function withSeatBack(places: Places, seatBack: number): Places {
  const [was, is] = [eyesFromSeat(places.seatBack), eyesFromSeat(seatBack)];
  const moved = <T extends Spot>(p: T): T => ({
    ...p,
    ahead: tidy(p.ahead + is.behind - was.behind),
    below: tidy(p.below + is.above - was.above),
  });
  return {
    cluster: moved(places.cluster),
    ...(places.wheel === undefined ? {} : { wheel: moved(places.wheel) }),
    ...(places.center === undefined ? {} : { center: moved(places.center) }),
    seatBack,
  };
}
