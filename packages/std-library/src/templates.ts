/**
 * New-project templates (07 § 7.2). Each template has a device profile, the standard day/night
 * tokens, the standard component library in `components/std/`, en-US strings and a start screen.
 * The Inter font asset is added by the editor (not bundled here yet).
 *
 * Three kinds:
 * - **empty**: one empty start screen for a kind of display (the five of 07 § 7.2);
 * - **starter**: a designed, working display to start from (`starters/`), with its own screens,
 *   components, data and strings;
 * - **lesson**: a small working project that teaches one thing; the editor's Learn panel walks
 *   through it (07 § 7.21).
 */
import { STD_FONT_PATH, stdFontMeta } from './fonts';
import { stdComponentFiles } from './components';
import { cloneJson, type JsonObject } from './json';
import { STARTER_CONTENT, type StarterContent } from './starters';
import { stdTokensDocument } from './tokens';

export type EmptyTemplateId = 'blank' | 'cluster' | 'center' | 'phone' | 'industrial';
export type StarterId =
  | 'ev-cluster'
  | 'sport-cluster'
  | 'compact-cluster'
  | 'infotainment'
  | 'hud'
  | 'motorcycle'
  | 'ebike'
  | 'three-wheeler'
  | 'companion-app'
  | 'machine-panel'
  | 'thermostat'
  | 'charger';
export type LessonId =
  | 'lesson-states'
  | 'lesson-data'
  | 'lesson-pages'
  | 'lesson-animation'
  | 'lesson-lists'
  | 'lesson-themes';
export type TemplateId = EmptyTemplateId | StarterId | LessonId;

/** Device profile of a template (02 § 2.15). */
export interface TemplateDevice {
  id: string;
  name: string;
  width: number;
  height: number;
  dpr: number;
  class: 'embedded' | 'desktop' | 'android' | 'web';
  limits: {
    maxTextureSize: number;
    textureMemoryMB: number;
    maxTriangles: number;
    maxViewports3d: number;
  };
}

/** The groups of designed starters, in the order of the start page's filter (07 § 7.2). */
export const STARTER_GROUPS = [
  { id: 'car', title: 'Car' },
  { id: 'two-wheels', title: 'Two and three wheels' },
  { id: 'home-industry', title: 'Home and industry' },
] as const;

export type StarterGroup = (typeof STARTER_GROUPS)[number]['id'];

export interface Template {
  id: TemplateId;
  label: string;
  device: TemplateDevice;
  /** Theme the project opens in. Automotive templates start dark. */
  defaultTheme: 'day' | 'night';
  kind: 'empty' | 'starter' | 'lesson';
  /** Starters: the filter of the start page that lists them. */
  group?: StarterGroup;
  /** Starters and lessons: a short name and one or two sentences for their card. */
  title?: string;
  about?: string;
  /** Starters: the vehicle that the in-vehicle view of Play shows at first (07 § 7.15). Default: a sedan. */
  vehicle?: 'motorcycle' | 'three-wheeler';
}

/** Device limits by kind of hardware (02 § 2.15). */
const LIMITS = {
  carDisplay: {
    maxTextureSize: 4096,
    textureMemoryMB: 256,
    maxTriangles: 300000,
    maxViewports3d: 2,
  },
  small: { maxTextureSize: 2048, textureMemoryMB: 64, maxTriangles: 50000, maxViewports3d: 1 },
  desktop: {
    maxTextureSize: 8192,
    textureMemoryMB: 1024,
    maxTriangles: 1000000,
    maxViewports3d: 4,
  },
};

const embedded = (
  id: string,
  name: string,
  width: number,
  height: number,
  limits: TemplateDevice['limits'] = LIMITS.carDisplay,
): TemplateDevice => ({
  id,
  name,
  width,
  height,
  dpr: 1,
  class: 'embedded',
  limits: { ...limits },
});

const starter = (
  id: StarterId,
  group: StarterGroup,
  title: string,
  device: TemplateDevice,
  defaultTheme: 'day' | 'night',
  about: string,
  vehicle?: Template['vehicle'],
): Template => ({
  id,
  label: `${title} ${device.width}×${device.height}`,
  device,
  defaultTheme,
  kind: 'starter',
  group,
  title,
  about,
  ...(vehicle === undefined ? {} : { vehicle }),
});

const lesson = (
  id: LessonId,
  title: string,
  about: string,
  defaultTheme: 'day' | 'night',
): Template => ({
  id,
  label: title,
  device: {
    id: 'dev_desktop',
    name: 'Desktop',
    width: 1280,
    height: 720,
    dpr: 1,
    class: 'desktop',
    limits: { ...LIMITS.desktop },
  },
  defaultTheme,
  kind: 'lesson',
  title,
  about,
});

/** The empty templates of the New project dialog, in the order of 07 § 7.2. */
const EMPTY_TEMPLATES: readonly Template[] = [
  {
    id: 'blank',
    label: 'Blank (1280×720 desktop)',
    device: {
      id: 'dev_desktop',
      name: 'Desktop',
      width: 1280,
      height: 720,
      dpr: 1,
      class: 'desktop',
      limits: {
        maxTextureSize: 8192,
        textureMemoryMB: 1024,
        maxTriangles: 1000000,
        maxViewports3d: 4,
      },
    },
    defaultTheme: 'day',
    kind: 'empty',
  },
  {
    id: 'cluster',
    label: 'Instrument cluster 1920×720',
    device: {
      id: 'dev_cluster',
      name: 'Instrument cluster',
      width: 1920,
      height: 720,
      dpr: 1,
      class: 'embedded',
      limits: {
        maxTextureSize: 4096,
        textureMemoryMB: 256,
        maxTriangles: 300000,
        maxViewports3d: 2,
      },
    },
    defaultTheme: 'night',
    kind: 'empty',
  },
  {
    id: 'center',
    label: 'Center display 1920×1080',
    device: {
      id: 'dev_center',
      name: 'Center display',
      width: 1920,
      height: 1080,
      dpr: 1,
      class: 'embedded',
      limits: {
        maxTextureSize: 4096,
        textureMemoryMB: 256,
        maxTriangles: 300000,
        maxViewports3d: 2,
      },
    },
    defaultTheme: 'night',
    kind: 'empty',
  },
  {
    id: 'phone',
    label: 'Phone 412×915',
    device: {
      id: 'dev_phone',
      name: 'Android phone',
      width: 412,
      height: 915,
      dpr: 2.625,
      class: 'android',
      limits: {
        maxTextureSize: 4096,
        textureMemoryMB: 192,
        maxTriangles: 200000,
        maxViewports3d: 1,
      },
    },
    defaultTheme: 'day',
    kind: 'empty',
  },
  {
    id: 'industrial',
    label: 'Industrial panel 1024×600',
    device: {
      id: 'dev_panel',
      name: 'Industrial panel',
      width: 1024,
      height: 600,
      dpr: 1,
      class: 'embedded',
      limits: { maxTextureSize: 2048, textureMemoryMB: 64, maxTriangles: 50000, maxViewports3d: 1 },
    },
    defaultTheme: 'day',
    kind: 'empty',
  },
];

/** Designed displays to start from, by group: car, two wheels, home and industry. */
const STARTERS: readonly Template[] = [
  starter(
    'ev-cluster',
    'car',
    'EV cluster',
    embedded('dev_cluster', 'Instrument cluster', 1920, 720),
    'night',
    'Speed in a ring of power and regeneration, battery and range, the lane ahead and the next turn.',
  ),
  starter(
    'sport-cluster',
    'car',
    'Sport cluster',
    embedded('dev_cluster', 'Instrument cluster', 1920, 720),
    'night',
    'Two dials for a petrol car: revs with a shift light and red line, speed, gear, fuel and oil.',
  ),
  starter(
    'compact-cluster',
    'car',
    'Compact cluster',
    embedded('dev_cluster', 'Instrument cluster', 1024, 600, LIMITS.small),
    'night',
    'For a small 7 inch display: revs along one wide arc, speed, fuel and range, and a card to tap.',
  ),
  starter(
    'infotainment',
    'car',
    'Center display',
    embedded('dev_center', 'Center display', 1920, 1080),
    'night',
    'Four pages behind a side bar: home with cards, media with a track list, climate and settings.',
  ),
  starter(
    'hud',
    'car',
    'Head-up display',
    embedded('dev_hud', 'Head-up display', 1280, 480, LIMITS.small),
    'night',
    'Speed, the speed limit, the next turn and assistance in light on black, as on a windshield.',
  ),
  starter(
    'companion-app',
    'car',
    'Car companion app',
    {
      id: 'dev_phone',
      name: 'Android phone',
      width: 412,
      height: 915,
      dpr: 2.625,
      class: 'android',
      limits: {
        maxTextureSize: 4096,
        textureMemoryMB: 192,
        maxTriangles: 200000,
        maxViewports3d: 1,
      },
    },
    'day',
    'The car on the phone: charge and range, lock and unlock, climate before you leave, where it is parked.',
  ),
  starter(
    'motorcycle',
    'two-wheels',
    'Motorcycle dash',
    embedded('dev_moto', 'Motorcycle display', 800, 480, LIMITS.small),
    'night',
    'A rev bar over the top, speed and gear in the middle, riding mode, fuel and trip.',
    'motorcycle',
  ),
  starter(
    'ebike',
    'two-wheels',
    'E-bike display',
    embedded('dev_ebike', 'E-bike display', 480, 800, LIMITS.small),
    'day',
    'Speed, battery and range in daylight, and five assist levels you change with plus and minus.',
  ),
  starter(
    'three-wheeler',
    'two-wheels',
    'Three-wheeler',
    embedded('dev_three', 'Three-wheeler display', 800, 480, LIMITS.small),
    'night',
    'Speed on a thick ring, battery and range, forward, neutral and reverse, and a fare meter.',
    'three-wheeler',
  ),
  starter(
    'machine-panel',
    'home-industry',
    'Machine panel',
    embedded('dev_panel', 'Industrial panel', 1024, 600, LIMITS.small),
    'day',
    'Start, stop and reset with big targets, a production counter, line speed, readings and alarms.',
  ),
  starter(
    'thermostat',
    'home-industry',
    'Smart thermostat',
    embedded('dev_round', 'Round display', 480, 480, LIMITS.small),
    'night',
    'A round display: the set temperature on a dial, heat, cool or auto, and plus and minus.',
  ),
  starter(
    'charger',
    'home-industry',
    'Charging station',
    embedded('dev_kiosk', 'Charging station', 800, 1280, LIMITS.small),
    'day',
    'Three steps on a portrait screen: plug in, charging with power, energy and cost, and done.',
  ),
];

/** Small working projects that teach one thing each (07 § 7.21). */
const LESSONS: readonly Template[] = [
  lesson(
    'lesson-states',
    'States and triggers',
    'Turn signals and a light switch: state groups, taps that change them, and a timer that blinks.',
    'night',
  ),
  lesson(
    'lesson-data',
    'Live data',
    'A speedometer and a battery that move by themselves: data sources, bindings and number formats.',
    'night',
  ),
  lesson(
    'lesson-pages',
    'Pages and navigation',
    'A display with three pages: a navigator, buttons that switch pages and transitions between them.',
    'night',
  ),
  lesson(
    'lesson-animation',
    'Animation',
    'A welcome screen that builds itself up: the timeline, keys, easing and playing an animation.',
    'night',
  ),
  lesson(
    'lesson-lists',
    'Lists and components',
    'A playlist: a row component with parameters, repeated over a list of songs, and taps on a row.',
    'night',
  ),
  lesson(
    'lesson-themes',
    'Day, night and languages',
    'One screen in two themes and two languages: color tokens, the string table and switching both.',
    'day',
  ),
];

/** Every template: the empty ones of the New project dialog, then starters, then lessons. */
export const TEMPLATES: readonly Template[] = [...EMPTY_TEMPLATES, ...STARTERS, ...LESSONS];

/** A document of a new project. `data` is fresh: callers may mutate or freeze it. */
export interface TemplateFile {
  /** Path relative to the project root, forward slashes. */
  path: string;
  kind: 'project' | 'screen' | 'component' | 'tokens' | 'strings' | 'asset' | 'data';
  data: JsonObject;
}

/** `.gitignore` created with every project (04 § 4.1). */
export const PROJECT_GITIGNORE = '.hmicraft/\n';

/** The template with this id. Throws for an unknown id. */
export function getTemplate(templateId: TemplateId): Template {
  const t = TEMPLATES.find((x) => x.id === templateId);
  if (t === undefined) throw new Error(`Unknown project template "${String(templateId)}"`);
  return t;
}

/**
 * Documents of a new project, unserialized (write them with the model's `serializeDocument`).
 * `newId(prefix)` generates ids such as `prj_…`, `scr_…` and `n_…` (04 § 4.2). In an empty
 * template the project, its start screen and the screen's root node get fresh ids; a starter or
 * lesson gets a fresh project id and keeps the ids of its own documents. Standard components keep
 * their `cmp_std…` ids.
 */
export function templateFiles(
  templateId: TemplateId,
  projectName: string,
  newId: (prefix: string) => string,
): TemplateFile[] {
  const t = getTemplate(templateId);
  const name = projectName.trim() === '' ? 'Untitled' : projectName;
  const build = (STARTER_CONTENT as Partial<Record<TemplateId, () => StarterContent>>)[t.id];
  if (build !== undefined) return contentFiles(t, name, newId, build());
  const d = t.device;
  const screenId = newId('scr');
  const files: TemplateFile[] = [
    {
      path: 'project.hmc.json',
      kind: 'project',
      data: {
        format: 'hmicraft.project',
        formatVersion: 1,
        id: newId('prj'),
        name,
        startScreen: screenId,
        locales: ['en-US'],
        defaultLocale: 'en-US',
        themes: ['day', 'night'],
        defaultTheme: t.defaultTheme,
        deviceProfiles: [
          {
            id: d.id,
            name: d.name,
            width: d.width,
            height: d.height,
            dpr: d.dpr,
            class: d.class,
            limits: { ...d.limits },
          },
        ],
        activeDeviceProfile: d.id,
      },
    },
    {
      path: 'screens/home.screen.json',
      kind: 'screen',
      data: {
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: screenId,
        name: 'Home',
        designSize: [d.width, d.height],
        root: {
          id: newId('n'),
          type: 'group',
          name: 'root',
          props: { fill: { $token: 'color.surface' } },
        },
      },
    },
    { path: 'themes/tokens.json', kind: 'tokens', data: stdTokensDocument() },
    {
      path: 'locales/en-US.strings.json',
      kind: 'strings',
      data: {
        format: 'hmicraft.strings',
        formatVersion: 1,
        locale: 'en-US',
        strings: { 'app.title': name },
      },
    },
  ];
  for (const f of stdComponentFiles()) files.push(f);
  // The default font's meta document; the host copies the font file itself (STD_FONT_PATH).
  files.push({ path: `${STD_FONT_PATH}.meta.json`, kind: 'asset', data: stdFontMeta() });
  return files;
}

/** The device profile of a project made from `t`. */
function deviceProfile(t: Template): JsonObject {
  const d = t.device;
  return {
    id: d.id,
    name: d.name,
    width: d.width,
    height: d.height,
    dpr: d.dpr,
    class: d.class,
    limits: { ...d.limits },
  };
}

/** File name of a document: `Now playing` → `now-playing`. */
function slug(name: string): string {
  const s = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s === '' ? 'doc' : s;
}

/**
 * The files of a starter or lesson: its screens (the first is the start screen), the standard
 * tokens with its own, its strings per locale, the standard components and its own, its data.
 * The project gets a fresh id; documents keep the ids of the content.
 */
function contentFiles(
  t: Template,
  name: string,
  newId: (prefix: string) => string,
  c: StarterContent,
): TemplateFile[] {
  const first = c.screens[0];
  if (first === undefined) throw new Error(`Template ${t.id} has no screen`);
  const locales = ['en-US', ...Object.keys(c.locales ?? {})];
  const files: TemplateFile[] = [
    {
      path: 'project.hmc.json',
      kind: 'project',
      data: {
        format: 'hmicraft.project',
        formatVersion: 1,
        id: newId('prj'),
        name,
        startScreen: first['id'] as string,
        locales,
        defaultLocale: 'en-US',
        themes: ['day', 'night'],
        defaultTheme: t.defaultTheme,
        deviceProfiles: [deviceProfile(t)],
        activeDeviceProfile: t.device.id,
        ...(t.vehicle === undefined ? {} : { settings: { vehicleView: { vehicle: t.vehicle } } }),
      },
    },
  ];
  const used = new Set<string>();
  const unique = (folder: string, base: string, ext: string): string => {
    let p = `${folder}/${base}${ext}`;
    for (let i = 2; used.has(p); i++) p = `${folder}/${base}-${i}${ext}`;
    used.add(p);
    return p;
  };
  for (const scr of c.screens) {
    files.push({
      path: unique('screens', slug(String(scr['name'])), '.screen.json'),
      kind: 'screen',
      data: cloneJson(scr),
    });
  }
  const tokens = stdTokensDocument();
  Object.assign(tokens['tokens'] as JsonObject, cloneJson(c.tokens ?? {}));
  files.push({ path: 'themes/tokens.json', kind: 'tokens', data: tokens });
  const strings: Record<string, Record<string, string>> = {
    ...(c.locales ?? {}),
    'en-US': { 'app.title': name, ...(c.strings ?? {}) },
  };
  for (const locale of locales) {
    files.push({
      path: `locales/${locale}.strings.json`,
      kind: 'strings',
      data: {
        format: 'hmicraft.strings',
        formatVersion: 1,
        locale,
        strings: { ...(strings[locale] ?? {}) },
      },
    });
  }
  for (const f of stdComponentFiles()) files.push(f);
  for (const cmp of c.components ?? []) {
    files.push({
      path: unique('components', slug(String(cmp['name'])), '.component.json'),
      kind: 'component',
      data: cloneJson(cmp),
    });
  }
  for (const doc of c.data ?? []) {
    files.push({
      path: unique('data', slug(String(doc['name'])), '.data.json'),
      kind: 'data',
      data: cloneJson(doc),
    });
  }
  files.push({ path: `${STD_FONT_PATH}.meta.json`, kind: 'asset', data: stdFontMeta() });
  return files;
}
