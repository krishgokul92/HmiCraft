/**
 * Three-wheeler 800 × 480, for an electric passenger three-wheeler with a 7 inch display: speed on a
 * thick ring, forward, neutral and reverse below it, the battery with its range, and a fare meter that
 * the driver starts and stops. Arrow keys work the turn signals in Play.
 *
 * Its smallest text is 28 px: on a 7 inch display in the dashboard that reads well from the driver's seat
 * (07 § 7.15).
 */
import {
  angleOf,
  arc,
  autoGroup,
  bind,
  blink,
  clock,
  dataDoc,
  dialNumbers,
  group,
  icon,
  linear,
  on,
  pressable,
  radial,
  rect,
  screen,
  set,
  setData,
  signal,
  text,
  ticks,
  tok,
  value,
  type Json,
} from './kit';
import type { StarterContent } from './types';

const W = 800;
const H = 480;
const CX = 222;
const CY = 214;
const R = 178;
const SWEEP = 128;
const TOP_SPEED = 60;
const RIGHT = 434;
const WIDE = W - RIGHT - 32;
const muted = tok('color.onSurfaceMuted');
const strong = tok('color.onSurface');
const box = { x: CX - R, y: CY - R, width: R * 2, height: R * 2 };
/** Base fare and price of a kilometer: change them here, or bind them to data of your own. */
const FARE = 'data.ride.base + (data.ride.odometer - data.ride.start) * data.ride.perKm';
const DIRECTIONS = ['F', 'N', 'R'];

export function threeWheeler(): StarterContent {
  const speed: Json[] = [
    arc('n_ringTrack', {
      ...box,
      startAngle: -SWEEP,
      endAngle: SWEEP,
      thickness: 26,
      color: tok('three.track'),
      cap: 'round',
    }),
    arc('n_ringValue', {
      ...box,
      startAngle: -SWEEP,
      endAngle: bind(angleOf('data.ride.speed', 0, TOP_SPEED, -SWEEP, SWEEP), -SWEEP),
      thickness: 26,
      color: linear(0, [0, tok('three.green')], [0.75, tok('three.yellow')]),
      cap: 'round',
      glow: 24,
      glowStrength: 1.1,
    }),
    ticks('n_tick', CX, CY, R - 38, -SWEEP, SWEEP, 24, {
      width: 2,
      length: 7,
      color: muted,
      majorEvery: 8,
      majorLength: 14,
    }),
    ...dialNumbers(
      'n_num',
      CX,
      CY,
      R - 76,
      [0, 60].map((v) => ({ deg: -SWEEP + (v / TOP_SPEED) * SWEEP * 2, label: String(v) })),
      { fontSize: 28, fontWeight: 600, color: muted },
    ),
    text('n_speed', {
      x: CX - 130,
      y: CY - 88,
      width: 260,
      height: 136,
      text: bind('fixed(data.ride.speed, 0)', '--'),
      fontSize: 140,
      fontWeight: 700,
      letterSpacing: -4,
      tabularNumbers: true,
      alignH: 'center',
      alignV: 'middle',
      color: strong,
    }),
    text('n_unit', {
      x: CX - 80,
      y: CY + 48,
      width: 160,
      text: 'km/h',
      fontSize: 28,
      fontWeight: 500,
      alignH: 'center',
      color: muted,
    }),
    ...DIRECTIONS.map((d, i) =>
      group(
        `n_dir${d}`,
        {
          x: CX - 102 + i * 72,
          y: 338,
          width: 60,
          height: 52,
          cornerRadius: 16,
          fill: '#00000000',
        },
        [
          text(`n_dirText${d}`, {
            width: 60,
            height: 52,
            text: d,
            fontSize: 34,
            fontWeight: 700,
            alignH: 'center',
            alignV: 'middle',
            color: tok('color.outline'),
          }),
        ],
        {
          behaviors: pressable,
          triggers: [on('click', [setData('data.ride.direction', d)])],
        },
      ),
    ),
  ];

  const top: Json[] = [
    icon('n_lowBeam', 'lowBeam', RIGHT, 26, 34, tok('three.green')),
    icon('n_brake', 'warning', RIGHT + 54, 26, 34, tok('color.danger'), {
      opacity: bind('data.ride.parkingBrake ? 1 : 0.14', 0.14),
    }),
    icon('n_motor', 'temperature', RIGHT + 108, 26, 34, tok('color.warning'), {
      opacity: bind('data.ride.motor > 90 ? 1 : 0.14', 0.14),
    }),
    clock('n_clock', {
      x: W - 32 - 160,
      y: 24,
      width: 160,
      fontSize: 32,
      fontWeight: 600,
      alignH: 'right',
      color: strong,
    }),
  ];

  const cards = {
    x: RIGHT,
    width: WIDE,
    cornerRadius: 24,
    stroke: tok('three.edge'),
    strokeWidth: 1.5,
  };
  const battery: Json[] = [
    group(
      'n_battery',
      {
        ...cards,
        y: 78,
        height: 140,
        fill: linear(90, [0, tok('three.card')], [1, tok('three.cardLow')]),
      },
      [
        icon('n_batteryBolt', 'bolt', 18, 24, 36, tok('three.green'), { glow: 10 }),
        text('n_charge', {
          x: 60,
          y: 14,
          text: bind("fixed(data.ride.battery, 0) + ' %'", '-- %'),
          fontSize: 50,
          fontWeight: 700,
          tabularNumbers: true,
          color: strong,
        }),
        text('n_range', {
          x: WIDE - 20 - 150,
          y: 28,
          width: 150,
          text: bind("fixed(data.ride.battery * 1.25, 0) + ' km'", '-- km'),
          fontSize: 32,
          fontWeight: 600,
          tabularNumbers: true,
          alignH: 'right',
          color: muted,
        }),
        ...Array.from({ length: 10 }, (_, i) =>
          rect(`n_cell${i}`, {
            x: 20 + i * 29.6,
            y: 86,
            width: 25,
            height: 34,
            cornerRadius: 7,
            fill: linear(90, [0, tok('three.greenLight')], [1, tok('three.green')]),
            opacity: bind(`data.ride.battery > ${i * 10} ? 1 : 0.14`, 0.14),
          }),
        ),
      ],
    ),
  ];

  const ride: Json[] = [
    group(
      'n_ride',
      {
        ...cards,
        y: 234,
        height: 156,
        fill: linear(90, [0, tok('three.card')], [1, tok('three.cardLow')]),
      },
      [
        text('n_rideState', {
          x: 20,
          y: 14,
          text: bind(
            "data.ride.hired == null ? '--' : data.ride.hired ? 'HIRED' : 'FOR HIRE'",
            '--',
          ),
          fontSize: 28,
          fontWeight: 700,
          letterSpacing: 2,
          color: tok('three.yellow'),
        }),
        text('n_fare', {
          x: 20,
          y: 48,
          width: 196,
          text: bind(`data.ride.hired ? fixed(${FARE}, 2) : fixed(data.ride.base, 2)`, '--'),
          fontSize: 52,
          fontWeight: 700,
          tabularNumbers: true,
          overflow: 'shrink',
          color: strong,
        }),
        text('n_rideKm', {
          x: 20,
          y: 111,
          text: bind(
            "data.ride.hired == false ? 'Base fare' : fixed(data.ride.odometer - data.ride.start, 1) + ' km'",
            '-- km',
          ),
          fontSize: 28,
          fontWeight: 500,
          tabularNumbers: true,
          color: muted,
        }),
        group(
          'n_meter',
          {
            x: WIDE - 20 - 88,
            y: 34,
            width: 88,
            height: 88,
            cornerRadius: 44,
            fill: linear(90, [0, tok('three.yellowLight')], [1, tok('three.yellow')]),
            glow: 18,
            glowStrength: 0.7,
          },
          [
            icon('n_meterStart', 'play', 26, 24, 40, tok('three.onYellow'), {
              opacity: bind('data.ride.hired ? 0 : 1', 0),
            }),
            icon('n_meterStop', 'stop', 24, 24, 40, tok('three.onYellow'), {
              opacity: bind('data.ride.hired ? 1 : 0', 1),
            }),
          ],
          {
            behaviors: pressable,
            triggers: [
              on('click', [
                setData('data.ride.start', bind('data.ride.odometer', 0)),
                setData('data.ride.hired', bind('!data.ride.hired', false)),
              ]),
            ],
          },
        ),
      ],
    ),
  ];

  const bottom: Json[] = [
    icon('n_turnLeft', 'turnLeft', 32, 414, 46, tok('three.green'), {
      opacity: blink("data.ride.turn == 'left'", 0.16),
      glow: 12,
    }),
    text('n_trip', {
      x: 122,
      y: 420,
      width: 200,
      text: bind("'Trip ' + fixed(data.ride.trip, 1)", 'Trip --'),
      fontSize: 28,
      fontWeight: 600,
      tabularNumbers: true,
      alignH: 'center',
      color: strong,
    }),
    text('n_odometer', {
      x: RIGHT,
      y: 420,
      width: 250,
      text: bind("formatNumber(data.ride.odometer) + ' km'", '-- km'),
      fontSize: 28,
      fontWeight: 500,
      tabularNumbers: true,
      color: muted,
    }),
    icon('n_turnRight', 'turnRight', W - 78, 414, 46, tok('three.green'), {
      opacity: blink("data.ride.turn == 'right'", 0.16),
      glow: 12,
    }),
  ];

  const dash = screen(
    'scr_dash',
    'Dash',
    [W, H],
    tok('color.surface'),
    [
      rect('n_ground', {
        width: W,
        height: H,
        hitTest: 'never',
        fill: linear(90, [0, tok('three.top')], [1, tok('three.low')]),
      }),
      rect('n_halo', {
        width: W,
        height: H,
        hitTest: 'never',
        fill: radial([0.28, 0.44], 0.5, [0, tok('three.halo')], [1, tok('three.haloEnd')]),
      }),
      ...speed,
      ...top,
      ...battery,
      ...ride,
      ...bottom,
    ],
    {
      stateGroups: [
        autoGroup('sg_direction', 'direction', [
          { name: 'none', overrides: [] },
          ...DIRECTIONS.map((d) => ({
            name: d,
            when: `data.ride.direction == '${d}'`,
            overrides: [
              set(`n_dir${d}`, 'fill', tok('three.yellow')),
              set(`n_dirText${d}`, 'color', tok('three.onYellow')),
            ],
          })),
        ]),
        autoGroup('sg_battery', 'battery', [
          {
            name: 'low',
            when: 'data.ride.battery < 15',
            overrides: [
              set('n_charge', 'color', tok('color.danger')),
              set('n_batteryBolt', 'stroke', tok('color.danger')),
            ],
          },
          { name: 'enough', overrides: [] },
        ]),
      ],
      triggers: (['left', 'right'] as const).map((side) =>
        on(
          'keyDown',
          [
            setData(
              'data.ride.turn',
              bind(`data.ride.turn == '${side}' ? 'none' : '${side}'`, 'none'),
            ),
          ],
          { key: side === 'left' ? 'ArrowLeft' : 'ArrowRight' },
        ),
      ),
    },
  );

  return {
    screens: [dash],
    data: [
      dataDoc('ds_ride', 'ride', {
        speed: signal('sine', 14, 48, 20000, 36, { phase: 0.1 }),
        odometer: signal('ramp', 1248.2, 1262, 1500000, 1248.2),
        battery: value('number', 72),
        direction: value('string', 'F'),
        motor: value('number', 54),
        parkingBrake: value('boolean', false),
        turn: value('string', 'none'),
        trip: value('number', 48.6),
        hired: value('boolean', true),
        /** The odometer when the passenger got in. */
        start: value('number', 1245),
        base: value('number', 25),
        perKm: value('number', 14),
      }),
    ],
    tokens: {
      'three.top': { type: 'color', values: { day: '#F6FAF5FF', night: '#07130FFF' } },
      'three.low': { type: 'color', values: { day: '#E3F0E4FF', night: '#0B1F18FF' } },
      'three.halo': { type: 'color', values: { day: '#FFE9A680', night: '#1E6B4A80' } },
      'three.haloEnd': { type: 'color', values: { day: '#FFE9A600', night: '#1E6B4A00' } },
      'three.track': { type: 'color', values: { day: '#D3E0D5FF', night: '#17332AFF' } },
      'three.green': { type: 'color', values: { day: '#138A54FF', night: '#2FD18AFF' } },
      'three.greenLight': { type: 'color', values: { day: '#2FB277FF', night: '#8DF0C0FF' } },
      'three.yellow': { type: 'color', values: { day: '#B77900FF', night: '#FFC42EFF' } },
      'three.yellowLight': { type: 'color', values: { day: '#D99A12FF', night: '#FFE07AFF' } },
      'three.onYellow': { type: 'color', values: { day: '#FFFFFFFF', night: '#1A1300FF' } },
      'three.card': { type: 'color', values: { day: '#FFFFFFF0', night: '#143A2DCC' } },
      'three.cardLow': { type: 'color', values: { day: '#FFFFFFB0', night: '#0D261E99' } },
      'three.edge': { type: 'color', values: { day: '#C3D8C8FF', night: '#2A5E4AFF' } },
    },
  };
}
