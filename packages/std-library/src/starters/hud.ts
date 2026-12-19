/**
 * Head-up display 1280 × 480: light on black, as it shows on a windshield. Speed in the middle,
 * the speed limit on the left, the next turn on the right, lane and cruise control below.
 */
import {
  bind,
  dataDoc,
  ellipse,
  group,
  icon,
  linear,
  path,
  rect,
  screen,
  signal,
  text,
  tok,
  value,
  type Json,
} from './kit';
import type { StarterContent } from './types';

const W = 1280;
const H = 480;
const CX = W / 2;
const light = tok('hud.text');
const dim = tok('hud.dim');

export function hud(): StarterContent {
  const speed: Json[] = [
    text('n_speed', {
      x: CX - 200,
      y: 72,
      width: 400,
      height: 150,
      text: bind('fixed(data.drive.speed, 0)', '82'),
      fontSize: 150,
      fontWeight: 600,
      tabularNumbers: true,
      alignH: 'center',
      alignV: 'middle',
      color: light,
      glow: 6,
      glowStrength: 0.5,
    }),
    text('n_unit', {
      x: CX - 100,
      y: 222,
      width: 200,
      text: 'km/h',
      fontSize: 26,
      alignH: 'center',
      color: dim,
    }),
  ];

  const limit: Json[] = [
    ellipse('n_limitSign', {
      x: 150,
      y: 104,
      width: 132,
      height: 132,
      fill: '#FFFFFFFF',
      stroke: tok('hud.red'),
      strokeWidth: 14,
    }),
    text('n_limitValue', {
      x: 150,
      y: 104,
      width: 132,
      height: 132,
      text: bind('fixed(data.drive.limit, 0)', '80'),
      fontSize: 54,
      fontWeight: 700,
      alignH: 'center',
      alignV: 'middle',
      color: '#111111FF',
    }),
    rect('n_overLimit', {
      x: 150,
      y: 256,
      width: 132,
      height: 6,
      cornerRadius: 3,
      fill: tok('hud.red'),
      opacity: bind('data.drive.speed > data.drive.limit + 3 ? 1 : 0', 0),
      glow: 10,
    }),
  ];

  const turn: Json[] = [
    icon('n_turn', 'turnArrow', W - 300, 100, 110, tok('hud.accent'), { glow: 14 }),
    text('n_turnDistance', {
      x: W - 330,
      y: 220,
      width: 170,
      text: bind("fixed(400 - data.drive.covered, 0) + ' m'", '300 m'),
      fontSize: 36,
      fontWeight: 600,
      tabularNumbers: true,
      alignH: 'center',
      color: light,
    }),
  ];

  const lane: Json[] = [
    path('n_lane', {
      x: CX - 260,
      y: 290,
      width: 520,
      height: 170,
      viewBox: [0, 0, 520, 170],
      d: 'M210 0 L40 170 M310 0 L480 170',
      stroke: linear(90, [0, tok('hud.laneFar')], [1, tok('hud.lane')]),
      strokeWidth: 8,
      lineCap: 'round',
      fill: null,
      glow: 12,
    }),
    ...[0, 1, 2].map((i) =>
      rect(`n_gap${i}`, {
        x: CX - 40 + i * 8,
        y: 330 + i * 22,
        width: 80 - i * 16,
        height: 6,
        cornerRadius: 3,
        fill: tok('hud.accent'),
        opacity: 0.4 + i * 0.25,
      }),
    ),
    group(
      'n_cruise',
      {
        x: CX - 90,
        y: 404,
        width: 180,
        height: 48,
        cornerRadius: 24,
        stroke: tok('hud.accent'),
        strokeWidth: 2,
      },
      [
        icon('n_cruiseIcon', 'cruise', 18, 10, 28, tok('hud.accent')),
        text('n_cruiseSpeed', {
          x: 56,
          y: 10,
          text: bind("'ACC ' + fixed(data.drive.cruise, 0)", 'ACC 90'),
          fontSize: 22,
          fontWeight: 700,
          tabularNumbers: true,
          color: tok('hud.accent'),
        }),
      ],
    ),
  ];

  const hudScreen = screen('scr_hud', 'Head-up', [W, H], tok('hud.background'), [
    ...speed,
    ...limit,
    ...turn,
    ...lane,
  ]);

  return {
    screens: [hudScreen],
    data: [
      dataDoc('ds_drive', 'drive', {
        speed: signal('sine', 62, 96, 14000, 82, { phase: 0.1 }),
        limit: value('number', 80),
        cruise: value('number', 90),
        covered: signal('saw', 0, 380, 30000, 100),
      }),
    ],
    tokens: {
      'hud.background': { type: 'color', values: { day: '#000000FF', night: '#000000FF' } },
      'hud.text': { type: 'color', values: { day: '#FFFFFFFF', night: '#EAF8FFFF' } },
      'hud.dim': { type: 'color', values: { day: '#C9D3DCFF', night: '#8FB4C7FF' } },
      'hud.accent': { type: 'color', values: { day: '#5CE1FFFF', night: '#4FD8F7FF' } },
      'hud.lane': { type: 'color', values: { day: '#5BFFB0FF', night: '#45E6A0FF' } },
      'hud.laneFar': { type: 'color', values: { day: '#5BFFB000', night: '#45E6A000' } },
      'hud.red': { type: 'color', values: { day: '#E0262BFF', night: '#E0262BFF' } },
    },
  };
}
