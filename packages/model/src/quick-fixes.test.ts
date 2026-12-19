import { describe, expect, it } from 'vitest';
import { createDocument, setDocField, setProps } from './commands';
import { getAtPath } from './json';
import {
  createMissingTranslationKeyFix,
  quickFixes,
  relinkAssetFix,
  removeDanglingOverrideFix,
  renameDuplicateFix,
} from './quick-fixes';
import { setString, setToken } from './resource-commands';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, goldenDemoFiles } from './test-utils';
import type { Command, JsonObject, Problem } from './types';

function golden(): Store {
  return loadProject(goldenDemoFiles()).store;
}

const strings = (store: Store, locale: string): JsonObject =>
  (store.getDoc(`strings:${locale}`)?.data['strings'] as JsonObject | undefined) ?? {};

function problem(store: Store, code: string): Problem {
  const p = store.validate().find((x) => x.code === code);
  if (p === undefined) throw new Error(`no ${code}`);
  return p;
}

function must(cmd: Command | null | undefined): Command {
  if (cmd === null || cmd === undefined) throw new Error('no command');
  return cmd;
}

const at = (store: Store, docId: string, pointer: (string | number)[]): unknown =>
  getAtPath(store.getDoc(docId)?.data, pointer);

const summary = (problems: readonly Problem[]): string[] =>
  problems.map((p) => `${p.code} ${p.docId ?? ''} ${p.path}`);

describe('07.9 quick fix: Create missing translation key', () => {
  it('07.9 a key missing in the default locale goes into every locale', () => {
    const store = golden();
    store.apply(
      setProps('scr_home', [{ nodeId: 'n_gear', prop: 'text', value: { $t: 'home.gear' } }]),
    );
    const p = problem(store, 'ref.unknownStringKey');
    const fix = createMissingTranslationKeyFix(store, p);
    expect(fix?.label).toBe('Create translation key home.gear');
    applyWithUndoCheck(store, fix as NonNullable<typeof fix>);
    expect(strings(store, 'en-US')['home.gear']).toBe('home.gear');
    expect(strings(store, 'de-DE')['home.gear']).toBe('');
    expect(store.validate().map((x) => x.code)).toEqual(['lint.missingTranslation']);
    // With text from the user:
    const again = golden();
    again.apply(
      setProps('scr_home', [{ nodeId: 'n_gear', prop: 'text', value: { $t: 'home.gear' } }]),
    );
    again.apply(
      createMissingTranslationKeyFix(again, problem(again, 'ref.unknownStringKey'), {
        text: 'Gear',
      }) ?? setString('en-US', 'x', 'x'),
    );
    expect(strings(again, 'en-US')['home.gear']).toBe('Gear');
  });

  it('07.9 a key absent from a non-default locale is added there as ""', () => {
    const store = golden();
    store.apply(setString('de-DE', 'tab.media', undefined));
    const ref = problem(store, 'ref.missingTranslation');
    const lint = problem(store, 'lint.missingTranslation');
    expect(createMissingTranslationKeyFix(store, lint)?.label).toBe(
      'Create translation key tab.media',
    );
    const fix = createMissingTranslationKeyFix(store, ref);
    applyWithUndoCheck(store, fix as NonNullable<typeof fix>);
    expect(strings(store, 'de-DE')['tab.media']).toBe('');
    expect(strings(store, 'en-US')['tab.media']).toBe('Media');
    // Now the key exists everywhere: the remaining (empty) lint warning has no fix.
    expect(
      createMissingTranslationKeyFix(store, problem(store, 'lint.missingTranslation')),
    ).toBeNull();
  });

  it('07.9 does not apply to other problems', () => {
    const store = golden();
    store.apply(setProps('scr_home', [{ nodeId: 'n_gear', prop: 'fill', value: 1 }]));
    for (const p of store.validate()) expect(createMissingTranslationKeyFix(store, p)).toBeNull();
  });
});

describe('07.9 quick fix: Remove dangling override', () => {
  it('07.9 removes a state override whose target node is gone', () => {
    const store = golden();
    // Deleting a node removes its overrides (03.4); a hand-edited file can still leave one behind.
    store.apply(setDocField('scr_home', '/stateGroups/0/states/1/overrides/0/target', 'n_gone'));
    const problems = store.validate(['scr_home']);
    const override = problems.find((p) => p.path.startsWith('/stateGroups/'));
    expect(override?.code).toBe('ref.unknownNode');
    const fix = removeDanglingOverrideFix(store, override as Problem);
    expect(fix?.label).toBe('Remove dangling override');
    applyWithUndoCheck(store, fix as NonNullable<typeof fix>);
    expect(store.validate(['scr_home'])).toEqual([]);
  });

  it('07.9 does not apply to an animation track (that is *Remove track*)', () => {
    const store = golden();
    store.apply(setDocField('scr_home', '/animations/0/tracks/0/target', 'n_gone'));
    const p = problem(store, 'anim.unknownTarget');
    expect(removeDanglingOverrideFix(store, p)).toBeNull();
    expect(quickFixes(store, p).map((f) => f.title)).toEqual(['Remove track']);
  });

  it('07.9 removes an override of an unknown param', () => {
    const store = golden();
    store.apply(
      setDocField('scr_home', '/stateGroups/0/states/0/overrides/-', {
        target: 'n_themeBtn',
        param: 'nope',
        value: 1,
      }),
    );
    const fix = removeDanglingOverrideFix(store, problem(store, 'ref.unknownParam'));
    applyWithUndoCheck(store, fix as NonNullable<typeof fix>);
    expect(store.validate()).toEqual([]);
  });

  it('07.9 removes a material override whose glTF material is gone (02.14.2)', () => {
    const store = golden();
    store.apply(
      setProps('s3d_car', [{ nodeId: 'n_car', prop: 'material.Chrome.metallic', value: 1 }]),
    );
    const p = problem(store, 'ref.unknownMaterial');
    expect(quickFixes(store, p).map((f) => f.title)).toEqual(['Remove dangling override']);
    const fix = removeDanglingOverrideFix(store, p);
    applyWithUndoCheck(store, fix as NonNullable<typeof fix>);
    expect(store.validate()).toEqual([]);
  });

  it('07.9 fails cleanly when the override changed in between', () => {
    const store = golden();
    store.apply(setDocField('scr_home', '/stateGroups/0/states/1/overrides/0/target', 'n_gone'));
    const p = store.validate(['scr_home']).find((x) => x.path.startsWith('/stateGroups/'));
    const fix = removeDanglingOverrideFix(store, p as Problem);
    store.apply(setDocField('scr_home', '/stateGroups/0/states/1/overrides/0/value', '#000000FF'));
    expect(() => store.apply(fix as NonNullable<typeof fix>)).toThrow(/gone/);
  });
});

describe('07.9 quick fix: Re-link asset…', () => {
  it('07.9 re-links an unknown asset at the problem pointer only, to an asset of the prop kind', () => {
    const store = golden();
    store.apply(setProps('scr_home', [{ nodeId: 'n_logo', prop: 'source', value: 'ast_gone' }]));
    store.apply(
      setProps('s3d_car', [
        { nodeId: 'n_car', prop: 'material.Paint.baseColorMap', value: 'ast_gone' },
      ]),
    );
    const problems = store.validate().filter((p) => p.code === 'ref.unknownAsset');
    expect(summary(problems)).toEqual([
      'ref.unknownAsset s3d_car /root/children/0/props/material.Paint.baseColorMap',
      'ref.unknownAsset scr_home /root/children/4/props/source',
    ]);
    const [map, logo] = problems as [Problem, Problem];
    // The asset comes from the user: the menu entry has no command.
    expect(quickFixes(store, logo)).toEqual([{ title: 'Re-link asset…', needsInput: 'asset' }]);
    expect(relinkAssetFix(store, logo, 'ast_car')).toBeNull(); // a model, not an image
    expect(relinkAssetFix(store, logo, 'ast_nope')).toBeNull();
    expect(relinkAssetFix(store, logo, 'scr_home')).toBeNull(); // not an asset
    expect(relinkAssetFix(store, logo, 'ast_gone')).toBeNull(); // already there
    const fix = must(relinkAssetFix(store, logo, 'ast_logo'));
    expect(fix.label).toBe('Re-link asset to logo.png');
    applyWithUndoCheck(store, fix);
    expect(at(store, 'scr_home', ['root', 'children', 4, 'props', 'source'])).toBe('ast_logo');
    // Only that pointer changed.
    expect(summary(store.validate())).toEqual([
      'ref.unknownAsset s3d_car /root/children/0/props/material.Paint.baseColorMap',
    ]);
    // Material maps need an image too.
    expect(relinkAssetFix(store, map, 'ast_studio')).toBeNull();
    applyWithUndoCheck(store, must(relinkAssetFix(store, map, 'ast_logo')));
    expect(store.validate()).toEqual([]);
  });

  it('07.9 re-links a wrong-kind asset, an assetRef token value and a data sequence source', () => {
    const store = golden();
    store.apply(setProps('scr_home', [{ nodeId: 'n_logo', prop: 'source', value: 'ast_car' }]));
    const mismatch = problem(store, 'ref.assetKindMismatch');
    expect(quickFixes(store, mismatch).map((f) => f.title)).toEqual(['Re-link asset…']);
    applyWithUndoCheck(store, must(relinkAssetFix(store, mismatch, 'ast_logo')));
    expect(store.validate()).toEqual([]);

    // A token value accepts any asset kind.
    store.apply(
      setToken('asset.wallpaper', {
        type: 'assetRef',
        values: { day: 'ast_logo', night: 'ast_gone' },
      }),
    );
    const token = problem(store, 'ref.unknownAsset');
    expect(token.path).toBe('/tokens/asset.wallpaper/values/night');
    applyWithUndoCheck(store, must(relinkAssetFix(store, token, 'ast_studio')));
    expect(at(store, 'tokens', ['tokens', 'asset.wallpaper', 'values'])).toEqual({
      day: 'ast_logo',
      night: 'ast_studio',
    });

    // A sequence's source needs a data asset.
    store.apply(
      createDocument({
        kind: 'asset',
        path: 'assets/data/trip.csv.meta.json',
        data: {
          format: 'hmicraft.asset',
          formatVersion: 1,
          id: 'ast_trip',
          kind: 'data',
          columns: ['t', 'speed'],
        },
      }),
    );
    store.apply(
      setDocField('ds_vehicle01', '/fields/trip', {
        kind: 'sequence',
        source: 'ast_gone',
        column: 'speed',
      }),
    );
    const source = problem(store, 'ref.unknownAsset');
    expect(source.path).toBe('/fields/trip/source');
    expect(relinkAssetFix(store, source, 'ast_logo')).toBeNull();
    const fix = must(relinkAssetFix(store, source, 'ast_trip'));
    expect(fix.label).toBe('Re-link asset to trip.csv');
    applyWithUndoCheck(store, fix);
    expect(store.validate().filter((p) => p.severity !== 'info')).toEqual([]);
  });

  it('07.9 Re-link asset does not apply to other problems, and fails cleanly when the reference changed', () => {
    const store = golden();
    store.apply(
      setProps('scr_home', [{ nodeId: 'n_gear', prop: 'color', value: { $token: 'x' } }]),
    );
    store.apply(setDocField('scr_home', '/root/children/3/name', 'gear'));
    store.apply(setProps('scr_home', [{ nodeId: 'n_logo', prop: 'opacity', value: 'ast_gone' }]));
    const problems = store.validate();
    expect(problems.length).toBeGreaterThan(2);
    for (const p of problems) {
      expect(relinkAssetFix(store, p, 'ast_logo')).toBeNull();
      expect(quickFixes(store, p).some((f) => f.needsInput === 'asset')).toBe(false);
    }

    const fresh = golden();
    fresh.apply(setProps('scr_home', [{ nodeId: 'n_logo', prop: 'source', value: 'ast_gone' }]));
    const fix = must(relinkAssetFix(fresh, problem(fresh, 'ref.unknownAsset'), 'ast_logo'));
    fresh.apply(setProps('scr_home', [{ nodeId: 'n_logo', prop: 'source', value: 'ast_other' }]));
    expect(() => fresh.apply(fix)).toThrow(/changed/);
  });
});

describe('07.9 quick fix: Rename duplicate', () => {
  it('07.9 renames a duplicate node name to a free suffixed name through renameNode', () => {
    const store = golden();
    store.apply(setDocField('scr_home', '/root/children/2/name', 'clock'));
    const p = problem(store, 'semantic.duplicateNodeName');
    expect(p.path).toBe('/root/children/2/name');
    const fixes = quickFixes(store, p);
    expect(fixes.map((f) => [f.title, f.needsInput, f.command?.label])).toEqual([
      ['Rename duplicate', 'name', 'Rename node to clock_2'],
    ]);
    applyWithUndoCheck(store, must(fixes[0]?.command));
    expect(at(store, 'scr_home', ['root', 'children', 2, 'name'])).toBe('clock_2');
    expect(at(store, 'scr_home', ['root', 'children', 1, 'name'])).toBe('clock');
    expect(store.validate()).toEqual([]);
  });

  it('07.9 renames a duplicate node to the name the user gives; taken names get a suffix', () => {
    const store = golden();
    store.apply(setDocField('scr_home', '/root/children/2/name', 'clock'));
    const p = problem(store, 'semantic.duplicateNodeName');
    expect(renameDuplicateFix(store, p, 'range')?.label).toBe('Rename node to range_2');
    expect(renameDuplicateFix(store, p, 'clock')?.label).toBe('Rename node to clock_2');
    expect(renameDuplicateFix(store, p, '2fast')).toBeNull();
    expect(renameDuplicateFix(store, p, '')).toBeNull();
    applyWithUndoCheck(store, must(renameDuplicateFix(store, p, 'gear')));
    expect(at(store, 'scr_home', ['root', 'children', 2, 'name'])).toBe('gear');
    expect(store.validate()).toEqual([]);
    // The duplicate is gone: the old problem has no fix any more.
    expect(renameDuplicateFix(store, p)).toBeNull();
  });

  it('07.9 renames duplicate state groups, states, animations and events', () => {
    const store = golden();
    store.apply(
      setDocField('scr_home', '/stateGroups/-', {
        id: 'sg_other',
        name: 'speedMode',
        initial: 'a',
        states: [{ name: 'a' }, { name: 'a' }],
      }),
    );
    store.apply(
      setDocField('scr_home', '/animations/-', { name: 'intro', durationMs: 100, tracks: [] }),
    );
    store.apply(setDocField('cmp_button', '/events/-', { name: 'activated' }));
    const dups = store
      .validate()
      .filter((p) => p.code === 'semantic.duplicateName' || p.code === 'anim.duplicateName');
    expect(summary(dups)).toEqual([
      'semantic.duplicateName cmp_button /events/1/name',
      'anim.duplicateName scr_home /animations/1/name',
      'semantic.duplicateName scr_home /stateGroups/1/name',
      'semantic.duplicateName scr_home /stateGroups/1/states/1/name',
    ]);
    expect(dups.map((p) => quickFixes(store, p).map((f) => f.command?.label))).toEqual([
      ['Rename event to activated_2'],
      ['Rename animation to intro_2'],
      ['Rename state group to speedMode_2'],
      ['Rename state to a_2'],
    ]);
    // Event and state group names are identifiers; state and animation names any non-empty text.
    const [event, animation, group, state] = dups as [Problem, Problem, Problem, Problem];
    expect(renameDuplicateFix(store, event, 'on click')).toBeNull();
    expect(renameDuplicateFix(store, group, 'speed-mode')).toBeNull();
    expect(renameDuplicateFix(store, animation, 'Intro (slow)')?.label).toBe(
      'Rename animation to Intro (slow)',
    );
    expect(renameDuplicateFix(store, state, '')).toBeNull();
    for (const p of dups) applyWithUndoCheck(store, must(renameDuplicateFix(store, p)));
    expect(at(store, 'cmp_button', ['events', 1, 'name'])).toBe('activated_2');
    expect(at(store, 'scr_home', ['animations', 1, 'name'])).toBe('intro_2');
    expect(at(store, 'scr_home', ['stateGroups', 1, 'name'])).toBe('speedMode_2');
    expect(at(store, 'scr_home', ['stateGroups', 1, 'states', 1, 'name'])).toBe('a_2');
    // References by name keep resolving to the items that kept the name.
    expect(at(store, 'scr_home', ['triggers', 0, 'group'])).toBe('speedMode');
    expect(store.validate()).toEqual([]);
  });

  it('07.9 renames a duplicate data source name (02.13)', () => {
    const store = golden();
    store.apply(
      createDocument({
        kind: 'data',
        path: 'data/vehicle2.data.json',
        data: {
          format: 'hmicraft.data',
          formatVersion: 1,
          id: 'ds_vehicle02',
          name: 'vehicle',
          fields: {},
        },
      }),
    );
    const p = problem(store, 'semantic.duplicateDataSourceName');
    expect([p.docId, p.path]).toEqual(['ds_vehicle02', '/name']);
    expect(renameDuplicateFix(store, p, 'bad name')).toBeNull();
    expect(renameDuplicateFix(store, p, 'media')?.label).toBe('Rename data source to media_2');
    const fix = must(renameDuplicateFix(store, p));
    expect(fix.label).toBe('Rename data source to vehicle_2');
    applyWithUndoCheck(store, fix);
    expect(store.getDoc('ds_vehicle02')?.data['name']).toBe('vehicle_2');
    expect(store.getDoc('ds_vehicle01')?.data['name']).toBe('vehicle');
    expect(store.validate().filter((x) => x.severity !== 'info')).toEqual([]);
  });

  it('07.9 Rename duplicate does not apply to other problems, and fails cleanly when the item was renamed', () => {
    const store = golden();
    store.apply(
      setProps('scr_home', [{ nodeId: 'n_gear', prop: 'color', value: { $token: 'x' } }]),
    );
    store.apply(setProps('scr_home', [{ nodeId: 'n_logo', prop: 'source', value: 'ast_gone' }]));
    // A node that repeats another's id and name: renameNode could not address it.
    const clock = at(store, 'scr_home', ['root', 'children', 1]) as JsonObject;
    store.apply(setDocField('scr_home', '/root/children/2', clock));
    const problems = store.validate();
    expect(problems.map((p) => p.code)).toContain('semantic.duplicateNodeName');
    for (const p of problems) {
      expect(renameDuplicateFix(store, p)).toBeNull();
      expect(quickFixes(store, p).some((f) => f.needsInput === 'name')).toBe(false);
    }

    const fresh = golden();
    fresh.apply(
      setDocField('scr_home', '/animations/-', { name: 'intro', durationMs: 100, tracks: [] }),
    );
    const fix = must(renameDuplicateFix(fresh, problem(fresh, 'anim.duplicateName')));
    fresh.apply(setDocField('scr_home', '/animations/1/name', 'outro'));
    expect(() => fresh.apply(fix)).toThrow(/renamed/);
  });
});
