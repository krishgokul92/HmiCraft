/**
 * Machine panel 1024 × 600 for a packaging line: a status bar that says whether the line runs,
 * the parts made against the shift target, line speed, temperature and pressure, alarms, and
 * Start, Stop and Reset with big targets. A timer counts parts while the line runs.
 * `data.line.online` says that the machine answers; until then the panel shows `--`.
 */
import {
  autoGroup,
  bind,
  clock,
  dataDoc,
  ellipse,
  group,
  icon,
  inst,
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
import type { IconName } from './icons';
import type { StarterContent } from './types';

const W = 1024;
const H = 600;
const strong = tok('color.onSurface');
const muted = tok('color.onSurfaceMuted');
const TARGET = 15000;

/** What the machine says; `silent` while it does not answer. */
const said = (expr: string, silent: string | number): Json =>
  bind(
    `data.line.online ? ${expr} : ${typeof silent === 'number' ? silent : `'${silent}'`}`,
    silent,
  );

const panel = (id: string, x: number, y: number, w: number, h: number, children: Json[]): Json =>
  group(
    id,
    {
      x,
      y,
      width: w,
      height: h,
      cornerRadius: 16,
      fill: tok('color.surfaceRaised'),
      stroke: tok('color.divider'),
      strokeWidth: 1,
    },
    children,
  );

const small = (id: string, x: number, y: number, words: string): Json =>
  text(id, { x, y, text: words, fontSize: 15, fontWeight: 600, letterSpacing: 1.5, color: muted });

function bigButton(
  id: string,
  x: number,
  label: string,
  name: IconName,
  fill: Json,
  ink: Json,
  actions: Json[],
): Json {
  return group(
    id,
    { x, y: 492, width: 300, height: 88, cornerRadius: 18, fill },
    [
      icon(`${id}Icon`, name, 84, 26, 36, ink),
      text(`${id}Label`, {
        x: 132,
        y: 28,
        text: label,
        fontSize: 26,
        fontWeight: 700,
        letterSpacing: 1,
        color: ink,
      }),
    ],
    { behaviors: pressable, triggers: [on('click', actions)] },
  );
}

function reading(
  id: string,
  x: number,
  label: string,
  expr: string,
  unit: string,
  fraction: string,
): Json {
  return panel(id, x, 236, 230, 124, [
    small(`${id}Label`, 20, 18, label),
    text(`${id}Value`, {
      x: 20,
      y: 42,
      text: bind(expr, '--'),
      fontSize: 38,
      fontWeight: 700,
      tabularNumbers: true,
      color: strong,
    }),
    text(`${id}Unit`, {
      x: 150,
      y: 56,
      width: 60,
      text: unit,
      fontSize: 18,
      alignH: 'right',
      color: muted,
    }),
    rect(`${id}Track`, {
      x: 20,
      y: 100,
      width: 190,
      height: 6,
      cornerRadius: 3,
      fill: tok('color.track'),
    }),
    rect(`${id}Fill`, {
      x: 20,
      y: 100,
      width: bind(`190 * clamp(${fraction}, 0, 1)`, 0),
      height: 6,
      cornerRadius: 3,
      fill: tok('color.accent'),
    }),
  ]);
}

export function machinePanel(): StarterContent {
  const statusBar: Json[] = [
    rect('n_bar', { width: W, height: 64, fill: tok('machine.bar') }),
    text('n_line', {
      x: 24,
      y: 18,
      text: 'Line 3 · Packaging',
      fontSize: 22,
      fontWeight: 700,
      color: tok('machine.onBar'),
    }),
    group(
      'n_state',
      { x: 412, y: 14, width: 200, height: 36, cornerRadius: 18, fill: tok('machine.go') },
      [
        ellipse('n_stateDot', {
          x: 18,
          y: 12,
          width: 12,
          height: 12,
          fill: tok('machine.onSuccess'),
        }),
        text('n_stateText', {
          x: 40,
          y: 7,
          width: 150,
          text: 'RUNNING',
          fontSize: 17,
          fontWeight: 700,
          letterSpacing: 2,
          color: tok('machine.onSuccess'),
        }),
      ],
    ),
    text('n_shift', {
      x: 660,
      y: 20,
      text: 'Shift B · Operator 14',
      fontSize: 17,
      color: tok('machine.onBarMuted'),
    }),
    clock('n_clock', {
      x: W - 120,
      y: 18,
      width: 96,
      fontSize: 22,
      fontWeight: 700,
      alignH: 'right',
      color: tok('machine.onBar'),
    }),
  ];

  const production = panel('n_production', 24, 88, 488, 132, [
    small('n_producedLabel', 24, 18, 'PARTS THIS SHIFT'),
    text('n_produced', {
      x: 24,
      y: 42,
      text: said('formatNumber(data.line.count)', '--'),
      fontSize: 52,
      fontWeight: 700,
      tabularNumbers: true,
      color: strong,
    }),
    text('n_target', {
      x: 264,
      y: 64,
      width: 200,
      text: bind(`'of ' + formatNumber(${TARGET})`, 'of 15,000'),
      fontSize: 20,
      alignH: 'right',
      color: muted,
    }),
    inst(
      'n_progress',
      'cmp_stdProgressBar',
      { x: 24, y: 106, width: 440 },
      { value: said(`100 * data.line.count / ${TARGET}`, 0), tone: 'success' },
    ),
  ]);

  const speed = panel('n_speedPanel', 536, 88, 464, 132, [
    small('n_speedLabel', 24, 18, 'LINE SPEED'),
    text('n_speedValue', {
      x: 24,
      y: 42,
      text: said("fixed(data.line.speed, 0) + ' /min'", '-- /min'),
      fontSize: 40,
      fontWeight: 700,
      tabularNumbers: true,
      color: strong,
    }),
    inst(
      'n_speedSlider',
      'cmp_stdSlider',
      { x: 16, y: 82, width: 432, height: 44 },
      { value: said('data.line.speed', 10), min: 10, max: 60, step: 1 },
      { triggers: [on('valueChanged', [setData('data.line.speed', bind('event.value', 42))])] },
    ),
  ]);

  const readings = [
    reading(
      'n_temp',
      24,
      'SEAL TEMPERATURE',
      'fixed(data.line.temperature, 0)',
      '°C',
      '(data.line.temperature - 120) / 80',
    ),
    reading(
      'n_pressure',
      278,
      'AIR PRESSURE',
      'fixed(data.line.pressure, 1)',
      'bar',
      'data.line.pressure / 8',
    ),
  ];

  const alarms = panel('n_alarms', 536, 236, 464, 236, [
    small('n_alarmsLabel', 24, 18, 'ALARMS'),
    group(
      'n_alarmRows',
      { width: 464, height: 236, visible: bind('data.line.online ? true : false', false) },
      [
        ...(
          [
            ['warning', 'color.warning', 'Film roll below 15 %', '10:12'],
            ['bell', 'color.onSurfaceMuted', 'Guard door B opened', '09:47'],
            ['check', 'color.success', 'Cleaning cycle done', '08:30'],
          ] as const
        ).flatMap(([name, color, words, at], i) => [
          icon(`n_alarm${i}Icon`, name as IconName, 24, 52 + i * 58, 28, tok(color)),
          text(`n_alarm${i}Text`, {
            x: 68,
            y: 54 + i * 58,
            text: words,
            fontSize: 19,
            fontWeight: 500,
            color: strong,
          }),
          text(`n_alarm${i}Time`, {
            x: 340,
            y: 56 + i * 58,
            width: 100,
            text: at,
            fontSize: 17,
            alignH: 'right',
            color: muted,
          }),
          ...(i < 2
            ? [
                rect(`n_alarm${i}Line`, {
                  x: 24,
                  y: 96 + i * 58,
                  width: 416,
                  height: 1,
                  fill: tok('color.divider'),
                }),
              ]
            : []),
        ]),
      ],
    ),
  ]);

  const oee = panel('n_oee', 24, 376, 488, 96, [
    small('n_oeeLabel', 24, 18, 'EFFECTIVENESS'),
    text('n_oeeValue', {
      x: 24,
      y: 40,
      text: bind("fixed(data.line.effectiveness, 0) + ' %'", '-- %'),
      fontSize: 34,
      fontWeight: 700,
      color: strong,
    }),
    small('n_scrapLabel', 200, 18, 'SCRAP'),
    text('n_scrapValue', {
      x: 200,
      y: 40,
      text: bind("fixed(data.line.scrap, 1) + ' %'", '-- %'),
      fontSize: 34,
      fontWeight: 700,
      color: strong,
    }),
    small('n_stopsLabel', 340, 18, 'STOPS'),
    text('n_stopsValue', {
      x: 340,
      y: 40,
      text: bind('fixed(data.line.stops, 0)', '--'),
      fontSize: 34,
      fontWeight: 700,
      color: strong,
    }),
  ]);

  const buttons = [
    bigButton('n_start', 24, 'START', 'play', tok('machine.go'), tok('machine.onSuccess'), [
      setData('data.line.running', true),
    ]),
    bigButton('n_stop', 362, 'STOP', 'stop', tok('color.danger'), tok('color.onDanger'), [
      setData('data.line.running', false),
    ]),
    bigButton('n_reset', 700, 'RESET', 'reset', tok('color.surfaceRaised'), strong, [
      setData('data.line.count', 0),
    ]),
  ];

  const main = screen(
    'scr_panel',
    'Panel',
    [W, H],
    tok('color.surface'),
    [...statusBar, production, speed, ...readings, alarms, oee, ...buttons],
    {
      stateGroups: [
        autoGroup('sg_line', 'line', [
          { name: 'running', overrides: [] },
          {
            name: 'silent',
            when: '!data.line.online || data.line.running == null',
            overrides: [
              set('n_state', 'fill', tok('machine.silent')),
              set('n_stateText', 'text', '--'),
              set('n_stateText', 'color', tok('machine.onBar')),
              set('n_stateDot', 'fill', tok('machine.onBarMuted')),
            ],
          },
          {
            name: 'stopped',
            when: '!data.line.running',
            overrides: [
              set('n_state', 'fill', tok('color.danger')),
              set('n_stateText', 'text', 'STOPPED'),
              set('n_stateText', 'color', tok('color.onDanger')),
              set('n_stateDot', 'fill', tok('color.onDanger')),
              set('n_start', 'opacity', 1),
              set('n_stop', 'opacity', 0.4),
            ],
          },
        ]),
      ],
      triggers: [
        // Parts are counted once a second while the line runs, about line speed per minute.
        on('created', [{ action: 'startTimer', name: 'count', delayMs: 1000, repeat: true }]),
        on(
          'timer',
          [
            {
              action: 'if',
              when: 'data.line.online && data.line.running',
              then: [
                setData(
                  'data.line.count',
                  bind('data.line.count + round(data.line.speed / 60 * 10) / 10'),
                ),
              ],
            },
          ],
          { timer: 'count' },
        ),
      ],
    },
  );

  return {
    screens: [main],
    data: [
      dataDoc('ds_line', 'line', {
        online: signal('constant', 1, 1, 1000, 1),
        running: value('boolean', true),
        count: value('number', 12480),
        speed: value('number', 42),
        temperature: signal('randomWalk', 158, 172, 1000, 164, { stepPerSec: 1.5, seed: 3 }),
        pressure: signal('sine', 5.4, 6.2, 12000, 5.8),
        effectiveness: signal('constant', 87, 87, 1000, 87),
        scrap: signal('constant', 0.6, 0.6, 1000, 0.6),
        stops: signal('constant', 3, 3, 1000, 3),
      }),
    ],
    tokens: {
      'machine.bar': { type: 'color', values: { day: '#1B2430FF', night: '#05080CFF' } },
      'machine.onBar': { type: 'color', values: { day: '#FFFFFFFF', night: '#E8EDF3FF' } },
      'machine.go': { type: 'color', values: { day: '#147A40FF', night: '#45D48FFF' } },
      'machine.silent': { type: 'color', values: { day: '#3A4656FF', night: '#1C2530FF' } },
      'machine.onSuccess': { type: 'color', values: { day: '#FFFFFFFF', night: '#04150CFF' } },
      'machine.onBarMuted': { type: 'color', values: { day: '#B8C2CEFF', night: '#8E99A8FF' } },
    },
  };
}
