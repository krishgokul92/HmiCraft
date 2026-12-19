/**
 * Charging station 800 × 1280, portrait: three screens in a row. Plug in and start, charging with
 * power, energy, time and cost, then a receipt. Each step moves on with a button.
 */
import {
  angleOf,
  arc,
  bind,
  dataDoc,
  ellipse,
  group,
  icon,
  inst,
  linear,
  navigate,
  on,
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

const W = 800;
const H = 1280;
const strong = tok('color.onSurface');
const muted = tok('color.onSurfaceMuted');
const PRICE = 0.39;

const brand = (): Json[] => [
  rect('n_band', { width: W, height: 120, fill: tok('charge.band') }),
  icon('n_brandIcon', 'bolt', 48, 36, 48, tok('charge.onBand')),
  text('n_brand', {
    x: 112,
    y: 40,
    text: 'ChargePoint 07',
    fontSize: 32,
    fontWeight: 700,
    color: tok('charge.onBand'),
  }),
  text('n_price', {
    x: W - 348,
    y: 46,
    width: 300,
    text: `${PRICE.toFixed(2)} € / kWh`,
    fontSize: 26,
    fontWeight: 600,
    alignH: 'right',
    color: tok('charge.onBand'),
  }),
];

const steps = (active: number): Json[] =>
  ['Plug in', 'Charge', 'Done'].flatMap((label, i) => [
    ellipse(`n_step${i}`, {
      x: 196 + i * 180,
      y: 168,
      width: 48,
      height: 48,
      fill: i <= active ? tok('color.accent') : tok('color.track'),
    }),
    text(`n_step${i}Number`, {
      x: 196 + i * 180,
      y: 168,
      width: 48,
      height: 48,
      text: String(i + 1),
      fontSize: 22,
      fontWeight: 700,
      alignH: 'center',
      alignV: 'middle',
      color: i <= active ? tok('color.onAccent') : strong,
    }),
    text(`n_step${i}Label`, {
      x: 160 + i * 180,
      y: 226,
      width: 120,
      text: label,
      fontSize: 20,
      fontWeight: 600,
      alignH: 'center',
      color: i === active ? strong : muted,
    }),
  ]);

function bigIcon(id: string, name: IconName, color: Json): Json[] {
  return [
    ellipse(`${id}Ring`, {
      x: 250,
      y: 330,
      width: 300,
      height: 300,
      fill: tok('color.accentSubtle'),
    }),
    icon(id, name, 310, 390, 180, color),
  ];
}

function plugIn(): Json {
  return screen('scr_plugIn', 'Plug in', [W, H], tok('color.surface'), [
    ...brand(),
    ...steps(0),
    ...bigIcon('n_plugIcon', 'plug', tok('color.accent')),
    text('n_plugTitle', {
      y: 690,
      width: W,
      text: 'Plug in your car',
      fontSize: 52,
      fontWeight: 700,
      alignH: 'center',
      color: strong,
    }),
    text('n_plugText', {
      x: 100,
      y: 770,
      width: 600,
      text: 'Take the cable from the left side, then hold your card or phone against the reader below.',
      fontSize: 26,
      lineHeight: 1.4,
      alignH: 'center',
      color: muted,
    }),
    inst(
      'n_start',
      'cmp_stdButton',
      { x: 160, y: 1000, width: 480, height: 96 },
      { label: 'Start charging' },
      {
        triggers: [
          on('activated', [
            setData('data.session.startedAt', bind('time.ms', 0)),
            navigate('scr_charging', { transition: { kind: 'slideLeft', durationMs: 350 } }),
          ]),
        ],
      },
    ),
    text('n_help', {
      y: 1180,
      width: W,
      text: 'Help: 0800 555 0199',
      fontSize: 22,
      alignH: 'center',
      color: muted,
    }),
  ]);
}

/** Energy so far, in kWh: the session's power over the time since it started. */
const ENERGY = 'max(0, (time.ms - data.session.startedAt) / 3600000 * data.session.power * 60)';

function charging(): Json {
  return screen('scr_charging', 'Charging', [W, H], tok('color.surface'), [
    ...brand(),
    ...steps(1),
    arc('n_socTrack', {
      x: 190,
      y: 300,
      width: 420,
      height: 420,
      startAngle: 0,
      endAngle: 360,
      thickness: 26,
      color: tok('color.track'),
    }),
    arc('n_soc', {
      x: 190,
      y: 300,
      width: 420,
      height: 420,
      startAngle: 0,
      endAngle: bind(
        angleOf(`min(100, data.session.startSoc + ${ENERGY} / 0.77)`, 0, 100, 0, 360),
        220,
      ),
      thickness: 26,
      cap: 'round',
      color: linear(90, [0, tok('color.success')], [1, tok('color.accent')]),
      glow: 16,
    }),
    icon('n_bolt', 'bolt', 376, 400, 48, tok('color.success')),
    text('n_socValue', {
      x: 190,
      y: 450,
      width: 420,
      text: bind(`fixed(min(100, data.session.startSoc + ${ENERGY} / 0.77), 0) + '%'`, '61%'),
      fontSize: 96,
      fontWeight: 700,
      tabularNumbers: true,
      alignH: 'center',
      color: strong,
    }),
    text('n_socLabel', {
      x: 190,
      y: 570,
      width: 420,
      text: 'Battery',
      fontSize: 24,
      alignH: 'center',
      color: muted,
    }),
    ...(
      [
        ['Power', "fixed(data.session.power, 0) + ' kW'", '148 kW'],
        ['Energy', `fixed(${ENERGY}, 1) + ' kWh'`, '18.4 kWh'],
        ['Time', "formatDuration(time.ms - data.session.startedAt, 'mm:ss')", '07:28'],
        ['Cost', `fixed(${ENERGY} * ${PRICE}, 2) + ' €'`, '7.18 €'],
      ] as const
    ).flatMap(([label, expr, design], i) => {
      const x = 64 + (i % 2) * 344;
      const y = 780 + Math.floor(i / 2) * 140;
      return [
        group(
          `n_stat${i}`,
          { x, y, width: 328, height: 124, cornerRadius: 24, fill: tok('color.surfaceRaised') },
          [
            text(`n_stat${i}Label`, { x: 28, y: 20, text: label, fontSize: 22, color: muted }),
            text(`n_stat${i}Value`, {
              x: 28,
              y: 54,
              text: bind(expr, design),
              fontSize: 40,
              fontWeight: 700,
              tabularNumbers: true,
              color: strong,
            }),
          ],
        ),
      ];
    }),
    inst(
      'n_stop',
      'cmp_stdButton',
      { x: 160, y: 1080, width: 480, height: 96 },
      { label: 'Stop charging', variant: 'danger' },
      {
        triggers: [
          on('activated', [
            setData('data.session.energy', bind(ENERGY, 0)),
            navigate('scr_done', { transition: { kind: 'slideLeft', durationMs: 350 } }),
          ]),
        ],
      },
    ),
  ]);
}

function done(): Json {
  return screen('scr_done', 'Done', [W, H], tok('color.surface'), [
    ...brand(),
    ...steps(2),
    ...bigIcon('n_doneIcon', 'check', tok('color.success')),
    text('n_doneTitle', {
      y: 690,
      width: W,
      text: 'Thank you',
      fontSize: 52,
      fontWeight: 700,
      alignH: 'center',
      color: strong,
    }),
    group(
      'n_receipt',
      {
        x: 120,
        y: 780,
        width: 560,
        height: 180,
        cornerRadius: 24,
        fill: tok('color.surfaceRaised'),
      },
      [
        text('n_receiptEnergy', {
          x: 32,
          y: 32,
          text: bind("'Energy  ' + fixed(data.session.energy, 1) + ' kWh'", 'Energy  32.6 kWh'),
          fontSize: 30,
          fontWeight: 600,
          tabularNumbers: true,
          color: strong,
        }),
        text('n_receiptCost', {
          x: 32,
          y: 96,
          text: bind(`'Paid  ' + fixed(data.session.energy * ${PRICE}, 2) + ' €'`, 'Paid  12.71 €'),
          fontSize: 30,
          fontWeight: 600,
          tabularNumbers: true,
          color: strong,
        }),
      ],
    ),
    text('n_unplug', {
      y: 1000,
      width: W,
      text: 'You can unplug your car now.',
      fontSize: 26,
      alignH: 'center',
      color: muted,
    }),
    inst(
      'n_again',
      'cmp_stdButton',
      { x: 160, y: 1080, width: 480, height: 96 },
      { label: 'New session', variant: 'secondary' },
      {
        triggers: [
          on('activated', [
            navigate('scr_plugIn', {
              mode: 'reset',
              transition: { kind: 'fade', durationMs: 300 },
            }),
          ]),
        ],
      },
    ),
  ]);
}

export function charger(): StarterContent {
  return {
    screens: [plugIn(), charging(), done()],
    data: [
      dataDoc('ds_session', 'session', {
        power: signal('randomWalk', 132, 154, 1000, 148, { stepPerSec: 4, seed: 11 }),
        startSoc: value('number', 37),
        startedAt: value('number', 0),
        energy: value('number', 32.6),
      }),
    ],
    tokens: {
      'charge.band': { type: 'color', values: { day: '#0A2540FF', night: '#05101CFF' } },
      'charge.onBand': { type: 'color', values: { day: '#FFFFFFFF', night: '#E8EDF3FF' } },
    },
  };
}
