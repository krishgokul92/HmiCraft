import { describe, expect, it } from 'vitest';
import { createDocument, deleteDocument, renameDocument, setDocField, setProps } from './commands';
import { createMigrationRegistry } from './migrate';
import { assetFilePath, classifyDocument, docIdOf, isIgnoredPath } from './paths';
import { UNDO_LIMITS, loadProject } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { JsonObject, StoreChange } from './types';

function homeScreen(extra: JsonObject = {}): JsonObject {
  return {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_home',
    name: 'Home',
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      children: [
        { id: 'n_a', type: 'rect', name: 'a', props: { x: 10 } },
        { id: 'n_b', type: 'rect', name: 'b' },
      ],
    },
    ...extra,
  };
}

function load(extra: JsonObject = {}) {
  return loadProject(baseProjectFiles([screenFile(homeScreen(extra))]));
}

const x = (store: ReturnType<typeof load>['store'], id = 'n_a'): unknown => {
  const root = store.getDoc('scr_home')?.data['root'] as JsonObject;
  const node = (root['children'] as JsonObject[]).find((n) => n['id'] === id);
  return (node?.['props'] as JsonObject | undefined)?.['x'];
};

describe('02.1 document kinds and 04.1 folder layout', () => {
  it('02.1 classifies documents by their path pattern', () => {
    expect(classifyDocument('project.hmc.json')).toBe('project');
    expect(classifyDocument('screens/home.screen.json')).toBe('screen');
    expect(classifyDocument('screens/media/now-playing.screen.json')).toBe('screen');
    expect(classifyDocument('components/button.component.json')).toBe('component');
    expect(classifyDocument('scenes/car.scene3d.json')).toBe('scene3d');
    expect(classifyDocument('themes/tokens.json')).toBe('tokens');
    expect(classifyDocument('locales/de-DE.strings.json')).toBe('strings');
    expect(classifyDocument('data/vehicle.data.json')).toBe('data');
    expect(classifyDocument('assets/fonts/Inter.ttf.meta.json')).toBe('asset');
    expect(classifyDocument('screens\\win.screen.json')).toBe('screen');
  });

  it('04.1 ignores other files and the .hmicraft, .git and node_modules folders', () => {
    for (const p of [
      'assets/fonts/Inter.ttf',
      'README.md',
      'home.screen.json',
      'components/home.screen.json',
      'locales/sub/de.strings.json',
      'screens/.screen.json',
      'themes/other.json',
      '.hmicraft/autosave/screens/home.screen.json',
      'screens/.git/x.screen.json',
      'node_modules/pkg/project.hmc.json',
    ]) {
      expect(classifyDocument(p), p).toBeNull();
    }
    expect(isIgnoredPath('.hmicraft/workspace.json')).toBe(true);
    expect(isIgnoredPath('a/node_modules/b')).toBe(true);
    expect(isIgnoredPath('screens/home.screen.json')).toBe(false);
    expect(assetFilePath('assets/img/logo.png.meta.json')).toBe('assets/img/logo.png');
  });

  it('DocId: the id field, "tokens" and "strings:<locale>"', () => {
    expect(docIdOf('screen', { id: 'scr_a' })).toBe('scr_a');
    expect(docIdOf('tokens', {})).toBe('tokens');
    expect(docIdOf('strings', { locale: 'de-DE' }, 'locales/de-DE.strings.json')).toBe(
      'strings:de-DE',
    );
    expect(docIdOf('strings', {}, 'locales/fr-FR.strings.json')).toBe('strings:fr-FR');
    const { store } = loadProject(baseProjectFiles([{ path: 'README.md', text: 'not json' }]));
    expect(store.listDocs().map((d) => d.id)).toEqual([
      'strings:de-DE',
      'strings:en-US',
      'prj_test',
      'tokens',
    ]);
    expect(store.projectId).toBe('prj_test');
  });

  it('04.6 layer 1: invalid JSON is reported with line and column and not loaded', () => {
    const text = '{\n  "format": "hmicraft.screen",\n  "id": "scr_bad"\n  "name": "x"\n}';
    const { store, problems } = loadProject([{ path: 'screens/bad.screen.json', text }]);
    expect(store.getDoc('scr_bad')).toBeUndefined();
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      code: 'parse.invalidJson',
      severity: 'error',
      file: 'screens/bad.screen.json',
      line: 4,
      column: 3,
      path: '',
    });
    const trailing = loadProject([{ path: 'screens/t.screen.json', text: '{ "a": [1, 2,] }' }]);
    expect(trailing.problems[0]).toMatchObject({ line: 1, column: 14 });
    const notObject = loadProject([{ path: 'screens/n.screen.json', text: '[1]' }]);
    expect(notObject.problems[0]?.code).toBe('format.missing');
  });

  it('04.1 two documents with the same id: the second one loaded is ignored, with an error', () => {
    const files = [
      screenFile({ ...homeScreen(), name: 'First' }, 'a'),
      screenFile({ ...homeScreen(), name: 'Second' }, 'b'),
    ];
    const { store, problems } = loadProject(files);
    expect(store.getDoc('scr_home')?.data['name']).toBe('First');
    expect(problems).toEqual([
      expect.objectContaining({
        code: 'semantic.duplicateDocId',
        docId: 'scr_home',
        file: 'screens/b.screen.json',
      }),
    ]);
  });

  it('04.6 validation never blocks loading: a document without an id is reported', () => {
    const { problems } = loadProject([
      { path: 'screens/x.screen.json', text: '{"format": "hmicraft.screen"}' },
    ]);
    expect(problems[0]?.code).toBe('load.missingId');
  });
});

describe('04.5 versioning and migration', () => {
  it('04.5 migrations run in memory, step by step; migrated documents are dirty', () => {
    const registry = createMigrationRegistry(3);
    registry.register('screen', 1, (d) => ({ ...d, title: d['name'] ?? null }));
    registry.register('screen', 2, (d) => {
      const { title, ...rest } = d;
      return { ...rest, name: `${String(title)} (v3)` };
    });
    const { store, migratedDocIds, problems } = loadProject([screenFile(homeScreen())], {
      migrations: registry,
    });
    expect(problems).toEqual([]);
    expect(migratedDocIds).toEqual(['scr_home']);
    expect(store.getDoc('scr_home')?.data['formatVersion']).toBe(3);
    expect(store.getDoc('scr_home')?.data['name']).toBe('Home (v3)');
    expect(store.dirtyDocs()).toEqual(['scr_home']);
    expect(() => registry.register('screen', 1, (d) => d)).toThrow(/already registered/);
  });

  it('04.5 a missing migration step is reported and the document loads as it is', () => {
    const registry = createMigrationRegistry(2);
    const { store, problems, migratedDocIds } = loadProject([screenFile(homeScreen())], {
      migrations: registry,
    });
    expect(migratedDocIds).toEqual([]);
    expect(store.getDoc('scr_home')).toBeDefined();
    expect(problems.map((p) => p.code)).toEqual(['format.noMigration']);
  });

  it('04.5 v1 has no migrations: current documents are untouched', () => {
    const { migratedDocIds, store } = load();
    expect(migratedDocIds).toEqual([]);
    expect(store.dirtyDocs()).toEqual([]);
  });

  it('04.5 a newer formatVersion makes the project read-only', () => {
    const files = baseProjectFiles([screenFile({ ...homeScreen(), formatVersion: 2 })]);
    const { store, newerVersionPaths } = loadProject(files);
    expect(newerVersionPaths).toEqual(['screens/home.screen.json']);
    expect(store.readOnly).toBe(true);
    expect(store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 1 }]))).toBeNull();
    expect(store.canUndo()).toBe(false);
    expect(store.validate(['scr_home']).map((p) => p.code)).toEqual(['format.unsupportedVersion']);
  });
});

describe('07.17 undo and redo', () => {
  it('07.17 one stack for the project: labels, touched documents, exact restore', () => {
    const { store } = load();
    expect(store.canUndo()).toBe(false);
    expect(
      store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 50 }])),
    ).toMatchObject({
      label: 'Change x',
      docIds: ['scr_home'],
      origin: 'command',
      patches: [{ docId: 'scr_home', op: 'replace', path: '/root/children/0/props/x', value: 50 }],
      inverse: [{ docId: 'scr_home', op: 'replace', path: '/root/children/0/props/x', value: 10 }],
    });
    store.apply(setDocField('strings:en-US', '/strings/home.subtitle', 'Sub'));
    expect(store.undoLabel()).toBe('Change home.subtitle');
    const u1 = store.undo();
    expect(u1?.origin).toBe('undo');
    expect(u1?.docIds).toEqual(['strings:en-US']);
    expect(store.getDoc('strings:en-US')?.data['strings']).toEqual({ 'home.title': 'Home' });
    store.undo();
    expect(x(store)).toBe(10);
    expect(store.undo()).toBeNull();
    expect(store.redoLabel()).toBe('Change x');
    expect(store.redo()?.origin).toBe('redo');
    expect(x(store)).toBe(50);
    // A new command clears the redo stack.
    store.apply(setProps('scr_home', [{ nodeId: 'n_b', prop: 'x', value: 1 }]));
    expect(store.canRedo()).toBe(false);
  });

  it('07.17 a command that changes nothing creates no entry', () => {
    const { store } = load();
    expect(store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 10 }]))).toBeNull();
    expect(store.canUndo()).toBe(false);
  });

  it('07.17 continuous gestures coalesce into one entry until breakCoalescing()', () => {
    const { store } = load();
    for (let i = 1; i <= 20; i++) {
      store.apply(
        setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 10 + i }], {
          coalesceKey: 'drag',
        }),
      );
    }
    expect(store.historyStats().undo).toBe(1);
    store.breakCoalescing();
    store.apply(
      setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 100 }], { coalesceKey: 'drag' }),
    );
    store.apply(
      setProps('scr_home', [{ nodeId: 'n_a', prop: 'y', value: 5 }], { coalesceKey: 'other' }),
    );
    expect(store.historyStats().undo).toBe(3);
    store.undo();
    store.undo();
    expect(x(store)).toBe(30);
    const change = store.undo();
    expect(x(store)).toBe(10);
    // The merged entry holds one replace, not twenty.
    expect(change?.patches).toEqual([
      { docId: 'scr_home', op: 'replace', path: '/root/children/0/props/x', value: 10 },
    ]);
  });

  it('07.17 a gesture that returns to its start leaves no entry', () => {
    const { store } = load();
    store.apply(
      setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 11 }], { coalesceKey: 'drag' }),
    );
    store.apply(
      setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 10 }], { coalesceKey: 'drag' }),
    );
    expect(store.canUndo()).toBe(false);
    expect(store.dirtyDocs()).toEqual([]);
  });

  it('07.17 undo and redo break coalescing', () => {
    const { store } = load();
    store.apply(
      setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 11 }], { coalesceKey: 'k' }),
    );
    store.apply(setProps('scr_home', [{ nodeId: 'n_b', prop: 'x', value: 1 }]));
    store.undo();
    store.apply(
      setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 12 }], { coalesceKey: 'k' }),
    );
    expect(store.historyStats().undo).toBe(2);
  });

  it('07.17 keeps at most 1,000 entries', () => {
    expect(UNDO_LIMITS).toEqual({ maxEntries: 1000, maxBytes: 200 * 1024 * 1024 });
    const { store } = load();
    for (let i = 0; i < 1005; i++)
      store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: i + 100 }]));
    expect(store.historyStats().undo).toBe(1000);
    for (let i = 0; i < 1000; i++) store.undo();
    expect(x(store)).toBe(104);
    expect(store.canUndo()).toBe(false);
  });

  it('07.17 drops the oldest entries beyond the size limit', () => {
    const { store } = loadProject(baseProjectFiles([screenFile(homeScreen())]), {
      maxUndoBytes: 20_000,
    });
    for (let i = 0; i < 10; i++) {
      store.apply(
        setProps('scr_home', [{ nodeId: 'n_a', prop: 'text', value: `${i}`.repeat(1000) }]),
      );
    }
    const stats = store.historyStats();
    expect(stats.bytes).toBeLessThanOrEqual(20_000);
    expect(stats.undo).toBeGreaterThan(0);
    expect(stats.undo).toBeLessThan(10);
  });
});

describe('07.2 dirty tracking and saving', () => {
  it('07.2 undoing back to the saved state makes a document clean again', () => {
    const { store } = load();
    expect(store.dirtyDocs()).toEqual([]);
    store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 1 }]));
    expect(store.dirtyDocs()).toEqual(['scr_home']);
    store.undo();
    expect(store.dirtyDocs()).toEqual([]);
    store.redo();
    store.markSaved(store.savePlan());
    expect(store.dirtyDocs()).toEqual([]);
    store.undo();
    expect(store.dirtyDocs()).toEqual(['scr_home']);
    store.redo();
    expect(store.dirtyDocs()).toEqual([]);
  });

  it('07.2 the save plan writes dirty and added documents with deterministic text', () => {
    const { store } = load();
    store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 1.23456 }]));
    const data = { format: 'hmicraft.data', formatVersion: 1, id: 'ds_new', name: 'n', fields: {} };
    store.apply(createDocument({ kind: 'data', path: 'data/n.data.json', data }));
    expect(store.dirtyDocs()).toEqual(['ds_new', 'scr_home']);
    const plan = store.savePlan();
    expect(plan.renames).toEqual([]);
    expect(plan.deletes).toEqual([]);
    expect(plan.writes.map((w) => w.path)).toEqual([
      'data/n.data.json',
      'screens/home.screen.json',
    ]);
    expect(plan.writes[1]?.text).toBe(store.serialize('scr_home'));
    expect(plan.writes[1]?.text).toContain('"x": 1.23');
    store.markSaved(plan);
    expect(store.dirtyDocs()).toEqual([]);
    expect(store.savePlan()).toEqual({ writes: [], renames: [], deletes: [] });
  });

  it('07.2 the save plan renames and deletes files', () => {
    const { store } = load();
    store.apply(renameDocument('scr_home', 'screens/start/main.screen.json', { name: 'Main' }));
    store.apply(deleteDocument('strings:de-DE'));
    expect(store.dirtyDocs()).toEqual(['scr_home']);
    const plan = store.savePlan();
    expect(plan.renames).toEqual([
      { from: 'screens/home.screen.json', to: 'screens/start/main.screen.json' },
    ]);
    expect(plan.writes.map((w) => w.path)).toEqual(['screens/start/main.screen.json']);
    expect(plan.deletes).toEqual(['locales/de-DE.strings.json']);
    store.markSaved(plan);
    expect(store.dirtyDocs()).toEqual([]);
    expect(store.savePlan()).toEqual({ writes: [], renames: [], deletes: [] });
    // Undoing the delete brings the document back as new: written again.
    store.undo();
    expect(store.savePlan().writes.map((w) => w.path)).toEqual(['locales/de-DE.strings.json']);
  });

  it('07.2 a rename alone moves the file without rewriting it', () => {
    const { store } = load();
    store.apply(renameDocument('scr_home', 'screens/other.screen.json'));
    expect(store.dirtyDocs()).toEqual(['scr_home']);
    const plan = store.savePlan();
    expect(plan).toEqual({
      writes: [],
      renames: [{ from: 'screens/home.screen.json', to: 'screens/other.screen.json' }],
      deletes: [],
    });
    store.markSaved(plan);
    expect(store.dirtyDocs()).toEqual([]);
  });

  it('07.2 swapped file names are renamed through a temporary name', () => {
    const files = baseProjectFiles([
      screenFile(homeScreen(), 'a'),
      screenFile({ ...homeScreen(), id: 'scr_two' }, 'b'),
    ]);
    const { store } = loadProject(files);
    store.apply(renameDocument('scr_home', 'screens/c.screen.json'));
    store.apply(renameDocument('scr_two', 'screens/a.screen.json'));
    store.apply(renameDocument('scr_home', 'screens/b.screen.json'));
    const plan = store.savePlan();
    expect(plan.writes).toEqual([]);
    const disk = new Map([
      ['screens/a.screen.json', 'A'],
      ['screens/b.screen.json', 'B'],
    ]);
    for (const r of plan.renames) {
      expect(disk.has(r.to)).toBe(false);
      disk.set(r.to, disk.get(r.from) ?? '');
      disk.delete(r.from);
    }
    expect(disk).toEqual(
      new Map([
        ['screens/b.screen.json', 'A'],
        ['screens/a.screen.json', 'B'],
      ]),
    );
    store.markSaved(plan);
    expect(store.dirtyDocs()).toEqual([]);
  });

  it('07.2 a deleted file replaced by a new document at the same path is overwritten, not trashed', () => {
    const { store } = load();
    store.apply(deleteDocument('scr_home'));
    store.apply(
      createDocument({
        kind: 'screen',
        path: 'screens/home.screen.json',
        data: { ...homeScreen(), id: 'scr_new' },
      }),
    );
    const plan = store.savePlan();
    expect(plan.deletes).toEqual([]);
    expect(plan.writes.map((w) => w.docId)).toEqual(['scr_new']);
    store.markSaved(plan);
    expect(store.savePlan()).toEqual({ writes: [], renames: [], deletes: [] });
  });

  it('07.2 markSaved records the state the plan was made from', () => {
    const { store } = load();
    store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 1 }]));
    const plan = store.savePlan();
    store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 2 }]));
    store.markSaved(plan);
    expect(store.dirtyDocs()).toEqual(['scr_home']);
    store.undo();
    expect(store.dirtyDocs()).toEqual([]);
  });
});

describe('07.2 external changes', () => {
  it('07.2 reloads a changed file: not undoable, clean, with fine-grained patches', () => {
    const { store } = load();
    store.apply(setDocField('strings:en-US', '/strings/a', 'A'));
    store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 1 }]));
    store.apply(setDocField('strings:en-US', '/strings/b', 'B'));
    store.undo();
    store.markSaved(store.savePlan());
    const changes: StoreChange[] = [];
    store.subscribe((c) => changes.push(c));
    const disk = homeScreen();
    ((disk['root'] as JsonObject)['children'] as JsonObject[])[1] = {
      id: 'n_b',
      type: 'rect',
      name: 'b',
      props: { y: 7 },
    };
    const change = store.reloadFromDisk('screens/home.screen.json', JSON.stringify(disk));
    expect(change).toMatchObject({ origin: 'external', docIds: ['scr_home'] });
    expect(change?.patches).toEqual([
      { docId: 'scr_home', op: 'replace', path: '/root/children/0/props/x', value: 10 },
      { docId: 'scr_home', op: 'add', path: '/root/children/1/props', value: { y: 7 } },
    ]);
    expect(changes).toHaveLength(1);
    expect(store.dirtyDocs()).toEqual([]);
    // Entries touching the document are gone; the strings entries (undo and redo) stay.
    expect(store.historyStats()).toMatchObject({ undo: 1, redo: 1 });
    expect(store.redoLabel()).toBe('Change b');
    expect(store.undoLabel()).toBe('Change a');
    store.undo();
    expect(store.getDoc('strings:en-US')?.data['strings']).toEqual({ 'home.title': 'Home' });
    // Same text again: nothing changes.
    expect(store.reloadFromDisk('screens/home.screen.json', JSON.stringify(disk))).toBeNull();
  });

  it('07.2 dropping an entry also drops older entries of the documents it touched', () => {
    const { store } = load();
    store.apply(setDocField('strings:en-US', '/strings/a', 'A'));
    store.apply(setDocField('strings:de-DE', '/strings/a', 'A'));
    store.apply({
      label: 'Both',
      run(d) {
        const en = d.doc('strings:en-US')?.['strings'] as JsonObject;
        en['b'] = 'B';
        (d.doc('tokens')?.['tokens'] as JsonObject)['x'] = { type: 'number', value: 1 };
      },
    });
    store.reloadFromDisk(
      'themes/tokens.json',
      JSON.stringify({ format: 'hmicraft.tokens', formatVersion: 1, tokens: {} }),
    );
    expect(store.historyStats().undo).toBe(1);
    expect(store.undoLabel()).toBe('Change a');
    store.undo();
    expect(store.getDoc('strings:de-DE')?.data['strings']).toEqual({ 'home.title': 'Start' });
  });

  it('07.2 a gesture that goes on after an outside change does not take it in', () => {
    const { store } = load();
    const drag = (value: number) =>
      store.apply({
        ...setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value }]),
        coalesceKey: 'drag',
      });
    drag(20);
    const other = JSON.stringify({ ...homeScreen(), id: 'scr_other', name: 'Other' });
    store.reloadFromDisk('screens/other.screen.json', other);
    const tokens = { format: 'hmicraft.tokens', formatVersion: 1, tokens: {} };
    store.reloadFromDisk('themes/tokens.json', JSON.stringify(tokens));
    drag(30);
    drag(40);
    expect(store.historyStats().undo).toBe(2);
    store.undo();
    expect(x(store)).toBe(20);
    store.undo();
    expect(x(store)).toBe(10);
    // Undo took back what was done here, and nothing else.
    expect(store.getDoc('scr_other')?.data['name']).toBe('Other');
    expect(store.getDoc('tokens')?.data).toEqual(tokens);
    expect(store.dirtyDocs()).toEqual([]);
    expect(store.removedDocs()).toEqual([]);
  });

  it('07.2 a deleted file removes its document; a new file adds one', () => {
    const { store } = load();
    const removed = store.reloadFromDisk('locales/de-DE.strings.json', null);
    expect(removed?.patches).toEqual([{ docId: 'strings:de-DE', op: 'remove', path: '' }]);
    expect(store.getDoc('strings:de-DE')).toBeUndefined();
    expect(store.savePlan().deletes).toEqual([]);
    const text = JSON.stringify({
      format: 'hmicraft.strings',
      formatVersion: 1,
      locale: 'fr-FR',
      strings: {},
    });
    const added = store.reloadFromDisk('locales/fr-FR.strings.json', text);
    expect(added?.patches[0]).toMatchObject({ docId: 'strings:fr-FR', op: 'add', path: '' });
    expect(store.dirtyDocs()).toEqual([]);
    expect(store.reloadFromDisk('README.md', 'x')).toBeNull();
  });

  it('07.2 an unparseable file keeps the document and reports the problem', () => {
    const { store } = load();
    expect(store.reloadFromDisk('screens/home.screen.json', '{ "id": ')).toBeNull();
    expect(store.getDoc('scr_home')).toBeDefined();
    const problems = store.validate(['scr_home']);
    expect(problems).toEqual([
      expect.objectContaining({
        code: 'parse.invalidJson',
        docId: 'scr_home',
        file: 'screens/home.screen.json',
        line: 1,
        column: 9,
      }),
    ]);
    store.reloadFromDisk('screens/home.screen.json', JSON.stringify(homeScreen()));
    expect(store.validate(['scr_home'])).toEqual([]);
  });

  it('04.5 a newer file arriving on disk makes the store read-only, and fixing it lifts that', () => {
    const { store } = load();
    store.reloadFromDisk(
      'screens/home.screen.json',
      JSON.stringify({ ...homeScreen(), formatVersion: 9 }),
    );
    expect(store.readOnly).toBe(true);
    store.reloadFromDisk('screens/home.screen.json', JSON.stringify(homeScreen()));
    expect(store.readOnly).toBe(false);
  });
});

describe('09.3 subscribe', () => {
  it('09.3 listeners get every change until they unsubscribe', () => {
    const { store } = load();
    const seen: string[] = [];
    const off = store.subscribe((c) => seen.push(`${c.origin}:${c.label}`));
    store.apply(setProps('scr_home', [{ nodeId: 'n_a', prop: 'x', value: 1 }]));
    store.undo();
    store.redo();
    off();
    store.undo();
    expect(seen).toEqual(['command:Change x', 'undo:Change x', 'redo:Change x']);
  });

  it('09.3 a rename is a whole-document replace with the new path, after the data patches', () => {
    const { store } = load();
    const change = store.apply({
      label: 'Rename and edit',
      run(d) {
        d.setPath('scr_home', 'screens/x.screen.json');
        (d.doc('scr_home') as JsonObject)['name'] = 'X';
      },
    });
    expect(change?.patches).toEqual([
      { docId: 'scr_home', op: 'replace', path: '/name', value: 'X' },
      {
        docId: 'scr_home',
        op: 'replace',
        path: '',
        value: {
          kind: 'screen',
          path: 'screens/x.screen.json',
          data: store.getDoc('scr_home')?.data,
        },
      },
    ]);
  });
});
