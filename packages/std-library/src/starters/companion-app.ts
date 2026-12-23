/**
 * Car companion app 412 × 915 on a phone: the car's charge in a ring, range and charging, lock
 * and unlock, climate before you leave, and where it is parked. Each big button works in Play.
 * `data.car.online` says that the car answers; until then the app shows `--`.
 */
import {
  angleOf,
  arc,
  bind,
  dataDoc,
  ellipse,
  group,
  icon,
  linear,
  on,
  path,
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

const W = 412;
const H = 915;
const strong = tok('color.onSurface');
const muted = tok('color.onSurfaceMuted');

/** What the car says with a yes or no in `field`, and `silent` while it does not answer. */
const said = (field: string, yes: string, no: string, silent: string): Json =>
  bind(`data.car.online && ${field} != null ? (${field} ? ${yes} : ${no}) : '${silent}'`, silent);

/** A square action: lit while `field` is true; a tap flips it. Two icons for off and on. */
function action(
  id: string,
  x: number,
  label: Json | string,
  off: IconName,
  onIcon: IconName,
  field: string,
): Json {
  const isOn = `data.car.online && ${field}`;
  return group(
    id,
    { x, y: 520, width: 108, height: 116, cornerRadius: 28, fill: tok('color.surfaceRaised') },
    [
      rect(`${id}Lit`, {
        width: 108,
        height: 116,
        cornerRadius: 28,
        fill: tok('color.accent'),
        opacity: bind(`${isOn} ? 1 : 0`, 0),
      }),
      icon(`${id}Off`, off, 38, 24, 32, strong, { visible: bind(`!(${isOn})`, true) }),
      icon(`${id}On`, onIcon, 38, 24, 32, tok('color.onAccent'), { visible: bind(isOn, false) }),
      ...([false, true] as const).map((lit) =>
        text(`${id}Label${lit ? 'On' : 'Off'}`, {
          y: 74,
          width: 108,
          text: label,
          fontSize: 15,
          fontWeight: 600,
          alignH: 'center',
          color: lit ? tok('color.onAccent') : strong,
          visible: bind(lit ? isOn : `!(${isOn})`, !lit),
        }),
      ),
    ],
    { behaviors: pressable, triggers: [on('click', [setData(field, null, { op: 'toggle' })])] },
  );
}

export function companionApp(): StarterContent {
  const header: Json[] = [
    text('n_hello', { x: 24, y: 56, text: 'My car', fontSize: 34, fontWeight: 700, color: strong }),
    text('n_status', {
      x: 24,
      y: 104,
      text: said('data.car.locked', "'Locked · Parked'", "'Unlocked · Parked'", '--'),
      fontSize: 17,
      color: muted,
    }),
    ellipse('n_avatar', {
      x: W - 72,
      y: 56,
      width: 48,
      height: 48,
      fill: tok('color.accentSubtle'),
    }),
    text('n_initials', {
      x: W - 72,
      y: 56,
      width: 48,
      height: 48,
      text: 'AK',
      fontSize: 18,
      fontWeight: 700,
      alignH: 'center',
      alignV: 'middle',
      color: tok('app.accentText'),
    }),
  ];

  const charge: Json[] = [
    arc('n_chargeTrack', {
      x: 66,
      y: 150,
      width: 280,
      height: 280,
      startAngle: 0,
      endAngle: 360,
      thickness: 20,
      color: tok('color.track'),
    }),
    arc('n_chargeValue', {
      x: 66,
      y: 150,
      width: 280,
      height: 280,
      startAngle: 0,
      endAngle: bind(angleOf('data.car.battery', 0, 100, 0, 360), 0),
      thickness: 20,
      cap: 'round',
      color: linear(90, [0, tok('color.success')], [1, tok('color.accent')]),
    }),
    icon('n_chargeIcon', 'bolt', 192, 218, 28, tok('color.success'), {
      visible: bind('data.car.online && data.car.charging', false),
    }),
    text('n_chargePercent', {
      x: 66,
      y: 246,
      width: 280,
      text: bind("fixed(data.car.battery, 0) + '%'", '--%'),
      fontSize: 64,
      fontWeight: 700,
      tabularNumbers: true,
      alignH: 'center',
      color: strong,
    }),
    text('n_chargeRange', {
      x: 66,
      y: 330,
      width: 280,
      text: bind("formatNumber(data.car.battery * 5.3) + ' km'", '-- km'),
      fontSize: 20,
      fontWeight: 500,
      tabularNumbers: true,
      alignH: 'center',
      color: muted,
    }),
    text('n_chargeState', {
      x: 24,
      y: 452,
      width: W - 48,
      text: said(
        'data.car.charging',
        "'Charging · ' + fixed(data.car.power, 0) + ' kW'",
        "'Not charging'",
        '--',
      ),
      fontSize: 17,
      fontWeight: 500,
      alignH: 'center',
      color: tok('app.positive'),
    }),
  ];

  const actions: Json[] = [
    action(
      'n_lock',
      24,
      said('data.car.locked', "'Locked'", "'Unlocked'", 'Lock'),
      'unlock',
      'lock',
      'data.car.locked',
    ),
    action('n_climate', 152, 'Climate', 'fan', 'fan', 'data.car.climate'),
    action('n_horn', 280, 'Lights', 'lowBeam', 'lowBeam', 'data.car.flash'),
  ];

  const climateCard = group(
    'n_climateCard',
    {
      x: 24,
      y: 664,
      width: W - 48,
      height: 92,
      cornerRadius: 24,
      fill: tok('color.surfaceRaised'),
    },
    [
      icon('n_climateIcon', 'temperature', 20, 30, 32, tok('color.accent')),
      text('n_climateText', {
        x: 64,
        y: 20,
        text: said(
          'data.car.climate',
          "'Warming to 21 °C'",
          "'Inside ' + fixed(data.car.inside, 0) + ' °C'",
          'Inside -- °C',
        ),
        fontSize: 19,
        fontWeight: 600,
        color: strong,
      }),
      text('n_climateHint', {
        x: 64,
        y: 50,
        text: bind(
          "data.car.online && data.car.climate ? 'Ready in a few minutes' : 'Tap Climate to warm it up'",
          'Tap Climate to warm it up',
        ),
        fontSize: 15,
        color: muted,
      }),
    ],
  );

  const mapCard = group(
    'n_mapCard',
    {
      x: 24,
      y: 772,
      width: W - 48,
      height: 112,
      cornerRadius: 24,
      fill: tok('app.map'),
      clip: true,
    },
    [
      path('n_mapStreets', {
        width: W - 48,
        height: 112,
        viewBox: [0, 0, 364, 112],
        d: 'M0 30 L364 50 M0 86 L364 70 M120 0 L100 112 M260 0 L290 112',
        stroke: tok('app.street'),
        strokeWidth: 8,
        fill: null,
      }),
      icon('n_mapPin', 'pin', 166, 24, 40, tok('color.accent'), { fill: tok('color.accent') }),
      group(
        'n_mapLabel',
        {
          x: 16,
          y: 64,
          width: 196,
          height: 36,
          cornerRadius: 18,
          fill: tok('color.surfaceRaised'),
        },
        [
          text('n_mapText', {
            x: 14,
            y: 8,
            text: 'Central Garage · 450 m',
            fontSize: 14,
            fontWeight: 600,
            color: strong,
          }),
        ],
      ),
    ],
  );

  const app = screen('scr_app', 'Car', [W, H], tok('color.surface'), [
    ...header,
    ...charge,
    ...actions,
    climateCard,
    mapCard,
  ]);

  return {
    screens: [app],
    data: [
      dataDoc('ds_car', 'car', {
        online: signal('constant', 1, 1, 1000, 1),
        battery: signal('ramp', 68, 100, 600000, 68),
        power: signal('constant', 11, 11, 1000, 11),
        inside: signal('constant', 9, 9, 1000, 9),
        charging: value('boolean', true),
        locked: value('boolean', true),
        climate: value('boolean', false),
        flash: value('boolean', false),
      }),
    ],
    tokens: {
      'app.accentText': { type: 'color', values: { day: '#0853B0FF', night: '#4DAFFFFF' } },
      'app.positive': { type: 'color', values: { day: '#12703BFF', night: '#45D48FFF' } },
      'app.map': { type: 'color', values: { day: '#E3EAF2FF', night: '#14202EFF' } },
      'app.street': { type: 'color', values: { day: '#FFFFFFFF', night: '#22344AFF' } },
    },
  };
}
