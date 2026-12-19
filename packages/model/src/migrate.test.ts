/**
 * The format-version migration framework (04 § 4.5, 10 § 10.3 "Every migration test passes"):
 * scenes are at version 2 (lamps), every other kind at 1; a newer version is reported, and the
 * chain runner is exercised with a fake v0 → v1 step.
 */
import { FORMAT_VERSIONS, SUPPORTED_FORMAT_VERSION } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import { setProps } from './commands';
import { createMigrationRegistry, defaultMigrations, migrateDocument } from './migrate';
import { loadProject } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { DocKind, JsonObject } from './types';

const KINDS: DocKind[] = [
  'project',
  'screen',
  'component',
  'scene3d',
  'tokens',
  'strings',
  'data',
  'asset',
];

function screen(formatVersion: number, extra: JsonObject = {}): JsonObject {
  return {
    format: 'hmicraft.screen',
    formatVersion,
    id: 'scr_home',
    name: 'Home',
    root: { id: 'n_root', type: 'group', name: 'root' },
    ...extra,
  };
}

/** A registry at version 1 with a fake v0 → v1 screen step: `title` was renamed to `name`. */
function v0Registry() {
  const registry = createMigrationRegistry(1);
  registry.register('screen', 0, (d) => {
    const { title, ...rest } = d;
    return { ...rest, name: typeof title === 'string' ? title : 'Untitled' };
  });
  return registry;
}

describe('04.5 migration framework', () => {
  it('04.5 scenes are at version 2 with one step; the other kinds are at 1 and have none', () => {
    expect(SUPPORTED_FORMAT_VERSION).toBe(2);
    for (const kind of KINDS) {
      expect(defaultMigrations.versionOf(kind)).toBe(FORMAT_VERSIONS[kind]);
      expect(FORMAT_VERSIONS[kind]).toBe(kind === 'scene3d' ? 2 : 1);
      for (let v = 0; v < 5; v++) {
        const step = defaultMigrations.get(kind, v);
        if (kind === 'scene3d' && v === 1) expect(step).toBeTypeOf('function');
        else expect(step).toBeUndefined();
      }
    }
  });

  it.each(KINDS)('04.5 a current %s document is returned untouched', (kind) => {
    const data: JsonObject = {
      format: `hmicraft.${kind}`,
      formatVersion: FORMAT_VERSIONS[kind],
      id: 'x',
    };
    const r = migrateDocument(kind, data, defaultMigrations);
    expect(r.status).toBe('current');
    expect(r.data).toBe(data);
  });

  it('04.5 a newer formatVersion is reported, not migrated', () => {
    const data = screen(2);
    expect(migrateDocument('screen', data, defaultMigrations)).toEqual({
      status: 'newer',
      data,
      version: 2,
    });
    const scene: JsonObject = { format: 'hmicraft.scene3d', formatVersion: 3, id: 's3d_x' };
    expect(migrateDocument('scene3d', scene, defaultMigrations).status).toBe('newer');
  });

  it('04.5 a missing or non-integer formatVersion is left to schema validation', () => {
    for (const v of [undefined, '1', 1.5, null]) {
      const data: JsonObject = { format: 'hmicraft.screen', id: 'scr_x' };
      if (v !== undefined) data['formatVersion'] = v;
      expect(migrateDocument('screen', data, defaultMigrations).status).toBe('current');
    }
  });

  it('04.5 the chain runner applies a fake v0 → v1 step in memory, without mutating the input', () => {
    const input = screen(0, { title: 'Legacy' });
    delete input['name'];
    const frozen = JSON.stringify(input);
    const r = migrateDocument('screen', input, v0Registry());
    expect(r).toEqual({
      status: 'migrated',
      data: { ...screen(1), name: 'Legacy' },
      from: 0,
      to: 1,
    });
    expect(JSON.stringify(input)).toBe(frozen);
    // Steps are per kind: a v0 component has no step and is reported.
    expect(
      migrateDocument('component', { ...input, format: 'hmicraft.component' }, v0Registry()),
    ).toMatchObject({ status: 'noMigration', version: 0 });
  });

  it('04.5 several steps run in order, each result getting formatVersion n + 1', () => {
    const registry = createMigrationRegistry(3);
    const seen: number[] = [];
    for (const from of [0, 1, 2]) {
      registry.register('data', from, (d) => {
        seen.push(d['formatVersion'] as number);
        return { ...d, steps: [...((d['steps'] as number[] | undefined) ?? []), from] };
      });
    }
    const r = migrateDocument('data', { format: 'hmicraft.data', formatVersion: 0 }, registry);
    expect(seen).toEqual([0, 1, 2]);
    expect(r).toMatchObject({ status: 'migrated', from: 0, to: 3 });
    expect(r.data).toMatchObject({ formatVersion: 3, steps: [0, 1, 2] });
    // Starting part-way runs only the remaining steps.
    seen.length = 0;
    migrateDocument('data', { format: 'hmicraft.data', formatVersion: 2 }, registry);
    expect(seen).toEqual([2]);
  });

  it('04.5 a gap in the chain is reported and the document is loaded as it is', () => {
    const registry = createMigrationRegistry(2);
    registry.register('screen', 1, (d) => d);
    expect(migrateDocument('screen', screen(0), registry)).toMatchObject({
      status: 'noMigration',
      version: 0,
    });
  });

  it('04.5 a step that does not return an object fails loudly; steps register once', () => {
    const registry = createMigrationRegistry(1);
    registry.register('screen', 0, () => [] as unknown as JsonObject);
    expect(() => migrateDocument('screen', screen(0), registry)).toThrow(/did not return/);
    expect(() => registry.register('screen', 0, (d) => d)).toThrow(/already registered/);
  });

  it('04.5 loading a v0 project migrates it: dirty, editable, saved at version 1', () => {
    const files = baseProjectFiles([screenFile(screen(0, { title: 'Legacy' }))]);
    const { store, problems, migratedDocIds, newerVersionPaths } = loadProject(files, {
      migrations: v0Registry(),
    });
    expect(problems).toEqual([]);
    expect(newerVersionPaths).toEqual([]);
    expect(migratedDocIds).toEqual(['scr_home']);
    expect(store.readOnly).toBe(false);
    expect(store.dirtyDocs()).toEqual(['scr_home']);
    const plan = store.savePlan();
    expect(plan.writes.map((w) => w.path)).toEqual(['screens/home.screen.json']);
    const saved = JSON.parse(plan.writes[0]?.text ?? '{}') as JsonObject;
    expect(saved['formatVersion']).toBe(1);
    expect(saved['name']).toBe('Legacy');
    expect(saved).not.toHaveProperty('title');
    // The migrated document is an ordinary document from here on.
    store.markSaved(plan);
    expect(store.dirtyDocs()).toEqual([]);
    expect(store.apply(setProps('scr_home', [{ nodeId: 'n_root', prop: 'x', value: 5 }]))).not.toBe(
      null,
    );
  });

  it('04.5 a v0 project without a registered step loads and reports format.noMigration', () => {
    const files = baseProjectFiles([screenFile(screen(0))]);
    const { store, problems } = loadProject(files);
    expect(store.getDoc('scr_home')).toBeDefined();
    expect(problems.map((p) => [p.code, p.file])).toEqual([
      ['format.noMigration', 'screens/home.screen.json'],
    ]);
  });

  it('04.5 a newer document makes the whole project read-only and is named in a problem', () => {
    const files = baseProjectFiles([screenFile(screen(7))]);
    const { store, newerVersionPaths, problems } = loadProject(files);
    expect(problems).toEqual([]);
    expect(newerVersionPaths).toEqual(['screens/home.screen.json']);
    expect(store.readOnly).toBe(true);
    expect(store.savePlan().writes).toEqual([]);
    expect(store.validate(['scr_home']).map((p) => p.code)).toEqual(['format.unsupportedVersion']);
  });
});
