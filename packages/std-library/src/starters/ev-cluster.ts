/**
 * EV cluster 1920 × 720: speed inside a ring of power (right, accent) and regeneration (left,
 * green), the lane ahead under the speed, battery and range on the left, the next turn on the
 * right, the gear at the bottom. Arrow keys work the turn signals in Play.
 */
import {
  arc,
  autoGroup,
  bind,
  blink,
  clock,
  dataDoc,
  group,
  icon,
  linear,
  on,
  path,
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
  angleOf,
  type Json,
} from './kit';
import type { StarterContent } from './types';

const W = 1920;
const H = 720;
const CX = W / 2;
const CY = 392;
const R = 292;
const SWEEP = 128;

const muted = tok('color.onSurfaceMuted');
const label = (id: string, x: number, y: number, words: string, more: Json = {}): Json =>
  text(id, {
    x,
    y,
    text: words,
    fontSize: 20,
    fontWeight: 600,
    letterSpacing: 2,
    color: muted,
    ...more,
  });

const GEARS = ['P', 'R', 'N', 'D'];

export function evCluster(): StarterContent {
  const ring: Json[] = [
    arc('n_ringTrack', {
      x: CX - R,
      y: CY - R,
      width: R * 2,
      height: R * 2,
      startAngle: -SWEEP,
      endAngle: SWEEP,
      thickness: 6,
      color: tok('color.track'),
      cap: 'round',
    }),
    ticks('n_tick', CX, CY, R - 22, -SWEEP, SWEEP, 32, {
      width: 2,
      length: 8,
      color: tok('color.outline'),
      majorEvery: 8,
      majorLength: 16,
    }),
    arc('n_power', {
      x: CX - R,
      y: CY - R,
      width: R * 2,
      height: R * 2,
      startAngle: 0,
      endAngle: bind(`max(0, ${angleOf('data.car.power', 0, 160, 0, SWEEP)})`, 0),
      thickness: 14,
      color: linear(0, [0, tok('ev.powerFrom')], [1, tok('color.accent')]),
      cap: 'round',
      glow: 22,
      glowStrength: 1.4,
    }),
    arc('n_regen', {
      x: CX - R,
      y: CY - R,
      width: R * 2,
      height: R * 2,
      startAngle: bind(`min(0, ${angleOf('data.car.power', -60, 0, -SWEEP * 0.55, 0)})`, 0),
      endAngle: 0,
      thickness: 14,
      color: tok('color.success'),
      cap: 'round',
      glow: 22,
      glowStrength: 1.4,
    }),
    label('n_chargeLabel', CX - R - 40, CY + 210, 'CHARGE', { width: 140, alignH: 'right' }),
    label('n_powerLabel', CX + R - 100, CY + 210, 'POWER', { width: 140 }),
    text('n_powerValue', {
      x: CX - 150,
      y: CY - R + 44,
      width: 300,
      text: bind("fixed(data.car.power, 0) + ' kW'", '-- kW'),
      fontSize: 24,
      fontWeight: 500,
      tabularNumbers: true,
      alignH: 'center',
      color: muted,
    }),
  ];

  const speed: Json[] = [
    text('n_speed', {
      x: CX - 220,
      y: 168,
      width: 440,
      height: 170,
      text: bind('fixed(data.car.speed, 0)', '--'),
      fontSize: 168,
      fontWeight: 600,
      letterSpacing: -4,
      tabularNumbers: true,
      alignH: 'center',
      alignV: 'middle',
      color: tok('color.onSurface'),
    }),
    text('n_unit', {
      x: CX - 100,
      y: 338,
      width: 200,
      text: 'km/h',
      fontSize: 28,
      alignH: 'center',
      color: muted,
    }),
  ];

  // The lane ahead: two lane lines that meet far away, the car in front and our own car.
  const road: Json[] = [
    path('n_lanes', {
      x: CX - 190,
      y: 410,
      width: 380,
      height: 214,
      viewBox: [0, 0, 380, 214],
      d: 'M150 0 L36 214 M230 0 L344 214',
      stroke: linear(90, [0, tok('ev.laneFar')], [1, tok('color.accent')]),
      strokeWidth: 6,
      lineCap: 'round',
      fill: null,
      glow: 10,
    }),
    rect('n_leadCar', {
      x: CX - 26,
      y: bind(`${470} + mapRange(data.car.speed, 0, 130, 40, 0, true)`, 510),
      width: 52,
      height: 34,
      cornerRadius: 10,
      fill: tok('color.outline'),
    }),
    // Distance to the car in front, as cruise control keeps it.
    ...[0, 1, 2].map((i) =>
      rect(`n_gap${i}`, {
        x: CX - 34 + i * 4,
        y: bind(
          `${528 + i * 14} + mapRange(data.car.speed, 0, 130, 10, 0, true) * ${1 - i / 3}`,
          Math.round(528 + i * 14 + 10 * (1 - i / 3)),
        ),
        width: 68 - i * 8,
        height: 4,
        cornerRadius: 2,
        fill: tok('color.accent'),
        opacity: 0.35 + i * 0.2,
        hitTest: 'never',
      }),
    ),
    rect('n_ownCar', {
      x: CX - 44,
      y: 572,
      width: 88,
      height: 60,
      cornerRadius: 18,
      fill: linear(90, [0, tok('color.accent')], [1, tok('ev.powerFrom')]),
      glow: 26,
    }),
  ];

  const battery: Json[] = [
    label('n_batteryLabel', 120, 214, 'BATTERY'),
    text('n_battery', {
      x: 120,
      y: 244,
      text: bind("fixed(data.car.battery, 0) + ' %'", '-- %'),
      fontSize: 72,
      fontWeight: 600,
      tabularNumbers: true,
      color: tok('color.onSurface'),
    }),
    rect('n_batteryTrack', {
      x: 120,
      y: 346,
      width: 380,
      height: 10,
      cornerRadius: 5,
      fill: tok('color.track'),
    }),
    rect('n_batteryFill', {
      x: 120,
      y: 346,
      width: bind('380 * clamp(data.car.battery, 0, 100) / 100', 0),
      height: 10,
      cornerRadius: 5,
      fill: linear(0, [0, tok('color.success')], [1, tok('color.accent')]),
      glow: 12,
    }),
    label('n_rangeLabel', 120, 400, 'RANGE'),
    text('n_range', {
      x: 120,
      y: 428,
      text: bind("formatNumber(data.car.battery * 5.3) + ' km'", '-- km'),
      fontSize: 48,
      fontWeight: 500,
      tabularNumbers: true,
      color: tok('color.onSurface'),
    }),
    text('n_consumption', {
      x: 120,
      y: 504,
      text: '15.2 kWh/100 km',
      fontSize: 22,
      color: muted,
    }),
  ];

  const turn: Json[] = [
    group(
      'n_nextTurn',
      {
        x: 1400,
        y: 214,
        width: 400,
        height: 196,
        fill: tok('color.surfaceRaised'),
        cornerRadius: 28,
        stroke: tok('color.divider'),
        strokeWidth: 1,
      },
      [
        icon('n_turnArrow', 'turnArrow', 32, 36, 76, tok('color.accent'), { glow: 14 }),
        text('n_turnDistance', {
          x: 132,
          y: 34,
          text: bind("fixed((1200 - data.nav.covered) / 1000, 1) + ' km'", '-- km'),
          fontSize: 48,
          fontWeight: 600,
          tabularNumbers: true,
          color: tok('color.onSurface'),
        }),
        text('n_street', {
          x: 132,
          y: 96,
          text: 'Ring Road',
          fontSize: 26,
          color: muted,
        }),
        text('n_eta', {
          x: 32,
          y: 148,
          text: 'Arrive 10:41 · 18 km',
          fontSize: 20,
          color: muted,
        }),
      ],
    ),
    icon('n_musicIcon', 'music', 1404, 452, 28, muted),
    text('n_track', {
      x: 1448,
      y: 452,
      text: 'Night Drive · Aurora Sky',
      fontSize: 22,
      color: muted,
    }),
  ];

  const top: Json[] = [
    clock('n_clock', {
      x: 72,
      y: 36,
      fontSize: 30,
      fontWeight: 500,
      color: tok('color.onSurface'),
    }),
    text('n_outside', {
      x: W - 272,
      y: 36,
      width: 200,
      text: bind("fixed(data.car.outside, 0) + ' °C'", '-- °C'),
      fontSize: 30,
      fontWeight: 500,
      alignH: 'right',
      color: tok('color.onSurface'),
    }),
    icon('n_turnLeft', 'turnLeft', CX - 236, 34, 40, tok('color.success'), {
      opacity: blink("data.car.turn == 'left'"),
    }),
    icon('n_lowBeam', 'lowBeam', CX - 150, 34, 40, tok('color.success')),
    text('n_ready', {
      x: CX - 80,
      y: 40,
      width: 160,
      text: 'READY',
      fontSize: 22,
      fontWeight: 700,
      letterSpacing: 3,
      alignH: 'center',
      color: tok('color.success'),
    }),
    icon('n_cruise', 'cruise', CX + 110, 34, 40, tok('color.accent'), {
      opacity: bind('data.car.cruise ? 1 : 0.15', 0.15),
    }),
    icon('n_turnRight', 'turnRight', CX + 196, 34, 40, tok('color.success'), {
      opacity: blink("data.car.turn == 'right'"),
    }),
  ];

  const bottom: Json[] = [
    group(
      'n_gear',
      { x: CX - 110, y: 652, layout: 'stack', direction: 'row', gap: 36 },
      GEARS.map((g) =>
        text(`n_gear${g}`, {
          text: g,
          fontSize: 34,
          fontWeight: 700,
          color: tok('color.outline'),
        }),
      ),
    ),
    text('n_odometer', {
      x: 72,
      y: 660,
      text: bind("formatNumber(data.car.odometer) + ' km'", '-- km'),
      fontSize: 22,
      tabularNumbers: true,
      color: muted,
    }),
    group(
      'n_mode',
      {
        x: W - 72 - 120,
        y: 650,
        width: 120,
        height: 44,
        cornerRadius: 22,
        stroke: tok('color.success'),
        strokeWidth: 2,
      },
      [
        icon('n_modeIcon', 'leaf', 18, 10, 24, tok('color.success')),
        text('n_modeText', {
          x: 48,
          y: 10,
          text: 'ECO',
          fontSize: 20,
          fontWeight: 700,
          letterSpacing: 2,
          color: tok('color.success'),
        }),
      ],
    ),
  ];

  const home = screen(
    'scr_cluster',
    'Cluster',
    [W, H],
    tok('color.surface'),
    [
      rect('n_halo', {
        width: W,
        height: H,
        hitTest: 'never',
        fill: radial([0.5, 0.56], 0.55, [0, tok('ev.halo')], [1, '#00000000']),
      }),
      ...ring,
      ...road,
      ...speed,
      ...battery,
      ...turn,
      ...top,
      ...bottom,
    ],
    {
      stateGroups: [
        autoGroup('sg_gear', 'gear', [
          { name: 'none', overrides: [] },
          ...GEARS.map((g) => ({
            name: g,
            when: `data.car.gear == '${g}'`,
            overrides: [set(`n_gear${g}`, 'color', tok('color.onSurface'))],
          })),
        ]),
      ],
      triggers: [
        // The arrow keys work the turn signals; a second press switches them off.
        on(
          'keyDown',
          [setData('data.car.turn', bind("data.car.turn == 'left' ? 'none' : 'left'", 'none'))],
          { key: 'ArrowLeft' },
        ),
        on(
          'keyDown',
          [setData('data.car.turn', bind("data.car.turn == 'right' ? 'none' : 'right'", 'none'))],
          { key: 'ArrowRight' },
        ),
      ],
    },
  );

  return {
    screens: [home],
    data: [
      dataDoc('ds_car', 'car', {
        speed: signal('sine', 0, 128, 26000, 88, { phase: 0.215 }),
        power: signal('sine', -55, 150, 9000, 42),
        battery: value('number', 78),
        gear: value('string', 'D'),
        turn: value('string', 'none'),
        cruise: value('boolean', true),
        outside: value('number', 21),
        odometer: value('number', 12458),
      }),
      dataDoc('ds_nav', 'nav', { covered: signal('saw', 0, 1100, 40000, 0) }),
    ],
    tokens: {
      'ev.halo': { type: 'color', values: { day: '#BFD7F566', night: '#10305A99' } },
      'ev.powerFrom': { type: 'color', values: { day: '#5A8CFFFF', night: '#2E5BFFFF' } },
      'ev.laneFar': { type: 'color', values: { day: '#0A66D900', night: '#4DAFFF00' } },
    },
  };
}
