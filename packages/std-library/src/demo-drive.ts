/**
 * The test drive that comes with the driver assistance scene: a recorded minute
 * (`assets/models/drive.csv`, made by `tools/models/drive.ts`) as a data source, and the bindings
 * that put it into the scene's params. A real car later fills the same fields.
 */
import { ROAD_USERS } from './driver-assistance';
import type { JsonObject } from './json';
import { bind } from './scene-parts';

/** Columns, with the value the design canvas shows: following, a truck beside, a van ahead. */
const SMOOTH = {
  speed: 94,
  power: 17,
  travel: 516,
  curve: 0.55,
  shift: 0,
  leadZ: 33,
  leadLane: 0,
  leftCarZ: 17,
  rightCarZ: 36,
  farCarZ: 62,
} as const;
const STEPS = {
  limit: 120,
  lane: 0,
  leftLine: 2,
  rightLine: 2,
  bars: 3,
  following: 1,
  danger: 0,
  brake: 0,
  turn: 0,
  lead: 1,
  leadBrake: 0,
  leftCar: 4,
  rightCar: 5,
  farCar: 2,
  farCarLane: 1,
} as const;

/** Fields of the data source, over the imported CSV. */
export function demoDriveFields(csv: string): JsonObject {
  const field = (column: string, designValue: number, interpolate: string): JsonObject => ({
    kind: 'sequence',
    type: 'number',
    source: csv,
    column,
    timeColumn: 't',
    loop: true,
    interpolate,
    designValue,
  });
  return {
    ...Object.fromEntries(Object.entries(SMOOTH).map(([k, v]) => [k, field(k, v, 'linear')])),
    ...Object.fromEntries(Object.entries(STEPS).map(([k, v]) => [k, field(k, v, 'step')])),
  };
}

/** Params of the 3D view that shows the scene with the data source `name`. */
export function demoDriveParams(name: string): JsonObject {
  const d = `data.${name}`;
  const kinds = `['', ${ROAD_USERS.map((k) => `'${k}'`).join(', ')}]`;
  const same = [
    'travel',
    'curve',
    'lane',
    'shift',
    'bars',
    'leadZ',
    'leadLane',
    'danger',
    'leftCarZ',
    'rightCarZ',
    'farCarZ',
    'farCarLane',
  ];
  return {
    ...Object.fromEntries(same.map((k) => [k, bind(`${d}.${k}`)])),
    ...Object.fromEntries(
      ['lead', 'leftCar', 'rightCar', 'farCar'].map((k) => [k, bind(`at(${kinds}, ${d}.${k})`)]),
    ),
    ...Object.fromEntries(
      ['leftLine', 'rightLine'].map((k) => [
        k,
        bind(`at(['none', 'seen', 'active', 'warn'], ${d}.${k})`),
      ]),
    ),
    leadMark: bind(`${d}.following > 0`),
    leadBrake: bind(`${d}.leadBrake > 0`),
    brake: bind(`${d}.brake > 0`),
    turn: bind(`at(['', 'left', 'right', 'both'], ${d}.turn)`),
    path: bind(`${d}.danger < 2`),
  };
}
