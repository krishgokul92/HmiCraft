import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { setDocField, setProps } from './commands';
import { renameStringKeyInExpression } from './expr-rewrite';
import {
  addLocale,
  addStringKey,
  addTheme,
  deleteStringKey,
  deleteToken,
  removeLocale,
  removeTheme,
  renameStringKey,
  renameToken,
  setDefaultLocale,
  setDefaultTheme,
  setString,
  setToken,
  setTokenValue,
} from './resource-commands';
import { loadProject, type Store } from './store';
import {
  applyDocPatches,
  applyWithUndoCheck,
  baseProjectFiles,
  DRIVE_DEMO,
  driveDemoFiles,
  goldenDemoFiles,
  projectTexts,
} from './test-utils';
import { findNode } from './tree';
import type { JsonObject } from './types';

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

const tokens = (store: Store): JsonObject =>
  (store.getDoc('tokens')?.data['tokens'] as JsonObject | undefined) ?? {};
const strings = (store: Store, locale: string): JsonObject =>
  (store.getDoc(`strings:${locale}`)?.data['strings'] as JsonObject | undefined) ?? {};
const props = (store: Store, docId: string, nodeId: string): JsonObject =>
  (findNode(store.getDoc(docId)?.data ?? {}, nodeId)?.node['props'] as JsonObject | undefined) ??
  {};
const problems = (store: Store): string[] =>
  store.validate().map((p) => `${p.severity} ${p.code} ${p.file ?? ''}${p.path}`);

/** Lines of `b` that differ from the same line of `a` (texts with the same number of lines). */
function changedLines(a: string, b: string): string[] {
  const x = a.split('\n');
  const y = b.split('\n');
  expect(y).toHaveLength(x.length);
  return y.filter((line, i) => line !== x[i]);
}

describe('07.16 token editor commands', () => {
  it('07.16 setToken adds or replaces a token; creates themes/tokens.json if missing', () => {
    const store = golden();
    applyWithUndoCheck(store, setToken('color.info', { type: 'color', value: '#00AAFFFF' }));
    expect(Object.keys(tokens(store)).at(-1)).toBe('color.info');
    const change = setToken('color.info', { type: 'color', value: { $token: 'palette.blue.500' } });
    applyWithUndoCheck(store, change);
    expect(change.label).toBe('Change token color.info');
    expect(() => setToken('bad name', { type: 'color', value: '#000000FF' })).toThrow(/valid/);
    expect(() => setToken('x', { type: 'colour', value: '#000000FF' })).toThrow(/type/);

    const bare = loadProject(
      baseProjectFiles().filter((f) => f.path !== 'themes/tokens.json'),
    ).store;
    applyWithUndoCheck(bare, setToken('radius.s', { type: 'number', value: 4 }));
    expect(bare.getDoc('tokens')?.path).toBe('themes/tokens.json');
    expect(bare.validate(['tokens'])).toEqual([]);
  });

  it('10.2 changing color.accent for the night theme is a one-line diff in themes/tokens.json', () => {
    const store = golden();
    applyWithUndoCheck(store, setTokenValue('color.accent', 'day', '#3D8BFFFF'));
    applyWithUndoCheck(store, setTokenValue('color.accent', 'night', '#5AA0FFFF'));
    const before = projectTexts(store)['themes/tokens.json'] ?? '';
    applyWithUndoCheck(store, setTokenValue('color.accent', 'night', '#FF9F0AFF'));
    const after = projectTexts(store)['themes/tokens.json'] ?? '';
    expect(changedLines(before, after)).toEqual([
      '      "values": { "day": "#3D8BFFFF", "night": "#FF9F0AFF" }',
    ]);
    expect(problems(store)).toEqual([]);
    const second = setTokenValue('color.accent', 'night', '#FF0000FF', { coalesceKey: 'picker' });
    store.apply(second);
    store.apply(setTokenValue('color.accent', 'night', '#00FF00FF', { coalesceKey: 'picker' }));
    expect(store.undoLabel()).toBe('Change token color.accent');
    store.undo();
    expect((tokens(store)['color.accent'] as JsonObject)['values']).toEqual({
      day: '#3D8BFFFF',
      night: '#FF9F0AFF',
    });
  });

  it.skipIf(!existsSync(DRIVE_DEMO))(
    '10.2 demo acceptance on the real samples/drive-demo: the night color.accent is a one-line diff in themes/tokens.json',
    () => {
      const files = driveDemoFiles();
      const { store, problems: loaded } = loadProject(files);
      expect(loaded).toEqual([]);
      const before = projectTexts(store);
      // The sample is canonical: saving it unchanged writes the same bytes.
      for (const f of files) expect(before[f.path], f.path).toBe(f.text);
      const values = (tokens(store)['color.accent'] as JsonObject)['values'] as JsonObject;
      expect(Object.keys(values).sort()).toEqual(['day', 'night']);
      const night = '#FF9F0AFF';
      expect(values['night']).not.toBe(night);

      applyWithUndoCheck(store, setTokenValue('color.accent', 'night', night));
      const after = projectTexts(store);
      expect(Object.keys(after).filter((p) => after[p] !== before[p])).toEqual([
        'themes/tokens.json',
      ]);
      expect(
        changedLines(before['themes/tokens.json'] ?? '', after['themes/tokens.json'] ?? ''),
      ).toEqual([`      "values": { "day": "${String(values['day'])}", "night": "${night}" },`]);
      // Still zero errors and warnings (10.2: "Zero errors in Problems").
      expect(problems(store).filter((p) => !p.startsWith('info '))).toEqual([]);
    },
  );

  it('07.16 setTokenValue sets and removes theme values and the base value', () => {
    const store = golden();
    applyWithUndoCheck(store, setTokenValue('radius.m', 'day', 8));
    expect(tokens(store)['radius.m']).toEqual({ type: 'number', value: 12, values: { day: 8 } });
    applyWithUndoCheck(store, setTokenValue('radius.m', 'day', undefined));
    expect(tokens(store)['radius.m']).toEqual({ type: 'number', value: 12 });
    applyWithUndoCheck(store, setTokenValue('radius.m', null, 16));
    expect(tokens(store)['radius.m']).toEqual({ type: 'number', value: 16 });
    expect(() => store.apply(setTokenValue('nope', null, 1))).toThrow(/No token/);
  });

  it('07.16 renameToken keeps the token in place and updates every reference project-wide', () => {
    const store = golden();
    store.apply(
      setProps('scr_home', [
        {
          nodeId: 'n_logo',
          prop: 'opacity',
          value: 0.5,
        },
      ]),
    );
    store.apply(
      setDocField('scr_home', '/root/props/fill', {
        type: 'linear',
        stops: [
          { at: 0, color: { $token: 'palette.blue.500' } },
          { at: 1, color: { $token: 'color.surface' } },
        ],
      }),
    );
    const before = Object.keys(tokens(store));
    const texts = applyWithUndoCheck(store, renameToken('palette.blue.500', 'palette.azure.500'));
    expect(Object.keys(tokens(store))).toEqual(
      before.map((k) => (k === 'palette.blue.500' ? 'palette.azure.500' : k)),
    );
    expect(tokens(store)['color.accent']).toEqual({
      type: 'color',
      value: { $token: 'palette.azure.500' },
    });
    expect(texts['screens/home.screen.json']).toContain(
      '"color": { "$token": "palette.azure.500" }',
    );
    expect(JSON.stringify(texts)).not.toContain('palette.blue.500');
    expect(problems(store)).toEqual([]);
    applyWithUndoCheck(store, renameToken('color.track', 'color.trackBg'));
    expect(props(store, 'cmp_trackRow', 'n_highlight')['fill']).toEqual({
      $token: 'color.trackBg',
    });
    expect(props(store, 'scr_home', 'n_track')['color']).toEqual({ $token: 'color.trackBg' });
    expect(() => store.apply(renameToken('color.danger', 'color.accent'))).toThrow(/exists/);
    expect(() => store.apply(renameToken('color.nope', 'color.x'))).toThrow(/No token/);
    expect(() => renameToken('color.danger', 'bad name')).toThrow(/valid/);
  });

  it('07.17 a rename replaces the map in the change patches, so consumers keep the key order', () => {
    const store = golden();
    const docs = new Map<string, JsonObject>();
    for (const d of store.listDocs())
      docs.set(d.id, structuredClone({ kind: d.kind, path: d.path, data: d.data }) as JsonObject);
    const change = store.apply(renameToken('color.surface', 'color.background'));
    expect(change?.patches.filter((p) => p.docId === 'tokens')).toEqual([
      expect.objectContaining({ op: 'replace', path: '/tokens' }),
    ]);
    applyDocPatches(docs, change?.patches ?? []);
    const consumer = (docs.get('tokens')?.['data'] as JsonObject)['tokens'] as JsonObject;
    expect(Object.keys(consumer)).toEqual(Object.keys(tokens(store)));
    const undo = store.undo();
    applyDocPatches(docs, undo?.patches ?? []);
    const restored = (docs.get('tokens')?.['data'] as JsonObject)['tokens'] as JsonObject;
    expect(Object.keys(restored)).toEqual(Object.keys(tokens(store)));
    expect(Object.keys(restored)[2]).toBe('color.surface');
  });

  it('07.16 deleteToken leaves references for validation', () => {
    const store = golden();
    applyWithUndoCheck(store, deleteToken('color.danger'));
    expect(tokens(store)['color.danger']).toBeUndefined();
    expect(problems(store)).toEqual([
      'error ref.unknownToken components/toast.component.json/root/children/0/props/fill/$token',
      'error ref.unknownToken screens/home.screen.json/stateGroups/0/states/1/overrides/0/value/$token',
    ]);
  });
});

describe('07.16 string table commands', () => {
  it('07.16 setString sets, changes and removes one translation', () => {
    const store = golden();
    applyWithUndoCheck(store, setString('de-DE', 'tab.home', 'Übersicht'));
    expect(strings(store, 'de-DE')['tab.home']).toBe('Übersicht');
    applyWithUndoCheck(store, setString('de-DE', 'tab.home', undefined));
    expect(Object.hasOwn(strings(store, 'de-DE'), 'tab.home')).toBe(false);
    expect(() => setString('de-DE', 'Bad Key', 'x')).toThrow(/valid/);
  });

  it('07.16 addStringKey fills the default locale and adds "" elsewhere, reported as missing', () => {
    const store = golden();
    applyWithUndoCheck(store, addStringKey('home.greeting', 'Hello'));
    expect(strings(store, 'en-US')['home.greeting']).toBe('Hello');
    expect(strings(store, 'de-DE')['home.greeting']).toBe('');
    expect(problems(store)).toEqual([
      'warning lint.missingTranslation locales/de-DE.strings.json/strings/home.greeting',
    ]);
    expect(() => store.apply(addStringKey('home.greeting', 'Again'))).toThrow(/exists/);
  });

  it('07.16 addStringKey creates the strings file of a locale that has none', () => {
    const store = golden();
    store.apply(setDocField('prj_drive', '/locales/-', 'fr-FR'));
    applyWithUndoCheck(store, addStringKey('home.greeting', 'Hello'));
    expect(store.getDoc('strings:fr-FR')?.path).toBe('locales/fr-FR.strings.json');
    expect(strings(store, 'fr-FR')).toEqual({ 'home.greeting': '' });
  });

  it('07.16 renameStringKey renames in every locale (in place) and every $t and t() reference', () => {
    expect(
      renameStringKeyInExpression(
        "t('units.speed') + t(\"units.speed\", {}) + 'units.speed'",
        'units.speed',
        'units.velocity',
      ),
    ).toBe("t('units.velocity') + t(\"units.velocity\", {}) + 'units.speed'");
    const store = golden();
    store.apply(
      setProps('scr_home', [
        {
          nodeId: 'n_gear',
          prop: 'text',
          value: { $bind: "data.vehicle.gear + ' ' + t('units.speed')" },
        },
        {
          nodeId: 'n_clock',
          prop: 'text',
          value: { $t: 'media.trackCount', args: { n: { $t: 'units.speed' } } },
        },
      ]),
    );
    const order = Object.keys(strings(store, 'de-DE'));
    applyWithUndoCheck(store, renameStringKey('units.speed', 'units.velocity'));
    expect(Object.keys(strings(store, 'de-DE'))).toEqual(
      order.map((k) => (k === 'units.speed' ? 'units.velocity' : k)),
    );
    expect(props(store, 'scr_home', 'n_unit')['text']).toEqual({ $t: 'units.velocity' });
    expect(props(store, 'scr_home', 'n_gear')['text']).toEqual({
      $bind: "data.vehicle.gear + ' ' + t('units.velocity')",
    });
    expect(props(store, 'scr_home', 'n_clock')['text']).toEqual({
      $t: 'media.trackCount',
      args: { n: { $t: 'units.velocity' } },
    });
    expect(problems(store)).toEqual([]);
    expect(() => store.apply(renameStringKey('units.velocity', 'tab.home'))).toThrow(/exists/);
    expect(() => store.apply(renameStringKey('nope', 'x.y'))).toThrow(/No string key/);
  });

  it('07.16 deleteStringKey removes the key everywhere; references are reported', () => {
    const store = golden();
    applyWithUndoCheck(store, deleteStringKey('toast.speeding'));
    expect(Object.hasOwn(strings(store, 'en-US'), 'toast.speeding')).toBe(false);
    expect(Object.hasOwn(strings(store, 'de-DE'), 'toast.speeding')).toBe(false);
    expect(problems(store)).toEqual([
      'error ref.unknownStringKey screens/home.screen.json/triggers/0/do/0/params/message/$t',
    ]);
  });
});

describe('02.11 / 02.10 locales and themes of the project', () => {
  const project = (store: Store): JsonObject => store.getDoc('prj_drive')?.data ?? {};

  it('02.11 addLocale lists the locale and creates its empty strings file; keys show as missing', () => {
    const store = golden();
    applyWithUndoCheck(store, addLocale('fr-FR'));
    expect(project(store)['locales']).toEqual(['en-US', 'de-DE', 'fr-FR']);
    expect(store.getDoc('strings:fr-FR')?.path).toBe('locales/fr-FR.strings.json');
    expect(strings(store, 'fr-FR')).toEqual({});
    const missing = problems(store).filter((p) => p.includes('lint.missingTranslation'));
    expect(missing.length).toBe(Object.keys(strings(store, 'en-US')).length);
    // The other problems are the same missing translations, reported where the keys are used.
    expect(problems(store).filter((p) => !/(lint|ref)\.missingTranslation/.test(p))).toEqual([]);
    // New keys reach the new locale too.
    store.apply(addStringKey('home.greeting', 'Hello'));
    expect(strings(store, 'fr-FR')['home.greeting']).toBe('');
    expect(() => store.apply(addLocale('fr-FR'))).toThrow(/already/);
    expect(() => addLocale('french')).toThrow(/locale code/);
  });

  it('02.11 removeLocale drops it and its strings file; never the default locale', () => {
    const store = golden();
    expect(() => store.apply(removeLocale('en-US'))).toThrow(/default locale/);
    applyWithUndoCheck(store, removeLocale('de-DE'));
    expect(project(store)['locales']).toEqual(['en-US']);
    expect(store.getDoc('strings:de-DE')).toBeUndefined();
    expect(problems(store)).toEqual([]);
    expect(() => store.apply(removeLocale('de-DE'))).toThrow(/no locale/);
  });

  it('02.11 setDefaultLocale picks one of the listed locales', () => {
    const store = golden();
    applyWithUndoCheck(store, setDefaultLocale('de-DE'));
    expect(project(store)['defaultLocale']).toBe('de-DE');
    expect(() => store.apply(setDefaultLocale('fr-FR'))).toThrow(/no locale/);
  });

  it('02.10 addTheme / removeTheme / setDefaultTheme; removing drops the per-theme token values', () => {
    const store = golden();
    applyWithUndoCheck(store, addTheme('highContrast'));
    expect(project(store)['themes']).toEqual(['day', 'night', 'highContrast']);
    // A copy of the default theme (night): every token resolves in it.
    expect(tokens(store)['color.surface']).toEqual({
      type: 'color',
      values: { day: '#F4F6F8FF', night: '#0B0E13FF', highContrast: '#0B0E13FF' },
    });
    expect(problems(store)).toEqual([]);
    applyWithUndoCheck(store, addTheme('paper', 'day'));
    expect((tokens(store)['text.caption'] as JsonObject)['values']).toEqual({
      day: 14,
      night: 16,
      highContrast: 16,
      paper: 14,
    });
    expect(() => store.apply(addTheme('x', 'nope'))).toThrow(/no theme/);
    expect(() => store.apply(addTheme('day'))).toThrow(/already/);
    expect(() => addTheme('high contrast')).toThrow(/valid theme/);
    expect(() => store.apply(removeTheme('night'))).toThrow(/default theme/);
    applyWithUndoCheck(store, setDefaultTheme('day'));
    expect(project(store)['defaultTheme']).toBe('day');
    applyWithUndoCheck(store, removeTheme('night'));
    expect(project(store)['themes']).toEqual(['day', 'highContrast', 'paper']);
    expect(tokens(store)['color.surface']).toEqual({
      type: 'color',
      values: { day: '#F4F6F8FF', highContrast: '#0B0E13FF', paper: '#F4F6F8FF' },
    });
    expect(problems(store)).toEqual([]);
    expect(tokens(store)['palette.blue.500']).toEqual({ type: 'color', value: '#3D8BFFFF' });
    expect(() => store.apply(setDefaultTheme('night'))).toThrow(/no theme/);
  });
});
