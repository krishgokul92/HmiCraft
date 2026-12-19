/**
 * One minute of driving for the driver assistance scene, as a CSV that HmiCraft plays in a loop:
 * the car follows another, overtakes it and a truck in the left lane, goes back, brakes hard for a
 * car that cuts in, and speeds up again. Numbers only (02 § 2.13 `sequence`); the codes
 * are in `packages/std-library/src/demo-drive.ts`.
 */
import { curve, smoothstep } from './mesh.ts';

const SECONDS = 64;
const STEP = 0.2;

/** Other road users by code: the order of `ROAD_USERS` in the scene, 0 is nobody. */
const SEDAN = 1;
const SUV = 2;
const VAN = 4;
const TRUCK = 5;
const MOTORCYCLE = 6;

type Keys = readonly (readonly [number, number])[];

/** Smooth between key points, level before the first and after the last. */
const line = (keys: Keys) => {
  const f = curve(keys.map(([t, v]) => [t, v] as [number, number]));
  return (t: number): number => f(Math.min(keys.at(-1)![0], Math.max(keys[0]![0], t)));
};
/** The value of the last key point passed. */
const step =
  (keys: Keys) =>
  (t: number): number =>
    keys.findLast(([at]) => at <= t)?.[1] ?? keys[0]![1];

const speed = line([
  [0, 104],
  [4, 112],
  [9, 100],
  [14, 92],
  [20, 94],
  [26, 118],
  [32, 124],
  [38, 121],
  [43, 118],
  [45.5, 112],
  [48.5, 66],
  [51, 62],
  [56, 80],
  [SECONDS, 104],
]);
const limit = step([
  [0, 120],
  [40, 100],
  [58, 120],
]);
const bend = (t: number): number => {
  const a = (t / SECONDS) * 2 * Math.PI;
  return 0.42 * Math.sin(a) + 0.5 * Math.sin(2 * a + 0.9) + 0.1 * Math.sin(3 * a);
};
const toLeft = (t: number): number => smoothstep(21.5, 25.5, t) - smoothstep(37.5, 41.5, t);

/** Car in front: one it follows and overtakes, then one that cuts in from the right lane. */
const lead = step([
  [0, SEDAN],
  [35, 0],
  [36, SEDAN],
]);
const leadZ = (t: number): number =>
  t < 35.9
    ? line([
        [0, 74],
        [6, 56],
        [12, 41],
        [20, 38],
        [25, 31],
        [28, 16],
        [31, -2],
        [34.5, -22],
      ])(t)
    : line([
        [36, 104],
        [40, 64],
        [43.4, 31],
        [45.6, 18],
        [48.2, 12.5],
        [51, 17],
        [56, 34],
        [60, 58],
        [SECONDS, 74],
      ])(t);
const leadLane = (t: number): number => (t > 35.5 && t < 60 ? -1 + smoothstep(43.6, 45.8, t) : 0);

const right = step([
  [0, 0],
  [8, TRUCK],
  [34, 0],
  [40, 0],
]);
const rightZ = line([
  [8, 106],
  [16, 74],
  [24, 48],
  [29, 16],
  [34, -26],
]);
const left = step([
  [0, VAN],
  [17.5, 0],
  [45, MOTORCYCLE],
  [60, 0],
]);
const leftZ = (t: number): number =>
  t < 30
    ? line([
        [0, -15],
        [6, 2],
        [12, 34],
        [17.5, 100],
      ])(t)
    : line([
        [45, -15],
        [49, 8],
        [54, 44],
        [60, 104],
      ])(t);
const far = step([
  [0, 0],
  [3, SUV],
  [13, 0],
  [26, SUV],
  [43, 0],
  [50, VAN],
  [61, 0],
]);
const farLane = step([
  [0, 1],
  [26, 1],
  [50, 0],
]);
const farZ = (t: number): number =>
  t < 20
    ? line([
        [3, 110],
        [7, 92],
        [13, 112],
      ])(t)
    : t < 46
      ? line([
          [26, 92],
          [34, 62],
          [43, 104],
        ])(t)
      : line([
          [50, 96],
          [61, 112],
        ])(t);

export function drive(): string {
  // The distance must end on a whole dash of 8 m, so that the lines run on when it starts again.
  const metres = (t: number): number => {
    let sum = 0;
    for (let a = 0; a < t - 1e-6; a += STEP) sum += ((speed(a) + speed(a + STEP)) / 2 / 3.6) * STEP;
    return sum;
  };
  const whole = metres(SECONDS);
  const exact = (Math.round(whole / 8) * 8) / whole;
  const rows: Record<string, number>[] = [];
  for (let i = 0; i * STEP <= SECONDS + 1e-6; i++) {
    const t = i * STEP;
    const z = leadZ(t);
    const shift = toLeft(t);
    const lane = shift > 0.5 ? 1 : 0;
    const danger = t >= 44.6 && t < 46 ? 1 : t >= 46 && t < 49.4 ? 2 : 0;
    const ahead = lead(t) > 0 && lane === 0 && z < 60 && Math.abs(leadLane(t)) < 0.5;
    const pull = (speed(t + 0.3) - speed(t - 0.3)) / 0.6;
    rows.push({
      t: Math.round(t * 1000),
      speed: speed(t),
      power: speed(t) * 0.16 + pull * speed(t) * 0.085,
      limit: limit(t),
      travel: metres(t) * exact,
      curve: bend(t),
      lane,
      shift,
      // none 0, seen 1, active 2, warn 3
      leftLine: t >= 20 && t < 26 ? 1 : 2,
      rightLine: t >= 36 && t < 42 ? 1 : 2,
      bars: ahead && danger === 0 ? 3 : 0,
      following: ahead ? 1 : 0,
      danger,
      brake: pull < -4 ? 1 : 0,
      // left 1, right 2
      turn: t >= 19.5 && t < 25.5 ? 1 : t >= 35.5 && t < 41.5 ? 2 : 0,
      lead: lead(t),
      leadZ: z,
      leadLane: leadLane(t),
      leadBrake: (t >= 45 && t < 50) || (t >= 9 && t < 11) ? 1 : 0,
      leftCar: left(t),
      leftCarZ: leftZ(t),
      rightCar: right(t),
      rightCarZ: rightZ(t),
      farCar: far(t),
      farCarZ: farZ(t),
      farCarLane: farLane(t),
    });
  }
  const names = Object.keys(rows[0]!);
  const text = (n: number): string => String(Math.round(n * 100) / 100 + 0);
  return `${[names.join(','), ...rows.map((r) => names.map((n) => text(r[n]!)).join(','))].join('\n')}\n`;
}
