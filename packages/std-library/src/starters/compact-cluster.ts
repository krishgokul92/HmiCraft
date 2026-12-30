/**
 * Compact cluster 1024 × 600, for a small car with a 7 inch display: revs along one wide arc, speed and
 * gear below it, fuel and range on the left, and a card on the right that a tap turns from the trip to
 * the consumption and the music. Arrow keys work the turn signals in Play.
 *
 * Its smallest text is 34 px: on a 7 inch display that reads well from the driver's seat (07 § 7.15).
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

const W = 1024;
const H = 600;
const CX = W / 2;
/** The arc: a part of a large circle, whose middle lies low. */
const CY = 486;
const R = 432;
const SWEEP = 66;
const MAX_RPM = 7000;
const RED_FROM = 6000;
const muted = tok('color.onSurfaceMuted');
const strong = tok('color.onSurface');
const box = { x: CX - R, y: CY - R, width: R * 2, height: R * 2 };
const angle = (rpm: number): number => -SWEEP + (rpm / MAX_RPM) * SWEEP * 2;

/** What the card on the right shows, one after the other. */
const pages = <T extends string>(...of: [T, T, T]): string =>
  `${of.map((what, i) => `data.car.page == ${i} ? ${what}`).join(' : ')} : '--'`;

export function compactCluster(): StarterContent {
  const revs: Json[] = [
    arc('n_revTrack', {
      ...box,
      startAngle: -SWEEP,
      endAngle: SWEEP,
      thickness: 24,
      color: tok('compact.track'),
      cap: 'round',
    }),
    arc('n_revRed', {
      ...box,
      startAngle: angle(RED_FROM),
      endAngle: SWEEP,
      thickness: 24,
      color: tok('compact.redZone'),
      cap: 'round',
    }),
    arc('n_revValue', {
      ...box,
      startAngle: -SWEEP,
      endAngle: bind(angleOf('data.car.rpm', 0, MAX_RPM, -SWEEP, SWEEP), -SWEEP),
      thickness: 24,
      color: linear(
        0,
        [0, tok('compact.arcFrom')],
        [0.45, tok('compact.arcMiddle')],
        [1, tok('compact.arcTo')],
      ),
      cap: 'round',
      glow: 26,
      glowStrength: 1.2,
    }),
    ticks('n_revTick', CX, CY, R - 38, -SWEEP, SWEEP, 28, {
      width: 2,
      length: 8,
      color: muted,
      majorEvery: 4,
      majorLength: 16,
    }),
    ...dialNumbers(
      'n_revNum',
      CX,
      CY,
      R - 82,
      Array.from({ length: 8 }, (_, i) => ({ deg: angle(i * 1000), label: String(i) })),
      { fontSize: 34, fontWeight: 600, tabularNumbers: true, color: strong },
    ),
  ];

  const middle: Json[] = [
    text('n_speed', {
      x: CX - 230,
      y: 188,
      width: 460,
      height: 184,
      text: bind('fixed(data.car.speed, 0)', '--'),
      fontSize: 196,
      fontWeight: 700,
      letterSpacing: -6,
      tabularNumbers: true,
      alignH: 'center',
      alignV: 'middle',
      color: strong,
    }),
    text('n_unit', {
      x: CX - 100,
      y: 368,
      width: 200,
      text: 'km/h',
      fontSize: 34,
      fontWeight: 500,
      alignH: 'center',
      color: muted,
    }),
    group(
      'n_gear',
      {
        x: CX - 66,
        y: 428,
        width: 132,
        height: 68,
        cornerRadius: 34,
        fill: linear(0, [0, tok('compact.arcFrom')], [1, tok('compact.arcMiddle')]),
        glow: 22,
        glowStrength: 0.8,
      },
      [
        text('n_gearText', {
          width: 132,
          height: 68,
          text: bind("data.car.gear == null ? '--' : 'D' + str(data.car.gear)", '--'),
          fontSize: 42,
          fontWeight: 700,
          alignH: 'center',
          alignV: 'middle',
          color: '#FFFFFFFF',
        }),
      ],
    ),
    icon('n_turnLeft', 'turnLeft', 208, 256, 56, tok('color.success'), {
      opacity: blink("data.car.turn == 'left'"),
      glow: 14,
    }),
    icon('n_turnRight', 'turnRight', W - 264, 256, 56, tok('color.success'), {
      opacity: blink("data.car.turn == 'right'"),
      glow: 14,
    }),
    icon('n_lowBeam', 'lowBeam', CX - 86, 160, 36, tok('color.success')),
    icon('n_belt', 'seat', CX - 18, 160, 36, tok('color.danger'), {
      opacity: bind('data.car.belt ? 0.12 : 1', 0.12),
    }),
    icon('n_highBeam', 'highBeam', CX + 50, 160, 36, tok('color.accent'), {
      opacity: bind('data.car.highBeam ? 1 : 0.12', 0.12),
    }),
  ];

  const fuel: Json[] = [
    icon('n_fuelIcon', 'fuel', 48, 378, 34, muted),
    text('n_range', {
      x: 94,
      y: 368,
      text: bind("formatNumber(data.car.fuel * 7.6) + ' km'", '-- km'),
      fontSize: 44,
      fontWeight: 700,
      tabularNumbers: true,
      color: strong,
    }),
    ...Array.from({ length: 10 }, (_, i) =>
      rect(`n_fuelCell${i}`, {
        x: 48 + i * 25,
        y: 434,
        width: 20,
        height: 26,
        cornerRadius: 6,
        fill: tok('compact.fuel'),
        opacity: bind(`data.car.fuel > ${i * 10} ? 1 : 0.16`, 0.16),
      }),
    ),
    text('n_fuelPercent', {
      x: 48,
      y: 474,
      text: bind("'Fuel ' + fixed(data.car.fuel, 0) + ' %'", 'Fuel -- %'),
      fontSize: 34,
      fontWeight: 500,
      tabularNumbers: true,
      color: muted,
    }),
  ];

  const card: Json[] = [
    group(
      'n_card',
      {
        x: W - 298,
        y: 370,
        width: 250,
        height: 146,
        cornerRadius: 26,
        fill: linear(90, [0, tok('compact.cardFrom')], [1, tok('compact.cardTo')]),
        stroke: tok('compact.cardEdge'),
        strokeWidth: 1.5,
      },
      [
        text('n_cardTitle', {
          x: 24,
          y: 14,
          text: bind(pages("'Trip'", "'Average'", "'Night Drive'"), '--'),
          fontSize: 34,
          fontWeight: 500,
          color: muted,
        }),
        text('n_cardValue', {
          x: 24,
          y: 58,
          width: 202,
          text: bind(
            pages(
              "formatNumber(data.car.trip, 1) + ' km'",
              "formatNumber(data.car.average, 1) + ' l'",
              "'Aurora Sky'",
            ),
            '-- km',
          ),
          fontSize: 38,
          fontWeight: 700,
          tabularNumbers: true,
          overflow: 'shrink',
          color: strong,
        }),
        ...[0, 1, 2].map((i) =>
          rect(`n_cardDot${i}`, {
            x: 24 + i * 20,
            y: 118,
            width: 10,
            height: 10,
            cornerRadius: 5,
            fill: tok('compact.arcMiddle'),
            opacity: bind(`data.car.page == ${i} ? 1 : 0.25`, i === 0 ? 1 : 0.25),
          }),
        ),
      ],
      {
        behaviors: pressable,
        triggers: [on('click', [setData('data.car.page', bind('(data.car.page + 1) % 3', 0))])],
      },
    ),
  ];

  const bottom: Json[] = [
    rect('n_line', {
      x: 48,
      y: 532,
      width: W - 96,
      height: 1.5,
      fill: linear(0, [0, '#00000000'], [0.5, tok('compact.cardEdge')], [1, '#00000000']),
    }),
    clock('n_clock', { x: 48, y: 543, fontSize: 34, fontWeight: 600, color: strong }),
    text('n_odometer', {
      x: CX - 200,
      y: 543,
      width: 400,
      text: bind("formatNumber(data.car.odometer) + ' km'", '-- km'),
      fontSize: 34,
      fontWeight: 500,
      tabularNumbers: true,
      alignH: 'center',
      color: muted,
    }),
    text('n_outside', {
      x: W - 248,
      y: 543,
      width: 200,
      text: bind("fixed(data.car.outside, 0) + ' °C'", '-- °C'),
      fontSize: 34,
      fontWeight: 600,
      alignH: 'right',
      color: strong,
    }),
  ];

  const cluster = screen(
    'scr_cluster',
    'Cluster',
    [W, H],
    tok('color.surface'),
    [
      rect('n_sky', {
        width: W,
        height: H,
        hitTest: 'never',
        fill: linear(90, [0, tok('compact.skyTop')], [1, tok('compact.skyLow')]),
      }),
      rect('n_dusk', {
        width: W,
        height: H,
        hitTest: 'never',
        fill: radial([0.5, 0.86], 0.62, [0, tok('compact.dusk')], [1, tok('compact.duskEnd')]),
      }),
      ...revs,
      ...middle,
      ...fuel,
      ...card,
      ...bottom,
    ],
    {
      stateGroups: [
        autoGroup('sg_fuel', 'fuel', [
          {
            name: 'low',
            when: 'data.car.fuel < 12',
            overrides: [
              set('n_fuelIcon', 'stroke', tok('color.warning')),
              set('n_fuelPercent', 'color', tok('color.warning')),
            ],
          },
          { name: 'enough', overrides: [] },
        ]),
        autoGroup('sg_revs', 'revs', [
          {
            name: 'high',
            when: `data.car.rpm >= ${RED_FROM}`,
            overrides: [set('n_speed', 'color', tok('color.danger'))],
          },
          { name: 'normal', overrides: [] },
        ]),
      ],
      triggers: (['left', 'right'] as const).map((side) =>
        on(
          'keyDown',
          [
            setData(
              'data.car.turn',
              bind(`data.car.turn == '${side}' ? 'none' : '${side}'`, 'none'),
            ),
          ],
          { key: side === 'left' ? 'ArrowLeft' : 'ArrowRight' },
        ),
      ),
    },
  );

  return {
    screens: [cluster],
    data: [
      dataDoc('ds_car', 'car', {
        // Speed and revs rise and fall together: one gear.
        speed: signal('sine', 58, 122, 24000, 96, { phase: 0.06 }),
        rpm: signal('sine', 2100, 4500, 24000, 3500, { phase: 0.06 }),
        gear: value('integer', 5),
        fuel: value('number', 64),
        trip: value('number', 128.4),
        average: value('number', 5.4),
        odometer: value('number', 12458),
        outside: value('number', 18),
        turn: value('string', 'none'),
        belt: value('boolean', true),
        highBeam: value('boolean', false),
        page: value('integer', 0),
      }),
    ],
    tokens: {
      'compact.skyTop': { type: 'color', values: { day: '#F7F8FCFF', night: '#090A14FF' } },
      'compact.skyLow': { type: 'color', values: { day: '#E9E6F6FF', night: '#14102AFF' } },
      'compact.dusk': { type: 'color', values: { day: '#FFC7B5B0', night: '#7A2B5E99' } },
      'compact.duskEnd': { type: 'color', values: { day: '#FFC7B500', night: '#7A2B5E00' } },
      'compact.arcFrom': { type: 'color', values: { day: '#5B45E0FF', night: '#6A5CFFFF' } },
      'compact.arcMiddle': { type: 'color', values: { day: '#D92E6AFF', night: '#FF4F8BFF' } },
      'compact.arcTo': { type: 'color', values: { day: '#E07A00FF', night: '#FFB24AFF' } },
      'compact.track': { type: 'color', values: { day: '#D5D3E6FF', night: '#25223DFF' } },
      'compact.redZone': { type: 'color', values: { day: '#F3B4BAFF', night: '#5A1F35FF' } },
      'compact.fuel': { type: 'color', values: { day: '#D92E6AFF', night: '#FF7E9FFF' } },
      'compact.cardFrom': { type: 'color', values: { day: '#FFFFFFF0', night: '#2B2450CC' } },
      'compact.cardTo': { type: 'color', values: { day: '#FFFFFFB0', night: '#1A163399' } },
      'compact.cardEdge': { type: 'color', values: { day: '#CFC8E8FF', night: '#4B407FFF' } },
    },
  };
}
