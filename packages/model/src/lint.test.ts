import { describe, expect, it } from 'vitest';
import { setDocField, setProps } from './commands';
import { buildContext, type ProjectContext } from './context';
import {
  budgetReport,
  environmentDimensions,
  imageDimensions,
  largestTextureSide,
  textureBytes,
} from './lint';
import { quickFixes } from './quick-fixes';
import { add3dNode } from './scene3d-commands';
import { setString, setToken, setTokenValue } from './resource-commands';
import { buildIndex } from './references';
import { loadProject, type Store } from './store';
import { goldenDemoFiles } from './test-utils';
import type { JsonObject, JsonValue, Problem, ProjectFile } from './types';

const json = (path: string, data: JsonObject): ProjectFile => ({
  path,
  text: JSON.stringify(data),
});

const lint = (problems: readonly Problem[]): string[] =>
  problems
    .filter((p) => p.code.startsWith('lint.'))
    .map((p) => `${p.severity} ${p.code} ${p.file ?? ''}${p.path}`);

function golden(extra: ProjectFile[] = []): Store {
  return loadProject([...goldenDemoFiles(), ...extra]).store;
}

const setLimit = (store: Store, key: string, value: JsonValue | undefined): void => {
  store.apply(setDocField('prj_drive', `/deviceProfiles/0/limits/${key}`, value));
};

describe('07.9 lint: textures', () => {
  it('07.9 an image larger than maxTextureSize, after maxSize; without stats the rule is skipped', () => {
    const store = golden([
      json('assets/images/raw.png.meta.json', {
        format: 'hmicraft.asset',
        formatVersion: 1,
        id: 'ast_raw',
        kind: 'image',
      }),
    ]);
    store.apply(setProps('scr_home', [{ nodeId: 'n_logo', prop: 'source', value: 'ast_raw' }]));
    store.apply(setProps('scr_media', [{ nodeId: 'n_list', prop: 'opacity', value: 0.9 }]));
    expect(lint(store.validate(['ast_logo', 'ast_raw']))).toEqual([
      'info lint.unusedAsset assets/images/logo.png.meta.json',
    ]);
    setLimit(store, 'maxTextureSize', 256);
    const problems = store.validate(['ast_logo', 'ast_raw']);
    expect(lint(problems)).toEqual([
      'info lint.unusedAsset assets/images/logo.png.meta.json',
      'warning lint.textureTooLarge assets/images/logo.png.meta.json/stats',
    ]);
    expect(problems.find((p) => p.code === 'lint.textureTooLarge')?.message).toBe(
      'Texture 512×256 is larger than the 256 px limit of Center display (set maxSize to scale it down)',
    );
    store.apply(setDocField('ast_logo', '/maxSize', 200));
    expect(lint(store.validate(['ast_logo']))).toEqual([
      'info lint.unusedAsset assets/images/logo.png.meta.json',
    ]);
  });

  it('07.9 estimated texture memory: RGBA8 images (×4/3 with mipmaps) plus model textureMB', () => {
    expect(
      imageDimensions({ kind: 'image', maxSize: 100, stats: { width: 400, height: 200 } }),
    ).toEqual({
      width: 100,
      height: 50,
    });
    expect(textureBytes({ kind: 'image', stats: { width: 10, height: 10 } })).toBe(400);
    expect(textureBytes({ kind: 'image', mipmaps: true, stats: { width: 30, height: 10 } })).toBe(
      1600,
    );
    expect(textureBytes({ kind: 'model', stats: { textureMB: 2 } })).toBe(2 * 1024 * 1024);
    expect(textureBytes({ kind: 'image' })).toBe(0);
    const store = golden();
    setLimit(store, 'textureMemoryMB', 30);
    // Per screen: Vehicle shows the car (38.5 MB); Shell can show it through its navigator node.
    // Home only has the logo (0.7 MB). The project document has no texture rule any more.
    const problems = store.validate(['prj_drive', 'scr_shell', 'scr_home', 'scr_vehicle']);
    expect(lint(problems)).toEqual([
      'warning lint.textureMemory screens/shell.screen.json',
      'warning lint.textureMemory screens/vehicle.screen.json',
    ]);
    expect(problems[0]?.message).toBe(
      'The textures this screen can show take an estimated 38.5 MB, over the 30 MB budget of Center display',
    );
  });
});

describe('07.9 lint: model and environment textures', () => {
  it('07.9 a model whose largest texture is over maxTextureSize; no quick fix (re-export it)', () => {
    const store = golden();
    // Metas imported before maxTextureSize existed are not checked.
    expect(lint(store.validate(['ast_car']))).toEqual([]);
    store.apply(setDocField('ast_car', '/stats/maxTextureSize', 4096));
    expect(lint(store.validate(['ast_car']))).toEqual([]);
    store.apply(setDocField('ast_car', '/stats/maxTextureSize', 8192));
    const problems = store.validate(['ast_car']);
    expect(lint(problems)).toEqual([
      'warning lint.textureTooLarge assets/models/car.glb.meta.json/stats/maxTextureSize',
    ]);
    const problem = problems.find((p) => p.code === 'lint.textureTooLarge');
    expect(problem?.message).toBe(
      'The largest texture of this model is 8192 px, larger than the 4096 px limit of Center display (scale its textures down and re-import it)',
    );
    if (problem !== undefined) expect(quickFixes(store.snapshot(), problem)).toEqual([]);
  });

  it('07.9 an environment map over maxTextureSize, per face for cubemaps', () => {
    const store = golden();
    store.apply(setDocField('ast_studio', '/stats', { width: 8192, height: 4096 }));
    const problems = store.validate(['ast_studio']);
    expect(lint(problems)).toEqual([
      'warning lint.textureTooLarge assets/env/studio.hdr.meta.json/stats',
    ]);
    expect(problems.find((p) => p.code === 'lint.textureTooLarge')?.message).toBe(
      'Environment map 8192×4096 is larger than the 4096 px limit of Center display (re-export it smaller)',
    );
    store.apply(setDocField('ast_studio', '/mapping', 'cube'));
    store.apply(setDocField('ast_studio', '/stats', { width: 8192, height: 8192, faces: 6 }));
    expect(
      store.validate(['ast_studio']).find((p) => p.code === 'lint.textureTooLarge')?.message,
    ).toBe(
      'Environment map 8192×8192 (per face) is larger than the 4096 px limit of Center display (re-export it smaller)',
    );
    store.apply(setDocField('ast_studio', '/stats', { width: 1024, height: 1024, faces: 6 }));
    expect(lint(store.validate(['ast_studio']))).toEqual([]);
  });

  it('07.9 environment maps count in texture memory: RGBA8 per face, ×4/3 with stored mips', () => {
    expect(textureBytes({ kind: 'environment', stats: { width: 16, height: 8 } })).toBe(512);
    expect(
      textureBytes({ kind: 'environment', stats: { width: 4, height: 4, faces: 6, levels: 3 } }),
    ).toBe(4 * 4 * 4 * 6 * (4 / 3));
    expect(textureBytes({ kind: 'environment', mapping: 'equirect' })).toBe(0);
    expect(environmentDimensions({ kind: 'environment', stats: { width: 4, height: 2 } })).toEqual({
      width: 4,
      height: 2,
      faces: 1,
      levels: 1,
    });
    expect(
      environmentDimensions({ kind: 'image', stats: { width: 4, height: 2 } }),
    ).toBeUndefined();
    expect(largestTextureSide({ kind: 'model', stats: { maxTextureSize: 512 } })).toBe(512);
    expect(largestTextureSide({ kind: 'model', stats: {} })).toBeUndefined();
    expect(
      largestTextureSide({ kind: 'image', maxSize: 300, stats: { width: 900, height: 600 } }),
    ).toBe(300);
    expect(largestTextureSide({ kind: 'font' })).toBeUndefined();

    const store = golden();
    const car = 38.5 * 1024 * 1024;
    expect(budgetReport(store.snapshot(), 'scr_vehicle').textureBytes).toBe(car);
    store.apply(setDocField('ast_studio', '/stats', { width: 4096, height: 2048 }));
    const env = 4096 * 2048 * 4;
    expect(budgetReport(store.snapshot(), 'scr_vehicle').textureBytes).toBe(car + env);
    expect(budgetReport(store.snapshot(), 's3d_car').textureBytes).toBe(car + env);
    // Shell shows Vehicle in its navigator node: the environment counts there too.
    expect(budgetReport(store.snapshot(), 'scr_shell').textureBytes).toBe(car + env);
    setLimit(store, 'textureMemoryMB', 60);
    expect(lint(store.validate(['scr_vehicle', 'scr_shell', 'scr_home']))).toEqual([
      'warning lint.textureMemory screens/shell.screen.json',
      'warning lint.textureMemory screens/vehicle.screen.json',
    ]);
  });
});

describe('07.9 lint: 3D budgets per screen', () => {
  const carCard = json('components/car-card.component.json', {
    format: 'hmicraft.component',
    formatVersion: 1,
    id: 'cmp_carCard',
    name: 'Car card',
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      props: { width: 640, height: 360 },
      children: [{ id: 'n_vp', type: 'viewport3d', name: 'vp', scene: 's3d_car' }],
    },
  });

  it('07.9 triangles of the scenes on one screen, through placed components', () => {
    const store = golden([carCard]);
    expect(lint(store.validate(['scr_vehicle']))).toEqual([]);
    setLimit(store, 'maxTriangles', 100000);
    const problems = store.validate(['scr_vehicle']);
    expect(lint(problems)).toEqual(['warning lint.triangles screens/vehicle.screen.json']);
    expect(problems[0]?.message).toBe(
      'The 3D scenes on this screen have 182340 triangles, over the 100000 limit of Center display',
    );
    setLimit(store, 'maxTriangles', 300000);
    store.apply(
      setDocField('scr_settings', '/root/children/-', {
        id: 'n_card',
        type: 'instance',
        name: 'card',
        component: 'cmp_carCard',
      }),
    );
    store.apply(
      setDocField('scr_settings', '/root/children/-', {
        id: 'n_card2',
        type: 'instance',
        name: 'card2',
        component: 'cmp_carCard',
        props: { y: 400 },
      }),
    );
    expect(lint(store.validate(['scr_settings']))).toEqual([
      'warning lint.triangles screens/settings.screen.json',
    ]);
  });

  it('07.9 visible viewport3d nodes at once; hidden ones do not count', () => {
    const store = golden([carCard]);
    setLimit(store, 'maxViewports3d', 1);
    store.apply(
      setDocField('scr_vehicle', '/root/children/-', {
        id: 'n_card',
        type: 'instance',
        name: 'card',
        component: 'cmp_carCard',
        props: { visible: false },
      }),
    );
    expect(lint(store.validate(['scr_vehicle']))).toEqual([]);
    store.apply(setProps('scr_vehicle', [{ nodeId: 'n_card', prop: 'visible', value: undefined }]));
    const problems = store.validate(['scr_vehicle']);
    expect(lint(problems)).toEqual([
      'warning lint.triangles screens/vehicle.screen.json',
      'warning lint.viewports3d screens/vehicle.screen.json',
    ]);
    expect(problems.find((p) => p.code === 'lint.viewports3d')?.message).toBe(
      '2 viewport3d nodes can be visible at once, over the 1 limit of Center display',
    );
  });

  it('02.15 a profile without limits has no budget checks', () => {
    const store = golden();
    store.apply(setDocField('prj_drive', '/deviceProfiles/0/limits', undefined));
    store.apply(setDocField('ast_logo', '/stats', { width: 99999, height: 99999 }));
    expect(lint(store.validate())).toEqual([]);
  });
});

describe('07.9 lint: text smaller than 10 px on embedded profiles', () => {
  it('07.9 literal sizes, token sizes per theme, and state overrides', () => {
    const store = golden();
    store.apply(setProps('scr_home', [{ nodeId: 'n_gear', prop: 'fontSize', value: 9 }]));
    store.apply(setTokenValue('text.caption', 'day', 8));
    store.apply(
      setDocField('scr_home', '/stateGroups/0/states/1/overrides/-', {
        target: 'n_clock',
        prop: 'fontSize',
        value: 6,
      }),
    );
    const problems = store.validate(['scr_home', 'cmp_trackRow']);
    expect(lint(problems)).toEqual([
      'warning lint.textTooSmall components/track-row.component.json/root/children/2/props/fontSize',
      'warning lint.textTooSmall screens/home.screen.json/root/children/2/props/fontSize',
      'warning lint.textTooSmall screens/home.screen.json/root/children/3/props/fontSize',
      'warning lint.textTooSmall screens/home.screen.json/stateGroups/0/states/1/overrides/1/value',
    ]);
    const range = problems.find((p) => p.nodeId === 'n_range');
    expect(range?.message).toBe(
      'Text smaller than 10 px in theme day is hard to read on Center display',
    );
    store.apply(setDocField('prj_drive', '/deviceProfiles/0/class', 'web'));
    expect(lint(store.validate(['scr_home', 'cmp_trackRow']))).toEqual([]);
  });
});

describe('07.9 lint: missing translations', () => {
  it('07.9 a key of the default locale that is absent or empty in another locale', () => {
    const store = golden();
    store.apply(setString('de-DE', 'tab.home', ''));
    store.apply(setString('de-DE', 'tab.media', undefined));
    const problems = store.validate(['strings:de-DE', 'strings:en-US']);
    expect(lint(problems)).toEqual([
      'warning lint.missingTranslation locales/de-DE.strings.json/strings/tab.home',
      'warning lint.missingTranslation locales/de-DE.strings.json/strings/tab.media',
    ]);
    expect(problems.map((p) => p.message)).toEqual([
      '"tab.home" is empty in de-DE',
      '"tab.media" is not translated to de-DE',
    ]);
    // The reference to the absent key is also a layer-3 warning where it is used.
    expect(store.validate(['scr_shell']).map((p) => `${p.code} ${p.path}`)).toEqual([
      'ref.missingTranslation /root/children/1/params/label/$t',
    ]);
  });
});

describe('07.9 lint: unused documents (info)', () => {
  it('07.9 an asset that only an expression names is used', () => {
    const id = 'ast_spare';
    const meta = { format: 'hmicraft.asset', formatVersion: 1, id, kind: 'image' };
    const store = golden([json('assets/images/spare.png.meta.json', meta)]);
    const unused = () =>
      store
        .validate()
        .filter((p) => p.code === 'lint.unusedAsset')
        .map((p) => p.docId);
    expect(unused()).toContain(id);
    const source = { $bind: `data.vehicle.speed > 50 ? '${id}' : null` };
    store.apply(setProps('scr_home', [{ nodeId: 'n_gear', prop: 'text', value: source }]));
    expect(unused()).not.toContain(id);
  });

  it('07.9 unused asset, component and data source; fonts count as used through their family', () => {
    const store = golden([
      json('assets/fonts/mono.ttf.meta.json', {
        format: 'hmicraft.asset',
        formatVersion: 1,
        id: 'ast_mono',
        kind: 'font',
        family: 'Mono',
      }),
      json('components/spare.component.json', {
        format: 'hmicraft.component',
        formatVersion: 1,
        id: 'cmp_spare',
        name: 'Spare',
        root: { id: 'n_root', type: 'group', name: 'root' },
      }),
      json('data/climate.data.json', {
        format: 'hmicraft.data',
        formatVersion: 1,
        id: 'ds_climate',
        name: 'climate',
        fields: { temp: { kind: 'value', type: 'number', value: 21 } },
      }),
    ]);
    const problems = store.validate();
    expect(
      problems.filter((p) => p.severity === 'info').map((p) => `${p.code} ${p.file ?? ''}`),
    ).toEqual([
      'lint.unusedAsset assets/fonts/mono.ttf.meta.json',
      'lint.unusedComponent components/spare.component.json',
      'lint.unusedDataSource data/climate.data.json',
    ]);
    expect(problems.filter((p) => p.severity !== 'info')).toEqual([]);
    store.apply(setProps('scr_home', [{ nodeId: 'n_gear', prop: 'fontFamily', value: 'Mono' }]));
    store.apply(
      setProps('scr_home', [
        { nodeId: 'n_clock', prop: 'opacity', value: { $bind: 'data.climate.temp / 30' } },
      ]),
    );
    store.apply(
      setDocField('scr_home', '/triggers/0/do/-', {
        action: 'openOverlay',
        component: 'cmp_spare',
      }),
    );
    expect(store.validate().filter((p) => p.severity === 'info')).toEqual([]);
  });
});

describe('04.6 incremental layers 4–5', () => {
  it('04.6 an edit that changes no cross-document fact keeps the project context', () => {
    const store = golden();
    const ctxOf = (previous?: ProjectContext): ProjectContext => {
      const docs = store.listDocs();
      return buildContext(docs, buildIndex(docs, previous?.index), previous);
    };
    const first = ctxOf();
    store.apply(setProps('scr_home', [{ nodeId: 'n_gear', prop: 'x', value: 1234 }]));
    expect(ctxOf(first)).toBe(first);
    store.apply(setTokenValue('radius.m', null, 4));
    expect(ctxOf(first)).not.toBe(first);
  });
});

describe('07.9 lint: what one screen counts (navigator nodes, hidden content, tokens)', () => {
  const viewport = (id: string, extra: JsonObject = {}): JsonObject => ({
    id,
    type: 'viewport3d',
    name: id.slice(2),
    scene: 's3d_car',
    props: { width: 100, height: 100, ...extra },
  });
  const garage = json('screens/garage.screen.json', {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_garage',
    name: 'Garage',
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [viewport('n_a'), viewport('n_b', { x: 200 })],
    },
  });

  it('07.9 a navigator node counts the worst screen it can show: initial screen and navigate targets', () => {
    const store = golden();
    setLimit(store, 'maxTriangles', 100000);
    const problems = store.validate(['scr_shell', 'scr_home']);
    expect(lint(problems)).toEqual(['warning lint.triangles screens/shell.screen.json']);
    expect(problems[0]?.message).toBe(
      'The 3D scenes on this screen have 182340 triangles, over the 100000 limit of Center display',
    );
    expect(budgetReport(store.snapshot(), 'scr_shell')).toMatchObject({
      triangles: 182340,
      viewports: 1,
      // The worst page by texture bytes is Vehicle: Home's logo is not added to it.
      assets: ['ast_car', 'ast_studio'],
      limits: {
        maxTextureSize: 4096,
        textureMemoryMB: 256,
        maxTriangles: 100000,
        maxViewports3d: 2,
      },
    });
  });

  it('07.9 screens reached by navigate without host from a page are pages of the same host', () => {
    const store = golden([garage]);
    setLimit(store, 'maxTriangles', 10_000_000);
    store.apply(setDocField('scr_shell', '/root/children/-', viewport('n_mini', { x: 1700 })));
    // Shell's own viewport + Vehicle's: 2 at once, within the limit; Garage is not reachable yet.
    expect(lint(store.validate(['scr_shell']))).toEqual([]);
    store.apply(
      setDocField('scr_media', '/triggers', [
        { on: 'pageEnter', do: [{ action: 'navigate', to: 'scr_garage' }] },
      ]),
    );
    const problems = store.validate(['scr_shell', 'scr_media', 'scr_garage']);
    expect(lint(problems)).toEqual(['warning lint.viewports3d screens/shell.screen.json']);
    expect(problems.find((p) => p.code === 'lint.viewports3d')?.message).toBe(
      '3 viewport3d nodes can be visible at once, over the 2 limit of Center display',
    );
  });

  it('07.9 hidden navigator nodes and viewports draw nothing but their textures still count', () => {
    const store = golden();
    setLimit(store, 'maxViewports3d', 0);
    setLimit(store, 'textureMemoryMB', 30);
    store.apply(setProps('scr_shell', [{ nodeId: 'n_pages', prop: 'visible', value: false }]));
    store.apply(setProps('scr_vehicle', [{ nodeId: 'n_vp', prop: 'visible', value: false }]));
    expect(lint(store.validate(['scr_shell', 'scr_vehicle']))).toEqual([
      'warning lint.textureMemory screens/shell.screen.json',
      'warning lint.textureMemory screens/vehicle.screen.json',
    ]);
    expect(budgetReport(store.snapshot(), 'scr_vehicle')).toMatchObject({
      triangles: 0,
      viewports: 0,
      textureBytes: 38.5 * 1024 * 1024,
    });
  });

  it('07.9 assetRef tokens count with their default-theme value; an asset used twice counts once', () => {
    const store = golden([
      json('assets/images/big.png.meta.json', {
        format: 'hmicraft.asset',
        formatVersion: 1,
        id: 'ast_big',
        kind: 'image',
        stats: { width: 8192, height: 4096 },
      }),
      json('assets/images/small.png.meta.json', {
        format: 'hmicraft.asset',
        formatVersion: 1,
        id: 'ast_small',
        kind: 'image',
        stats: { width: 16, height: 16 },
      }),
    ]);
    store.apply(
      setToken('image.hero', { type: 'assetRef', values: { day: 'ast_big', night: 'ast_small' } }),
    );
    store.apply(
      setDocField('scr_home', '/root/children/-', {
        id: 'n_hero',
        type: 'image',
        name: 'hero',
        props: { source: { $token: 'image.hero' } },
      }),
    );
    store.apply(
      setDocField('scr_home', '/root/children/-', {
        id: 'n_logo2',
        type: 'image',
        name: 'logo2',
        props: { source: 'ast_logo' },
      }),
    );
    const home = budgetReport(store.snapshot(), 'scr_home');
    expect(home.assets).toEqual(['ast_logo', 'ast_small']);
    expect(home.textureBytes).toBeCloseTo(512 * 256 * 4 * (4 / 3) + 16 * 16 * 4, 3);
    setLimit(store, 'textureMemoryMB', 100);
    expect(lint(store.validate(['scr_home']))).toEqual([]);
    store.apply(setDocField('prj_drive', '/defaultTheme', 'day'));
    expect(lint(store.validate(['scr_home']))).toEqual([
      'warning lint.textureMemory screens/home.screen.json',
    ]);
  });

  describe('07.9 navigator nodes addressed through instance paths', () => {
    const tabs = json('components/tabs.component.json', {
      format: 'hmicraft.component',
      formatVersion: 1,
      id: 'cmp_tabs',
      name: 'Tabs',
      root: {
        id: 'n_root',
        type: 'group',
        name: 'root',
        props: { width: 800, height: 600 },
        children: [
          {
            id: 'n_pages',
            type: 'navigator',
            name: 'pages',
            props: { initialScreen: 'scr_home' },
          },
        ],
      },
    });
    const outer = json('components/outer.component.json', {
      format: 'hmicraft.component',
      formatVersion: 1,
      id: 'cmp_outer',
      name: 'Outer',
      root: {
        id: 'n_root',
        type: 'group',
        name: 'root',
        children: [{ id: 'n_tabs', type: 'instance', name: 'tabs', component: 'cmp_tabs' }],
      },
    });
    const frame = (id: string, children: JsonObject[], triggers: JsonObject[] = []) =>
      json(`screens/${id.slice(4)}.screen.json`, {
        format: 'hmicraft.screen',
        formatVersion: 1,
        id,
        name: id.slice(4),
        root: { id: 'n_root', type: 'group', name: 'root', children },
        ...(triggers.length > 0 ? { triggers } : {}),
      });
    const go = (host: string, to = 'scr_vehicle'): JsonObject => ({
      on: 'pageEnter',
      do: [{ action: 'navigate', to, host }],
    });
    const instance = (id: string, component: string): JsonObject => ({
      id,
      type: 'instance',
      name: id.slice(2),
      component,
    });

    it('07.9 a navigate host n_inst/n_pages adds its target to that placement only', () => {
      const store = golden([
        tabs,
        frame('scr_one', [instance('n_inst', 'cmp_tabs')], [go('n_inst/n_pages')]),
        frame('scr_two', [instance('n_inst', 'cmp_tabs')]),
      ]);
      const one = budgetReport(store.snapshot(), 'scr_one');
      expect([one.triangles, one.viewports]).toEqual([182340, 1]);
      expect(one.assets).toContain('ast_car');
      // The same component elsewhere, not navigated: only its initial screen (Home).
      const two = budgetReport(store.snapshot(), 'scr_two');
      expect([two.triangles, two.viewports]).toEqual([0, 0]);
      expect(two.assets).not.toContain('ast_car');
      expect(budgetReport(store.snapshot(), 'cmp_tabs').triangles).toBe(0);
      setLimit(store, 'maxTriangles', 100000);
      expect(lint(store.validate(['scr_one', 'scr_two', 'cmp_tabs']))).toEqual([
        'warning lint.triangles screens/one.screen.json',
      ]);
    });

    it('07.9 nested instance paths, from screens and from components; hostless navigation follows', () => {
      const store = golden([
        tabs,
        outer,
        frame(
          'scr_deep',
          [instance('n_outer', 'cmp_outer')],
          [go('n_outer/n_tabs/n_pages', 'scr_media')],
        ),
        frame('scr_plain', [instance('n_outer', 'cmp_outer')]),
      ]);
      expect(budgetReport(store.snapshot(), 'scr_deep').triangles).toBe(0);
      // Media navigates without host: the navigator node that shows it can show Vehicle too.
      store.apply(
        setDocField('scr_media', '/triggers', [
          { on: 'pageEnter', do: [{ action: 'navigate', to: 'scr_vehicle' }] },
        ]),
      );
      expect(budgetReport(store.snapshot(), 'scr_deep').triangles).toBe(182340);
      expect(budgetReport(store.snapshot(), 'scr_plain').triangles).toBe(0);
      // The component's own trigger, relative to the component: every placement counts it.
      store.apply(setDocField('cmp_outer', '/triggers', [go('n_tabs/n_pages')]));
      expect(budgetReport(store.snapshot(), 'cmp_outer').triangles).toBe(182340);
      expect(budgetReport(store.snapshot(), 'scr_plain').triangles).toBe(182340);
    });

    it('07.9 unresolvable paths are ignored: repeaters, unknown nodes, nodes that are no navigators', () => {
      const store = golden([
        tabs,
        frame(
          'scr_rep',
          [
            {
              id: 'n_rep',
              type: 'repeater',
              name: 'rep',
              template: 'cmp_tabs',
              props: { items: [1] },
            },
            instance('n_inst', 'cmp_tabs'),
          ],
          [go('n_rep/n_pages'), go('n_nope/n_pages'), go('n_inst/n_root'), go('n_inst/')],
        ),
      ]);
      const b = budgetReport(store.snapshot(), 'scr_rep');
      expect([b.triangles, b.viewports]).toEqual([0, 0]);
    });
  });

  it('07.9 a 3D scene on its own: its models\u2019 triangles and textures (stats bar)', () => {
    const store = golden();
    expect(budgetReport(store.snapshot(), 's3d_car')).toMatchObject({
      triangles: 182340,
      viewports: 0,
      assets: ['ast_car', 'ast_studio'],
      textureBytes: 38.5 * 1024 * 1024,
    });
  });
});

describe('07.9 lint: 3D P1 (shadows, orbit)', () => {
  const codes = (problems: readonly Problem[]): string[] =>
    problems
      .filter((p) => p.code.startsWith('lint.') && p.code !== 'lint.unusedAsset')
      .map((p) => `${p.severity} ${p.code} ${p.path}`);
  const sun = '/root/children/2/props/castShadow';

  it('05.12 one directional light per scene casts; shadows nothing casts; the map against maxTextureSize', () => {
    const store = golden();
    store.apply(setProps('s3d_car', [{ nodeId: 'n_sun', prop: 'castShadow', value: true }]));
    expect(codes(store.validate(['s3d_car']))).toEqual([`info lint.shadowsUnused ${sun}`]);
    store.apply(setProps('s3d_car', [{ nodeId: 'n_car', prop: 'castShadow', value: true }]));
    expect(codes(store.validate(['s3d_car']))).toEqual([]);
    setLimit(store, 'maxTextureSize', 1024);
    const problems = store.validate(['s3d_car']);
    expect(codes(problems)).toEqual([`warning lint.shadowMapTooLarge ${sun}`]);
    expect(problems.find((p) => p.code === 'lint.shadowMapTooLarge')?.message).toBe(
      'The 2048 × 2048 shadow map of "sun" is larger than the 1024 px limit of Center display',
    );
    store.apply(setProps('s3d_car', [{ nodeId: 'n_sun', prop: 'shadowMapSize', value: 1500 }]));
    expect(codes(store.validate(['s3d_car']))).toEqual([]);
  });

  it('05.12 castShadow on a point light, and on a second directional light', () => {
    const store = golden();
    store.apply(
      setProps('s3d_car', [
        { nodeId: 'n_sun', prop: 'castShadow', value: true },
        { nodeId: 'n_car', prop: 'receiveShadow', value: true },
      ]),
    );
    expect(codes(store.validate(['s3d_car']))).toEqual([`info lint.shadowsUnused ${sun}`]);
    store.apply(setProps('s3d_car', [{ nodeId: 'n_sun', prop: 'kind', value: 'point' }]));
    expect(codes(store.validate(['s3d_car']))).toEqual([`warning lint.shadowLightKind ${sun}`]);
    // Back to a directional sun, plus a second shadow-casting directional light: the second one
    // (in tree order) gets lint.shadowExtraLight and casts none.
    store.apply(setProps('s3d_car', [{ nodeId: 'n_sun', prop: 'kind', value: 'directional' }]));
    store.apply(setProps('s3d_car', [{ nodeId: 'n_car', prop: 'castShadow', value: true }]));
    expect(codes(store.validate(['s3d_car']))).toEqual([]);
    const added = add3dNode(
      's3d_car',
      { type: 'light', kind: 'directional' },
      { name: 'fill', props: { castShadow: true } },
    );
    store.apply(added);
    const scene = store.getDoc('s3d_car')?.data as JsonObject;
    const children = (scene['root'] as JsonObject)['children'] as JsonObject[];
    const index = children.findIndex((c) => c['id'] === added.result.nodeId);
    expect(index).toBeGreaterThan(2);
    const problems = store.validate(['s3d_car']);
    expect(codes(problems)).toEqual([
      `warning lint.shadowExtraLight /root/children/${index}/props/castShadow`,
    ]);
    expect(problems.find((p) => p.code === 'lint.shadowExtraLight')?.message).toBe(
      'One light per scene casts shadows: "sun" does, "fill" casts none',
    );
    // A second light that does not cast shadows is fine.
    store.apply(
      setProps('s3d_car', [{ nodeId: added.result.nodeId, prop: 'castShadow', value: false }]),
    );
    expect(codes(store.validate(['s3d_car']))).toEqual([]);
  });

  it('02.14.3 an orbit camera without a target (info)', () => {
    const withOrbit = loadProject(
      goldenDemoFiles().map((f) =>
        f.path.endsWith('.scene3d.json')
          ? {
              ...f,
              text: f.text.replace(
                '"name":"mainCam",',
                '"name":"mainCam","behaviors":{"orbit":{"minDistance":3}},',
              ),
            }
          : f,
      ),
    ).store;
    expect(codes(withOrbit.validate(['s3d_car']))).toEqual([]);
    withOrbit.apply(setProps('s3d_car', [{ nodeId: 'n_cam', prop: 'target', value: null }]));
    expect(codes(withOrbit.validate(['s3d_car']))).toEqual([
      'info lint.orbitWithoutTarget /root/children/1/behaviors/orbit',
    ]);
  });

  it('07.9 shadow maps count in a screen’s texture memory (side² × 8 bytes per visible viewport)', () => {
    const store = golden();
    const before = budgetReport(store.snapshot(), 's3d_car');
    store.apply(
      setProps('s3d_car', [
        { nodeId: 'n_sun', prop: 'castShadow', value: true },
        { nodeId: 'n_sun', prop: 'shadowMapSize', value: 1024 },
      ]),
    );
    const after = budgetReport(store.snapshot(), 's3d_car');
    expect(after.shadowMapBytes).toBe(1024 * 1024 * 8);
    expect(after.textureBytes - before.textureBytes).toBe(1024 * 1024 * 8);
  });
});
