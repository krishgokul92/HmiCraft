/**
 * Sport cluster 1920 × 720 for a petrol car: revs on the left with a red line, speed on the
 * right, a shift light over the gear in the middle, fuel and oil below it.
 */
import {
  bind,
  clock,
  dataDoc,
  group,
  icon,
  linear,
  radial,
  rect,
  screen,
  signal,
  text,
  tok,
  value,
  type Json,
} from './kit';
import { bar, dial, DIAL_TOKENS } from './parts';
import type { StarterContent } from './types';

const W = 1920;
const H = 720;
const CX = W / 2;
const R = 268;
const CY = 380;
const RPM = 'data.engine.rpm';
const SPEED = 'data.engine.speed';
/** The gear the speed suggests: a simple six-speed box. */
const GEAR = `${SPEED} < 1 ? 'N' : ${SPEED} < 22 ? '1' : ${SPEED} < 45 ? '2' : ${SPEED} < 72 ? '3' : ${SPEED} < 100 ? '4' : ${SPEED} < 135 ? '5' : '6'`;

export function sportCluster(): StarterContent {
  const shiftLights: Json[] = Array.from({ length: 10 }, (_, i) => {
    const at = 4800 + i * 220;
    const color = i < 5 ? tok('color.success') : i < 8 ? tok('color.warning') : tok('color.danger');
    return rect(`n_shift${i}`, {
      width: 40,
      height: 12,
      cornerRadius: 6,
      fill: color,
      opacity: bind(`${RPM} >= ${at} ? 1 : 0.12`, 0.12),
      glow: bind(`${RPM} >= ${at} ? 10 : 0`, 0),
    });
  });

  const middle: Json[] = [
    group(
      'n_shiftLight',
      { x: CX - 245, y: 92, layout: 'stack', direction: 'row', gap: 10 },
      shiftLights,
    ),
    text('n_gearValue', {
      x: CX - 150,
      y: 170,
      width: 300,
      height: 230,
      text: bind(GEAR, '4'),
      fontSize: 220,
      fontWeight: 700,
      alignH: 'center',
      alignV: 'middle',
      color: tok('color.onSurface'),
    }),
    group(
      'n_mode',
      {
        x: CX - 70,
        y: 412,
        width: 140,
        height: 44,
        cornerRadius: 22,
        fill: tok('sport.accentSubtle'),
      },
      [
        text('n_modeText', {
          width: 140,
          height: 44,
          text: 'SPORT',
          fontSize: 20,
          fontWeight: 700,
          letterSpacing: 3,
          alignH: 'center',
          alignV: 'middle',
          color: tok('sport.accent'),
        }),
      ],
    ),
    ...bar(
      'n_fuel',
      CX - 170,
      500,
      340,
      'FUEL',
      'data.engine.fuel / 100',
      0.64,
      tok('color.onSurface'),
    ),
    ...bar(
      'n_oil',
      CX - 170,
      572,
      340,
      'OIL',
      '(data.engine.oil - 50) / 80',
      0.6,
      linear(0, [0, tok('color.accent')], [1, tok('sport.accent')]),
    ),
    text('n_oilValue', {
      x: CX + 70,
      y: 572,
      width: 100,
      text: bind("fixed(data.engine.oil, 0) + ' °C'", '98 °C'),
      fontSize: 18,
      fontWeight: 600,
      alignH: 'right',
      tabularNumbers: true,
      color: tok('color.onSurfaceMuted'),
    }),
  ];

  const readouts: Json[] = [
    text('n_rpmReadout', {
      x: 420 - 140,
      y: CY + 72,
      width: 280,
      text: bind(`formatNumber(round(${RPM} / 10) * 10)`, '5,220'),
      fontSize: 40,
      fontWeight: 600,
      tabularNumbers: true,
      alignH: 'center',
      color: tok('color.onSurface'),
    }),
    text('n_rpmUnit', {
      x: 420 - 140,
      y: CY + 122,
      width: 280,
      text: 'rpm',
      fontSize: 20,
      alignH: 'center',
      color: tok('color.onSurfaceMuted'),
    }),
    text('n_speedReadout', {
      x: W - 420 - 140,
      y: CY + 72,
      width: 280,
      text: bind(`fixed(${SPEED}, 0)`, '96'),
      fontSize: 40,
      fontWeight: 600,
      tabularNumbers: true,
      alignH: 'center',
      color: tok('color.onSurface'),
    }),
    text('n_speedUnit', {
      x: W - 420 - 140,
      y: CY + 122,
      width: 280,
      text: 'km/h',
      fontSize: 20,
      alignH: 'center',
      color: tok('color.onSurfaceMuted'),
    }),
  ];

  const edges: Json[] = [
    clock('n_clock', {
      x: 72,
      y: 36,
      fontSize: 28,
      fontWeight: 500,
      color: tok('color.onSurface'),
    }),
    text('n_outside', {
      x: W - 272,
      y: 36,
      width: 200,
      text: '18 °C',
      fontSize: 28,
      fontWeight: 500,
      alignH: 'right',
      color: tok('color.onSurface'),
    }),
    text('n_trip', {
      x: 72,
      y: 664,
      text: bind("'Trip ' + fixed(data.engine.trip, 1) + ' km'", 'Trip 214.6 km'),
      fontSize: 22,
      tabularNumbers: true,
      color: tok('color.onSurfaceMuted'),
    }),
    text('n_consumption', {
      x: W - 372,
      y: 664,
      width: 300,
      text: '8.4 l/100 km',
      fontSize: 22,
      alignH: 'right',
      color: tok('color.onSurfaceMuted'),
    }),
    icon('n_lowBeam', 'lowBeam', CX - 24, 640, 40, tok('color.success')),
    icon('n_fuelLow', 'fuel', CX - 104, 640, 40, tok('color.warning'), {
      opacity: bind('data.engine.fuel < 15 ? 1 : 0.12', 0.12),
    }),
    icon('n_oilWarning', 'warning', CX + 64, 640, 40, tok('color.danger'), {
      opacity: bind('data.engine.oil > 125 ? 1 : 0.12', 0.12),
    }),
  ];

  const cluster = screen('scr_cluster', 'Cluster', [W, H], tok('color.surface'), [
    rect('n_glow', {
      width: W,
      height: H,
      hitTest: 'never',
      fill: radial([0.5, 0.42], 0.5, [0, tok('sport.halo')], [1, '#00000000']),
    }),
    ...dial({
      id: 'n_rpm',
      cx: 420,
      cy: CY,
      radius: R,
      expr: RPM,
      designValue: 5220,
      min: 0,
      max: 8000,
      labelEvery: 1000,
      labelDivide: 1000,
      redFrom: 6500,
      color: tok('sport.accent'),
    }),
    ...dial({
      id: 'n_speed',
      cx: W - 420,
      cy: CY,
      radius: R,
      expr: SPEED,
      designValue: 96,
      min: 0,
      max: 280,
      labelEvery: 40,
      color: tok('color.accent'),
    }),
    ...readouts,
    ...middle,
    ...edges,
  ]);

  return {
    screens: [cluster],
    data: [
      dataDoc('ds_engine', 'engine', {
        rpm: signal('sine', 900, 7400, 6000, 5220, { phase: 0.2 }),
        speed: signal('sine', 0, 210, 30000, 96, { phase: 0.153 }),
        fuel: value('number', 64),
        oil: value('number', 98),
        trip: value('number', 214.6),
      }),
    ],
    tokens: {
      ...DIAL_TOKENS,
      'sport.accent': { type: 'color', values: { day: '#B8321AFF', night: '#FF5A36FF' } },
      'sport.accentSubtle': { type: 'color', values: { day: '#FBE3DCFF', night: '#3A150DFF' } },
      'sport.halo': { type: 'color', values: { day: '#F7D9CF55', night: '#4A1A0E66' } },
    },
  };
}
