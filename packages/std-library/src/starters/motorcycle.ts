/**
 * Motorcycle dash 800 × 480: a rev bar over the top that turns from green to red, speed in the
 * middle, the gear on the right, the riding mode on the left, fuel, engine temperature and trip
 * below. The mode button cycles Rain, Road and Sport.
 */
import {
  autoGroup,
  bind,
  blink,
  clock,
  dataDoc,
  group,
  icon,
  linear,
  on,
  pressable,
  rect,
  screen,
  set,
  setData,
  signal,
  text,
  tok,
  value,
  type Json,
} from './kit';
import type { StarterContent } from './types';

const W = 800;
const H = 480;
const BAR_X = 40;
const BAR_W = W - 80;
const MAX_RPM = 12000;
const muted = tok('color.onSurfaceMuted');
const strong = tok('color.onSurface');
const MODES = ['Rain', 'Road', 'Sport'];

export function motorcycle(): StarterContent {
  const revs: Json[] = [
    rect('n_revTrack', {
      x: BAR_X,
      y: 56,
      width: BAR_W,
      height: 34,
      cornerRadius: 6,
      fill: tok('color.track'),
    }),
    rect('n_revRed', {
      x: BAR_X + (BAR_W * 10000) / MAX_RPM,
      y: 56,
      width: (BAR_W * 2000) / MAX_RPM,
      height: 34,
      cornerRadius: 6,
      fill: tok('moto.redZone'),
    }),
    rect('n_revFill', {
      x: BAR_X,
      y: 56,
      width: bind(`${BAR_W} * clamp(data.bike.rpm / ${MAX_RPM}, 0, 1)`, 444),
      height: 34,
      cornerRadius: 6,
      fill: linear(
        0,
        [0, tok('color.success')],
        [0.6, tok('color.warning')],
        [1, tok('color.danger')],
      ),
      glow: 10,
    }),
    // Segments, so the bar reads like an LED strip.
    ...Array.from({ length: 23 }, (_, i) =>
      rect(`n_revCut${i}`, {
        x: BAR_X + ((i + 1) * BAR_W) / 24 - 2,
        y: 56,
        width: 4,
        height: 34,
        fill: tok('color.surface'),
        hitTest: 'never',
      }),
    ),
    ...Array.from({ length: 7 }, (_, i) =>
      text(`n_revNum${i}`, {
        x: BAR_X + (i * BAR_W) / 6 - 20,
        y: 98,
        width: 40,
        text: String(i * 2),
        fontSize: 18,
        fontWeight: 600,
        alignH: 'center',
        color: i >= 5 ? tok('color.danger') : muted,
      }),
    ),
  ];

  const middle: Json[] = [
    text('n_speed', {
      x: 200,
      y: 140,
      width: 400,
      height: 170,
      text: bind('fixed(data.bike.speed, 0)', '74'),
      fontSize: 168,
      fontWeight: 700,
      letterSpacing: -4,
      tabularNumbers: true,
      alignH: 'center',
      alignV: 'middle',
      color: strong,
    }),
    text('n_unit', {
      x: 300,
      y: 304,
      width: 200,
      text: 'km/h',
      fontSize: 24,
      alignH: 'center',
      color: muted,
    }),
    group(
      'n_gearBox',
      {
        x: 632,
        y: 160,
        width: 128,
        height: 150,
        cornerRadius: 20,
        stroke: tok('color.outline'),
        strokeWidth: 2,
      },
      [
        text('n_gearLabel', {
          y: 12,
          width: 128,
          text: 'GEAR',
          fontSize: 16,
          fontWeight: 600,
          letterSpacing: 2,
          alignH: 'center',
          color: muted,
        }),
        text('n_gear', {
          y: 30,
          width: 128,
          height: 110,
          text: bind("data.bike.gear == 0 ? 'N' : str(data.bike.gear)", '3'),
          fontSize: 96,
          fontWeight: 700,
          alignH: 'center',
          alignV: 'middle',
          color: strong,
        }),
      ],
    ),
    group(
      'n_mode',
      {
        x: 40,
        y: 180,
        width: 132,
        height: 110,
        cornerRadius: 20,
        fill: tok('color.surfaceRaised'),
      },
      [
        text('n_modeLabel', {
          y: 18,
          width: 132,
          text: 'MODE',
          fontSize: 16,
          fontWeight: 600,
          letterSpacing: 2,
          alignH: 'center',
          color: muted,
        }),
        text('n_modeName', {
          y: 50,
          width: 132,
          text: bind('data.bike.mode', 'Road'),
          fontSize: 32,
          fontWeight: 700,
          alignH: 'center',
          color: tok('color.accent'),
        }),
      ],
      {
        behaviors: pressable,
        triggers: [
          on('click', [
            setData(
              'data.bike.mode',
              bind(
                "data.bike.mode == 'Rain' ? 'Road' : data.bike.mode == 'Road' ? 'Sport' : 'Rain'",
                'Road',
              ),
            ),
          ]),
        ],
      },
    ),
  ];

  const bottom: Json[] = [
    rect('n_divider', { x: 40, y: 356, width: W - 80, height: 1, fill: tok('color.divider') }),
    icon('n_fuelIcon', 'fuel', 40, 380, 28, muted),
    rect('n_fuelTrack', {
      x: 80,
      y: 392,
      width: 150,
      height: 8,
      cornerRadius: 4,
      fill: tok('color.track'),
    }),
    rect('n_fuelFill', {
      x: 80,
      y: 392,
      width: bind('150 * data.bike.fuel / 100', 87),
      height: 8,
      cornerRadius: 4,
      fill: strong,
    }),
    icon('n_tempIcon', 'temperature', 270, 380, 28, muted),
    text('n_temp', {
      x: 306,
      y: 381,
      text: bind("fixed(data.bike.coolant, 0) + ' °C'", '88 °C'),
      fontSize: 24,
      fontWeight: 600,
      tabularNumbers: true,
      color: strong,
    }),
    text('n_trip', {
      x: 430,
      y: 381,
      text: bind("'Trip ' + fixed(data.bike.trip, 1)", 'Trip 128.4'),
      fontSize: 24,
      fontWeight: 600,
      tabularNumbers: true,
      color: strong,
    }),
    clock('n_clock', {
      x: W - 140,
      y: 381,
      width: 100,
      fontSize: 24,
      fontWeight: 600,
      alignH: 'right',
      color: strong,
    }),
    icon('n_turnLeft', 'turnLeft', 40, 430, 32, tok('color.success'), {
      opacity: blink("data.bike.turn == 'left'"),
    }),
    icon('n_highBeam', 'highBeam', 340, 430, 32, tok('color.accent'), {
      opacity: bind('data.bike.highBeam ? 1 : 0.12', 0.12),
    }),
    text('n_neutral', {
      x: 396,
      y: 430,
      width: 40,
      text: 'N',
      fontSize: 26,
      fontWeight: 700,
      alignH: 'center',
      color: tok('color.success'),
      opacity: bind('data.bike.gear == 0 ? 1 : 0.12', 0.12),
    }),
    icon('n_turnRight', 'turnRight', W - 72, 430, 32, tok('color.success'), {
      opacity: blink("data.bike.turn == 'right'"),
    }),
  ];

  const dash = screen(
    'scr_dash',
    'Dash',
    [W, H],
    tok('color.surface'),
    [...revs, ...middle, ...bottom],
    {
      stateGroups: [
        autoGroup(
          'sg_mode',
          'mode',
          MODES.map((m, i) => ({
            name: m.toLowerCase(),
            ...(i !== 1 ? { when: `data.bike.mode == '${m}'` } : {}),
            overrides:
              m === 'Sport'
                ? [set('n_modeName', 'color', tok('color.danger'))]
                : m === 'Rain'
                  ? [set('n_modeName', 'color', tok('color.success'))]
                  : [],
          })),
        ),
      ],
      triggers: [
        on(
          'keyDown',
          [setData('data.bike.turn', bind("data.bike.turn == 'left' ? 'none' : 'left'", 'none'))],
          {
            key: 'ArrowLeft',
          },
        ),
        on(
          'keyDown',
          [setData('data.bike.turn', bind("data.bike.turn == 'right' ? 'none' : 'right'", 'none'))],
          {
            key: 'ArrowRight',
          },
        ),
      ],
    },
  );

  return {
    screens: [dash],
    data: [
      dataDoc('ds_bike', 'bike', {
        rpm: signal('sine', 1400, 11200, 5000, 7400, { phase: 0.2 }),
        speed: signal('sine', 20, 128, 22000, 74, { phase: 0.136 }),
        gear: value('integer', 3),
        mode: value('string', 'Road'),
        fuel: value('number', 58),
        coolant: value('number', 88),
        trip: value('number', 128.4),
        turn: value('string', 'none'),
        highBeam: value('boolean', false),
      }),
    ],
    tokens: {
      'moto.redZone': { type: 'color', values: { day: '#F5C9C6FF', night: '#3A1514FF' } },
    },
  };
}
