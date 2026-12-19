/**
 * E-bike display 480 × 800, for daylight: speed in a ring, five assist levels, battery and the
 * range they leave, trip and lights. Plus and minus change the assist level; the range follows.
 */
import {
  angleOf,
  arc,
  bind,
  clock,
  dataDoc,
  group,
  icon,
  on,
  pressable,
  rect,
  screen,
  setData,
  signal,
  text,
  tok,
  value,
  type Json,
} from './kit';
import type { IconName } from './icons';
import type { StarterContent } from './types';

const W = 480;
const H = 800;
const CX = W / 2;
const strong = tok('color.onSurface');
const muted = tok('color.onSurfaceMuted');
const LEVELS = ['Off', 'Eco', 'Tour', 'Sport', 'Turbo'];
const ASSIST = 'data.bike.assist';

function pad(id: string, x: number, name: IconName, actions: Json[]): Json {
  return group(
    id,
    {
      x,
      y: 664,
      width: 120,
      height: 96,
      cornerRadius: 28,
      fill: tok('color.surfaceRaised'),
      stroke: tok('color.outline'),
      strokeWidth: 1.5,
    },
    [icon(`${id}Icon`, name, 42, 30, 36, strong)],
    { behaviors: pressable, triggers: [on('click', actions)] },
  );
}

export function ebike(): StarterContent {
  const ring: Json[] = [
    arc('n_ringTrack', {
      x: CX - 170,
      y: 96,
      width: 340,
      height: 340,
      startAngle: -140,
      endAngle: 140,
      thickness: 18,
      color: tok('color.track'),
      cap: 'round',
    }),
    arc('n_ringValue', {
      x: CX - 170,
      y: 96,
      width: 340,
      height: 340,
      startAngle: -140,
      endAngle: bind(angleOf('data.bike.speed', 0, 45, -140, 140), 9),
      thickness: 18,
      color: tok('color.accent'),
      cap: 'round',
    }),
    text('n_speed', {
      x: CX - 140,
      y: 186,
      width: 280,
      height: 130,
      text: bind('fixed(data.bike.speed, 0)', '24'),
      fontSize: 128,
      fontWeight: 700,
      letterSpacing: -3,
      tabularNumbers: true,
      alignH: 'center',
      alignV: 'middle',
      color: strong,
    }),
    text('n_unit', {
      x: CX - 80,
      y: 314,
      width: 160,
      text: 'km/h',
      fontSize: 24,
      alignH: 'center',
      color: muted,
    }),
    text('n_power', {
      x: CX - 120,
      y: 360,
      width: 240,
      text: bind("fixed(data.bike.watts, 0) + ' W from you'", '160 W from you'),
      fontSize: 20,
      alignH: 'center',
      tabularNumbers: true,
      color: muted,
    }),
  ];

  // Five bars, filled up to the assist level, and its name.
  const assist: Json[] = [
    ...LEVELS.slice(1).map((_, i) =>
      rect(`n_level${i}`, {
        x: 72 + i * 86,
        y: 468,
        width: 76,
        height: 14 + i * 8,
        cornerRadius: 6,
        fill: tok('color.accent'),
        opacity: bind(`${ASSIST} > ${i} ? 1 : 0.18`, i < 2 ? 1 : 0.18),
      }),
    ),
    text('n_levelName', {
      x: 72,
      y: 516,
      width: 336,
      text: bind(`[${LEVELS.map((l) => `'${l}'`).join(', ')}][${ASSIST}]`, 'Tour'),
      fontSize: 34,
      fontWeight: 700,
      alignH: 'center',
      color: strong,
    }),
    text('n_levelHint', {
      x: 72,
      y: 562,
      width: 336,
      text: 'Assist',
      fontSize: 20,
      alignH: 'center',
      color: muted,
    }),
    pad('n_less', 40, 'minus', [setData(ASSIST, bind(`max(0, ${ASSIST} - 1)`, 2))]),
    group(
      'n_lights',
      {
        x: 180,
        y: 664,
        width: 120,
        height: 96,
        cornerRadius: 28,
        fill: tok('color.surfaceRaised'),
      },
      [
        rect('n_lightsOn', {
          width: 120,
          height: 96,
          cornerRadius: 28,
          fill: tok('color.accentSubtle'),
          opacity: bind('data.bike.lights ? 1 : 0', 0),
        }),
        icon('n_lightsIcon', 'lowBeam', 42, 30, 36, tok('color.accent')),
      ],
      {
        behaviors: pressable,
        triggers: [on('click', [setData('data.bike.lights', null, { op: 'toggle' })])],
      },
    ),
    pad('n_more', 320, 'plus', [setData(ASSIST, bind(`min(4, ${ASSIST} + 1)`, 2))]),
  ];

  const top: Json[] = [
    clock('n_clock', { x: 32, y: 28, fontSize: 26, fontWeight: 600, color: strong }),
    icon('n_batteryIcon', 'battery', W - 150, 26, 32, strong),
    rect('n_batteryLevel', {
      x: W - 145,
      y: 37,
      width: bind('19 * data.bike.battery / 100', 14),
      height: 10,
      cornerRadius: 1,
      fill: tok('color.success'),
    }),
    text('n_battery', {
      x: W - 112,
      y: 28,
      width: 80,
      text: bind("fixed(data.bike.battery, 0) + ' %'", '72 %'),
      fontSize: 26,
      fontWeight: 600,
      alignH: 'right',
      tabularNumbers: true,
      color: strong,
    }),
    rect('n_infoLine', { x: 32, y: 606, width: W - 64, height: 1, fill: tok('color.divider') }),
    text('n_range', {
      x: 32,
      y: 620,
      text: bind(
        `'Range ' + fixed(data.bike.battery * [3.0, 1.6, 1.25, 1.0, 0.72][${ASSIST}], 0) + ' km'`,
        'Range 90 km',
      ),
      fontSize: 22,
      fontWeight: 600,
      tabularNumbers: true,
      color: strong,
    }),
    text('n_trip', {
      x: W - 232,
      y: 620,
      width: 200,
      text: bind("'Trip ' + fixed(data.bike.trip, 1) + ' km'", 'Trip 18.6 km'),
      fontSize: 22,
      alignH: 'right',
      tabularNumbers: true,
      color: muted,
    }),
  ];

  const ride = screen('scr_ride', 'Ride', [W, H], tok('color.surface'), [
    ...top,
    ...ring,
    ...assist,
  ]);

  return {
    screens: [ride],
    data: [
      dataDoc('ds_bike', 'bike', {
        speed: signal('sine', 12, 32, 16000, 24, { phase: 0.1 }),
        watts: signal('randomWalk', 90, 260, 1000, 160, { stepPerSec: 40, seed: 7 }),
        assist: value('integer', 2),
        battery: value('number', 72),
        trip: value('number', 18.6),
        lights: value('boolean', true),
      }),
    ],
  };
}
