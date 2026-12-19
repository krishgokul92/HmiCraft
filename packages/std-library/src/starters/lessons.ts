/**
 * The lesson projects (07 § 7.21): small, working, 1280 × 720 each, with one thing to learn.
 * The editor's Learn panel (apps/editor/src/learn/lessons.ts) walks through each and checks the
 * project for every step, so the ids, names and values the steps look for are fixed here.
 */
import {
  arc,
  bind,
  clock,
  component,
  dataDoc,
  group,
  icon,
  inst,
  key,
  linear,
  navigate,
  navigatorNode,
  on,
  pressable,
  rect,
  screen,
  set,
  setData,
  setState,
  signal,
  t,
  text,
  tok,
  track,
  value,
  angleOf,
  type Json,
} from './kit';
import type { IconName } from './icons';
import type { StarterContent } from './types';

const W = 1280;
const H = 720;
const strong = tok('color.onSurface');
const muted = tok('color.onSurfaceMuted');

const title = (words: Json | string, more: Json = {}): Json =>
  text('n_title', {
    x: 64,
    y: 48,
    text: words,
    fontSize: 40,
    fontWeight: 600,
    color: strong,
    ...more,
  });

const button = (
  id: string,
  x: number,
  y: number,
  label: Json | string,
  actions: Json[],
  params: Json = {},
): Json =>
  inst(
    id,
    'cmp_stdButton',
    { x, y, width: 220, height: 72 },
    { label, variant: 'secondary', ...params },
    {
      triggers: [on('activated', actions)],
    },
  );

// ---- 1. States and triggers -------------------------------------------------------------------

export function lessonStates(): StarterContent {
  const arrow = (id: string, x: number, name: IconName): Json =>
    icon(id, name, x, 150, 150, tok('color.success'), { glow: 18 });
  const lamp = (id: string, x: number, name: IconName, color: Json): Json =>
    icon(id, name, x, 380, 96, color, { opacity: 0.15 });
  const lights = screen(
    'scr_lights',
    'Lights',
    [W, H],
    tok('color.surface'),
    [
      title('Lights'),
      text('n_hint', {
        x: 64,
        y: 104,
        text: 'Tap the buttons in Play. The arrows blink because a timer switches the blink group.',
        fontSize: 22,
        color: muted,
      }),
      // The arrows sit in one group: `blink` switches the whole group on and off.
      group('n_arrows', { x: 0, y: 0, width: W, height: 340 }, [
        arrow('n_left', 300, 'turnLeft'),
        arrow('n_right', 830, 'turnRight'),
      ]),
      lamp('n_lowBeam', 470, 'lowBeam', tok('color.success')),
      lamp('n_highBeam', 714, 'highBeam', tok('color.accent')),
      button('n_leftButton', 64, 584, 'Left', [setState('signal', 'left')]),
      button('n_offButton', 300, 584, 'Signal off', [setState('signal', 'off')]),
      button('n_rightButton', 536, 584, 'Right', [setState('signal', 'right')]),
      inst(
        'n_lightSwitch',
        'cmp_stdSegmentedControl',
        { x: 800, y: 584, width: 416 },
        { segment1: 'Off', segment2: 'Low', segment3: 'High', selectedIndex: 1 },
        {
          triggers: [
            on('changed', [
              {
                action: 'if',
                when: 'event.index == 0',
                then: [setState('lights', 'off')],
                else: [
                  {
                    action: 'if',
                    when: 'event.index == 1',
                    then: [setState('lights', 'low')],
                    else: [setState('lights', 'high')],
                  },
                ],
              },
            ]),
          ],
        },
      ),
    ],
    {
      stateGroups: [
        {
          id: 'sg_signal',
          name: 'signal',
          initial: 'left',
          states: [
            {
              name: 'off',
              overrides: [set('n_left', 'visible', false), set('n_right', 'visible', false)],
            },
            { name: 'left', overrides: [set('n_right', 'visible', false)] },
            { name: 'right', overrides: [set('n_left', 'visible', false)] },
          ],
        },
        {
          id: 'sg_blink',
          name: 'blink',
          initial: 'on',
          states: [
            { name: 'on', overrides: [] },
            { name: 'off', overrides: [set('n_arrows', 'opacity', 0.1)] },
          ],
        },
        {
          id: 'sg_lights',
          name: 'lights',
          initial: 'low',
          states: [
            { name: 'off', overrides: [] },
            { name: 'low', overrides: [set('n_lowBeam', 'opacity', 1)] },
            {
              name: 'high',
              overrides: [set('n_lowBeam', 'opacity', 1), set('n_highBeam', 'opacity', 1)],
            },
          ],
          transition: { durationMs: 150, easing: 'easeOutCubic' },
        },
      ],
      triggers: [
        on('created', [{ action: 'startTimer', name: 'blink', delayMs: 500, repeat: true }]),
        on('timer', [{ action: 'cycleState', group: 'blink' }], { timer: 'blink' }),
      ],
    },
  );
  return { screens: [lights] };
}

// ---- 2. Live data -----------------------------------------------------------------------------

export function lessonData(): StarterContent {
  const CX = 400;
  const CY = 380;
  const R = 220;
  const gauge = screen('scr_gauge', 'Gauge', [W, H], tok('color.surface'), [
    title('Live data'),
    arc('n_track', {
      x: CX - R,
      y: CY - R,
      width: R * 2,
      height: R * 2,
      startAngle: -130,
      endAngle: 130,
      thickness: 18,
      cap: 'round',
      color: tok('color.track'),
    }),
    arc('n_speedArc', {
      x: CX - R,
      y: CY - R,
      width: R * 2,
      height: R * 2,
      startAngle: -130,
      endAngle: bind(angleOf('data.car.speed', 0, 200, -130, 130), 0),
      thickness: 18,
      cap: 'round',
      color: linear(0, [0, tok('color.success')], [1, tok('color.accent')]),
      glow: 16,
    }),
    text('n_speed', {
      x: CX - 150,
      y: CY - 80,
      width: 300,
      text: bind('fixed(data.car.speed, 0)', '96'),
      fontSize: 120,
      fontWeight: 600,
      tabularNumbers: true,
      alignH: 'center',
      color: strong,
    }),
    text('n_unit', {
      x: CX - 100,
      y: CY + 60,
      width: 200,
      text: 'km/h',
      fontSize: 26,
      alignH: 'center',
      color: muted,
    }),
    text('n_batteryLabel', { x: 760, y: 220, text: 'Battery', fontSize: 24, color: muted }),
    rect('n_batteryTrack', {
      x: 760,
      y: 266,
      width: 440,
      height: 24,
      cornerRadius: 12,
      fill: tok('color.track'),
    }),
    rect('n_batteryFill', {
      x: 760,
      y: 266,
      width: bind('440 * data.car.battery / 100', 286),
      height: 24,
      cornerRadius: 12,
      fill: tok('color.success'),
    }),
    text('n_rangeLabel', { x: 760, y: 340, text: 'Range', fontSize: 24, color: muted }),
    text('n_range', {
      x: 760,
      y: 376,
      text: bind("formatNumber(data.car.battery * 5.2) + ' km'", '338 km'),
      fontSize: 56,
      fontWeight: 600,
      tabularNumbers: true,
      color: strong,
    }),
    clock('n_clock', { x: 760, y: 500, fontSize: 40, fontWeight: 300, color: strong }),
  ]);
  return {
    screens: [gauge],
    data: [
      dataDoc('ds_car', 'car', {
        speed: signal('sine', 0, 140, 12000, 96),
        battery: value('number', 65),
      }),
    ],
  };
}

// ---- 3. Pages and navigation ------------------------------------------------------------------

const LESSON_PAGES: { id: string; name: string; icon: IconName; words: string }[] = [
  { id: 'scr_home', name: 'Home', icon: 'home', words: 'Home' },
  { id: 'scr_music', name: 'Music', icon: 'music', words: 'Music' },
  { id: 'scr_car', name: 'Car', icon: 'car', words: 'Car' },
];

export function lessonPages(): StarterContent {
  const shell = screen('scr_shell', 'Shell', [W, H], tok('color.surface'), [
    rect('n_bar', { y: H - 112, width: W, height: 112, fill: tok('color.surfaceRaised') }),
    ...LESSON_PAGES.map((p, i) =>
      group(
        `n_tab${i}`,
        { x: 260 + i * 280, y: H - 100, width: 200, height: 88, cornerRadius: 20 },
        [
          icon(`n_tab${i}Icon`, p.icon, 82, 10, 36, tok('color.accent')),
          text(`n_tab${i}Label`, {
            y: 52,
            width: 200,
            text: p.words,
            fontSize: 20,
            alignH: 'center',
            color: strong,
          }),
        ],
        {
          behaviors: pressable,
          triggers: [
            on('click', [
              navigate(p.id, {
                host: 'n_pages',
                mode: 'reset',
                transition: { kind: 'fade', durationMs: 250 },
              }),
            ]),
          ],
        },
      ),
    ),
    navigatorNode('n_pages', { width: W, height: H - 112, initialScreen: 'scr_home' }),
  ]);
  const pages = LESSON_PAGES.map((p, i) =>
    screen(p.id, p.name, [W, H - 112], tok('color.surface'), [
      rect('n_band', {
        width: W,
        height: H - 112,
        fill: linear(
          90,
          [0, tok(['color.accentSubtle', 'lesson.violet', 'lesson.green'][i] as string)],
          [1, tok('color.surface')],
        ),
      }),
      icon('n_icon', p.icon, 64, 72, 96, tok('color.accent')),
      text('n_title', {
        x: 64,
        y: 200,
        text: p.words,
        fontSize: 72,
        fontWeight: 700,
        color: strong,
      }),
      text('n_text', {
        x: 64,
        y: 300,
        width: 760,
        text: `The ${p.words} page is a screen of its own. The shell shows it in its navigator, n_pages.`,
        fontSize: 26,
        lineHeight: 1.4,
        color: muted,
      }),
    ]),
  );
  return {
    screens: [shell, ...pages],
    tokens: {
      'lesson.violet': { type: 'color', values: { day: '#ECE6FBFF', night: '#221A3DFF' } },
      'lesson.green': { type: 'color', values: { day: '#DDF3E7FF', night: '#0F2A1EFF' } },
    },
  };
}

// ---- 4. Animation -----------------------------------------------------------------------------

export function lessonAnimation(): StarterContent {
  const welcome = screen(
    'scr_welcome',
    'Welcome',
    [W, H],
    tok('color.surface'),
    [
      rect('n_glow', {
        width: W,
        height: H,
        fill: {
          type: 'radial',
          center: [0.5, 0.42],
          radius: 0.5,
          stops: [
            { at: 0, color: tok('lesson.halo') },
            { at: 1, color: '#00000000' },
          ],
        },
      }),
      arc('n_ring', {
        x: 540,
        y: 120,
        width: 200,
        height: 200,
        startAngle: 0,
        endAngle: 360,
        thickness: 10,
        color: linear(0, [0, tok('color.accent')], [1, tok('color.success')]),
        glow: 20,
      }),
      icon('n_logo', 'bolt', 590, 170, 100, tok('color.accent')),
      text('n_title', {
        y: 360,
        width: W,
        text: 'Welcome',
        fontSize: 72,
        fontWeight: 600,
        alignH: 'center',
        color: strong,
      }),
      text('n_subtitle', {
        y: 456,
        width: W,
        text: 'Good evening, Alex',
        fontSize: 30,
        alignH: 'center',
        color: muted,
      }),
      text('n_battery', {
        y: 560,
        width: W,
        text: '82 %  ·  425 km',
        fontSize: 26,
        fontWeight: 500,
        alignH: 'center',
        color: tok('color.success'),
      }),
    ],
    {
      // Every track ends on the node's own value, so `release` hands over without a jump.
      animations: [
        {
          name: 'intro',
          durationMs: 1600,
          fill: 'release',
          tracks: [
            track('n_ring', 'opacity', [key(0, 0, 'easeOutCubic'), key(600, 1)]),
            track('n_ring', 'scaleX', [key(0, 0.6, 'easeOutBack'), key(800, 1)]),
            track('n_ring', 'scaleY', [key(0, 0.6, 'easeOutBack'), key(800, 1)]),
            track('n_logo', 'opacity', [key(0, 0), key(300, 0, 'easeOutCubic'), key(800, 1)]),
            track('n_title', 'opacity', [key(0, 0), key(500, 0, 'easeOutCubic'), key(1000, 1)]),
            track('n_title', 'y', [key(0, 400), key(500, 400, 'easeOutCubic'), key(1000, 360)]),
            track('n_subtitle', 'opacity', [key(0, 0), key(800, 0, 'easeOutCubic'), key(1300, 1)]),
          ],
        },
      ],
      triggers: [on('created', [{ action: 'playAnimation', animation: 'intro' }])],
    },
  );
  return {
    screens: [welcome],
    tokens: { 'lesson.halo': { type: 'color', values: { day: '#CFE2FA99', night: '#10305A99' } } },
  };
}

// ---- 5. Lists and components ------------------------------------------------------------------

const SONGS: [string, string, string][] = [
  ['Night Drive', 'Aurora Sky', '3:48'],
  ['Coastline', 'The Long Hours', '4:12'],
  ['Electric Blue', 'Mira Vale', '3:21'],
  ['Slow Lights', 'North of Ten', '5:02'],
  ['Open Road', 'Aurora Sky', '3:55'],
  ['Paper Moon', 'Juniper', '2:58'],
];

/** One row of the playlist: four params, and `chosen` when the row is tapped. */
function songRow(): Json {
  const row = component(
    'cmp_songRow',
    'Song row',
    [760, 84],
    {
      title: { type: 'text', default: 'Title', description: 'Name of the song' },
      artist: { type: 'text', default: 'Artist', description: 'Who plays it' },
      length: { type: 'text', default: '0:00', description: 'How long it is' },
      playing: { type: 'boolean', default: false, description: 'Lit while this song plays' },
    },
    [
      rect('n_lit', {
        width: 760,
        height: 84,
        cornerRadius: 18,
        fill: tok('color.accentSubtle'),
        opacity: bind('param.playing ? 1 : 0', 0),
      }),
      icon('n_note', 'music', 24, 26, 32, tok('color.accent')),
      text('n_title', {
        x: 80,
        y: 14,
        text: bind('param.title', 'Title'),
        fontSize: 26,
        fontWeight: 600,
        color: strong,
      }),
      text('n_artist', {
        x: 80,
        y: 48,
        text: bind('param.artist', 'Artist'),
        fontSize: 20,
        color: muted,
      }),
      text('n_length', {
        x: 600,
        y: 28,
        width: 136,
        text: bind('param.length', '0:00'),
        fontSize: 22,
        alignH: 'right',
        tabularNumbers: true,
        color: muted,
      }),
    ],
    { events: [{ name: 'chosen' }] },
  );
  // The whole row is the tap target.
  const root = row['root'] as Json;
  root['behaviors'] = pressable;
  root['triggers'] = [on('click', [{ action: 'emit', event: 'chosen' }])];
  return row;
}

export function lessonLists(): StarterContent {
  const row = songRow();
  const playlist = screen('scr_playlist', 'Playlist', [W, H], tok('color.surface'), [
    title('Playlist'),
    text('n_nowPlaying', {
      x: 64,
      y: 104,
      text: bind(
        "'Now playing: ' + data.music.songs[data.music.current].title",
        'Now playing: Night Drive',
      ),
      fontSize: 24,
      color: tok('color.accent'),
    }),
    group(
      'n_scroller',
      { x: 64, y: 160, width: 776, height: 520, clip: true },
      [
        {
          id: 'n_songs',
          type: 'repeater',
          name: 'songs',
          template: 'cmp_songRow',
          itemParams: {
            title: bind('item.title', ''),
            artist: bind('item.artist', ''),
            length: bind('item.length', ''),
            playing: bind('index == data.music.current', false),
          },
          props: { width: 760, layout: 'stack', gap: 4, items: bind('data.music.songs', []) },
          triggers: [on('chosen', [setData('data.music.current', bind('event.index', 0))])],
        },
      ],
      { behaviors: { scrollable: { axis: 'y' } } },
    ),
    rect('n_cover', {
      x: 920,
      y: 160,
      width: 296,
      height: 296,
      cornerRadius: 32,
      fill: linear(45, [0, tok('lesson.coverA')], [1, tok('lesson.coverB')]),
    }),
    text('n_coverTitle', {
      x: 920,
      y: 480,
      width: 296,
      text: bind('data.music.songs[data.music.current].title', 'Night Drive'),
      fontSize: 30,
      fontWeight: 600,
      color: strong,
    }),
    text('n_coverArtist', {
      x: 920,
      y: 524,
      width: 296,
      text: bind('data.music.songs[data.music.current].artist', 'Aurora Sky'),
      fontSize: 22,
      color: muted,
    }),
  ]);
  return {
    screens: [playlist],
    components: [row],
    data: [
      dataDoc('ds_music', 'music', {
        current: value('integer', 0),
        songs: value(
          'list',
          SONGS.map(([title, artist, length]) => ({ title, artist, length })),
        ),
      }),
    ],
    tokens: {
      'lesson.coverA': { type: 'color', values: { day: '#6C5CE7FF', night: '#6C5CE7FF' } },
      'lesson.coverB': { type: 'color', values: { day: '#00B4D8FF', night: '#00B4D8FF' } },
    },
  };
}

// ---- 6. Day, night and languages --------------------------------------------------------------

export function lessonThemes(): StarterContent {
  const home = screen('scr_home', 'Home', [W, H], tok('color.surface'), [
    rect('n_header', { width: W, height: 120, fill: tok('color.surfaceRaised') }),
    text('n_title', {
      x: 64,
      y: 38,
      text: t('home.title'),
      fontSize: 40,
      fontWeight: 600,
      color: strong,
    }),
    clock('n_clock', {
      x: W - 224,
      y: 40,
      width: 160,
      fontSize: 36,
      fontWeight: 500,
      alignH: 'right',
      color: strong,
    }),
    group(
      'n_card',
      {
        x: 64,
        y: 176,
        width: 560,
        height: 300,
        cornerRadius: 32,
        fill: tok('color.surfaceRaised'),
      },
      [
        icon('n_cardIcon', 'temperature', 40, 40, 56, tok('color.accent')),
        text('n_cardLabel', { x: 40, y: 120, text: t('home.inside'), fontSize: 26, color: muted }),
        text('n_cardValue', {
          x: 40,
          y: 160,
          text: '21.5 °C',
          fontSize: 80,
          fontWeight: 600,
          color: strong,
        }),
      ],
    ),
    group(
      'n_card2',
      {
        x: 656,
        y: 176,
        width: 560,
        height: 300,
        cornerRadius: 32,
        fill: tok('color.surfaceRaised'),
      },
      [
        icon('n_card2Icon', 'battery', 40, 40, 56, tok('color.success')),
        text('n_card2Label', {
          x: 40,
          y: 120,
          text: t('home.battery'),
          fontSize: 26,
          color: muted,
        }),
        text('n_card2Value', {
          x: 40,
          y: 160,
          text: '82 %',
          fontSize: 80,
          fontWeight: 600,
          color: strong,
        }),
      ],
    ),
    inst(
      'n_themeButton',
      'cmp_stdButton',
      { x: 64, y: 560, width: 300, height: 80 },
      { label: t('home.theme'), variant: 'secondary' },
      {
        triggers: [
          on('activated', [
            {
              action: 'if',
              when: "theme == 'night'",
              then: [{ action: 'setTheme', theme: 'day' }],
              else: [{ action: 'setTheme', theme: 'night' }],
            },
          ]),
        ],
      },
    ),
    inst(
      'n_languageButton',
      'cmp_stdButton',
      { x: 396, y: 560, width: 300, height: 80 },
      { label: t('home.language'), variant: 'secondary' },
      {
        triggers: [
          on('activated', [
            {
              action: 'if',
              when: "locale == 'en-US'",
              then: [{ action: 'setLocale', locale: 'de-DE' }],
              else: [{ action: 'setLocale', locale: 'en-US' }],
            },
          ]),
        ],
      },
    ),
  ]);
  return {
    screens: [home],
    strings: {
      'home.title': 'Good morning',
      'home.inside': 'Inside',
      'home.battery': 'Battery',
      'home.theme': 'Day or night',
      'home.language': 'Deutsch',
    },
    locales: {
      'de-DE': {
        'app.title': 'Tag, Nacht und Sprachen',
        'home.title': 'Guten Morgen',
        'home.inside': 'Innen',
        'home.battery': 'Batterie',
        'home.theme': 'Tag oder Nacht',
        'home.language': 'English',
      },
    },
  };
}
