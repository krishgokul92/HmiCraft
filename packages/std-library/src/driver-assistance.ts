/**
 * The driver assistance scene of the library (07 § 7.13): the own car from behind on a road that
 * bends, lane lines that show what the assistant sees, a path, distance bars and up to four other
 * road users. Everything follows params, so a data source can drive it.
 */
import type { JsonObject } from './json';
import { bind, param } from './scene-parts';

/** Models the scene uses: library id → asset id in the project. */
export type SceneAssets = Readonly<Record<SceneModel, string>>;

export const ROAD_USERS = [
  'sedan',
  'suv',
  'compact',
  'van',
  'truck',
  'motorcycle',
  'cyclist',
  'pedestrian',
] as const;

export const SCENE_MODELS = ['road', 'marks', 'studio-night', ...ROAD_USERS] as const;
export type SceneModel = (typeof SCENE_MODELS)[number];

/** Length of one piece of road, lane width, pieces ahead of the car (`tools/models/road.ts`). */
const PIECE = 8;
const LANE = 3.6;
const AHEAD = 15;
const BEHIND = 2;

/** How much of a piece `i` ahead still shows: the road runs out into the dark. */
function fade(i: number): number {
  const t = Math.min(1, Math.max(0, (i - 2) / (AHEAD - 2)));
  return Math.round((1 - t) ** 1.35 * 1000) / 1000;
}

const ALARM = 'floor(time.ms / 200) % 2 == 0';

/** The four lines, and where each lies: lanes to the left of the middle of the road. */
const LINES = { FarLeft: 1.5, Left: 0.5, Right: -0.5, FarRight: -1.5 } as const;

/** The road user ahead; `''` is nobody, and so is no value. */
const LEAD = "(param.lead ?? '')";

/** Neither line beside the own lane is seen: then nothing is known of the road. */
const NO_LINES = "(param.leftLine ?? 'none') == 'none' && (param.rightLine ?? 'none') == 'none'";

/**
 * What the assistant makes of a line: it looks at the two beside the own lane only. The others are
 * there while it sees one of these.
 */
function seen(at: number): string {
  return `((param.lane == ${at - 0.5} ? param.leftLine : param.lane == ${at + 0.5} ? param.rightLine : ${NO_LINES} ? 'none' : 'seen') ?? 'none')`;
}

/** Color and strength of a line. */
function lineProps(line: keyof typeof LINES, opacity: number): JsonObject {
  const what = seen(LINES[line]);
  const key = `material.Line${line}`;
  return {
    [`${key}.emissive`]: bind(
      `${what} == 'warn' ? '#FF3B30' : ${what} == 'active' ? param.accent : param.lines`,
    ),
    [`${key}.emissiveIntensity`]: bind(
      `${what} == 'warn' ? (${ALARM} ? 3 : 0.7) : ${what} == 'active' ? 2.4 : ${line.startsWith('Far') ? 0.45 : 0.75}`,
    ),
    [`${key}.opacity`]: opacity,
  };
}

function piece(i: number, asset: string): JsonObject {
  const f = i < 0 ? 1 : fade(i);
  const moved = bind(`[0, 0, -(param.travel % ${PIECE})]`);
  return {
    id: `n_road${i < 0 ? `B${-i}` : i}`,
    type: 'model',
    name: `road${i < 0 ? `Behind${-i}` : i}`,
    props: {
      asset,
      ...(i < 0 ? { position: [0, 0, i * PIECE] } : {}),
      'part.LeftDash.position': moved,
      'part.RightDash.position': moved,
      'part.LeftDash.visible': bind(`${seen(LINES.Left)} != 'none' && !param.leftSolid`),
      'part.RightDash.visible': bind(`${seen(LINES.Right)} != 'none' && !param.rightSolid`),
      'part.LeftSolid.visible': bind(`${seen(LINES.Left)} != 'none' && param.leftSolid`),
      'part.RightSolid.visible': bind(`${seen(LINES.Right)} != 'none' && param.rightSolid`),
      'part.FarLeft.visible': bind(`${seen(LINES.FarLeft)} != 'none'`),
      'part.FarRight.visible': bind(`${seen(LINES.FarRight)} != 'none'`),
      'part.Path.position': bind(`[param.lane * ${LANE}, 0, 0]`),
      // The path starts under the car and ends at the one in front, if that is in its lane.
      'part.Path.visible':
        i < 0
          ? false
          : bind(
              `param.path && (${LEAD} == '' || abs(param.leadLane - param.lane) >= 0.5 || param.leadZ > ${i * PIECE + 6})`,
            ),
      'material.Road.baseColor': bind('param.road'),
      'material.Road.opacity': f,
      'material.Path.baseColor': bind('param.accent'),
      'material.Path.opacity': Math.round(f * 850) / 1000,
      ...lineProps('FarLeft', f),
      ...lineProps('Left', f),
      ...lineProps('Right', f),
      ...lineProps('FarRight', f),
    },
  };
}

/** The chain of pieces ahead: each hangs on the one before, turned a little. */
function chain(i: number, asset: string): JsonObject {
  return {
    id: `n_link${i}`,
    type: 'group3d',
    name: `link${i}`,
    props: i === 0 ? {} : { position: [0, 0, PIECE], rotation: bind('[0, param.curve, 0]') },
    children: [piece(i, asset), ...(i + 1 < AHEAD ? [chain(i + 1, asset)] : [])],
  };
}

/**
 * Place and heading `z` metres along the road, `lane` lanes to the left: the same bend as the
 * chain's, as one arc.
 */
function along(z: string, lane: string): { position: JsonObject; rotation: JsonObject } {
  const a = `(param.curve * max(0, (${z}) / ${PIECE} - 0.5))`;
  const x = `(${lane}) * ${LANE}`;
  return {
    position: bind(
      `[(${z}) * sin(${a} / 2) + ${x} * cos(${a}), 0, (${z}) * cos(${a} / 2) - ${x} * sin(${a})]`,
    ),
    rotation: bind(`[0, ${a}, 0]`),
  };
}

/** One other road user. Its model follows the kind; `''` is nobody. */
function other(
  name: string,
  lane: string,
  ids: SceneAssets,
  more: JsonObject = {},
  marks: JsonObject[] = [],
): JsonObject {
  const kind = `(param.${name} ?? '')`;
  const z = `param.${name}Z`;
  const model = ROAD_USERS.slice(1).reduceRight<string>(
    (rest, k) => `${kind} == '${k}' ? '${ids[k]}' : ${rest}`,
    `'${ids.sedan}'`,
  );
  return {
    id: `n_${name}`,
    type: 'group3d',
    name,
    props: { ...along(z, lane), visible: bind(`${kind} != ''`) },
    children: [
      {
        id: `n_${name}Model`,
        type: 'model',
        name: `${name}Model`,
        props: { asset: bind(model), ...more },
      },
      ...marks,
    ],
  };
}

export const DRIVER_ASSISTANCE_PARAMS: JsonObject = {
  own: param('assetRef', null, 'Model of the own car'),
  paint: param('color', '#8E99A8FF', 'Color of the own car'),
  traffic: param('color', '#5E6876FF', 'Color of the others'),
  accent: param('color', '#39C8FFFF', 'Path, active lines, distance bars'),
  lines: param('color', '#C9D6E4FF', 'Lane lines as seen'),
  road: param('color', '#141C28FF', 'Asphalt'),
  travel: param('number', 0, 'Metres driven; moves the lines and turns the wheels'),
  curve: param('number', 0, 'Bend of the road, degrees per 8 m; left is positive. Up to 2.5.'),
  lane: param(
    'integer',
    0,
    'Lane of the path and of leftLine and rightLine: 1 left, 0 middle, -1 right',
  ),
  shift: param(
    'number',
    0,
    'Where the own car is, lanes to the left of the middle one; goes from 0 to 1 while it changes to the left lane',
  ),
  leftLine: param('string', 'seen', 'Line left of the own lane: none, seen, active or warn'),
  rightLine: param('string', 'seen', 'Line right of the own lane, the same'),
  leftSolid: param('boolean', false, 'The line left of the middle lane is unbroken'),
  rightSolid: param('boolean', false, 'The line right of the middle lane is unbroken'),
  path: param('boolean', true, 'Show the planned path'),
  bars: param('integer', 0, 'Distance bars behind the car in front, 0 to 4'),
  lead: param(
    'string',
    'sedan',
    `Car in front: ${ROAD_USERS.join(', ')} or empty, also while its distance is not known`,
  ),
  leadZ: param('number', 34, 'Metres ahead'),
  leadLane: param('number', 0, 'Its lane: 1 left, 0 middle, -1 right; 0.5 while it changes'),
  leadBrake: param('boolean', false, 'Its brake lights'),
  leadMark: param('boolean', false, 'Frame around it: the assistant follows it'),
  danger: param('integer', 0, '1 = close, 2 = brake now: red waves between the cars'),
  leftCar: param('string', '', 'In the left lane, same kinds'),
  leftCarZ: param('number', 12, 'Metres ahead; negative is behind'),
  rightCar: param('string', '', 'In the right lane'),
  rightCarZ: param('number', 26, 'Metres ahead'),
  farCar: param('string', '', 'Further ahead'),
  farCarZ: param('number', 64, 'Metres ahead'),
  farCarLane: param('number', 0, 'Its lane'),
  brake: param('boolean', false, 'Own brake lights'),
  turn: param('string', '', 'Own indicators: left, right, both or empty'),
  high: param('number', 0, 'Camera: 0 behind the car, 1 high above'),
};

/**
 * The scene document (without `format`, `id` and `name`, which the host gives it). `car` is the
 * model of the own car.
 */
export function driverAssistanceScene(ids: SceneAssets, car: string): JsonObject {
  const blink = 'floor(time.ms / 380) % 2 == 0';
  const indicator = (side: 'Left' | 'Right'): JsonObject => {
    const on = `(param.turn == '${side.toLowerCase()}' || param.turn == 'both')`;
    return {
      [`material.Turn${side}.emissive`]: bind(`${on} ? '#FF9A1F' : '#FF0A0C'`),
      [`material.Turn${side}.emissiveIntensity`]: bind(
        `${on} ? (${blink} ? 4 : 0.1) : param.brake ? 5 : 1.5`,
      ),
    };
  };
  const roll = bind('[param.travel / 0.36 * 57.3 % 360, 0, 0]');
  const own: JsonObject = {
    id: 'n_own',
    type: 'model',
    name: 'own',
    props: {
      asset: bind(`param.own ?? '${car}'`),
      rotation: bind('[0, param.curve * 0.6, 0]'),
      'material.Paint.baseColor': bind('param.paint'),
      'material.Taillight.emissiveIntensity': bind('param.brake ? 5 : 1.5'),
      ...indicator('Left'),
      ...indicator('Right'),
      'part.WheelFrontLeft.rotation': roll,
      'part.WheelFrontRight.rotation': roll,
      'part.WheelRearLeft.rotation': roll,
      'part.WheelRearRight.rotation': roll,
    },
  };
  const paint = { 'material.Paint.baseColor': bind('param.traffic') };
  const mark = (id: string, part: string, props: JsonObject): JsonObject => ({
    id: `n_${id}`,
    type: 'model',
    name: id,
    props: {
      asset: ids.marks,
      ...Object.fromEntries(
        ['GapBar', 'Wave', 'Bracket']
          .filter((p) => p !== part)
          .map((p) => [`part.${p}.visible`, false]),
      ),
      ...props,
    },
  });
  // Bars share the space between the cars evenly; waves run back from the car in front.
  const bars = [1, 2, 3, 4].map((i) => {
    const at = along(`4 + (param.leadZ - 8.5) * ${i} / (param.bars + 1)`, 'param.lane');
    return mark(`bar${i}`, 'GapBar', {
      ...at,
      'material.Bar.baseColor': bind('param.accent'),
      'material.Bar.opacity': 0.9,
      visible: bind(`param.bars >= ${i} && ${LEAD} != '' && param.leadZ > 12 && param.danger == 0`),
    });
  });
  const waves = [0, 1, 2].map((i) => {
    const at = along(`max(4.6, param.leadZ - 4.2 - ${i * 1.5})`, 'param.leadLane');
    return mark(`wave${i + 1}`, 'Wave', {
      ...at,
      'material.Wave.baseColor': '#FF3B30FF',
      'material.Wave.opacity': bind(`clamp(1.15 - abs((time.ms / 420) % 3 - ${2 - i}), 0.15, 1)`),
      scale: bind(`param.danger == 2 ? [1.25, 1, 1.25] : [1, 1, 1]`),
      visible: bind(`param.danger > 0 && ${LEAD} != '' && param.leadZ > ${5 + i * 1.5}`),
    });
  });
  const bracket = mark('bracket', 'Bracket', {
    'material.Bracket.baseColor': bind("param.danger > 0 ? '#FF3B30' : param.accent"),
    visible: bind('param.leadMark || param.danger > 0'),
  });
  return {
    params: {
      ...DRIVER_ASSISTANCE_PARAMS,
      own: { ...(DRIVER_ASSISTANCE_PARAMS['own'] as JsonObject), default: car },
    },
    root: {
      id: 'n_scene',
      type: 'scene',
      name: 'scene',
      props: { envMap: ids['studio-night'], envIntensity: 1.3, background: 'transparent' },
      children: [
        {
          id: 'n_world',
          type: 'group3d',
          name: 'world',
          // The camera and the own car stay; a change of lane moves the world.
          props: { position: bind(`[-(param.shift * ${LANE}), 0, 0]`) },
          children: [
            ...Array.from({ length: BEHIND }, (_, i) => piece(-(BEHIND - i), ids.road)),
            chain(0, ids.road),
            ...bars,
            ...waves,
            other(
              'lead',
              'param.leadLane',
              ids,
              {
                ...paint,
                'material.Taillight.emissiveIntensity': bind('param.leadBrake ? 6 : 1.4'),
              },
              [bracket],
            ),
            other('leftCar', '1', ids, paint),
            other('rightCar', '-1', ids, paint),
            other('farCar', 'param.farCarLane', ids, paint),
          ],
        },
        own,
        {
          id: 'n_key',
          type: 'light',
          name: 'key',
          // Format 1: rotation [-58, 24, 0].
          props: {
            kind: 'directional',
            position: [0, 0.53, -0.85],
            rotation: [-105.5869, 16.7147, 17.4753],
            intensity: 0.7,
          },
        },
        {
          id: 'n_cam',
          type: 'camera',
          name: 'chase',
          props: {
            position: bind('[0, lerp(4.9, 26, param.high), lerp(-12.5, -14, param.high)]'),
            target: bind('[0, lerp(0.4, 0, param.high), lerp(11, 8, param.high)]'),
            fov: bind('lerp(30, 40, param.high)'),
            near: 0.5,
            far: 220,
          },
        },
      ],
    },
  };
}
