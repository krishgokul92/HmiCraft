import { compile } from '@hmicraft/expr';
import { describe, expect, it } from 'vitest';
import { setDocField, setProps } from './commands';
import { buildContext } from './context';
import type { ExprApi } from './expressions';
import { buildIndex } from './references';
import { checkSemantics, literalMatchesType } from './semantics';
import { loadProject, type Store } from './store';
import { baseProjectFiles, goldenDemoFiles, screenFile } from './test-utils';
import type { JsonObject, Problem, ProjectFile } from './types';

const json = (path: string, data: JsonObject): ProjectFile => ({
  path,
  text: JSON.stringify(data),
});

const summary = (problems: readonly Problem[]): string[] =>
  problems.map((p) => `${p.severity} ${p.code} ${p.path}`);

const only = (problems: readonly Problem[], prefix: string): Problem[] =>
  problems.filter((p) => p.code.startsWith(prefix));

function component(id: string, name: string, children: JsonObject[], extra: JsonObject = {}) {
  return json(`components/${id.slice(4)}.component.json`, {
    format: 'hmicraft.component',
    formatVersion: 1,
    id,
    name,
    root: { id: 'n_root', type: 'group', name: 'root', children },
    ...extra,
  });
}

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

describe('04.6 layer 4: component recursion (02.9)', () => {
  const files = baseProjectFiles([
    component('cmp_self', 'Self', [
      { id: 'n_a', type: 'instance', name: 'a', component: 'cmp_self' },
    ]),
    component('cmp_b', 'B', [{ id: 'n_c', type: 'repeater', name: 'c', template: 'cmp_c' }]),
    component('cmp_c', 'C', [
      {
        id: 'n_d',
        type: 'group',
        name: 'd',
        children: [{ id: 'n_b', type: 'instance', name: 'b', component: 'cmp_b' }],
      },
    ]),
    component('cmp_ok', 'Ok', [{ id: 'n_x', type: 'instance', name: 'x', component: 'cmp_b' }]),
    screenFile({
      format: 'hmicraft.screen',
      formatVersion: 1,
      id: 'scr_home',
      name: 'Home',
      root: {
        id: 'n_root',
        type: 'group',
        name: 'root',
        children: [
          { id: 'n_s', type: 'instance', name: 's', component: 'cmp_self' },
          { id: 'n_o', type: 'instance', name: 'o', component: 'cmp_ok' },
        ],
      },
    }),
  ]);
  const { store } = loadProject(files);

  it('04.6 a component that places itself is an error at the placing field', () => {
    const p = only(store.validate(['cmp_self']), 'semantic.');
    expect(summary(p)).toEqual(['error semantic.componentRecursion /root/children/0/component']);
    expect(p[0]?.message).toBe('Component recursion: Self → Self');
    expect(p[0]?.nodeId).toBe('n_a');
  });

  it('04.6 indirect recursion through a repeater template and a nested instance', () => {
    expect(summary(only(store.validate(['cmp_b', 'cmp_c']), 'semantic.'))).toEqual([
      'error semantic.componentRecursion /root/children/0/template',
      'error semantic.componentRecursion /root/children/0/children/0/component',
    ]);
    expect(only(store.validate(['cmp_b']), 'semantic.')[0]?.message).toBe(
      'Component recursion: B → C → B',
    );
  });

  it('04.6 documents that only place a recursive component are not in the cycle', () => {
    expect(only(store.validate(['cmp_ok', 'scr_home']), 'semantic.')).toEqual([]);
  });
});

describe('04.6 layer 4: tokens (02.10)', () => {
  it('04.6 alias cycles, per theme, and tokens without a value for a theme', () => {
    const tokens = {
      format: 'hmicraft.tokens',
      formatVersion: 1,
      tokens: {
        'color.surface': { type: 'color', values: { day: '#FFFFFFFF', night: '#000000FF' } },
        'a.one': { type: 'color', value: { $token: 'a.two' } },
        'a.two': { type: 'color', value: { $token: 'a.one' } },
        'b.self': { type: 'number', value: { $token: 'b.self' } },
        'c.night': { type: 'color', values: { night: { $token: 'c.other' } }, value: '#000000FF' },
        'c.other': { type: 'color', values: { night: { $token: 'c.night' } }, value: '#111111FF' },
        'd.dayOnly': { type: 'number', values: { day: 4 } },
      },
    };
    const files = baseProjectFiles().map((f) =>
      f.path === 'themes/tokens.json' ? json(f.path, tokens) : f,
    );
    const { store } = loadProject(files);
    const problems = store.validate(['tokens']);
    expect(summary(problems)).toEqual([
      'error semantic.tokenCycle /tokens/a.one/value/$token',
      'error semantic.tokenCycle /tokens/a.two/value/$token',
      'error semantic.tokenCycle /tokens/b.self/value/$token',
      'error semantic.tokenCycle /tokens/c.night/values/night/$token',
      'error semantic.tokenCycle /tokens/c.other/values/night/$token',
      'error semantic.tokenUnresolved /tokens/d.dayOnly',
    ]);
    expect(problems.map((p) => p.message)).toContain(
      'Token alias cycle (theme night): c.night → c.other → c.night',
    );
    expect(problems.at(-1)?.message).toContain('no value for theme night');
  });
});

describe('04.6 layer 4: expressions (06.8)', () => {
  it('06.8 the golden demo expressions check cleanly with the real expr package', () => {
    expect(compile('1 + 1').ok).toBe(true);
    expect(only(golden().validate(), 'expr.')).toEqual([]);
  });

  it('06.8 reports syntax, unknown names, unknown fields and unassignable results in props', () => {
    const store = golden();
    store.apply(
      setProps('scr_home', [
        { nodeId: 'n_gear', prop: 'text', value: { $bind: 'data.vehicle.gear +' } },
        { nodeId: 'n_clock', prop: 'text', value: { $bind: 'nope.x' } },
        { nodeId: 'n_range', prop: 'opacity', value: { $bind: 'data.vehicle.rangeKmh' } },
        { nodeId: 'n_logo', prop: 'opacity', value: { $bind: "'half'" } },
        { nodeId: 'n_speedText', prop: 'fontSize', value: { $bind: 'frobnicate(2)' } },
      ]),
    );
    const problems = only(store.validate(['scr_home']), 'expr.');
    expect(summary(problems)).toEqual([
      'error expr.unknownFunction /root/children/0/children/2/props/fontSize/$bind',
      'error expr.unknownName /root/children/1/props/text/$bind',
      'error expr.syntax /root/children/2/props/text/$bind',
      'warning expr.unknownField /root/children/3/props/opacity/$bind',
      'error expr.assign /root/children/4/props/opacity/$bind',
    ]);
    const unknownName = problems.find((p) => p.code === 'expr.unknownName');
    expect(unknownName).toMatchObject({ nodeId: 'n_clock', exprRange: { start: 0, end: 4 } });
    expect(unknownName?.message).toContain('"nope.x"');
  });

  it('06.4 a node has its props and the runtime ones; another name warns, as it reads null', () => {
    const store = golden();
    const opacity = (source: string): string[] => {
      store.apply(
        setProps('scr_home', [{ nodeId: 'n_logo', prop: 'opacity', value: { $bind: source } }]),
      );
      return only(store.validate(['scr_home']), 'expr.').map((p) => p.message);
    };
    for (const prop of ['width', 'opacity', 'layoutWidth', 'pressed', 'scrollMaxY', 'glow'])
      expect(opacity(`nodes.clock.${prop} ?? 1`)).toEqual([]);
    const [message] = opacity('nodes.clock.actualWidth ?? 1');
    expect(message).toContain("Unknown field 'actualWidth' (reads null)");
  });

  it('06.8 checks params, itemParams, itemKey, actions, auto rules, trigger when, $t args, overrides and keyframes', () => {
    const store = golden();
    const set = (docId: string, pointer: string, value: JsonObject | string): void => {
      store.apply(setDocField(docId, pointer, value));
    };
    set('scr_home', '/root/children/5/params/label', { $bind: 'bogus1' });
    set('scr_media', '/root/children/1/itemParams/title', { $bind: 'bogus2' });
    set('scr_media', '/root/children/1/itemKey', 'bogus3');
    set('scr_media', '/root/children/1/triggers/0/do/0/value', { $bind: 'bogus4' });
    set('scr_media', '/root/children/1/triggers/0/when', 'bogus5');
    set('scr_home', '/stateGroups/0/auto/0/when', 'bogus6 > 1');
    set('scr_media', '/root/children/0/props/text/args/n', { $bind: 'bogus7' });
    set('scr_home', '/stateGroups/0/states/1/overrides/0/value', { $bind: 'bogus8' });
    set('scr_home', '/animations/0/tracks/0/keys/1/v', { $bind: 'bogus9' });
    set('scr_home', '/triggers/0/do/0/params/message', { $bind: 'bogus10' });
    const problems = only(store.validate(['scr_home', 'scr_media']), 'expr.');
    expect(problems.map((p) => `${p.code} ${p.file ?? ''}${p.path}`)).toEqual([
      'expr.unknownName screens/home.screen.json/animations/0/tracks/0/keys/1/v/$bind',
      'expr.unknownName screens/home.screen.json/root/children/5/params/label/$bind',
      'expr.unknownName screens/home.screen.json/stateGroups/0/auto/0/when',
      'expr.unknownName screens/home.screen.json/stateGroups/0/states/1/overrides/0/value/$bind',
      'expr.unknownName screens/home.screen.json/triggers/0/do/0/params/message/$bind',
      'expr.unknownName screens/media.screen.json/root/children/0/props/text/args/n/$bind',
      'expr.unknownName screens/media.screen.json/root/children/1/itemKey',
      'expr.unknownName screens/media.screen.json/root/children/1/itemParams/title/$bind',
      'expr.unknownName screens/media.screen.json/root/children/1/triggers/0/do/0/value/$bind',
      'expr.unknownName screens/media.screen.json/root/children/1/triggers/0/when',
    ]);
  });

  it('06.4 scope: item/index only in repeater items, event only in triggers, self/parent in props', () => {
    const store = golden();
    store.apply(
      setProps('scr_home', [
        { nodeId: 'n_gear', prop: 'text', value: { $bind: 'str(item) + str(event)' } },
        { nodeId: 'n_clock', prop: 'opacity', value: { $bind: 'self.opacity * parent.opacity' } },
      ]),
    );
    store.apply(setDocField('scr_home', '/stateGroups/0/auto/0/when', 'event.x > 1'));
    expect(summary(only(store.validate(['scr_home']), 'expr.'))).toEqual([
      'error expr.unknownName /root/children/2/props/text/$bind',
      'error expr.unknownName /root/children/2/props/text/$bind',
      'error expr.unknownName /stateGroups/0/auto/0/when',
    ]);
  });

  it('06.8 param types flow into expected types (a number param fed a string)', () => {
    const store = golden();
    store.apply(setDocField('cmp_button', '/params/width', { type: 'number', default: 1 }));
    store.apply(setDocField('scr_home', '/root/children/5/params/width', { $bind: "'wide'" }));
    expect(summary(only(store.validate(['scr_home']), 'expr.'))).toEqual([
      'error expr.assign /root/children/5/params/width/$bind',
    ]);
  });

  it('06.8 expr.notImplemented is never reported; other codes from the expr API are', () => {
    const { store } = loadProject(goldenDemoFiles());
    const docs = store.listDocs();
    const ctx = buildContext(docs, buildIndex(docs));
    const home = store.getDoc('scr_home');
    if (home === undefined) throw new Error('no home');
    const placeholder: ExprApi = {
      compile: (source) => ({
        ok: false,
        error: { code: 'expr.notImplemented', message: 'later', start: 0, end: source.length },
      }),
      check: () => [],
    };
    expect(only(checkSemantics(home, ctx, placeholder), 'expr.')).toEqual([]);
    const checkOnly: ExprApi = {
      compile: (source) => ({ ok: true, expr: { source, constant: false } }),
      check: (source) => [
        { code: 'expr.notImplemented', message: 'x', start: 0, end: 1, severity: 'error' },
        ...(source.includes('gear')
          ? [{ code: 'expr.type', message: 'bad', start: 0, end: 1, severity: 'error' as const }]
          : []),
      ],
    };
    expect(summary(only(checkSemantics(home, ctx, checkOnly), 'expr.'))).toEqual([
      'error expr.type /root/children/2/props/text/$bind',
    ]);
  });
});

describe('04.6 layer 4: setState on automatic groups (03.4)', () => {
  it('03.4 setState and cycleState on a group with auto rules warn, own or through a target', () => {
    const store = golden();
    store.apply(
      setDocField('cmp_button', '/stateGroups', [
        {
          id: 'sg_hover',
          name: 'hover',
          initial: 'off',
          states: [{ name: 'off' }, { name: 'on' }],
          auto: [{ when: 'self.opacity > 0.5', state: 'on' }],
        },
      ]),
    );
    store.apply(
      setDocField('scr_home', '/root/triggers', [
        {
          on: 'click',
          do: [
            { action: 'setState', group: 'speedMode', state: 'normal' },
            {
              action: 'if',
              when: 'true',
              then: [{ action: 'cycleState', group: 'hover', target: 'n_themeBtn' }],
            },
            { action: 'setState', group: 'hover', state: 'on', target: 'n_themeBtn' },
          ],
        },
      ]),
    );
    expect(summary(only(store.validate(['scr_home']), 'semantic.'))).toEqual([
      'warning semantic.setStateOnAutoGroup /root/triggers/0/do/0/group',
      'warning semantic.setStateOnAutoGroup /root/triggers/0/do/1/then/0/group',
      'warning semantic.setStateOnAutoGroup /root/triggers/0/do/2/group',
    ]);
  });
});

describe('04.6 layer 4: params (02.9)', () => {
  it('02.9 param literals of the wrong type, $t on non-text params, unknown params (layer 3)', () => {
    const store = golden();
    const set = (docId: string, pointer: string, value: unknown): void => {
      store.apply(setDocField(docId, pointer, value as JsonObject));
    };
    set('scr_home', '/root/children/5/params/variant', 'danger');
    set('scr_home', '/root/children/5/params/label', 42);
    set('scr_home', '/root/children/5/params/nope', 1);
    set('scr_media', '/root/children/1/itemParams/selected', 'yes');
    set('scr_vehicle', '/root/children/0/params/paint', 'red');
    set('scr_home', '/triggers/0/do/0/params/message', 7);
    set('cmp_trackRow', '/params/selected/default', 0);
    set('cmp_button', '/params/variant/default', { $t: 'home.title' });
    const problems = store.validate([
      'scr_home',
      'scr_media',
      'scr_vehicle',
      'cmp_trackRow',
      'cmp_button',
    ]);
    expect(
      problems
        .filter((p) => p.code === 'semantic.paramType' || p.code === 'ref.unknownParam')
        .map((p) => `${p.code} ${p.file ?? ''}${p.path}`),
    ).toEqual([
      'semantic.paramType components/button.component.json/params/variant/default',
      'semantic.paramType components/track-row.component.json/params/selected/default',
      'semantic.paramType screens/home.screen.json/root/children/5/params/label',
      'ref.unknownParam screens/home.screen.json/root/children/5/params/nope',
      'semantic.paramType screens/home.screen.json/root/children/5/params/variant',
      'semantic.paramType screens/home.screen.json/triggers/0/do/0/params/message',
      'semantic.paramType screens/media.screen.json/root/children/1/itemParams/selected',
      'semantic.paramType screens/vehicle.screen.json/root/children/0/params/paint',
    ]);
    expect(problems.find((p) => p.path.endsWith('/params/variant'))?.message).toBe(
      'Param "variant" expects enum (primary, secondary), not "danger"',
    );
  });

  it('02.9 a state override of an instance param is type-checked', () => {
    const store = golden();
    store.apply(
      setDocField('scr_home', '/stateGroups/0/states/0/overrides/-', {
        target: 'n_themeBtn',
        param: 'variant',
        value: 'huge',
      }),
    );
    expect(summary(only(store.validate(['scr_home']), 'semantic.'))).toEqual([
      'error semantic.paramType /stateGroups/0/states/0/overrides/0/value',
    ]);
  });

  it('02.2 literal type rules', () => {
    expect(literalMatchesType('integer', undefined, 2)).toBe(true);
    expect(literalMatchesType('integer', undefined, 2.5)).toBe(false);
    expect(literalMatchesType('color', undefined, '#FFF')).toBe(false);
    expect(literalMatchesType('color', undefined, '#FFFFFF')).toBe(true);
    expect(
      literalMatchesType('paint', undefined, {
        type: 'linear',
        stops: [
          { at: 0, color: '#000000FF' },
          { at: 1, color: '#FFFFFFFF' },
        ],
      }),
    ).toBe(true);
    expect(literalMatchesType('paint', undefined, { type: 'linear' })).toBe(false);
    expect(literalMatchesType('vec3', undefined, [1, 2])).toBe(false);
    expect(literalMatchesType('size', undefined, 'hug')).toBe(true);
    expect(literalMatchesType('assetRef', undefined, 'ast_x')).toBe(true);
    expect(literalMatchesType('docRef', undefined, 'ast_x')).toBe(false);
    expect(literalMatchesType('number', undefined, null)).toBe(true);
  });

  it('02.9 emit must supply every declared arg; duplicate event names', () => {
    const store = golden();
    store.apply(
      setDocField('cmp_button', '/events', [
        { name: 'activated', args: { index: { type: 'integer' } } },
        { name: 'other' },
        { name: 'other' },
      ]),
    );
    expect(summary(only(store.validate(['cmp_button']), 'semantic.'))).toEqual([
      'error semantic.duplicateName /events/2/name',
      'error semantic.missingEventArg /root/triggers/0/do/0/event',
    ]);
  });
});

describe('04.6 layer 4: duplicate names', () => {
  it('02.5 duplicate node names are reported once, by the layer-2 run', () => {
    const store = golden();
    store.apply(setDocField('scr_home', '/root/children/1/name', 'gear'));
    expect(
      store
        .validate(['scr_home'])
        .filter((p) => p.code.includes('uplicate'))
        .map((p) => p.code),
    ).toEqual(['semantic.duplicateNodeName']);
  });

  it('02.13 two data sources with the same name', () => {
    const files = [
      ...goldenDemoFiles(),
      json('data/vehicle2.data.json', {
        format: 'hmicraft.data',
        formatVersion: 1,
        id: 'ds_vehicle02',
        name: 'vehicle',
        fields: {},
      }),
    ];
    const { store } = loadProject(files);
    expect(summary(only(store.validate(['ds_vehicle01', 'ds_vehicle02']), 'semantic.'))).toEqual([
      'error semantic.duplicateDataSourceName /name',
    ]);
    expect(store.validate(['ds_vehicle02'])[0]?.file).toBe('data/vehicle2.data.json');
  });
});
