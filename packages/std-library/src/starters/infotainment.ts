/**
 * Center display 1920 × 1080: a shell with a side bar and a navigator for four pages. Home holds
 * a route card, what is playing, the car and four quick switches; Media a player and a track
 * list; Climate both temperatures, the fan and switches; Settings theme, units and brightness.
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
  linear,
  navigate,
  navigatorNode,
  on,
  path,
  pressable,
  radial,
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

const W = 1920;
const H = 1080;
const BAR = 128;
const PW = W - BAR;
const muted = tok('color.onSurfaceMuted');
const strong = tok('color.onSurface');

const PAGES: { id: string; key: string; icon: IconName; label: string }[] = [
  { id: 'scr_home', key: 'home', icon: 'home', label: 'Home' },
  { id: 'scr_media', key: 'media', icon: 'music', label: 'Media' },
  { id: 'scr_climate', key: 'climate', icon: 'fan', label: 'Climate' },
  { id: 'scr_settings', key: 'settings', icon: 'settings', label: 'Settings' },
];

const card = (
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  children: Json[],
  extra: Json = {},
) =>
  group(
    id,
    {
      x,
      y,
      width: w,
      height: h,
      fill: tok('color.surfaceRaised'),
      cornerRadius: 32,
      stroke: tok('color.divider'),
      strokeWidth: 1,
      clip: true,
    },
    children,
    extra,
  );

const heading = (id: string, x: number, y: number, words: string, size = 26): Json =>
  text(id, { x, y, text: words, fontSize: size, fontWeight: 600, color: strong });

const caption = (id: string, x: number, y: number, words: Json | string, more: Json = {}): Json =>
  text(id, { x, y, text: words, fontSize: 22, color: muted, ...more });

/** A round button with an icon; `actions` run on click. */
function roundButton(
  id: string,
  x: number,
  y: number,
  size: number,
  name: IconName,
  actions: Json[],
  primary = false,
  /** A second icon, shown instead of the first while this expression holds. */
  alt?: { name: IconName; when: string },
): Json {
  const glyph = Math.round(size * 0.42);
  const color = primary ? tok('color.onAccent') : strong;
  const at = (size - glyph) / 2;
  return group(
    id,
    {
      x,
      y,
      width: size,
      height: size,
      cornerRadius: size / 2,
      fill: primary ? tok('color.accent') : tok('color.surfaceRaised'),
      stroke: primary ? null : tok('color.outline'),
      strokeWidth: primary ? 0 : 1.5,
    },
    alt === undefined
      ? [icon(`${id}Icon`, name, at, at, glyph, color)]
      : [
          icon(`${id}Icon`, name, at, at, glyph, color, { visible: bind(`!(${alt.when})`, false) }),
          icon(`${id}Alt`, alt.name, at, at, glyph, color, { visible: bind(alt.when, true) }),
        ],
    { behaviors: pressable, triggers: [on('click', actions)] },
  );
}

/** A square switch tile: lit while `field` is true; a tap flips it. */
function quickTile(
  id: string,
  x: number,
  y: number,
  name: IconName,
  label: string,
  field: string,
): Json {
  return group(
    id,
    { x, y, width: 196, height: 132, cornerRadius: 28, fill: tok('color.surfaceRaised') },
    [
      rect(`${id}Lit`, {
        width: 196,
        height: 132,
        cornerRadius: 28,
        fill: tok('color.accentSubtle'),
        stroke: tok('color.accent'),
        strokeWidth: 2,
        opacity: bind(`${field} ? 1 : 0`, 0),
      }),
      icon(`${id}Icon`, name, 28, 26, 40, tok('color.accent')),
      text(`${id}Label`, {
        x: 28,
        y: 82,
        text: label,
        fontSize: 22,
        fontWeight: 500,
        color: strong,
      }),
    ],
    { behaviors: pressable, triggers: [on('click', [setData(field, null, { op: 'toggle' })])] },
  );
}

function page(id: string, name: string, title: string, children: Json[], extra: Json = {}): Json {
  return screen(
    id,
    name,
    [PW, H],
    tok('color.surface'),
    [
      text('n_title', { x: 64, y: 56, text: title, fontSize: 44, fontWeight: 600, color: strong }),
      ...children,
    ],
    extra,
  );
}

// ---- shell ------------------------------------------------------------------------------------

function shell(): Json {
  const items = PAGES.map((p, i) =>
    group(
      `n_nav${i}`,
      { x: 0, y: 200 + i * 148, width: BAR, height: 120 },
      [
        rect(`n_nav${i}Lit`, {
          x: 24,
          y: 8,
          width: 80,
          height: 80,
          cornerRadius: 24,
          fill: tok('color.accentSubtle'),
          opacity: bind(`data.ui.page == '${p.key}' ? 1 : 0`, i === 0 ? 1 : 0),
        }),
        icon(`n_nav${i}Icon`, p.icon, 44, 28, 40, muted),
        text(`n_nav${i}Label`, {
          y: 94,
          width: BAR,
          text: p.label,
          fontSize: 18,
          fontWeight: 500,
          alignH: 'center',
          color: muted,
        }),
      ],
      {
        behaviors: pressable,
        triggers: [
          on('click', [
            setData('data.ui.page', p.key),
            navigate(p.id, {
              host: 'n_pages',
              mode: 'reset',
              transition: { kind: 'fade', durationMs: 220 },
            }),
          ]),
        ],
      },
    ),
  );
  return screen(
    'scr_shell',
    'Shell',
    [W, H],
    tok('color.surface'),
    [
      rect('n_bar', { width: BAR, height: H, fill: tok('info.bar') }),
      rect('n_barEdge', { x: BAR - 1, width: 1, height: H, fill: tok('color.divider') }),
      clock('n_clock', {
        y: 48,
        width: BAR,
        fontSize: 30,
        fontWeight: 600,
        alignH: 'center',
        color: strong,
      }),
      ...items,
      navigatorNode('n_pages', { x: BAR, width: PW, height: H, initialScreen: 'scr_home' }),
      // Brightness (Settings) dims everything a little.
      rect('n_dim', {
        width: W,
        height: H,
        fill: '#000000FF',
        hitTest: 'never',
        opacity: bind('(100 - data.ui.brightness) / 150', 0),
      }),
      text('n_status', {
        x: W - 360,
        y: 56,
        width: 300,
        text: bind(
          "fixed(data.climate.outside, 0) + ' °C   ' + fixed(data.car.battery, 0) + ' %'",
          '14 °C   78 %',
        ),
        fontSize: 26,
        fontWeight: 500,
        alignH: 'right',
        tabularNumbers: true,
        color: strong,
      }),
    ],
    {
      stateGroups: [
        autoGroup(
          'sg_page',
          'page',
          PAGES.map((p, i) => ({
            name: p.key,
            ...(i > 0 ? { when: `data.ui.page == '${p.key}'` } : {}),
            overrides: [
              set(`n_nav${i}Icon`, 'stroke', tok('color.accent')),
              set(`n_nav${i}Icon`, 'fill', i === 2 ? tok('color.accent') : null),
              set(`n_nav${i}Label`, 'color', strong),
            ],
          })),
        ),
      ],
    },
  );
}

// ---- home -------------------------------------------------------------------------------------

function routeCard(): Json {
  return card('n_route', 64, 150, 1040, 600, [
    rect('n_map', {
      width: 1040,
      height: 600,
      fill: radial([0.6, 0.45], 0.8, [0, tok('info.mapLight')], [1, tok('info.mapDark')]),
    }),
    path('n_streets', {
      width: 1040,
      height: 600,
      viewBox: [0, 0, 1040, 600],
      d: 'M0 120 L1040 70 M0 300 L1040 340 M0 470 L1040 520 M140 0 L220 600 M420 0 L380 600 M690 0 L760 600 M900 0 L960 600 M0 40 L300 600 M560 0 L1040 420',
      stroke: tok('info.street'),
      strokeWidth: 10,
      lineCap: 'round',
      fill: null,
    }),
    path('n_routeLine', {
      width: 1040,
      height: 600,
      viewBox: [0, 0, 1040, 600],
      d: 'M250 420 L380 300 L720 325 L760 150',
      stroke: tok('color.accent'),
      strokeWidth: 12,
      lineCap: 'round',
      lineJoin: 'round',
      fill: null,
      glow: 18,
    }),
    ellipse('n_car', {
      x: 234,
      y: 404,
      width: 32,
      height: 32,
      fill: tok('color.accent'),
      stroke: '#FFFFFFFF',
      strokeWidth: 4,
    }),
    icon('n_pin', 'pin', 734, 96, 52, tok('color.warning'), { fill: tok('color.warning') }),
    group(
      'n_nextTurn',
      { x: 32, y: 32, width: 380, height: 120, cornerRadius: 24, fill: tok('info.glass') },
      [
        icon('n_turnIcon', 'turnArrow', 24, 28, 64, tok('color.accent')),
        text('n_turnDistance', {
          x: 108,
          y: 22,
          text: '300 m',
          fontSize: 40,
          fontWeight: 600,
          color: strong,
        }),
        caption('n_turnStreet', 108, 74, 'Harbour Street'),
      ],
    ),
    group(
      'n_eta',
      { x: 32, y: 488, width: 460, height: 80, cornerRadius: 24, fill: tok('info.glass') },
      [
        text('n_etaText', {
          x: 24,
          y: 22,
          text: 'Arrive 18:42  ·  24 min  ·  17 km',
          fontSize: 26,
          fontWeight: 500,
          color: strong,
        }),
      ],
    ),
  ]);
}

function mediaCard(x: number, y: number): Json {
  return card('n_mediaCard', x, y, 620, 288, [
    rect('n_cover', {
      x: 32,
      y: 32,
      width: 128,
      height: 128,
      cornerRadius: 20,
      fill: linear(45, [0, tok('info.coverA')], [1, tok('info.coverB')]),
    }),
    icon('n_coverIcon', 'music', 68, 68, 56, '#FFFFFFCC'),
    heading('n_songTitle', 192, 44, 'Night Drive', 30),
    caption('n_songArtist', 192, 90, 'Aurora Sky'),
    rect('n_songTrack', {
      x: 32,
      y: 196,
      width: 556,
      height: 6,
      cornerRadius: 3,
      fill: tok('color.track'),
    }),
    rect('n_songDone', {
      x: 32,
      y: 196,
      width: bind('556 * data.media.position', 250),
      height: 6,
      cornerRadius: 3,
      fill: tok('color.accent'),
    }),
    roundButton('n_prev', 340, 220, 52, 'previous', [
      setData('data.media.index', bind('max(0, data.media.index - 1)', 0)),
    ]),
    roundButton(
      'n_play',
      410,
      214,
      64,
      'play',
      [setData('data.media.playing', null, { op: 'toggle' })],
      true,
      {
        name: 'pause',
        when: 'data.media.playing',
      },
    ),
    roundButton('n_next', 492, 220, 52, 'next', [
      setData('data.media.index', bind('(data.media.index + 1) % count(data.media.tracks)', 0)),
    ]),
  ]);
}

function carCard(x: number, y: number): Json {
  return card('n_carCard', x, y, 620, 288, [
    icon('n_carIcon', 'car', 32, 36, 56, tok('color.accent')),
    heading('n_carTitle', 108, 46, 'Ready to drive', 30),
    caption(
      'n_carRange',
      108,
      92,
      bind("formatNumber(data.car.battery * 5.3) + ' km range'", '413 km range'),
    ),
    text('n_carBattery', {
      x: 32,
      y: 150,
      text: bind("fixed(data.car.battery, 0) + ' %'", '78 %'),
      fontSize: 64,
      fontWeight: 600,
      tabularNumbers: true,
      color: strong,
    }),
    rect('n_carTrack', {
      x: 32,
      y: 240,
      width: 556,
      height: 10,
      cornerRadius: 5,
      fill: tok('color.track'),
    }),
    rect('n_carFill', {
      x: 32,
      y: 240,
      width: bind('556 * data.car.battery / 100', 434),
      height: 10,
      cornerRadius: 5,
      fill: linear(0, [0, tok('color.success')], [1, tok('color.accent')]),
    }),
  ]);
}

function home(): Json {
  return page('scr_home', 'Home', 'Good evening', [
    caption(
      'n_date',
      64,
      116,
      bind("formatTime(time.now, 'dddd, D MMMM')", 'Thursday, 15 January'),
    ),
    routeCard(),
    mediaCard(1136, 150),
    carCard(1136, 462),
    quickTile('n_seatHeat', 64, 790, 'flame', 'Seat heat', 'data.quick.seatHeat'),
    quickTile('n_defrost', 284, 790, 'wind', 'Defrost', 'data.quick.defrost'),
    quickTile('n_fanTile', 504, 790, 'fan', 'Fan auto', 'data.climate.auto'),
    quickTile('n_lights', 724, 790, 'lowBeam', 'Lights', 'data.quick.lights'),
    card('n_temps', 964, 790, 792, 132, [
      icon('n_tempIcon', 'temperature', 32, 42, 48, tok('color.accent')),
      text('n_tempValue', {
        x: 104,
        y: 32,
        text: bind("fixed(data.climate.driver, 1) + ' °C'", '21.5 °C'),
        fontSize: 52,
        fontWeight: 600,
        tabularNumbers: true,
        color: strong,
      }),
      caption('n_tempText', 380, 52, 'Driver · Auto'),
    ]),
  ]);
}

// ---- media ------------------------------------------------------------------------------------

const TRACKS: [string, string, string][] = [
  ['Night Drive', 'Aurora Sky', '3:48'],
  ['Coastline', 'The Long Hours', '4:12'],
  ['Electric Blue', 'Mira Vale', '3:21'],
  ['Slow Lights', 'North of Ten', '5:02'],
  ['Open Road', 'Aurora Sky', '3:55'],
  ['Paper Moon', 'Juniper', '2:58'],
  ['Northbound', 'The Long Hours', '4:40'],
  ['Halo', 'Mira Vale', '3:33'],
];

function media(): Json {
  return page('scr_media', 'Media', 'Media', [
    rect('n_bigCover', {
      x: 64,
      y: 150,
      width: 520,
      height: 520,
      cornerRadius: 40,
      fill: linear(45, [0, tok('info.coverA')], [1, tok('info.coverB')]),
      glow: 30,
      glowStrength: 0.6,
    }),
    icon('n_bigCoverIcon', 'music', 244, 330, 160, '#FFFFFFB0'),
    text('n_title2', {
      x: 64,
      y: 712,
      width: 520,
      text: bind('data.media.tracks[data.media.index].title', 'Night Drive'),
      fontSize: 40,
      fontWeight: 600,
      color: strong,
    }),
    caption(
      'n_artist2',
      64,
      768,
      bind('data.media.tracks[data.media.index].artist', 'Aurora Sky'),
      { fontSize: 26 },
    ),
    rect('n_progressTrack', {
      x: 64,
      y: 836,
      width: 520,
      height: 8,
      cornerRadius: 4,
      fill: tok('color.track'),
    }),
    rect('n_progressDone', {
      x: 64,
      y: 836,
      width: bind('520 * data.media.position', 234),
      height: 8,
      cornerRadius: 4,
      fill: tok('color.accent'),
    }),
    roundButton('n_prev2', 160, 900, 88, 'previous', [
      setData('data.media.index', bind('max(0, data.media.index - 1)', 0)),
    ]),
    roundButton(
      'n_play2',
      280,
      888,
      112,
      'play',
      [setData('data.media.playing', null, { op: 'toggle' })],
      true,
      {
        name: 'pause',
        when: 'data.media.playing',
      },
    ),
    roundButton('n_next2', 424, 900, 88, 'next', [
      setData('data.media.index', bind('(data.media.index + 1) % count(data.media.tracks)', 0)),
    ]),
    text('n_upNext', {
      x: 680,
      y: 160,
      text: 'Up next',
      fontSize: 26,
      fontWeight: 600,
      color: muted,
    }),
    {
      id: 'n_trackList',
      type: 'repeater',
      name: 'trackList',
      template: 'cmp_stdListRow',
      itemParams: {
        title: bind('item.title', ''),
        subtitle: bind('item.artist', ''),
        value: bind('item.length', ''),
        selected: bind('index == data.media.index', false),
        showChevron: false,
      },
      props: {
        x: 680,
        y: 212,
        width: 1040,
        layout: 'stack',
        alignItems: 'stretch',
        items: bind('data.media.tracks', []),
      },
      triggers: [on('activated', [setData('data.media.index', bind('event.index', 0))])],
    },
  ]);
}

// ---- climate ----------------------------------------------------------------------------------

function tempZone(id: string, x: number, label: string, field: string, design: string): Json[] {
  return [
    caption(`${id}Label`, x, 190, label, { fontSize: 26, width: 420, alignH: 'center' }),
    text(`${id}Value`, {
      x,
      y: 240,
      width: 420,
      text: bind(`fixed(${field}, 1) + '°'`, design),
      fontSize: 140,
      fontWeight: 300,
      tabularNumbers: true,
      alignH: 'center',
      color: strong,
    }),
    roundButton(`${id}Down`, x + 70, 440, 104, 'minus', [
      setData(field, bind(`max(16, ${field} - 0.5)`, 21)),
    ]),
    roundButton(`${id}Up`, x + 246, 440, 104, 'plus', [
      setData(field, bind(`min(28, ${field} + 0.5)`, 21)),
    ]),
  ];
}

function climate(): Json {
  return page('scr_climate', 'Climate', 'Climate', [
    ...tempZone('n_driver', 120, 'Driver', 'data.climate.driver', '21.5°'),
    ...tempZone('n_passenger', PW - 540, 'Passenger', 'data.climate.passenger', '22.0°'),
    card('n_fanCard', 640, 190, 512, 360, [
      icon('n_fanIcon', 'fan', 216, 40, 80, tok('color.accent')),
      text('n_fanLevel', {
        y: 140,
        width: 512,
        text: bind("'Fan ' + fixed(data.climate.fan, 0)", 'Fan 3'),
        fontSize: 40,
        fontWeight: 600,
        alignH: 'center',
        tabularNumbers: true,
        color: strong,
      }),
      inst(
        'n_fanSlider',
        'cmp_stdSlider',
        { x: 32, y: 240, width: 448 },
        { value: bind('data.climate.fan', 3), min: 0, max: 7, step: 1 },
        { triggers: [on('valueChanged', [setData('data.climate.fan', bind('event.value', 3))])] },
      ),
    ]),
    ...(
      [
        ['n_ac', 'A/C', 'data.climate.ac'],
        ['n_auto', 'Auto', 'data.climate.auto'],
        ['n_recirc', 'Recirculate', 'data.climate.recirc'],
      ] as const
    ).flatMap(([id, label, field], i) => [
      card(`${id}Row`, 120 + i * 540, 640, 500, 120, [
        text(`${id}Label`, {
          x: 40,
          y: 38,
          text: label,
          fontSize: 32,
          fontWeight: 500,
          color: strong,
        }),
        inst(
          `${id}Toggle`,
          'cmp_stdToggle',
          { x: 348, y: 28 },
          { on: bind(field, true) },
          { triggers: [on('changed', [setData(field, bind('event.on', true))])] },
        ),
      ]),
    ]),
    caption('n_seatLabel', 120, 832, 'Seat heating', { fontSize: 26 }),
    inst(
      'n_seatLevel',
      'cmp_stdSegmentedControl',
      { x: 120, y: 880, width: 720 },
      {
        segment1: 'Off',
        segment2: '1',
        segment3: '2',
        segment4: '3',
        selectedIndex: bind('data.climate.seat', 1),
      },
      { triggers: [on('changed', [setData('data.climate.seat', bind('event.index', 1))])] },
    ),
  ]);
}

// ---- settings ---------------------------------------------------------------------------------

function settings(): Json {
  const row = (id: string, y: number, label: string, about: Json | string, control: Json): Json =>
    card(id, 64, y, 1100, 136, [
      text(`${id}Label`, {
        x: 40,
        y: 30,
        text: label,
        fontSize: 30,
        fontWeight: 500,
        color: strong,
      }),
      caption(`${id}About`, 40, 76, about),
      control,
    ]);
  return page('scr_settings', 'Settings', 'Settings', [
    row(
      'n_theme',
      160,
      'Appearance',
      'Day colors, or night colors after dark',
      inst(
        'n_themeChoice',
        'cmp_stdSegmentedControl',
        { x: 600, y: 32, width: 460 },
        {
          segment1: 'Day',
          segment2: 'Night',
          segment3: '',
          selectedIndex: bind("theme == 'day' ? 0 : 1", 1),
        },
        {
          triggers: [
            on('changed', [
              {
                action: 'if',
                when: 'event.index == 0',
                then: [{ action: 'setTheme', theme: 'day' }],
                else: [{ action: 'setTheme', theme: 'night' }],
              },
            ]),
          ],
        },
      ),
    ),
    row(
      'n_units',
      320,
      'Units',
      'Distances and speeds',
      inst(
        'n_unitChoice',
        'cmp_stdSegmentedControl',
        { x: 600, y: 32, width: 460 },
        { segment1: 'Kilometers', segment2: 'Miles', segment3: '', selectedIndex: 0 },
      ),
    ),
    row(
      'n_brightness',
      480,
      'Brightness',
      bind("fixed(data.ui.brightness, 0) + ' %'", '80 %'),
      inst(
        'n_brightnessSlider',
        'cmp_stdSlider',
        { x: 600, y: 36, width: 460 },
        { value: bind('data.ui.brightness', 80), min: 10, max: 100, step: 5 },
        {
          triggers: [on('valueChanged', [setData('data.ui.brightness', bind('event.value', 80))])],
        },
      ),
    ),
    row(
      'n_sound',
      640,
      'Touch sounds',
      'A short click on every tap',
      inst('n_soundToggle', 'cmp_stdToggle', { x: 948, y: 36 }, { on: true }),
    ),
    caption('n_version', 64, 840, 'Made with HmiCraft · Software 1.0.0'),
  ]);
}

export function infotainment(): StarterContent {
  return {
    screens: [shell(), home(), media(), climate(), settings()],
    data: [
      dataDoc('ds_ui', 'ui', { page: value('string', 'home'), brightness: value('number', 80) }),
      dataDoc('ds_car', 'car', { battery: value('number', 78) }),
      dataDoc('ds_quick', 'quick', {
        seatHeat: value('boolean', true),
        defrost: value('boolean', false),
        lights: value('boolean', true),
      }),
      dataDoc('ds_climate', 'climate', {
        driver: value('number', 21.5),
        passenger: value('number', 22),
        fan: value('number', 3),
        ac: value('boolean', true),
        auto: value('boolean', true),
        recirc: value('boolean', false),
        seat: value('integer', 1),
        outside: value('number', 14),
      }),
      dataDoc('ds_media', 'media', {
        playing: value('boolean', true),
        index: value('integer', 0),
        position: signal('saw', 0, 1, 228000, 0.45, { phase: 0.45 }),
        tracks: value(
          'list',
          TRACKS.map(([title, artist, length]) => ({ title, artist, length })),
        ),
      }),
    ],
    tokens: {
      'info.bar': { type: 'color', values: { day: '#E9EDF2FF', night: '#080B10FF' } },
      'info.mapLight': { type: 'color', values: { day: '#E4EBF3FF', night: '#16263AFF' } },
      'info.mapDark': { type: 'color', values: { day: '#D3DDE8FF', night: '#0B121CFF' } },
      'info.street': { type: 'color', values: { day: '#FFFFFFFF', night: '#1F3248FF' } },
      'info.glass': { type: 'color', values: { day: '#FFFFFFE6', night: '#0B0F14D9' } },
      'info.coverA': { type: 'color', values: { day: '#6C5CE7FF', night: '#6C5CE7FF' } },
      'info.coverB': { type: 'color', values: { day: '#00B4D8FF', night: '#00B4D8FF' } },
    },
  };
}
