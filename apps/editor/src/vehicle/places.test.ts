/** 07 § 7.15 the numbers of one's own vehicle: where wheel and displays are for its driver. */
import { describe, expect, it } from 'vitest';

import { planeOf, seatLook } from './cabin';
import { CARS, VEHICLES, type VehicleId } from './cars';
import { placeSeen, type Vec3 } from './geometry';
import {
  eyesFromSeat,
  measuredPlaces,
  placeLimits,
  placeParts,
  readPlaces,
  shownPlaces,
  withSeatBack,
  type Places,
} from './places';

const SIZES = {
  cluster: { width: 292.03, height: 109.51 },
  center: { width: 331.3, height: 207.1 },
};
const eyeOf = (
  vehicle: VehicleId,
  places: Places | null,
  seat: 'driver' | 'passenger' = 'driver',
) => seatLook({ vehicle, steering: 'left', places }, seat, 'average').eye;
/** The glass lies 0.6 mm in front of the display. */
const GLASS = 0.001;
const near = (a: readonly number[], b: readonly number[], most = 1e-5): void =>
  a.forEach((v, i) =>
    expect(Math.abs(v - (b[i] ?? NaN)), `${a.join()} ${b.join()}`).toBeLessThan(most),
  );
const changed = (vehicle: VehicleId, name: 'cluster' | 'wheel' | 'center', to: object): Places => {
  const own = measuredPlaces(vehicle);
  return { ...own, [name]: { ...own[name], ...to } };
};

describe('07.15 the measured numbers', () => {
  it.each(VEHICLES)('of the %s are those of its model', (vehicle) => {
    const { info } = CARS[vehicle];
    const places = measuredPlaces(vehicle);
    const [x, y, z] = eyeOf(vehicle, null);
    const [cx = 0, cy = 0, cz = 0] = info.displays['Ic']!.center;
    near(
      [cx, cy, cz],
      [x, y - places.cluster.below / 1000, z - places.cluster.ahead / 1000],
      GLASS,
    );
    const { center } = places;
    if (center === undefined) return;
    const [mx = 0, my = 0, mz = 0] = info.displays['Ivi']!.center;
    near(
      [mx, my, mz],
      [x + center.side / 1000, y - center.below / 1000, z - center.ahead / 1000],
      GLASS,
    );
  });

  it.each(VEHICLES)('typed in, they change nothing in the %s', (vehicle) => {
    const places = measuredPlaces(vehicle);
    expect(shownPlaces(vehicle, places)).toEqual(places);
    expect(placeParts(vehicle, places, SIZES)).toEqual({});
    near(eyeOf(vehicle, places), eyeOf(vehicle, null));
    for (const role of ['cluster', 'center'] as const) {
      const at = { vehicle, steering: 'left' } as const;
      if (role === 'center' && places.center === undefined) continue;
      near(planeOf({ ...at, places }, role).up, planeOf(at, role).up, 0.001);
    }
  });
});

describe('07.15 numbers of an own vehicle', () => {
  it('the display is as far away and as low as typed in, for every kind of vehicle', () => {
    for (const vehicle of VEHICLES) {
      const own = measuredPlaces(vehicle).cluster;
      const to = { ahead: own.ahead + 40, below: own.below - 30, tilt: own.tilt + 4 };
      // The scooter's display lies in the cover of the handlebar.
      const flush = placeLimits(vehicle, { cluster: own }).cluster!.tilt === undefined;
      expect(flush).toBe(vehicle === 'scooter');
      const places = changed(vehicle, 'cluster', to);
      const plane = planeOf({ vehicle, steering: 'left', places }, 'cluster');
      const seen = placeSeen(eyeOf(vehicle, places), plane);
      near([seen.distance], [Math.hypot(to.ahead, to.below) / 1000], GLASS);
      expect(Math.tan((seen.down * Math.PI) / 180)).toBeCloseTo(to.below / to.ahead, 2);
      // Its upper edge leans forward.
      expect((Math.atan2(-plane.up[2], plane.up[1]) * 180) / Math.PI).toBeCloseTo(
        flush ? own.tilt : to.tilt,
        1,
      );
    }
  });

  it('short and tall drivers and the passenger move with the eyes', () => {
    const places = changed('suv', 'cluster', { ahead: 717, below: 255 });
    const by = (from: Vec3, to: Vec3): Vec3 => [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const look = (p: Places | null, seat: 'driver' | 'passenger', eyes: 'short' | 'tall') =>
      seatLook({ vehicle: 'suv', steering: 'left', places: p }, seat, eyes).eye;
    for (const [seat, eyes] of [
      ['driver', 'short'],
      ['driver', 'tall'],
      ['passenger', 'short'],
    ] as const)
      near(by(look(null, seat, eyes), look(places, seat, eyes)), [0, -0.02, 0.05]);
  });

  it('the center screen stands where it was typed in, and faces there', () => {
    const to = { ahead: 540, below: 130, side: 400, tilt: 15, turn: 12 };
    const places = changed('sedan', 'center', to);
    const plane = planeOf({ vehicle: 'sedan', steering: 'left', places }, 'center');
    const [x, y, z] = eyeOf('sedan', places);
    near(plane.center, [x + 0.4, y - 0.13, z - 0.54], GLASS);
    // Turned toward the driver: its right edge is nearer to them.
    expect((Math.atan2(plane.right[2], plane.right[0]) * 180) / Math.PI).toBeCloseTo(12, 3);
    // With the driver on the right it is the same in a mirror.
    const right = planeOf({ vehicle: 'sedan', steering: 'right', places }, 'center');
    near(right.center, [-plane.center[0], plane.center[1], plane.center[2]]);
  });

  it('the corners of a housing turn around the middle of its display', () => {
    const places = changed('sedan', 'cluster', { tilt: 27 });
    const parts = placeParts('sedan', places, SIZES);
    const [, up = 0, out = 0] = parts['part.IcTR.position'] as number[];
    // Leaning back by 10° more, the upper corners go down and away from the driver.
    expect(up).toBeCloseTo((Math.cos(Math.PI / 18) - 1) * 0.054755, 5);
    expect(out).toBeCloseTo(-Math.sin(Math.PI / 18) * 0.054755, 5);
    near(parts['part.IcTR.rotation'] as number[], [-10, 0, 0]);
    near(parts['part.IcGlass.position'] as number[], [0, 0, 0]);
    expect(Object.keys(parts).some((k) => k.startsWith('part.Ivi'))).toBe(false);
  });

  it('the wheel goes to its place, gets larger, and its column still ends in the dashboard', () => {
    const own = measuredPlaces('sedan').wheel!;
    const places = changed('sedan', 'wheel', { ahead: own.ahead - 60, tilt: 32.4, diameter: 407 });
    const parts = placeParts('sedan', places, SIZES);
    near(parts['part.Wheel.position'] as number[], [0, 0, 0.06]);
    near(parts['part.Wheel.rotation'] as number[], [-10, 0, 0]);
    for (const part of CARS.sedan.info.wheelParts!)
      expect((parts[`part.${part}.scale`] as number[])[0]).toBeCloseTo(1.1, 5);
    // The end of the column, from the middle of the wheel as it was measured.
    const turn = ((-32.4 + (parts['part.Column.rotation'] as number[])[0]!) * Math.PI) / 180;
    const long = 0.3 * (parts['part.Column.scale'] as number[])[2]!;
    const was = (-22.4 * Math.PI) / 180;
    near(
      [long * Math.sin(turn), 0.06 - long * Math.cos(turn)],
      [0.3 * Math.sin(was), -0.3 * Math.cos(was)],
      1e-4,
    );
  });

  it('keeps to what a cabin can show', () => {
    const places = changed('sedan', 'cluster', { ahead: 2000, below: 0 });
    expect(shownPlaces('sedan', places).cluster).toMatchObject({ ahead: 838, below: 152 });
    // Nearer to the dashboard than the wheel can go.
    const wheel = changed('sedan', 'wheel', { ahead: 900 });
    expect(shownPlaces('sedan', wheel).wheel!.ahead).toBe(426);
    // The eyes went back: what is in front of them can be further away.
    const limits = placeLimits('sedan', changed('sedan', 'cluster', { ahead: 738 }));
    expect(limits.wheel!.ahead).toEqual([276, 476]);
  });

  it('a center screen that is built in stays in its console', () => {
    const places = changed('coupe', 'center', { ahead: 400, side: 200 });
    expect(placeLimits('coupe', places).center).toBeUndefined();
    const at = { vehicle: 'coupe', steering: 'left' } as const;
    near(planeOf({ ...at, places }, 'center').center, planeOf(at, 'center').center);
    const moved = changed('coupe', 'cluster', { ahead: 700 });
    near(planeOf({ ...at, places: moved }, 'center').center, planeOf(at, 'center').center);
  });

  it('reads them from a project, and nothing that makes no sense', () => {
    const car = measuredPlaces('sedan');
    expect(readPlaces(JSON.parse(JSON.stringify({ ...car, seatBack: 22 })))).toEqual({
      ...car,
      seatBack: 22,
    });
    expect(readPlaces({ cluster: { ahead: 700, below: 200 } })).toBeNull();
    expect(readPlaces(null)).toBeNull();
    expect(readPlaces({ ...car, wheel: { ahead: 'near' }, center: 4 })).toEqual({
      cluster: car.cluster,
    });
  });
});

describe('07.15 the seat reference point', () => {
  it('the eyes are above and behind it, as UN Regulation No. 125 has it', () => {
    expect(eyesFromSeat()).toEqual({ behind: 68, above: 627 });
    expect(eyesFromSeat(5)).toEqual({ behind: -118, above: 655 });
    expect(eyesFromSeat(40)).toEqual({ behind: 191, above: 575 });
    expect(eyesFromSeat(24.5)).toEqual({ behind: 63.5, above: 628.5 });
    expect(eyesFromSeat(90)).toEqual(eyesFromSeat(40));
  });

  it('a seat back that leans more moves the eyes, not what is in front of the seat', () => {
    const before = measuredPlaces('sedan');
    const after = withSeatBack(before, 30);
    expect(after.cluster.ahead - before.cluster.ahead).toBeCloseTo(43, 5);
    expect(after.wheel!.below - before.wheel!.below).toBeCloseTo(-14, 5);
    expect(after.center!.side).toBe(before.center!.side);
    const fromSeat = (p: Places): number => p.cluster.ahead - eyesFromSeat(p.seatBack).behind;
    expect(fromSeat(after)).toBeCloseTo(fromSeat(before), 5);
    expect(withSeatBack(after, 25)).toEqual({ ...before, seatBack: 25 });
  });
});
