import { describe, expect, it } from 'vitest';
import { setDocField, setProps } from './commands';
import { loadProject } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { JsonObject, ProjectFile } from './types';

const json = (path: string, data: JsonObject): ProjectFile => ({
  path,
  text: JSON.stringify(data),
});

function brokenProject(): ProjectFile[] {
  const project = {
    format: 'hmicraft.project',
    formatVersion: 1,
    id: 'prj_v',
    name: 'V',
    startScreen: 'scr_home',
    locales: ['en-US', 'de-DE', 'fr-FR'],
    defaultLocale: 'en-US',
    themes: ['day'],
    defaultTheme: 'day',
    deviceProfiles: [{ id: 'dev_a', name: 'A', width: 100, height: 100, class: 'web' }],
    activeDeviceProfile: 'dev_a',
  };
  const tokens = {
    format: 'hmicraft.tokens',
    formatVersion: 1,
    tokens: {
      'color.ok': { type: 'color', value: '#000000FF' },
      'color.alias': { type: 'color', value: { $token: 'color.gone' } },
      'color.themed': { type: 'color', values: { day: '#000000FF', night: '#FFFFFFFF' } },
      'image.logo': { type: 'assetRef', value: 'ast_gone' },
    },
  };
  const en = {
    format: 'hmicraft.strings',
    formatVersion: 1,
    locale: 'en-US',
    strings: { 'home.title': 'Home', 'only.en': 'x' },
  };
  const de = {
    format: 'hmicraft.strings',
    formatVersion: 1,
    locale: 'de-DE',
    strings: { 'home.title': 'Start' },
  };
  const car = {
    format: 'hmicraft.asset',
    formatVersion: 1,
    id: 'ast_car',
    kind: 'model',
    stats: { materials: ['Paint'], nodes: ['Door'], clips: ['Open'] },
  };
  const csv = {
    format: 'hmicraft.asset',
    formatVersion: 1,
    id: 'ast_csv',
    kind: 'data',
    columns: ['t', 'speed'],
  };
  const data = {
    format: 'hmicraft.data',
    formatVersion: 1,
    id: 'ds_v',
    name: 'vehicle',
    fields: {
      speed: { kind: 'signal', wave: 'sine' },
      doors: { kind: 'object', fields: { fl: { kind: 'value', type: 'boolean', value: false } } },
      trip: { kind: 'sequence', source: 'ast_csv', column: 'nope', timeColumn: 't' },
      tracks: { kind: 'value', type: 'list', value: [] },
    },
  };
  const button = {
    format: 'hmicraft.component',
    formatVersion: 1,
    id: 'cmp_btn',
    name: 'Button',
    params: { label: { type: 'text' } },
    events: [{ name: 'activated', args: { index: { type: 'integer' } } }],
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [{ id: 'n_inner', type: 'rect', name: 'inner' }],
      triggers: [
        {
          on: 'click',
          do: [
            { action: 'emit', event: 'activated', args: { index: 1, extra: 2 } },
            { action: 'emit', event: 'nope' },
          ],
        },
      ],
    },
    stateGroups: [
      { id: 'sg_p', name: 'press', initial: 'up', states: [{ name: 'up' }, { name: 'down' }] },
    ],
    animations: [{ name: 'pulse', durationMs: 100, tracks: [] }],
  };
  const scene = {
    format: 'hmicraft.scene3d',
    formatVersion: 2,
    id: 's3d_car',
    name: 'Car',
    params: { paint: { type: 'color' } },
    root: {
      id: 'n_scene',
      type: 'scene',
      name: 'scene',
      children: [
        {
          id: 'n_car',
          type: 'model',
          name: 'car',
          props: {
            asset: 'ast_car',
            'material.Paint.baseColor': '#FF0000FF',
            'material.Glass.opacity': 0.5,
            'part.Hood.visible': false,
          },
        },
        { id: 'n_cam', type: 'camera', name: 'mainCam' },
      ],
    },
  };
  const home = {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_home',
    name: 'Home',
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [
        {
          id: 'n_btn',
          type: 'instance',
          name: 'btn',
          component: 'cmp_btn',
          params: { label: { $t: 'home.title' }, bogus: 1 },
        },
        { id: 'n_missing', type: 'instance', name: 'missing', component: 'cmp_nope' },
        { id: 'n_img', type: 'image', name: 'img', props: { source: 'ast_car' } },
        { id: 'n_img2', type: 'image', name: 'img2', props: { source: 'ast_nope' } },
        {
          id: 'n_txt',
          type: 'text',
          name: 'txt',
          props: { text: { $t: 'missing.key' }, color: { $token: 'color.gone' } },
        },
        { id: 'n_txt2', type: 'text', name: 'txt2', props: { text: { $t: 'only.en' } } },
        {
          id: 'n_vp',
          type: 'viewport3d',
          name: 'vp',
          scene: 's3d_car',
          params: { paint: '#FF0000FF', zz: 1 },
          props: { camera: 'nope' },
        },
        { id: 'n_ph', type: 'navigator', name: 'ph', props: { initialScreen: 'scr_nope' } },
      ],
      triggers: [
        {
          on: 'click',
          do: [
            { action: 'setState', group: 'press', state: 'pressed', target: 'n_btn' },
            { action: 'setState', group: 'nogroup', state: 'a' },
            { action: 'setProperty', target: 'n_ghost', prop: 'x', value: 1 },
            { action: 'setProperty', target: 'n_btn/n_inner', prop: 'fill', value: '#000000FF' },
            { action: 'setProperty', target: 'n_btn/n_ghost', prop: 'x', value: 1 },
            { action: 'setProperty', target: 'n_img/n_x', prop: 'x', value: 1 },
            { action: 'setProperty', target: 'n_txt', prop: 'bogusProp', value: 1 },
            { action: 'navigate', to: 'scr_nope', host: 'n_btn' },
            { action: 'playAnimation', animation: 'nope' },
            { action: 'playAnimation', animation: 'pulse', target: 'n_btn' },
            { action: 'playClip', target: 'n_vp/n_car', clip: 'Nope' },
            { action: 'playClip', target: 'n_txt', clip: 'Open' },
            { action: 'setData', path: 'data.vehicle.nope', value: 1 },
            { action: 'setData', path: 'data.vehicle.doors.fl', value: true },
            { action: 'setData', path: 'data.vehicle.tracks.0.title', value: 'x' },
            { action: 'setData', path: 'data.nosource.x', value: 1 },
            { action: 'emit', event: 'x' },
            { action: 'openOverlay', component: 'cmp_btn', params: { nope: 1 } },
            {
              action: 'if',
              when: 'true',
              then: [{ action: 'cycleState', group: 'mode' }],
              else: [{ action: 'cycleState', group: 'zz' }],
            },
          ],
        },
      ],
    },
    stateGroups: [
      {
        id: 'sg_m',
        name: 'mode',
        initial: 'a',
        states: [
          {
            name: 'a',
            overrides: [
              { target: 'n_ghost', prop: 'x', value: 1 },
              { target: 'n_txt', param: 'label', value: 'x' },
            ],
          },
          {
            name: 'b',
            overrides: [
              { target: 'n_btn', param: 'nope', value: 1 },
              { target: 'n_btn', param: 'label', value: 'ok' },
            ],
          },
        ],
      },
    ],
    animations: [
      {
        name: 'intro',
        durationMs: 100,
        tracks: [{ target: 'n_ghost', prop: 'opacity', keys: [{ t: 0, v: 1 }] }],
      },
    ],
    triggers: [
      { on: 'stateEntered', group: 'mode', state: 'zz', do: [] },
      { on: 'animationEnd', animation: 'zz', do: [] },
      { on: 'dataChanged', path: 'data.vehicle.speed', do: [] },
    ],
  };
  return [
    json('project.hmc.json', project),
    json('themes/tokens.json', tokens),
    json('locales/en-US.strings.json', en),
    json('locales/de-DE.strings.json', de),
    json('assets/car.glb.meta.json', car),
    json('assets/trip.csv.meta.json', csv),
    json('data/vehicle.data.json', data),
    json('components/button.component.json', button),
    json('scenes/car.scene3d.json', scene),
    json('screens/home.screen.json', home),
  ];
}

const summary = (problems: readonly { severity: string; code: string; path: string }[]): string[] =>
  problems.map((p) => `${p.severity} ${p.code} ${p.path}`);

describe('04.6 validation layer 3: references', () => {
  const { store } = loadProject(brokenProject());

  it('04.6 a complete project has no problems', () => {
    const files = baseProjectFiles([
      screenFile({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: 'scr_home',
        name: 'Home',
        root: { id: 'n_root', type: 'group', name: 'root' },
      }),
    ]);
    expect(loadProject(files).store.validate()).toEqual([]);
  });

  it('04.6 reports unknown ids, params, states, animations, data paths and glTF names in a screen', () => {
    expect(summary(store.validate(['scr_home']))).toEqual([
      'error anim.unknownTarget /animations/0/tracks/0/target',
      'error ref.unknownParam /root/children/0/params/bogus',
      'error ref.unknownDoc /root/children/1/component',
      'error ref.assetKindMismatch /root/children/2/props/source',
      'error ref.unknownAsset /root/children/3/props/source',
      'error ref.unknownToken /root/children/4/props/color/$token',
      'error ref.unknownStringKey /root/children/4/props/text/$t',
      'warning ref.missingTranslation /root/children/5/props/text/$t',
      'error ref.unknownParam /root/children/6/params/zz',
      'error ref.unknownCamera /root/children/6/props/camera',
      'error ref.unknownDoc /root/children/7/props/initialScreen',
      'error ref.unknownState /root/triggers/0/do/0/state',
      'error ref.unknownStateGroup /root/triggers/0/do/1/group',
      'error ref.unknownNode /root/triggers/0/do/2/target',
      'error ref.unknownNode /root/triggers/0/do/4/target',
      'error ref.wrongNodeType /root/triggers/0/do/5/target',
      'warning ref.unknownProp /root/triggers/0/do/6/prop',
      'error ref.wrongNodeType /root/triggers/0/do/7/host',
      'error ref.unknownDoc /root/triggers/0/do/7/to',
      'error anim.unknownAnimation /root/triggers/0/do/8/animation',
      'error ref.unknownClip /root/triggers/0/do/10/clip',
      'error ref.wrongNodeType /root/triggers/0/do/11/target',
      'error ref.unknownDataPath /root/triggers/0/do/12/path',
      'error ref.unknownDataPath /root/triggers/0/do/15/path',
      'error ref.unknownEvent /root/triggers/0/do/16/event',
      'error ref.unknownParam /root/triggers/0/do/17/params/nope',
      'error ref.unknownStateGroup /root/triggers/0/do/18/else/0/group',
      'error ref.unknownNode /stateGroups/0/states/0/overrides/0/target',
      'error ref.wrongNodeType /stateGroups/0/states/0/overrides/1/target',
      'error ref.unknownParam /stateGroups/0/states/1/overrides/0/param',
      'error ref.unknownState /triggers/0/state',
      'warning anim.unknownEndFilter /triggers/1/animation',
    ]);
    const first = store.validate(['scr_home'])[0];
    expect(store.validate(['scr_home'])[1]).toMatchObject({
      docId: 'scr_home',
      nodeId: 'n_btn',
      file: 'screens/home.screen.json',
    });
    expect(first?.nodeId).toBeUndefined();
  });

  it('04.6 reports material and part names missing from the asset stats, and component events', () => {
    expect(summary(store.validate(['s3d_car']))).toEqual([
      'error ref.unknownMaterial /root/children/0/props/material.Glass.opacity',
      'error ref.unknownPart /root/children/0/props/part.Hood.visible',
    ]);
    expect(summary(store.validate(['cmp_btn']))).toEqual([
      'error ref.unknownEventArg /root/triggers/0/do/0/args/extra',
      'error ref.unknownEvent /root/triggers/0/do/1/event',
    ]);
  });

  it('04.6 checks the project, tokens and data documents', () => {
    expect(summary(store.validate(['prj_v']))).toEqual(['warning ref.missingStrings /locales/2']);
    expect(summary(store.validate(['tokens']))).toEqual([
      'error ref.unknownToken /tokens/color.alias/value/$token',
      'warning ref.unknownTheme /tokens/color.themed/values/night',
      'error ref.unknownAsset /tokens/image.logo/value',
    ]);
    expect(summary(store.validate(['ds_v']))).toEqual([
      'error ref.unknownColumn /fields/trip/column',
    ]);
  });

  it('04.6 problems are sorted by file, then pointer', () => {
    const all = store.validate();
    const files = all.map((p) => p.file ?? '');
    expect(files).toEqual([...files].sort());
    expect(new Set(files)).toEqual(
      new Set([
        'components/button.component.json',
        'data/vehicle.data.json',
        // Lint (07 § 7.9): "only.en" is not translated to de-DE.
        'locales/de-DE.strings.json',
        'project.hmc.json',
        'scenes/car.scene3d.json',
        'screens/home.screen.json',
        'themes/tokens.json',
      ]),
    );
  });

  it('04.6 incremental: fixing a referenced document updates the referencing ones', () => {
    const { store: s } = loadProject(brokenProject());
    expect(s.validate(['scr_home']).some((p) => p.code === 'ref.unknownStringKey')).toBe(true);
    s.apply(setDocField('strings:en-US', '/strings/missing.key', 'Now here'));
    expect(s.validate(['scr_home']).some((p) => p.code === 'ref.unknownStringKey')).toBe(false);
    // An edit that changes no reference keeps the cached results of other documents.
    const before = s.validate(['cmp_btn']);
    s.apply(setProps('scr_home', [{ nodeId: 'n_txt2', prop: 'x', value: 5 }]));
    expect(s.validate(['cmp_btn'])).toEqual(before);
  });
});

describe('04.6 validation layer 2 through the store', () => {
  it('04.6 schema problems carry the document id and file', () => {
    const bad = {
      format: 'hmicraft.screen',
      formatVersion: 1,
      id: 'scr_home',
      name: 'Home',
      root: { id: 'n_root', type: 'group', name: 'root', props: { x: 'left' } },
    };
    const { store } = loadProject(baseProjectFiles([screenFile(bad)]));
    expect(store.validate(['scr_home'])).toEqual([
      expect.objectContaining({
        code: 'schema.invalidValue',
        path: '/root/props/x',
        docId: 'scr_home',
        nodeId: 'n_root',
        file: 'screens/home.screen.json',
      }),
    ]);
  });

  it('04.6 a file whose format does not match its pattern, and a misnamed strings file', () => {
    const comp = {
      format: 'hmicraft.component',
      formatVersion: 1,
      id: 'cmp_x',
      name: 'X',
      root: { id: 'n_root', type: 'group', name: 'root' },
    };
    const files = baseProjectFiles([
      json('screens/x.screen.json', comp),
      json('locales/de.strings.json', {
        format: 'hmicraft.strings',
        formatVersion: 1,
        locale: 'it-IT',
        strings: {},
      }),
    ]);
    const { store } = loadProject(files);
    expect(summary(store.validate(['cmp_x']))).toEqual(['error format.kindMismatch /format']);
    expect(summary(store.validate(['strings:it-IT']))).toEqual([
      'warning ref.localeFileMismatch /locale',
      'warning ref.unknownLocale /locale',
    ]);
  });
});
