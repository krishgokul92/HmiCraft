/**
 * Writes the golden demo "Drive Demo" (10 § 10.2) to samples/drive-demo/, the bundled sample and
 * the target of Docs/tutorial/: the Center display template (standard tokens, components and the
 * Inter font), then
 *
 * - the shell: a vertical standard TabBar on the left, a navigator node for the pages, the brightness
 *   dim rect, and the global behavior (Escape goes back, the speed-warning toast on every page,
 *   the simulated gear selector that drives `data.vehicle.gear`);
 * - the pages Home, Media (Library → Now Playing), Vehicle (3D car) and Settings, with their
 *   states, triggers and the Home intro animation;
 * - the data sources (vehicle, media, settings), including the drive-cycle CSV recording;
 * - the en-US and de-DE strings, the car scene and the metas of the 3D assets (made by
 *   make-demo-assets.ts, which must run first).
 *
 * Documents are written by the model serializer, so they are canonical; the script ends by
 * loading the project and printing its problems (expected: 0 errors, 0 warnings).
 *
 * Run from the repo root:
 *   corepack pnpm --filter @hmicraft/schema exec tsx ../../samples/tools/build-drive-demo.ts
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadProject,
  serializeDocument,
  type DocKind,
  type JsonObject,
} from '../../packages/model/src/index.ts';
import {
  PROJECT_GITIGNORE,
  STD_FONT_PATH,
  templateFiles,
} from '../../packages/std-library/src/index.ts';
import { importGltf } from '../../apps/editor/src/project/gltf.ts';
import { readEnvironment } from '../../apps/editor/src/project/hdr.ts';
import { csvStats, parseCsv } from '../../packages/runtime-core/src/csv.ts';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../drive-demo');

/** Where the drive-cycle recording (P1 sequences, 02 § 2.13) is written. */
const CYCLE_PATH = 'assets/data/drive-cycle.csv';

/**
 * An original, synthetic 2-minute drive cycle sampled every 0.5 s: idle, an urban leg up to
 * 50 km/h, a stop, then a highway leg up to 132 km/h (past the 120 km/h warning) and back to a
 * stop, so it loops seamlessly. Speed in km/h (1 decimal), engine rpm and gear (0 = neutral) are
 * derived from it. Deterministic: smooth cosine ramps plus a small fixed ripple.
 *
 * `selector` is the gear lever (0 = P, 1 = R, 2 = N, 3 = D): P → R → N → D at the start, N during
 * the long stop, and back through N and R to P at the end.
 */
function driveCycleCsv(): string {
  // [time s, target speed km/h]: the profile's corners; between them speed eases with a cosine.
  const corners: [number, number][] = [
    [0, 0],
    [5, 0],
    [17, 50],
    [35, 50],
    [43, 0],
    [50, 0],
    [72, 132],
    [92, 128],
    [104, 80],
    [114, 0],
    [120, 0],
  ];
  const speedAt = (t: number): number => {
    for (let i = 1; i < corners.length; i++) {
      const [t1, v1] = corners[i] as [number, number];
      const [t0, v0] = corners[i - 1] as [number, number];
      if (t <= t1) {
        const p = (t - t0) / (t1 - t0);
        const eased = 0.5 - 0.5 * Math.cos(Math.PI * p);
        const base = v0 + (v1 - v0) * eased;
        // A little throttle ripple while moving.
        return base > 1 ? Math.max(0, base + 0.8 * Math.sin(t * 1.7) * Math.min(1, base / 20)) : 0;
      }
    }
    return 0;
  };
  const gearFor = (v: number): number =>
    v < 1 ? 0 : v < 15 ? 1 : v < 30 ? 2 : v < 45 ? 3 : v < 65 ? 4 : v < 90 ? 5 : 6;
  const ratio = [0, 120, 75, 52, 40, 32, 26];
  // [until t s, selector]: the lever position, held until the given time.
  const lever: [number, number][] = [
    [2.5, 0],
    [3, 1],
    [3.5, 2],
    [44, 3],
    [49, 2],
    [116, 3],
    [116.5, 2],
    [117, 1],
    [Infinity, 0],
  ];
  const selectorAt = (t: number): number => (lever.find(([until]) => t < until) ?? [0, 0])[1];
  const lines = ['t_s,speed_kmh,rpm,gear,selector'];
  for (let i = 0; i <= 240; i++) {
    const t = i / 2;
    const v = Math.round(speedAt(t) * 10) / 10;
    const gear = gearFor(v);
    const rpm = gear === 0 ? 800 : Math.round(Math.min(6200, 800 + v * (ratio[gear] as number)));
    lines.push(`${t},${v},${rpm},${gear},${selectorAt(t)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** Writes the drive cycle and returns its meta (columns and stats as the editor's import). */
function driveCycleMeta(): { path: string; kind: DocKind; data: Json } {
  const text = driveCycleCsv();
  const target = join(OUT, CYCLE_PATH);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  const parsed = parseCsv(text);
  if (!parsed.ok) throw new Error(parsed.error);
  const s = csvStats(parsed.table);
  return {
    path: `${CYCLE_PATH}.meta.json`,
    kind: 'asset',
    data: {
      format: 'hmicraft.asset',
      formatVersion: 1,
      id: 'ast_driveCycle',
      kind: 'data',
      columns: [...parsed.table.columns],
      stats: { rows: s.rows, numeric: s.numeric, ascending: s.ascending },
    },
  };
}

/**
 * The speed the Home page shows (10 § 10.2): the sine signal, or the drive-cycle recording when
 * Settings → Speed source says so (P1 sequences).
 */
const SPEED =
  "(data.settings.speedSource == 'cycle' ? data.vehicle.cycleSpeed : data.vehicle.speed)";

/**
 * Sidecars of the 3D assets made by make-demo-assets.ts (02 § 2.12), with the stats computed from
 * the files the same way the editor's importer does.
 */
async function demoAssetMetas(): Promise<{ path: string; kind: DocKind; data: Json }[]> {
  const car = join(OUT, 'assets/models/car.glb');
  const env = join(OUT, 'assets/environments/studio.hdr');
  if (!existsSync(car) || !existsSync(env))
    throw new Error('Demo 3D assets are missing: run samples/tools/make-demo-assets.ts first');
  const model = await importGltf(new Uint8Array(readFileSync(car)));
  const environment = readEnvironment(new Uint8Array(readFileSync(env))); // throws if not a valid HDR
  const meta = (id: string, kind: string, extra: Json = {}): Json => ({
    format: 'hmicraft.asset',
    formatVersion: 1,
    id,
    kind,
    ...extra,
  });
  return [
    {
      path: 'assets/models/car.glb.meta.json',
      kind: 'asset',
      data: meta('ast_carGlb', 'model', { stats: model.stats as unknown as Json }),
    },
    {
      path: 'assets/environments/studio.hdr.meta.json',
      kind: 'asset',
      data: meta('ast_studioHdr', 'environment', {
        stats: environment.meta.stats as unknown as Json,
      }),
    },
  ];
}
const W = 1920;
const H = 1080;
const TAB_W = 224; // the vertical tab bar on the left of the shell
const PAGE_W = W - TAB_W; // the navigator node's size: every page is designed at 1696 × 1080
const PAGE_H = H;
const BOTTOM_Y = PAGE_H - 152; // bottom row of buttons on the pages (72 px tall, 80 px margin)

type Json = JsonObject;
const tok = (name: string) => ({ $token: name });
const t = (key: string, args?: Json) => (args ? { $t: key, args } : { $t: key });
const bind = (expr: string, fallback?: unknown) =>
  fallback === undefined ? { $bind: expr } : { $bind: expr, fallback };

// Behaviour helpers (03 § 3.2–3.3).
const on = (event: string, actions: Json[], extra: Json = {}): Json => ({
  on: event,
  ...extra,
  do: actions,
});
const navigate = (to: string, extra: Json = {}): Json => ({ action: 'navigate', to, ...extra });
const setData = (path: string, value: unknown, extra: Json = {}): Json => ({
  action: 'setData',
  path,
  value: value as Json,
  ...extra,
});
const ifThen = (when: string, then: Json[]): Json => ({ action: 'if', when, then });
const key = (t: number, v: number, easing?: string): Json =>
  easing === undefined ? { t, v } : { t, v, easing };
const track = (target: string, prop: string, keys: Json[]): Json => ({ target, prop, keys });

let nodeSeq = 0;
const text = (id: string, props: Json): Json => ({ id, type: 'text', name: id.slice(2), props });
const inst = (
  id: string,
  component: string,
  props: Json,
  params: Json,
  extra: Json = {},
): Json => ({
  id,
  type: 'instance',
  name: id.slice(2),
  component,
  params,
  props,
  ...extra,
});
const SCREENS_BY_TAB = ['scr_home', 'scr_library', 'scr_vehicle', 'scr_settings'];
const screen = (id: string, name: string, children: Json[], extra: Json = {}): Json => ({
  format: 'hmicraft.screen',
  formatVersion: 1,
  id,
  name,
  designSize: [PAGE_W, PAGE_H],
  ...extra,
  root: {
    id: 'n_root',
    type: 'group',
    name: 'root',
    props: { fill: tok('color.surface') },
    children,
  },
});
const title = (key: string): Json =>
  text('n_title', {
    x: 80,
    y: 48,
    text: t(key),
    fontSize: tok('font.size.xl'),
    fontWeight: 600,
    color: tok('color.onSurface'),
  });
const label = (id: string, key: string, props: Json = {}): Json =>
  text(id, {
    width: 280,
    text: t(key),
    fontSize: tok('font.size.m'),
    color: tok('color.onSurfaceMuted'),
    ...props,
  });

// ---- data --------------------------------------------------------------------------------------
const WORDS_A = [
  'Coastal',
  'Midnight',
  'Amber',
  'Silent',
  'Northern',
  'Velvet',
  'Paper',
  'Copper',
  'Glass',
  'Electric',
];
const WORDS_B = [
  'Drive',
  'Lights',
  'Horizon',
  'Signals',
  'Harbor',
  'Echoes',
  'Rivers',
  'Engines',
  'Fields',
  'Avenue',
];
const ARTISTS = [
  'The Night Ferries',
  'Lumen Atlas',
  'Quiet Parade',
  'Mira Vale',
  'Tin Orchard',
  'Northbound Choir',
];
const tracks = Array.from({ length: 30 }, (_, i) => {
  const ms = 150_000 + ((i * 37_123) % 150_000);
  const s = Math.floor(ms / 1000);
  return {
    id: `t${String(i + 1).padStart(2, '0')}`,
    title: `${WORDS_A[i % 10]} ${WORDS_B[(i * 3 + 1) % 10]}`,
    artist: ARTISTS[i % ARTISTS.length]!,
    durationMs: ms,
    duration: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`,
  };
});

const dataDocs: { path: string; data: Json }[] = [
  {
    path: 'data/vehicle.data.json',
    data: {
      format: 'hmicraft.data',
      formatVersion: 1,
      id: 'ds_vehicle',
      name: 'vehicle',
      fields: {
        speed: {
          kind: 'signal',
          type: 'number',
          wave: 'sine',
          min: 0,
          max: 180,
          periodMs: 20000,
          designValue: 88,
        },
        // P/R/N/D, written by the shell's simulated gear selector (or by an external feed).
        gear: { kind: 'value', type: 'string', value: 'P' },
        rangeKm: { kind: 'value', type: 'number', value: 412 },
        // The Vehicle page's doors (P1 picking: the toggle and a tap on a door both set it).
        doorsOpen: { kind: 'value', type: 'boolean', value: false },
        // P1: a recorded drive cycle (02 § 2.13 sequences), looping; Settings can switch the
        // Home speed to it.
        cycleSpeed: {
          kind: 'sequence',
          type: 'number',
          source: 'ast_driveCycle',
          column: 'speed_kmh',
          timeColumn: 't_s',
          timeUnit: 's',
          loop: true,
        },
        cycleRpm: {
          kind: 'sequence',
          type: 'number',
          source: 'ast_driveCycle',
          column: 'rpm',
          timeColumn: 't_s',
          timeUnit: 's',
          loop: true,
        },
        // The recorded gear lever (0 = P, 1 = R, 2 = N, 3 = D), held between samples.
        cycleSelector: {
          kind: 'sequence',
          type: 'number',
          source: 'ast_driveCycle',
          column: 'selector',
          timeColumn: 't_s',
          timeUnit: 's',
          loop: true,
          interpolate: 'step',
        },
      },
      // P1: an external WebSocket feed (08 § 8.5), off until enabled (samples/tools/feed-sim.mjs).
      feed: { url: 'ws://127.0.0.1:9100' },
    },
  },
  {
    path: 'data/media.data.json',
    data: {
      format: 'hmicraft.data',
      formatVersion: 1,
      id: 'ds_media',
      name: 'media',
      fields: {
        tracks: { kind: 'value', type: 'list', value: tracks },
        currentIndex: { kind: 'value', type: 'integer', value: 0 },
        progress: {
          kind: 'signal',
          type: 'number',
          wave: 'ramp',
          min: 0,
          max: 1,
          periodMs: 215000,
          designValue: 0.35,
        },
      },
    },
  },
  {
    path: 'data/settings.data.json',
    data: {
      format: 'hmicraft.data',
      formatVersion: 1,
      id: 'ds_settings',
      name: 'settings',
      fields: {
        brightness: { kind: 'value', type: 'number', value: 80 },
        units: { kind: 'value', type: 'string', value: 'kmh' },
        speedSource: { kind: 'value', type: 'string', value: 'sine' },
      },
    },
  },
];

// ---- strings -----------------------------------------------------------------------------------
const STRINGS: Record<string, [string, string]> = {
  'app.title': ['Drive Demo', 'Drive Demo'],
  'nav.home': ['Home', 'Start'],
  'nav.media': ['Media', 'Medien'],
  'nav.vehicle': ['Vehicle', 'Fahrzeug'],
  'nav.settings': ['Settings', 'Einstellungen'],
  'home.speed': ['Speed', 'Geschwindigkeit'],
  'home.gear': ['Gear', 'Gang'],
  'home.range': ['Range {km} km', 'Reichweite {km} km'],
  'home.toggleTheme': ['Day / Night', 'Tag / Nacht'],
  'units.kmh': ['km/h', 'km/h'],
  'units.mph': ['mph', 'mph'],
  'media.title': ['Library', 'Bibliothek'],
  'media.trackCount': ['{n} tracks', '{n} Titel'],
  'nowPlaying.title': ['Now Playing', 'Aktuelle Wiedergabe'],
  'common.back': ['Back', 'Zurück'],
  'vehicle.title': ['Vehicle', 'Fahrzeug'],
  'vehicle.front': ['Front', 'Vorne'],
  'vehicle.side': ['Side', 'Seite'],
  'vehicle.rear': ['Rear', 'Hinten'],
  'vehicle.paint': ['Paint', 'Lackierung'],
  'vehicle.openDoors': ['Open doors', 'Türen öffnen'],
  'settings.title': ['Settings', 'Einstellungen'],
  'settings.language': ['Language', 'Sprache'],
  'settings.brightness': ['Brightness', 'Helligkeit'],
  'settings.units': ['Units', 'Einheiten'],
  'settings.speedSource': ['Speed', 'Tempo'],
  'settings.speedSine': ['Simulated', 'Simuliert'],
  'settings.speedCycle': ['Drive cycle', 'Fahrzyklus'],
  'settings.reset': ['Reset demo', 'Demo zurücksetzen'],
  'settings.resetTitle': ['Reset the demo?', 'Demo zurücksetzen?'],
  'settings.resetMessage': [
    'Brightness and units go back to their defaults.',
    'Helligkeit und Einheiten werden zurückgesetzt.',
  ],
  'settings.resetConfirm': ['Reset', 'Zurücksetzen'],
  'common.cancel': ['Cancel', 'Abbrechen'],
  'home.speedWarning': ['Speed above 120 km/h', 'Geschwindigkeit über 120 km/h'],
  'nowPlaying.playing': ['Playing', 'Wiedergabe'],
  'nowPlaying.paused': ['Paused', 'Pausiert'],
};
const strings = (locale: string, col: 0 | 1): Json => ({
  format: 'hmicraft.strings',
  formatVersion: 1,
  locale,
  strings: Object.fromEntries(Object.entries(STRINGS).map(([k, v]) => [k, v[col]])),
});

// ---- screens -----------------------------------------------------------------------------------
/** The gear lever positions of `data.vehicle.cycleSelector` (0–3), in recording order. */
const GEARS = ['P', 'R', 'N', 'D'] as const;
const CYCLE = "data.settings.speedSource == 'cycle'";

const shell: Json = {
  format: 'hmicraft.screen',
  formatVersion: 1,
  id: 'scr_shell',
  name: 'Shell',
  designSize: [W, H],
  // The shell outlives the pages (the tabs `reset` the navigator node), so the global behavior lives
  // here and works on every page.
  stateGroups: [
    {
      // 10.2 Global: the same rule as the Home page's speedMode, for the toast below.
      id: 'sg_speedMode',
      name: 'speedMode',
      initial: 'normal',
      states: [
        { name: 'normal', overrides: [] },
        { name: 'warning', overrides: [] },
      ],
      auto: [{ when: `${SPEED} > 120`, state: 'warning' }],
      autoElse: 'normal',
    },
    {
      // The simulated gear lever: the recorded one with the drive cycle, otherwise P while the
      // car stands and D while it moves. Entering a state writes data.vehicle.gear (below).
      id: 'sg_gear',
      name: 'gear',
      initial: 'P',
      states: GEARS.map((name) => ({ name, overrides: [] })),
      auto: [
        { when: `${CYCLE} ? data.vehicle.cycleSelector == 0 : data.vehicle.speed < 1`, state: 'P' },
        { when: `${CYCLE} && data.vehicle.cycleSelector == 1`, state: 'R' },
        { when: `${CYCLE} && data.vehicle.cycleSelector == 2`, state: 'N' },
      ],
      autoElse: 'D',
    },
  ],
  triggers: [
    // 10.2 Global: the Escape key goes back on the content navigator.
    on('keyDown', [{ action: 'back', host: 'n_host' }], { key: 'Escape' }),
    // 10.2 Global: entering the warning state shows a toast for 3 s, whatever the page.
    on(
      'stateEntered',
      [
        {
          action: 'openOverlay',
          component: 'cmp_stdToast',
          id: 'speedToast',
          params: { message: t('home.speedWarning'), tone: 'warning' },
          modal: false,
          position: 'top',
          autoCloseMs: 3000,
        },
      ],
      { group: 'speedMode', state: 'warning' },
    ),
    // 10.2 Home: the gear indicator follows data.vehicle.gear.
    on('stateEntered', [setData('data.vehicle.gear', bind('event.state', 'P'))], { group: 'gear' }),
  ],
  root: {
    id: 'n_root',
    type: 'group',
    name: 'root',
    props: { fill: tok('color.surface') },
    children: [
      // 10.2 Shell: the standard TabBar, vertical, on the left.
      inst(
        'n_tabs',
        'cmp_stdTabBar',
        { width: TAB_W, height: H, constraintV: 'topBottom' },
        {
          tab1: t('nav.home'),
          tab2: t('nav.media'),
          tab3: t('nav.vehicle'),
          tab4: t('nav.settings'),
          orientation: 'vertical',
          selectedIndex: 0,
        },
        {
          // Each tab resets the content navigator to its screen.
          triggers: [
            on(
              'changed',
              SCREENS_BY_TAB.map((scr, i) =>
                ifThen(`event.index == ${i}`, [
                  navigate(scr, {
                    host: 'n_host',
                    mode: 'reset',
                    transition: { kind: 'fade', durationMs: 200 },
                  }),
                ]),
              ),
            ),
          ],
        },
      ),
      {
        id: 'n_host',
        type: 'navigator',
        name: 'host',
        props: {
          x: TAB_W,
          width: PAGE_W,
          height: PAGE_H,
          constraintH: 'leftRight',
          constraintV: 'topBottom',
          initialScreen: 'scr_home',
        },
      },
      {
        id: 'n_dim',
        type: 'rect',
        name: 'dim',
        props: {
          width: W,
          height: H,
          constraintH: 'leftRight',
          constraintV: 'topBottom',
          opacity: bind('1 - data.settings.brightness / 100', 0),
          hitTest: 'never',
          fill: '#000000FF',
        },
      },
    ],
  },
};

// Home: the gauge in the middle of the page, the gear indicator and range to its right.
const GAUGE = { x: (PAGE_W - 360) / 2, y: 300 };
const RIGHT_X = GAUGE.x + 360 + 152;
const CLOCK_Y = 48;
const home = screen(
  'scr_home',
  'Home',
  [
    text('n_clock', {
      x: 80,
      y: CLOCK_Y,
      text: bind("formatTime(time.now, 'HH:mm')", '12:00'),
      fontSize: tok('font.size.display'),
      fontWeight: 300,
      color: tok('color.onSurface'),
    }),
    inst('n_gauge', 'cmp_stdRadialGauge', GAUGE, {
      value: bind(`data.settings.units == 'mph' ? ${SPEED} * 0.621371 : ${SPEED}`, 0),
      min: 0,
      max: 240,
      warnAt: 120,
      label: t('home.speed'),
      unit: bind("data.settings.units == 'mph' ? t('units.mph') : t('units.kmh')", 'km/h'),
      decimals: 0,
    }),
    label('n_gearLabel', 'home.gear', { x: RIGHT_X, y: GAUGE.y + 20, width: 200 }),
    // 10.2 Home: the gear indicator P/R/N/D; the `gear` state group lights the current one.
    {
      id: 'n_gear',
      type: 'group',
      name: 'gear',
      props: {
        x: RIGHT_X,
        y: GAUGE.y + 64,
        layout: 'stack',
        direction: 'row',
        gap: tok('space.l'),
      },
      children: GEARS.map((g) =>
        text(`n_gear${g}`, {
          text: g,
          fontSize: tok('font.size.xl'),
          fontWeight: 600,
          color: tok('color.onSurfaceMuted'),
        }),
      ),
    },
    text('n_range', {
      x: RIGHT_X,
      y: GAUGE.y + 180,
      // `t()` with args inside a binding (06 § 6.5), so formatNumber follows the locale.
      text: bind("t('home.range', { km: formatNumber(data.vehicle.rangeKm) })", ''),
      fontSize: tok('font.size.l'),
      color: tok('color.onSurface'),
    }),
    inst(
      'n_themeButton',
      'cmp_stdButton',
      { x: 80, y: BOTTOM_Y },
      { label: t('home.toggleTheme'), variant: 'secondary' },
      {
        // 10.2 Home: day/night; tokens follow over themeTransitionMs (300 ms, 05 § 5.10).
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
  ],
  {
    stateGroups: [
      {
        // 10.2 Home: the gear indicator, driven by data.vehicle.gear.
        id: 'sg_gear',
        name: 'gear',
        initial: 'none',
        states: [
          { name: 'none', overrides: [] },
          ...GEARS.map((g) => ({
            name: g,
            overrides: [{ target: `n_gear${g}`, prop: 'color', value: tok('color.accent') }],
          })),
        ],
        transition: { durationMs: 200, easing: 'easeOutCubic' },
        auto: GEARS.map((g) => ({ when: `data.vehicle.gear == '${g}'`, state: g })),
        autoElse: 'none',
      },
      {
        // 10.2 Home: automatic speedMode group (warning above 120 km/h) with a 250 ms color
        // transition. Declared after `gear`, so it wins on the D letter.
        id: 'sg_speedMode',
        name: 'speedMode',
        initial: 'normal',
        states: [
          { name: 'normal', overrides: [] },
          {
            name: 'warning',
            overrides: [
              { target: 'n_gearD', prop: 'color', value: tok('color.danger') },
              { target: 'n_range', prop: 'color', value: tok('color.warning') },
            ],
          },
        ],
        transition: { durationMs: 250, easing: 'easeOutCubic' },
        auto: [{ when: `${SPEED} > 120`, state: 'warning' }],
        autoElse: 'normal',
      },
    ],
    // 10.2 Home: intro animation on `created`. Every track ends on the authored value, so
    // `fill: release` hands over without a jump. Keys at t = 0 hold the start value until the
    // staggered fade-ins begin (a first key later than 0 would start from the displayed value).
    animations: [
      {
        name: 'intro',
        durationMs: 900,
        fill: 'release',
        tracks: [
          track('n_gauge', 'opacity', [key(0, 0, 'easeOutCubic'), key(500, 1)]),
          track('n_gauge', 'scaleX', [key(0, 0.85, 'easeOutBack'), key(700, 1)]),
          track('n_gauge', 'scaleY', [key(0, 0.85, 'easeOutBack'), key(700, 1)]),
          track('n_clock', 'opacity', [key(0, 0, 'easeOutCubic'), key(500, 1)]),
          track('n_clock', 'y', [key(0, CLOCK_Y - 30, 'easeOutCubic'), key(500, CLOCK_Y)]),
          ...(
            [
              ['n_gearLabel', 200],
              ['n_gear', 260],
              ['n_range', 320],
              ['n_themeButton', 400],
            ] as const
          ).map(([id, start]) =>
            track(id, 'opacity', [key(0, 0), key(start, 0, 'easeOutCubic'), key(start + 400, 1)]),
          ),
        ],
      },
    ],
    // The speed-warning toast is the shell's (10.2 Global), so it shows on every page.
    triggers: [on('created', [{ action: 'playAnimation', animation: 'intro' }])],
  },
);

const library = screen('scr_library', 'Library', [
  title('media.title'),
  text('n_count', {
    x: 80,
    y: 112,
    text: bind("t('media.trackCount', { n: count(data.media.tracks) })", ''),
    fontSize: tok('font.size.s'),
    color: tok('color.onSurfaceMuted'),
  }),
  {
    // 10.2 Media: a scrollable list (inertia and bounce are the scrollable defaults).
    id: 'n_scroller',
    type: 'group',
    name: 'scroller',
    props: {
      x: 80,
      y: 176,
      width: 760,
      height: PAGE_H - 176 - 48,
      clip: true,
      constraintV: 'topBottom',
    },
    behaviors: { scrollable: { axis: 'y' } },
    children: [
      {
        id: 'n_list',
        type: 'repeater',
        name: 'list',
        template: 'cmp_stdListRow',
        itemParams: {
          title: bind('item.title', ''),
          subtitle: bind('item.artist', ''),
          value: bind('item.duration', ''),
          selected: bind('index == data.media.currentIndex', false),
        },
        itemKey: 'item.id',
        props: { width: 720, items: bind('data.media.tracks', []) },
        // A row's `activated` bubbles out of its item with event.index (03 § 3.2).
        triggers: [
          on('activated', [
            setData('data.media.currentIndex', bind('event.index', 0)),
            navigate('scr_nowPlaying', {
              params: { index: bind('event.index', 0) },
              transition: { kind: 'push', durationMs: 350 },
            }),
          ]),
        ],
      },
    ],
  },
]);

const nowPlaying = screen(
  'scr_nowPlaying',
  'Now Playing',
  [
    title('nowPlaying.title'),
    {
      id: 'n_art',
      type: 'rect',
      name: 'art',
      props: {
        x: 80,
        y: 176,
        width: 400,
        height: 400,
        fill: tok('color.accentSubtle'),
        cornerRadius: tok('radius.xl'),
      },
    },
    text('n_trackTitle', {
      x: 560,
      y: 220,
      width: PAGE_W - 560 - 80,
      text: bind('at(data.media.tracks, param.index).title', '—'),
      fontSize: tok('font.size.xl'),
      fontWeight: 600,
      color: tok('color.onSurface'),
    }),
    text('n_artist', {
      x: 560,
      y: 290,
      width: PAGE_W - 560 - 80,
      text: bind('at(data.media.tracks, param.index).artist', '—'),
      fontSize: tok('font.size.m'),
      color: tok('color.onSurfaceMuted'),
    }),
    inst(
      'n_progress',
      'cmp_stdProgressBar',
      { x: 560, y: 420, width: 960 },
      { value: bind('data.media.progress', 0), min: 0, max: 1 },
    ),
    inst(
      'n_play',
      'cmp_stdIconButton',
      { x: 560, y: 480 },
      { variant: 'primary', selected: true },
      { triggers: [on('activated', [{ action: 'cycleState', group: 'playback' }])] },
    ),
    text('n_playState', {
      x: 660,
      y: 496,
      text: bind(
        "state.playback == 'playing' ? t('nowPlaying.playing') : t('nowPlaying.paused')",
        '',
      ),
      fontSize: tok('font.size.m'),
      color: tok('color.onSurfaceMuted'),
    }),
    inst(
      'n_back',
      'cmp_stdButton',
      { x: 80, y: BOTTOM_Y },
      { label: t('common.back'), variant: 'ghost' },
      // `back` without a transition plays the reverse of the push.
      { triggers: [on('activated', [{ action: 'back' }])] },
    ),
  ],
  {
    params: { index: { type: 'integer', default: 0 } },
    stateGroups: [
      {
        id: 'sg_playback',
        name: 'playback',
        initial: 'playing',
        states: [
          { name: 'playing', overrides: [] },
          {
            name: 'paused',
            overrides: [
              { target: 'n_play', param: 'selected', value: false },
              { target: 'n_play', param: 'variant', value: 'secondary' },
            ],
          },
        ],
      },
    ],
  },
);

// 10.2 Vehicle: the car scene. Camera presets and paint are state groups of the scene; the screen
// sets them through its viewport (03 § 3.3 `target`).
const PAINTS = [
  ['red', '#B01E23FF'],
  ['blue', '#1E3A5FFF'],
  ['silver', '#C8CCD0FF'],
  ['black', '#1C1C1EFF'],
  ['green', '#3F6B3AFF'],
] as const;
// The car faces +Z (glTF), its left side (DoorL) is +X; 3/4 views except the side view.
const VIEWS = {
  front: [3.1, 1.45, 5.0],
  side: [5.6, 1.15, 0],
  rear: [-3.1, 1.55, -5.0],
} as const;
const carScene: Json = {
  format: 'hmicraft.scene3d',
  formatVersion: 2,
  id: 's3d_car',
  name: 'Car',
  root: {
    id: 'n_scene',
    type: 'scene',
    name: 'scene',
    // P1: the sun's shadow falls on an invisible ground (shadow catcher) over the 2D card.
    props: {
      envMap: 'ast_studioHdr',
      envIntensity: 1,
      background: 'transparent',
      shadowCatcher: 0.45,
    },
    children: [
      {
        id: 'n_car',
        type: 'model',
        name: 'car',
        props: { asset: 'ast_carGlb', castShadow: true, receiveShadow: true },
        // P1 picking: a tap on a door toggles the doors (data.vehicle.doorsOpen, which the
        // Vehicle page's toggle shows and its dataChanged trigger plays).
        triggers: [
          {
            on: 'click',
            when: "event.part == 'DoorL' || event.part == 'DoorR'",
            do: [{ action: 'setData', path: 'data.vehicle.doorsOpen', op: 'toggle' }],
          },
        ],
      },
      {
        id: 'n_cam',
        type: 'camera',
        name: 'mainCam',
        props: { position: [...VIEWS.front], target: [0, 0.6, 0], fov: 35 },
        // P1: drag to orbit, wheel or pinch to zoom; a preset (state change) takes over.
        behaviors: { orbit: { minDistance: 4, maxDistance: 9, minPolar: 35, maxPolar: 85 } },
      },
      {
        id: 'n_sun',
        type: 'light',
        name: 'sun',
        props: {
          kind: 'directional',
          // Format 1: rotation [-50, 30, 0].
          position: [0, 0.64, -0.77],
          rotation: [-99.1066, 20.7048, 22.2077],
          intensity: 2.5,
          castShadow: true,
        },
      },
      {
        id: 'n_fill',
        type: 'light',
        name: 'fill',
        props: { kind: 'ambient', intensity: 0.4 },
      },
    ],
  },
  stateGroups: [
    {
      id: 'sg_view',
      name: 'view',
      initial: 'front',
      states: Object.entries(VIEWS).map(([name, position]) => ({
        name,
        overrides: [{ target: 'n_cam', prop: 'position', value: [...position] }],
      })),
      transition: { durationMs: 600, easing: 'easeInOutCubic' },
    },
    {
      id: 'sg_paint',
      name: 'paint',
      initial: 'red',
      states: PAINTS.map(([name, color]) => ({
        name,
        overrides: [{ target: 'n_car', prop: 'material.Paint.baseColor', value: color }],
      })),
      transition: { durationMs: 400, easing: 'easeInOutCubic' },
    },
  ],
};

const vehicle = screen(
  'scr_vehicle',
  'Vehicle',
  [
    title('vehicle.title'),
    {
      id: 'n_viewportCard',
      type: 'group',
      name: 'viewportCard',
      props: {
        x: 80,
        y: 176,
        width: 960,
        height: 540,
        fill: tok('color.surfaceRaised'),
        cornerRadius: tok('radius.l'),
        clip: true,
      },
      children: [
        {
          id: 'n_viewport',
          type: 'viewport3d',
          name: 'viewport',
          scene: 's3d_car',
          props: { x: 0, y: 0, width: 960, height: 540, transparent: true },
        },
      ],
    },
    inst(
      'n_cameraPresets',
      'cmp_stdSegmentedControl',
      { x: 1120, y: 176 },
      {
        segment1: t('vehicle.front'),
        segment2: t('vehicle.side'),
        segment3: t('vehicle.rear'),
        selectedIndex: 0,
      },
      {
        triggers: [
          on('changed', [
            // 10.2 Vehicle: the camera presets, a state group of the car scene.
            ...Object.keys(VIEWS).map((view, i) =>
              ifThen(`event.index == ${i}`, [
                { action: 'setState', target: 'n_viewport', group: 'view', state: view },
              ]),
            ),
            // P1 orbit: the same preset again brings an orbited camera back (a new preset's state
            // change does that by itself).
            {
              action: 'resetProperty',
              target: 'n_viewport/n_cam',
              prop: 'position',
              transition: { durationMs: 600, easing: 'easeInOutCubic' },
            },
          ]),
        ],
      },
    ),
    label('n_paintLabel', 'vehicle.paint', { x: 1120, y: 300 }),
    {
      id: 'n_swatches',
      type: 'group',
      name: 'swatches',
      props: { x: 1120, y: 344, layout: 'stack', direction: 'row', gap: tok('space.m') },
      children: PAINTS.map(([name, color], i) => ({
        id: `n_swatch${i + 1}`,
        type: 'ellipse',
        name: `swatch${i + 1}`,
        props: { width: 64, height: 64, fill: color, stroke: tok('color.outline'), strokeWidth: 2 },
        triggers: [
          on('click', [{ action: 'setState', target: 'n_viewport', group: 'paint', state: name }]),
        ],
      })),
    },
    label('n_doorsLabel', 'vehicle.openDoors', { x: 1120, y: 470 }),
    inst(
      'n_doors',
      'cmp_stdToggle',
      { x: 1420, y: 456 },
      { on: bind('data.vehicle.doorsOpen', false) },
      {
        triggers: [
          on('changed', [
            { action: 'setData', path: 'data.vehicle.doorsOpen', value: bind('event.on', false) },
          ]),
        ],
      },
    ),
  ],
  {
    // The doors follow data.vehicle.doorsOpen (set by the toggle, or by tapping a door of the car,
    // P1 picking); the toggle goes back to showing the data.
    triggers: [
      {
        on: 'dataChanged',
        path: 'data.vehicle.doorsOpen',
        do: [
          {
            action: 'if',
            when: 'event.value',
            then: [{ action: 'playClip', target: 'n_viewport/n_car', clip: 'DoorsOpen' }],
            else: [
              {
                action: 'playClip',
                target: 'n_viewport/n_car',
                clip: 'DoorsOpen',
                direction: 'reverse',
              },
            ],
          },
          { action: 'setState', target: 'n_doors', group: 'local', state: 'inherit' },
        ],
      },
    ],
  },
);

const settingRow = (id: string, key: string, control: Json): Json => ({
  id,
  type: 'group',
  name: id.slice(2),
  props: { layout: 'stack', direction: 'row', alignItems: 'center', gap: tok('space.l') },
  children: [label(`${id}Label`, key), control],
});
const settings = screen(
  'scr_settings',
  'Settings',
  [
    title('settings.title'),
    {
      id: 'n_form',
      type: 'group',
      name: 'form',
      props: { x: 80, y: 176, layout: 'stack', direction: 'column', gap: tok('space.xl') },
      children: [
        settingRow(
          'n_language',
          'settings.language',
          inst(
            'n_languageControl',
            'cmp_stdSegmentedControl',
            {},
            {
              segment1: 'English',
              segment2: 'Deutsch',
              segment3: '',
              selectedIndex: bind("locale == 'de-DE' ? 1 : 0", 0),
            },
            {
              triggers: [
                on('changed', [
                  {
                    action: 'if',
                    when: 'event.index == 1',
                    then: [{ action: 'setLocale', locale: 'de-DE' }],
                    else: [{ action: 'setLocale', locale: 'en-US' }],
                  },
                ]),
              ],
            },
          ),
        ),
        settingRow(
          'n_brightness',
          'settings.brightness',
          inst(
            'n_brightnessControl',
            'cmp_stdSlider',
            {},
            {
              value: bind('data.settings.brightness', 80),
              min: 10,
              max: 100,
              step: 1,
            },
            // Two-way: the slider shows the data value and writes it back (10.2 Settings).
            {
              triggers: [
                on('valueChanged', [setData('data.settings.brightness', bind('event.value', 80))]),
              ],
            },
          ),
        ),
        settingRow(
          'n_units',
          'settings.units',
          inst(
            'n_unitsControl',
            'cmp_stdSegmentedControl',
            {},
            {
              segment1: t('units.kmh'),
              segment2: t('units.mph'),
              segment3: '',
              selectedIndex: bind("data.settings.units == 'mph' ? 1 : 0", 0),
            },
            {
              triggers: [
                on('changed', [
                  setData('data.settings.units', bind("event.index == 1 ? 'mph' : 'kmh'", 'kmh')),
                ]),
              ],
            },
          ),
        ),
        // P1: the Home speed from the sine signal or the recorded drive cycle (a sequence).
        settingRow(
          'n_speedSource',
          'settings.speedSource',
          inst(
            'n_speedSourceControl',
            'cmp_stdSegmentedControl',
            {},
            {
              segment1: t('settings.speedSine'),
              segment2: t('settings.speedCycle'),
              segment3: '',
              selectedIndex: bind("data.settings.speedSource == 'cycle' ? 1 : 0", 0),
            },
            {
              triggers: [
                on('changed', [
                  setData(
                    'data.settings.speedSource',
                    bind("event.index == 1 ? 'cycle' : 'sine'", 'sine'),
                  ),
                ]),
              ],
            },
          ),
        ),
      ],
    },
    inst(
      'n_reset',
      'cmp_stdButton',
      { x: 80, y: BOTTOM_Y, width: 360 },
      { label: t('settings.reset'), variant: 'danger' },
      {
        triggers: [
          on('activated', [
            {
              action: 'openOverlay',
              component: 'cmp_stdDialog',
              id: 'resetDialog',
              params: {
                title: t('settings.resetTitle'),
                message: t('settings.resetMessage'),
                confirmLabel: t('settings.resetConfirm'),
                cancelLabel: t('common.cancel'),
                tone: 'danger',
              },
            },
          ]),
        ],
      },
    ),
  ],
  {
    // Confirming the dialog (it closes with result "confirm") resets the demo data.
    triggers: [
      on(
        'overlayClosed',
        [setData('data.settings.brightness', 80), setData('data.settings.units', 'kmh')],
        { when: "event.id == 'resetDialog' && event.result == 'confirm'" },
      ),
    ],
  },
);

// ---- assemble ----------------------------------------------------------------------------------
const ids: Record<string, string> = { prj: 'prj_driveDemo01', scr: 'scr_home' };
const files = templateFiles(
  'center',
  'Drive Demo',
  (prefix) => ids[prefix] ?? `${prefix}_x${++nodeSeq}`,
)
  .filter((f) => f.kind !== 'screen' && f.kind !== 'strings')
  .map((f) => {
    if (f.kind !== 'project')
      return { path: f.path, kind: f.kind as DocKind, data: f.data as Json };
    const p = { ...(f.data as Json) };
    Object.assign(p, {
      startScreen: 'scr_shell',
      locales: ['en-US', 'de-DE'],
      defaultLocale: 'en-US',
      themes: ['day', 'night'],
      defaultTheme: 'night',
    });
    return { path: f.path, kind: 'project' as DocKind, data: p };
  });
files.push(
  { path: 'screens/shell.screen.json', kind: 'screen', data: shell },
  { path: 'screens/home.screen.json', kind: 'screen', data: home },
  { path: 'screens/media/library.screen.json', kind: 'screen', data: library },
  { path: 'screens/media/now-playing.screen.json', kind: 'screen', data: nowPlaying },
  { path: 'screens/vehicle.screen.json', kind: 'screen', data: vehicle },
  { path: 'scenes/car.scene3d.json', kind: 'scene3d', data: carScene },
  ...(await demoAssetMetas()),
  driveCycleMeta(),
  { path: 'screens/settings.screen.json', kind: 'screen', data: settings },
  { path: 'locales/en-US.strings.json', kind: 'strings', data: strings('en-US', 0) },
  { path: 'locales/de-DE.strings.json', kind: 'strings', data: strings('de-DE', 1) },
  ...dataDocs.map((d) => ({ path: d.path, kind: 'data' as DocKind, data: d.data })),
);

const texts = files.map((f) => ({ path: f.path, text: serializeDocument(f.kind, f.data) }));
for (const f of texts) {
  const target = join(OUT, f.path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, f.text);
}
writeFileSync(join(OUT, '.gitignore'), PROJECT_GITIGNORE);
// The default font (Inter, OFL): its meta comes with the template, the file is copied here.
const fontTarget = join(OUT, STD_FONT_PATH);
mkdirSync(dirname(fontTarget), { recursive: true });
copyFileSync(
  resolve(dirname(fileURLToPath(import.meta.url)), '../../packages/std-library', STD_FONT_PATH),
  fontTarget,
);

const { store, problems } = loadProject(texts);
const all = [...problems, ...store.validate()];
const count = (s: string) => all.filter((p) => p.severity === s).length;
console.log(`${texts.length} documents written to samples/drive-demo`);
console.log(
  `problems: ${count('error')} errors, ${count('warning')} warnings, ${count('info')} info`,
);
for (const p of all)
  console.log(`  ${p.severity} ${p.code} ${p.docId ?? ''} ${p.path}: ${p.message}`);
