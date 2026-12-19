/** Test helpers (Node only): spec examples, schema fixtures, generated documents, patch replay. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORMAT_TO_KIND } from '@hmicraft/schema';
import type { Rng } from './ids';
import { generateId } from './ids';
import { isJsonObject, parsePointer } from './json';
import { classifyDocument, isIgnoredPath } from './paths';
import type { Command, DocKind, DocPatch, JsonObject, JsonValue, ProjectFile } from './types';

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SPEC_DIR = resolve(PACKAGE_ROOT, '../../Docs/spec');
export const FIXTURES_DIR = resolve(PACKAGE_ROOT, '../schema/fixtures/valid');

/** The bundled sample as written by samples/tools/build-drive-demo.ts (10 § 10.2). */
export const DRIVE_DEMO = join(PACKAGE_ROOT, '../../samples/drive-demo');

/** The document files of the real samples/drive-demo folder, with project-relative paths. */
export function driveDemoFiles(): ProjectFile[] {
  const out: ProjectFile[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      const rel = relative(DRIVE_DEMO, full).split(sep).join('/');
      if (isIgnoredPath(rel)) continue;
      if (statSync(full).isDirectory()) walk(full);
      else if (classifyDocument(rel) !== null)
        out.push({ path: rel, text: readFileSync(full, 'utf8') });
    }
  };
  walk(DRIVE_DEMO);
  return out;
}

/** A full-document JSON example of the spec. */
export interface SpecExample {
  file: string;
  line: number;
  kind: DocKind;
  text: string;
}

/** Every ```json block of 02 and 04 that is a whole document (`format` field). */
export function specExamples(): SpecExample[] {
  const out: SpecExample[] = [];
  for (const file of ['02-data-model.md', '04-project-format.md']) {
    const md = readFileSync(join(SPEC_DIR, file), 'utf8');
    for (const m of md.matchAll(/```json\r?\n([\s\S]*?)```/g)) {
      const block = (m[1] ?? '').replace(/\[\s*…\s*\]/g, '[]');
      let value: unknown;
      try {
        value = JSON.parse(block);
      } catch {
        continue;
      }
      if (!isJsonObject(value) || typeof value['format'] !== 'string') continue;
      const kind = FORMAT_TO_KIND[value['format']];
      if (kind === undefined || kind === 'bundle') continue;
      out.push({ file, line: md.slice(0, m.index).split('\n').length + 1, kind, text: block });
    }
  }
  return out;
}

/** Project path for a document of a kind, e.g. `screens/home.screen.json`. */
export function projectPathFor(kind: DocKind, stem: string): string {
  switch (kind) {
    case 'project':
      return 'project.hmc.json';
    case 'screen':
      return `screens/${stem}.screen.json`;
    case 'component':
      return `components/${stem}.component.json`;
    case 'scene3d':
      return `scenes/${stem}.scene3d.json`;
    case 'tokens':
      return 'themes/tokens.json';
    case 'strings':
      return `locales/${stem}.strings.json`;
    case 'data':
      return `data/${stem}.data.json`;
    case 'asset':
      return `assets/${stem}.meta.json`;
  }
}

/** The schema package's valid fixtures as project files (the bundle fixture excluded). */
export function fixtureProjectFiles(): ProjectFile[] {
  const files: ProjectFile[] = [];
  for (const name of readdirSync(FIXTURES_DIR).sort()) {
    if (!name.endsWith('.json')) continue;
    const text = readFileSync(join(FIXTURES_DIR, name), 'utf8');
    const data = JSON.parse(text) as JsonObject;
    const kind = FORMAT_TO_KIND[String(data['format'])];
    if (kind === undefined || kind === 'bundle') continue;
    const stem = name.slice(0, name.indexOf('.'));
    const path = kind === 'asset' ? `assets/${name}` : projectPathFor(kind, stem);
    files.push({ path, text });
  }
  return files;
}

const TYPES_2D = ['rect', 'ellipse', 'arc', 'text', 'image', 'group'] as const;

/** A random number with up to 6 decimals, sometimes an integer. */
function num(rng: Rng, max: number): number {
  const v = rng() * max;
  return rng() < 0.3 ? Math.round(v) : Math.round(v * 1e6) / 1e6;
}

/** Generates a screen with `count` nodes (root included) under a few nested groups. */
export function generateScreen(count: number, rng: Rng, id = 'scr_gen'): JsonObject {
  let made = 1;
  const mk = (depth: number): JsonObject => {
    const type = depth < 3 && rng() < 0.25 ? 'group' : (TYPES_2D[Math.floor(rng() * 5)] ?? 'rect');
    made++;
    const props: JsonObject = { x: num(rng, 1920), y: num(rng, 1080) };
    if (rng() < 0.5) props['width'] = num(rng, 400);
    if (rng() < 0.5) props['height'] = num(rng, 400);
    if (type === 'rect' && rng() < 0.5)
      props['fill'] = rng() < 0.5 ? '#d9d9d9' : { $token: 'color.surface' };
    if (type === 'text') props['text'] = rng() < 0.5 ? `Label ${made}` : { $t: 'home.title' };
    if (type === 'arc') props['endAngle'] = { $bind: 'data.vehicle.speed', fallback: -135.123456 };
    if (rng() < 0.2) props['opacity'] = num(rng, 1);
    if (rng() < 0.1) props['rotation'] = 0;
    const node: JsonObject = { id: generateId('n', rng), type, name: `${type}_${made}`, props };
    if (type === 'group') {
      const children: JsonValue[] = [];
      const n = 1 + Math.floor(rng() * 6);
      for (let i = 0; i < n && made < count; i++) children.push(mk(depth + 1));
      node['children'] = children;
    }
    return node;
  };
  const rootChildren: JsonValue[] = [];
  while (made < count) rootChildren.push(mk(1));
  return {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id,
    name: 'Generated',
    designSize: [1920, 1080],
    root: { id: 'n_root', type: 'group', name: 'root', children: rootChildren },
  };
}

/** Minimal project files around a set of documents (project, tokens, strings). */
export function baseProjectFiles(extra: ProjectFile[] = []): ProjectFile[] {
  const project = {
    format: 'hmicraft.project',
    formatVersion: 1,
    id: 'prj_test',
    name: 'Test',
    startScreen: 'scr_home',
    locales: ['en-US', 'de-DE'],
    defaultLocale: 'en-US',
    themes: ['day', 'night'],
    defaultTheme: 'day',
    deviceProfiles: [{ id: 'dev_a', name: 'A', width: 1920, height: 1080, class: 'embedded' }],
  };
  const tokens = {
    format: 'hmicraft.tokens',
    formatVersion: 1,
    tokens: {
      'color.surface': { type: 'color', values: { day: '#FFFFFFFF', night: '#000000FF' } },
    },
  };
  const en = {
    format: 'hmicraft.strings',
    formatVersion: 1,
    locale: 'en-US',
    strings: { 'home.title': 'Home' },
  };
  const de = {
    format: 'hmicraft.strings',
    formatVersion: 1,
    locale: 'de-DE',
    strings: { 'home.title': 'Start' },
  };
  return [
    { path: 'project.hmc.json', text: JSON.stringify(project) },
    { path: 'themes/tokens.json', text: JSON.stringify(tokens) },
    { path: 'locales/en-US.strings.json', text: JSON.stringify(en) },
    { path: 'locales/de-DE.strings.json', text: JSON.stringify(de) },
    ...extra,
  ];
}

/** A screen document file. */
export function screenFile(data: JsonObject, stem = 'home'): ProjectFile {
  return { path: `screens/${stem}.screen.json`, text: JSON.stringify(data) };
}

const file = (path: string, data: JsonObject): ProjectFile => ({
  path,
  text: JSON.stringify(data),
});

const node = (
  id: string,
  type: string,
  name: string,
  props: JsonObject = {},
  extra: JsonObject = {},
): JsonObject => ({
  id,
  type,
  name,
  ...extra,
  ...(Object.keys(props).length > 0 ? { props } : {}),
});

/**
 * A small project shaped like the golden demo "Drive Demo" (10 § 10.2): an embedded 1920×1080
 * profile with budgets, day/night themes with aliases, en-US/de-DE strings, three data sources,
 * a shell with a navigator node, Home (gauge, clock, automatic state group, intro animation, toast
 * overlay), Media (repeater), Vehicle (viewport3d with a car scene) and Settings, three
 * components and four assets. It is expected to have no problems at all.
 */
export function goldenDemoFiles(): ProjectFile[] {
  const project = {
    format: 'hmicraft.project',
    formatVersion: 1,
    id: 'prj_drive',
    name: 'Drive Demo',
    startScreen: 'scr_shell',
    locales: ['en-US', 'de-DE'],
    defaultLocale: 'en-US',
    themes: ['day', 'night'],
    defaultTheme: 'night',
    deviceProfiles: [
      {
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
    ],
    activeDeviceProfile: 'dev_center',
    settings: { themeTransitionMs: 300, randomSeed: 1 },
  };
  const tokens = {
    format: 'hmicraft.tokens',
    formatVersion: 1,
    tokens: {
      'palette.blue.500': { type: 'color', value: '#3D8BFFFF' },
      'color.accent': { type: 'color', value: { $token: 'palette.blue.500' } },
      'color.surface': { type: 'color', values: { day: '#F4F6F8FF', night: '#0B0E13FF' } },
      'color.onSurface': { type: 'color', values: { day: '#11151CFF', night: '#E8EDF2FF' } },
      'color.onSurfaceMuted': { type: 'color', values: { day: '#5B6573FF', night: '#8C96A3FF' } },
      'color.track': { type: 'color', values: { day: '#DDE2E8FF', night: '#222A35FF' } },
      'color.danger': { type: 'color', value: '#FF3B30FF' },
      'font.default': { type: 'string', value: 'Inter' },
      'radius.m': { type: 'number', value: 12 },
      'text.caption': { type: 'number', values: { day: 14, night: 16 } },
      'color.onAccent': { type: 'color', value: '#0B0E13FF' },
    },
  };
  const en = {
    'home.title': 'Home',
    'home.toggleTheme': 'Day/Night',
    'units.speed': 'km/h',
    'media.trackCount': '{n} tracks',
    'tab.home': 'Home',
    'tab.media': 'Media',
    'tab.vehicle': 'Vehicle',
    'tab.settings': 'Settings',
    'toast.speeding': 'Slow down',
  };
  const de = {
    'home.title': 'Start',
    'home.toggleTheme': 'Tag/Nacht',
    'units.speed': 'km/h',
    'media.trackCount': '{n} Titel',
    'tab.home': 'Start',
    'tab.media': 'Medien',
    'tab.vehicle': 'Fahrzeug',
    'tab.settings': 'Einstellungen',
    'toast.speeding': 'Langsamer fahren',
  };
  const strings = (locale: string, s: JsonObject): JsonObject => ({
    format: 'hmicraft.strings',
    formatVersion: 1,
    locale,
    strings: s,
  });
  const data = (id: string, name: string, fields: JsonObject): JsonObject => ({
    format: 'hmicraft.data',
    formatVersion: 1,
    id,
    name,
    fields,
  });
  const asset = (id: string, kind: string, extra: JsonObject): JsonObject => ({
    format: 'hmicraft.asset',
    formatVersion: 1,
    id,
    kind,
    ...extra,
  });
  const button = {
    format: 'hmicraft.component',
    formatVersion: 1,
    id: 'cmp_button',
    name: 'Button',
    params: {
      label: { type: 'text', default: 'Button' },
      variant: { type: 'enum', values: ['primary', 'secondary'], default: 'primary' },
    },
    events: [{ name: 'activated' }],
    root: node(
      'n_root',
      'group',
      'root',
      { width: 200, height: 64 },
      {
        triggers: [{ on: 'click', do: [{ action: 'emit', event: 'activated' }] }],
        children: [
          node('n_bg', 'rect', 'bg', {
            width: 'fill',
            height: 'fill',
            fill: { $token: 'color.accent' },
            cornerRadius: { $token: 'radius.m' },
          }),
          node('n_label', 'text', 'label', {
            x: 16,
            y: 18,
            text: { $bind: 'param.label' },
            fontSize: 20,
            color: { $token: 'color.onAccent' },
          }),
        ],
      },
    ),
  };
  const trackRow = {
    format: 'hmicraft.component',
    formatVersion: 1,
    id: 'cmp_trackRow',
    name: 'Track row',
    params: {
      title: { type: 'text', default: '' },
      artist: { type: 'text', default: '' },
      selected: { type: 'boolean', default: false },
    },
    events: [{ name: 'selected' }],
    root: node(
      'n_root',
      'group',
      'root',
      { width: 600, height: 72 },
      {
        triggers: [{ on: 'click', do: [{ action: 'emit', event: 'selected' }] }],
        children: [
          node('n_highlight', 'rect', 'highlight', {
            width: 'fill',
            height: 'fill',
            fill: { $token: 'color.track' },
            opacity: { $bind: 'param.selected ? 1 : 0' },
          }),
          node('n_title', 'text', 'title', {
            x: 16,
            y: 8,
            text: { $bind: 'param.title' },
            fontSize: 24,
            color: { $token: 'color.onSurface' },
          }),
          node('n_artist', 'text', 'artist', {
            x: 16,
            y: 40,
            text: { $bind: 'param.artist' },
            fontSize: { $token: 'text.caption' },
            color: { $token: 'color.onSurfaceMuted' },
          }),
        ],
      },
    ),
  };
  const toast = {
    format: 'hmicraft.component',
    formatVersion: 1,
    id: 'cmp_toast',
    name: 'Toast',
    params: { message: { type: 'text', default: '' } },
    root: node(
      'n_root',
      'group',
      'root',
      { width: 400, height: 80 },
      {
        children: [
          node('n_bg', 'rect', 'bg', {
            width: 'fill',
            height: 'fill',
            fill: { $token: 'color.danger' },
          }),
          node('n_text', 'text', 'message', {
            x: 24,
            y: 24,
            text: { $bind: 'param.message' },
            fontSize: 24,
          }),
        ],
      },
    ),
  };
  const scene = {
    format: 'hmicraft.scene3d',
    formatVersion: 2,
    id: 's3d_car',
    name: 'Car',
    params: { paint: { type: 'color', default: '#B01E23FF' } },
    root: node(
      'n_scene',
      'scene',
      'scene',
      { envMap: 'ast_studio', background: 'transparent' },
      {
        children: [
          node('n_car', 'model', 'car', {
            asset: 'ast_car',
            'material.Paint.baseColor': { $bind: 'param.paint' },
          }),
          node('n_cam', 'camera', 'mainCam', {
            position: [4.2, 1.4, 5],
            target: [0, 0.6, 0],
            fov: 35,
          }),
          node('n_sun', 'light', 'sun', { rotation: [-50, 30, 0], intensity: 2.5 }),
        ],
      },
    ),
  };
  const tab = (id: string, name: string, y: number, label: string, to: string): JsonObject =>
    node(
      id,
      'instance',
      name,
      { x: 20, y },
      {
        component: 'cmp_button',
        params: { label: { $t: label } },
        triggers: [{ on: 'activated', do: [{ action: 'navigate', to, host: 'n_pages' }] }],
      },
    );
  const screen = (id: string, name: string, root: JsonObject, extra: JsonObject = {}) => ({
    format: 'hmicraft.screen',
    formatVersion: 1,
    id,
    name,
    designSize: [1920, 1080],
    root,
    ...extra,
  });
  const shell = screen(
    'scr_shell',
    'Shell',
    node(
      'n_root',
      'group',
      'root',
      { fill: { $token: 'color.surface' } },
      {
        children: [
          tab('n_tabHome', 'tabHome', 40, 'tab.home', 'scr_home'),
          tab('n_tabMedia', 'tabMedia', 120, 'tab.media', 'scr_media'),
          tab('n_tabVehicle', 'tabVehicle', 200, 'tab.vehicle', 'scr_vehicle'),
          tab('n_tabSettings', 'tabSettings', 280, 'tab.settings', 'scr_settings'),
          node('n_pages', 'navigator', 'pages', {
            x: 240,
            width: 1680,
            height: 1080,
            initialScreen: 'scr_home',
          }),
          node('n_dim', 'rect', 'dim', {
            width: 'fill',
            height: 'fill',
            fill: '#000000FF',
            opacity: { $bind: '1 - data.settings.brightness / 100' },
            hitTest: 'never',
          }),
        ],
      },
    ),
    {
      triggers: [{ on: 'keyDown', key: 'Escape', do: [{ action: 'back', host: 'n_pages' }] }],
    },
  );
  const home = screen(
    'scr_home',
    'Home',
    node(
      'n_root',
      'group',
      'root',
      {},
      {
        children: [
          node(
            'n_gauge',
            'group',
            'gauge',
            { x: 640, y: 240, width: 400, height: 400 },
            {
              children: [
                node('n_track', 'arc', 'track', {
                  width: 'fill',
                  height: 'fill',
                  thickness: 18,
                  color: { $token: 'color.track' },
                  cap: 'round',
                }),
                node('n_valueArc', 'arc', 'valueArc', {
                  width: 'fill',
                  height: 'fill',
                  thickness: 18,
                  cap: 'round',
                  color: { $token: 'color.accent' },
                  endAngle: {
                    $bind: 'mapRange(data.vehicle.speed, 0, 240, -135, 135, true)',
                    fallback: -135,
                  },
                }),
                node('n_speedText', 'text', 'speedText', {
                  x: 100,
                  y: 140,
                  width: 200,
                  text: {
                    $bind:
                      "fixed(data.settings.units == 'mph' ? data.vehicle.speed * 0.621371 : data.vehicle.speed, 0)",
                  },
                  fontSize: 96,
                  fontWeight: 300,
                  alignH: 'center',
                  color: { $token: 'color.onSurface' },
                }),
                node('n_unit', 'text', 'unit', {
                  x: 100,
                  y: 260,
                  width: 200,
                  text: { $t: 'units.speed' },
                  fontSize: 24,
                  alignH: 'center',
                  color: { $token: 'color.onSurfaceMuted' },
                }),
              ],
            },
          ),
          node('n_clock', 'text', 'clock', {
            x: 40,
            y: 40,
            text: { $bind: "formatTime(time.now, locale == 'en-US' ? 'h:mm A' : 'HH:mm')" },
            fontSize: 32,
          }),
          node('n_gear', 'text', 'gear', {
            x: 1500,
            y: 40,
            text: { $bind: 'data.vehicle.gear' },
            fontSize: 48,
          }),
          node('n_range', 'text', 'range', {
            x: 1500,
            y: 120,
            text: { $bind: "format('{0} km', formatNumber(data.vehicle.rangeKm))" },
            fontSize: { $token: 'text.caption' },
          }),
          node('n_logo', 'image', 'logo', {
            x: 40,
            y: 960,
            width: 128,
            height: 64,
            source: 'ast_logo',
          }),
          node(
            'n_themeBtn',
            'instance',
            'themeButton',
            { x: 40, y: 120 },
            {
              component: 'cmp_button',
              params: { label: { $t: 'home.toggleTheme' }, variant: 'secondary' },
              triggers: [
                {
                  on: 'activated',
                  do: [
                    { action: 'setTheme', theme: { $bind: "theme == 'day' ? 'night' : 'day'" } },
                  ],
                },
              ],
            },
          ),
        ],
      },
    ),
    {
      stateGroups: [
        {
          id: 'sg_speedMode',
          name: 'speedMode',
          initial: 'normal',
          states: [
            { name: 'normal', overrides: [] },
            {
              name: 'warning',
              overrides: [
                { target: 'n_valueArc', prop: 'color', value: { $token: 'color.danger' } },
              ],
            },
          ],
          transition: { durationMs: 250, easing: 'easeOutCubic' },
          auto: [{ when: 'data.vehicle.speed > 120', state: 'warning' }],
        },
      ],
      animations: [
        {
          name: 'intro',
          durationMs: 900,
          autoplay: true,
          tracks: [
            {
              target: 'n_gauge',
              prop: 'opacity',
              keys: [
                { t: 0, v: 0, easing: 'easeOutCubic' },
                { t: 900, v: 1 },
              ],
            },
          ],
        },
      ],
      triggers: [
        {
          on: 'stateEntered',
          group: 'speedMode',
          state: 'warning',
          do: [
            {
              action: 'openOverlay',
              component: 'cmp_toast',
              params: { message: { $t: 'toast.speeding' } },
              modal: false,
              autoCloseMs: 3000,
            },
          ],
        },
      ],
    },
  );
  const media = screen(
    'scr_media',
    'Media',
    node(
      'n_root',
      'group',
      'root',
      {},
      {
        children: [
          node('n_count', 'text', 'count', {
            x: 40,
            y: 40,
            text: { $t: 'media.trackCount', args: { n: { $bind: 'count(data.media.tracks)' } } },
            fontSize: 28,
          }),
          node(
            'n_list',
            'repeater',
            'list',
            { x: 40, y: 120, items: { $bind: 'data.media.tracks' } },
            {
              template: 'cmp_trackRow',
              itemParams: {
                title: { $bind: 'item.title' },
                artist: { $bind: 'item.artist' },
                selected: { $bind: 'index == data.media.currentIndex' },
              },
              itemKey: 'item.title',
              triggers: [
                {
                  on: 'selected',
                  do: [
                    {
                      action: 'setData',
                      path: 'data.media.currentIndex',
                      value: { $bind: 'event.index' },
                    },
                  ],
                },
              ],
            },
          ),
        ],
      },
    ),
  );
  const vehicle = screen(
    'scr_vehicle',
    'Vehicle',
    node(
      'n_root',
      'group',
      'root',
      {},
      {
        children: [
          node(
            'n_vp',
            'viewport3d',
            'viewport',
            { width: 1200, height: 700, transparent: true },
            { scene: 's3d_car', params: { paint: '#1E5BB0FF' } },
          ),
        ],
      },
    ),
  );
  const settings = screen(
    'scr_settings',
    'Settings',
    node(
      'n_root',
      'group',
      'root',
      {},
      {
        children: [
          node(
            'n_en',
            'instance',
            'english',
            { x: 40, y: 40 },
            {
              component: 'cmp_button',
              params: { label: 'EN' },
              triggers: [{ on: 'activated', do: [{ action: 'setLocale', locale: 'en-US' }] }],
            },
          ),
          node(
            'n_de',
            'instance',
            'german',
            { x: 260, y: 40 },
            {
              component: 'cmp_button',
              params: { label: 'DE' },
              triggers: [{ on: 'activated', do: [{ action: 'setLocale', locale: 'de-DE' }] }],
            },
          ),
          node('n_brightness', 'text', 'brightness', {
            x: 40,
            y: 140,
            text: { $bind: "fixed(data.settings.brightness, 0) + ' %'" },
            fontSize: 28,
          }),
        ],
      },
    ),
  );
  return [
    file('project.hmc.json', project),
    file('themes/tokens.json', tokens),
    file('locales/en-US.strings.json', strings('en-US', en)),
    file('locales/de-DE.strings.json', strings('de-DE', de)),
    file(
      'data/vehicle.data.json',
      data('ds_vehicle01', 'vehicle', {
        speed: { kind: 'signal', type: 'number', wave: 'sine', min: 0, max: 180, periodMs: 20000 },
        gear: { kind: 'value', type: 'string', value: 'D' },
        rangeKm: { kind: 'value', type: 'number', value: 420 },
      }),
    ),
    file(
      'data/media.data.json',
      data('ds_media01', 'media', {
        tracks: {
          kind: 'value',
          type: 'list',
          value: [
            { title: 'Night Drive', artist: 'Aurora Lane', durationMs: 215000 },
            { title: 'Coastline', artist: 'The Meridians', durationMs: 187000 },
          ],
        },
        currentIndex: { kind: 'value', type: 'integer', value: 0 },
      }),
    ),
    file(
      'data/settings.data.json',
      data('ds_settings01', 'settings', {
        brightness: { kind: 'value', type: 'number', value: 80 },
        units: { kind: 'value', type: 'string', value: 'kmh' },
      }),
    ),
    file(
      'assets/fonts/inter.ttf.meta.json',
      asset('ast_inter', 'font', { family: 'Inter', weight: [100, 900], style: 'normal' }),
    ),
    file(
      'assets/images/logo.png.meta.json',
      asset('ast_logo', 'image', { mipmaps: true, stats: { width: 512, height: 256 } }),
    ),
    file(
      'assets/models/car.glb.meta.json',
      asset('ast_car', 'model', {
        stats: {
          triangles: 182340,
          materials: ['Paint', 'Glass'],
          nodes: ['Body', 'DoorFL'],
          clips: ['DoorsOpen'],
          textureMB: 38.5,
        },
      }),
    ),
    file(
      'assets/env/studio.hdr.meta.json',
      asset('ast_studio', 'environment', { mapping: 'equirect' }),
    ),
    file('components/button.component.json', button),
    file('components/track-row.component.json', trackRow),
    file('components/toast.component.json', toast),
    file('scenes/car.scene3d.json', scene),
    file('screens/shell.screen.json', shell),
    file('screens/home.screen.json', home),
    file('screens/media.screen.json', media),
    file('screens/vehicle.screen.json', vehicle),
    file('screens/settings.screen.json', settings),
  ];
}

/** Saved text of every document of a store, by path. */
export function projectTexts(store: {
  listDocs(): readonly { id: string; path: string }[];
  serialize(id: string): string;
}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of store.listDocs()) out[d.path] = store.serialize(d.id);
  return out;
}

/**
 * Applies a command, then checks that undo restores every file byte for byte and redo gives the
 * command's result again (07 § 7.17). Returns the texts after the command.
 */
export function applyWithUndoCheck(
  store: {
    apply(cmd: Command): unknown;
    undo(): unknown;
    redo(): unknown;
    undoLabel(): string | null;
    listDocs(): readonly { id: string; path: string }[];
    serialize(id: string): string;
  },
  cmd: Command,
): Record<string, string> {
  const before = projectTexts(store);
  if (store.apply(cmd) === null) throw new Error(`"${cmd.label}" changed nothing`);
  const after = projectTexts(store);
  if (store.undoLabel() !== cmd.label)
    throw new Error(`Undo label is ${String(store.undoLabel())}`);
  store.undo();
  const undone = projectTexts(store);
  if (JSON.stringify(undone) !== JSON.stringify(before))
    throw new Error(`Undo of "${cmd.label}" did not restore the files`);
  store.redo();
  const redone = projectTexts(store);
  if (JSON.stringify(redone) !== JSON.stringify(after))
    throw new Error(`Redo of "${cmd.label}" did not give the same files`);
  return after;
}

/**
 * Applies DocPatches to plain documents (`{ kind, path, data }` by id), as a consumer such as
 * runtime-core would. Proves the patches of a StoreChange are complete and ordered correctly.
 */
export function applyDocPatches(docs: Map<string, JsonObject>, patches: readonly DocPatch[]): void {
  for (const p of patches) {
    if (p.path === '') {
      if (p.op === 'remove') docs.delete(p.docId);
      else docs.set(p.docId, structuredClone(p.value) as JsonObject);
      continue;
    }
    const doc = docs.get(p.docId);
    if (doc === undefined) throw new Error(`patch for missing doc ${p.docId}`);
    const segs = parsePointer(p.path);
    let parent: unknown = doc['data'];
    for (const s of segs.slice(0, -1)) {
      parent = Array.isArray(parent) ? parent[Number(s)] : (parent as JsonObject)[s];
    }
    const key = segs[segs.length - 1] ?? '';
    if (Array.isArray(parent)) {
      const i = key === '-' ? parent.length : Number(key);
      if (p.op === 'add') parent.splice(i, 0, structuredClone(p.value));
      else if (p.op === 'remove') parent.splice(i, 1);
      else parent[i] = structuredClone(p.value);
    } else {
      const obj = parent as JsonObject;
      if (p.op === 'remove') delete obj[key];
      else obj[key] = structuredClone(p.value) as JsonValue;
    }
  }
}
