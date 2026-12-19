/**
 * Smart thermostat on a round 480 × 480 display: the set temperature on a dial whose color runs
 * from cool to warm, the room temperature, heat, cool or auto, and plus and minus.
 */
import {
  angleOf,
  arc,
  autoGroup,
  bind,
  conic,
  dataDoc,
  ellipse,
  group,
  icon,
  on,
  pressable,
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
import type { IconName } from './icons';
import type { StarterContent } from './types';

const S = 480;
const C = S / 2;
const SET = 'data.home.target';
const strong = tok('color.onSurface');
const muted = tok('color.onSurfaceMuted');
const MODES: { key: string; label: string; icon: IconName }[] = [
  { key: 'heat', label: 'Heat', icon: 'flame' },
  { key: 'auto', label: 'Auto', icon: 'leaf' },
  { key: 'cool', label: 'Cool', icon: 'snowflake' },
];

function step(id: string, x: number, name: IconName, delta: number): Json {
  return group(
    id,
    { x, y: 214, width: 52, height: 52, cornerRadius: 26, fill: tok('color.surfaceRaised') },
    [icon(`${id}Icon`, name, 14, 14, 24, strong)],
    {
      behaviors: pressable,
      triggers: [
        on('click', [setData(SET, bind(`clamp(${SET} ${delta > 0 ? '+' : '-'} 0.5, 12, 28)`, 21))]),
      ],
    },
  );
}

export function thermostat(): StarterContent {
  const dial: Json[] = [
    ellipse('n_face', {
      width: S,
      height: S,
      fill: {
        type: 'radial',
        center: [0.5, 0.45],
        radius: 0.6,
        stops: [
          { at: 0, color: tok('thermo.faceCenter') },
          { at: 1, color: tok('color.surface') },
        ],
      },
    }),
    ticks('n_tick', C, C, 214, -140, 140, 56, {
      width: 2,
      length: 10,
      color: tok('color.outline'),
      majorEvery: 4,
      majorLength: 16,
    }),
    arc('n_track', {
      x: 36,
      y: 36,
      width: S - 72,
      height: S - 72,
      startAngle: -140,
      endAngle: 140,
      thickness: 14,
      color: tok('color.track'),
      cap: 'round',
    }),
    arc('n_value', {
      x: 36,
      y: 36,
      width: S - 72,
      height: S - 72,
      startAngle: -140,
      endAngle: bind(angleOf(SET, 12, 28, -140, 140), 35),
      thickness: 14,
      cap: 'round',
      color: conic(
        -140,
        [0, tok('thermo.cool')],
        [0.5, tok('thermo.mild')],
        [0.78, tok('thermo.warm')],
        [1, tok('thermo.warm')],
      ),
      glow: 18,
    }),
    text('n_setLabel', {
      y: 118,
      width: S,
      text: 'Set to',
      fontSize: 20,
      alignH: 'center',
      color: muted,
    }),
    text('n_set', {
      x: 120,
      y: 150,
      width: 240,
      height: 130,
      text: bind(`fixed(${SET}, 1)`, '21.5'),
      fontSize: 110,
      fontWeight: 300,
      letterSpacing: -2,
      tabularNumbers: true,
      alignH: 'center',
      alignV: 'middle',
      color: strong,
    }),
    text('n_room', {
      y: 286,
      width: S,
      text: bind("'Room ' + fixed(data.home.room, 1) + ' °C'", 'Room 19.8 °C'),
      fontSize: 20,
      alignH: 'center',
      tabularNumbers: true,
      color: muted,
    }),
    step('n_down', 60, 'minus', -1),
    step('n_up', S - 112, 'plus', 1),
  ];

  const modes = MODES.map((m, i) =>
    group(
      `n_${m.key}`,
      {
        x: 120 + i * 84,
        y: 340,
        width: 72,
        height: 72,
        cornerRadius: 36,
        fill: tok('color.surfaceRaised'),
      },
      [
        icon(`n_${m.key}Icon`, m.icon, 22, 14, 28, muted),
        text(`n_${m.key}Label`, {
          y: 46,
          width: 72,
          text: m.label,
          fontSize: 13,
          fontWeight: 600,
          alignH: 'center',
          color: muted,
        }),
      ],
      { behaviors: pressable, triggers: [on('click', [setData('data.home.mode', m.key)])] },
    ),
  );

  const home = screen('scr_thermostat', 'Thermostat', [S, S], '#000000FF', [...dial, ...modes], {
    stateGroups: [
      autoGroup(
        'sg_mode',
        'mode',
        MODES.map((m, i) => ({
          name: m.key,
          ...(i > 0 ? { when: `data.home.mode == '${m.key}'` } : {}),
          overrides: [
            set(`n_${m.key}`, 'fill', tok('color.accentSubtle')),
            set(
              `n_${m.key}Icon`,
              m.icon === 'flame' || m.icon === 'snowflake' || m.icon === 'leaf' ? 'stroke' : 'fill',
              tok('color.accent'),
            ),
            set(`n_${m.key}Label`, 'color', tok('color.accent')),
          ],
        })),
      ),
    ],
  });

  return {
    screens: [home],
    data: [
      dataDoc('ds_home', 'home', {
        target: value('number', 21.5),
        mode: value('string', 'heat'),
        room: signal('sine', 19.4, 20.2, 60000, 19.8),
      }),
    ],
    tokens: {
      'thermo.faceCenter': { type: 'color', values: { day: '#FFFFFFFF', night: '#1A2230FF' } },
      'thermo.cool': { type: 'color', values: { day: '#1C7CF2FF', night: '#4DAFFFFF' } },
      'thermo.mild': { type: 'color', values: { day: '#E0A100FF', night: '#FFC857FF' } },
      'thermo.warm': { type: 'color', values: { day: '#E4572EFF', night: '#FF6B4AFF' } },
    },
  };
}
