/**
 * The car scene of the library (07 § 7.13): one car on a dark floor that mirrors it, for vehicle
 * pages, tyre pressures, charging and color choice. Everything follows params.
 */
import type { JsonObject } from './json';
import { bind, param } from './scene-parts';

export const CAR_SCENE_PARAMS: JsonObject = {
  car: param('assetRef', null, 'Model of the car'),
  paint: param('color', '#8E99A8FF', 'Color of the car'),
  accent: param('color', '#39C8FFFF', 'Ring and glow on the floor'),
  floor: param('color', '#06090EFF', 'Floor; take the color of the background'),
  heading: param(
    'number',
    145,
    'Turntable in degrees: 0 shows the front, 90 its right side, 180 the rear',
  ),
  height: param(
    'number',
    14,
    'Camera: degrees above the ground, 2 to 88. 88 looks down on the roof.',
  ),
  distance: param('number', 9.5, 'Camera: metres from the car'),
  aim: param('number', 0.55, 'Camera: metres above the ground it looks at'),
  lights: param('boolean', true, 'Headlights'),
  brake: param('boolean', false, 'Brake lights'),
  turn: param('string', '', 'Indicators: left, right, both or empty'),
  steer: param('number', 0, 'Front wheels, degrees to the left'),
  ring: param('number', 1, 'Strength of the ring and the glow, 0 to 1'),
  mirror: param('boolean', true, 'Show the mirror image in the floor; off for a model of your own'),
};

/** Every material of the library's cars (`tools/models/car.ts`), but the shadow. */
const CAR_MATERIALS = [
  'Paint',
  'Glass',
  'Trim',
  'Gap',
  'Grille',
  'Cladding',
  'Underbody',
  'Tyre',
  'Rim',
  'Disc',
  'Headlight',
  'Taillight',
  'TurnLeft',
  'TurnRight',
];

export type CarSceneModel = 'stage' | 'studio-night';

/** The scene document (without `format`, `id` and `name`). `car` is shown until a param says else. */
export function carScene(ids: Readonly<Record<CarSceneModel, string>>, car: string): JsonObject {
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
  const steer = bind('[0, param.steer, 0]');
  const look: JsonObject = {
    asset: bind(`param.car ?? '${car}'`),
    'material.Paint.baseColor': bind('param.paint'),
    'material.Headlight.emissiveIntensity': bind('param.lights ? 3 : 0.15'),
    'material.Taillight.emissiveIntensity': bind('param.brake ? 5 : 1.5'),
    ...indicator('Left'),
    ...indicator('Right'),
    'part.WheelFrontLeft.rotation': steer,
    'part.WheelFrontRight.rotation': steer,
  };
  // The mirror image is the car once more, upside down and almost see-through.
  const faint = Object.fromEntries(
    CAR_MATERIALS.flatMap((m) => [
      [`material.${m}.alphaMode`, 'blend'],
      [`material.${m}.opacity`, 0.16],
    ]),
  );
  return {
    params: {
      ...CAR_SCENE_PARAMS,
      car: { ...(CAR_SCENE_PARAMS['car'] as JsonObject), default: car },
    },
    root: {
      id: 'n_scene',
      type: 'scene',
      name: 'scene',
      props: {
        envMap: ids['studio-night'],
        // Seen from above, hood and roof mirror the lamps at the ceiling.
        envIntensity: bind('1.2 - 0.75 * smoothstep(30, 80, param.height)'),
        // The lights of the studio stay with the camera.
        background: 'transparent',
      },
      children: [
        {
          id: 'n_table',
          type: 'group3d',
          name: 'turntable',
          props: { rotation: bind('[0, param.heading, 0]') },
          children: [
            { id: 'n_car', type: 'model', name: 'car', props: look },
            {
              id: 'n_mirror',
              type: 'model',
              name: 'mirror',
              props: {
                ...look,
                ...faint,
                scale: [1, -1, 1],
                'part.Shadow.visible': false,
                visible: bind('param.mirror'),
              },
            },
          ],
        },
        {
          id: 'n_stage',
          type: 'model',
          name: 'stage',
          props: {
            asset: ids.stage,
            'material.Floor.baseColor': bind('param.floor'),
            'material.Glow.baseColor': bind('param.accent'),
            'material.Glow.opacity': bind('0.22 * param.ring'),
            'material.Ring.baseColor': bind('param.accent'),
            'material.Ring.opacity': bind('param.ring'),
          },
        },
        {
          id: 'n_key',
          type: 'light',
          name: 'key',
          props: {
            kind: 'directional',
            // Format 1: rotation [-52, 32, 0].
            position: [0, 0.62, -0.79],
            rotation: [-101.7005, 22.0064, 23.8382],
            intensity: bind('0.8 * (1 - smoothstep(30, 80, param.height))'),
          },
        },
        {
          id: 'n_cam',
          type: 'camera',
          name: 'camera',
          props: {
            position: bind(
              '[0, param.aim + param.distance * sin(clamp(param.height, 2, 88)), param.distance * cos(clamp(param.height, 2, 88))]',
            ),
            target: bind('[0, param.aim, 0]'),
            fov: 30,
            near: 0.5,
            far: 60,
          },
        },
      ],
    },
  };
}
