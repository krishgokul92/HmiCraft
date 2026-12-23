/**
 * The store and the files on disk (04 § 4.1, 07 § 7.2): paths that commands cannot use, saves that
 * were carried out only in part, and files that others moved, deleted or broke.
 */
import { describe, expect, it } from 'vitest';
import {
  createDocument,
  deleteDocument,
  duplicateDocument,
  renameDocument,
  setProps,
} from './commands';
import { addLocale } from './resource-commands';
import { pathTaken } from './snapshot';
import { loadProject } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { Command, JsonObject, ProjectFile } from './types';

const HOME = 'screens/home.screen.json';
const BROKEN = 'screens/broken.screen.json';
const NOTHING = { writes: [], renames: [], deletes: [] };

const screen = (id: string, name: string): JsonObject => ({
  format: 'hmicraft.screen',
  formatVersion: 1,
  id,
  name,
  root: { id: 'n_root', type: 'group', name: 'root' },
});

const load = (...files: ProjectFile[]) =>
  loadProject(baseProjectFiles([screenFile(screen('scr_home', 'Home')), ...files])).store;

const edit = (value: number, docId = 'scr_home') =>
  setProps(docId, [{ nodeId: 'n_root', prop: 'opacity', value }]);

const newScreen = (path: string, id = 'scr_new') =>
  createDocument({ kind: 'screen', path, data: screen(id, 'New') });

describe('04.1 paths that a document cannot have', () => {
  it('a file that could not be read keeps its place until it is repaired or gone', () => {
    const store = load({ path: BROKEN, text: '<<<<<<< HEAD\n{}\n' });
    expect(store.unreadable(BROKEN)).toMatch(/^Invalid JSON/);
    expect(store.unreadable('Screens/BROKEN.screen.json')).toMatch(/^Invalid JSON/);
    expect(store.unreadable(HOME)).toBeUndefined();
    expect(pathTaken(store, BROKEN)).toBe(true);
    // Shown with the project's problems, not only right after opening.
    expect(store.validate().map((p) => [p.file, p.code])).toContainEqual([
      BROKEN,
      'parse.invalidJson',
    ]);
    const why = /^screens\/broken\.screen\.json cannot be used \(Invalid JSON.*Repair or remove/;
    expect(() => store.apply(newScreen(BROKEN))).toThrow(why);
    expect(() => store.apply(renameDocument('scr_home', BROKEN))).toThrow(why);
    expect(store.savePlan()).toEqual(NOTHING);

    store.reloadFromDisk(BROKEN, null);
    expect(store.unreadable(BROKEN)).toBeUndefined();
    store.apply(newScreen(BROKEN));
    expect(store.savePlan().writes.map((w) => w.path)).toEqual([BROKEN]);
  });

  it('a repaired file is a document like any other', () => {
    const store = load({ path: BROKEN, text: '{' });
    store.reloadFromDisk(BROKEN, JSON.stringify(screen('scr_b', 'B')));
    expect(store.unreadable(BROKEN)).toBeUndefined();
    expect(store.docByPath(BROKEN)?.id).toBe('scr_b');
    expect(store.validate().filter((p) => p.file === BROKEN)).toEqual([]);
  });

  it('the second file with an id that is taken is none of ours to replace either', () => {
    const store = load(screenFile(screen('scr_home', 'Copy'), 'other'));
    expect(store.docByPath('screens/other.screen.json')).toBeUndefined();
    expect(pathTaken(store, 'screens/other.screen.json')).toBe(true);
  });

  it('new names step aside', () => {
    const store = load({ path: 'screens/home-copy.screen.json', text: '{' });
    const copy = duplicateDocument('scr_home');
    store.apply(copy);
    expect(copy.result.path).toBe('screens/home-copy-2.screen.json');
  });

  it('a command may say that the file goes', () => {
    const store = load({ path: BROKEN, text: '{' });
    const replace: Command = {
      label: 'Restore',
      run: (d) =>
        d.addDoc({
          id: 'scr_b',
          kind: 'screen',
          path: BROKEN,
          data: screen('scr_b', 'B'),
          replaceFile: true,
        }),
    };
    store.apply(replace);
    const plan = store.savePlan();
    expect(plan.writes.map((w) => w.path)).toEqual([BROKEN]);
    // Still broken on disk, until the save has written it.
    expect(store.unreadable(BROKEN)).toBeDefined();
    store.markSaved(plan);
    expect(store.unreadable(BROKEN)).toBeUndefined();
  });

  it('names that differ only in upper and lower case are one file on Windows', () => {
    const store = load();
    expect(pathTaken(store, 'screens/HOME.screen.json')).toBe(true);
    expect(pathTaken(store, 'screens/HOME.screen.json', 'scr_home')).toBe(false);
    expect(() => store.apply(newScreen('screens/Home.screen.json'))).toThrow('already used');
    // Except for the document's own new spelling.
    store.apply(renameDocument('scr_home', 'screens/Home.screen.json'));
    expect(store.savePlan().renames).toEqual([{ from: HOME, to: 'screens/Home.screen.json' }]);
    expect(() => store.apply(newScreen(HOME))).toThrow('already used');
    store.apply(deleteDocument('scr_home'));
    store.apply(newScreen(HOME));
    expect(store.docByPath(HOME)?.id).toBe('scr_new');
  });

  it('two documents that change places are renamed by way of a third name', () => {
    const store = load(screenFile(screen('scr_b', 'B'), 'B'));
    store.apply(renameDocument('scr_home', 'screens/x.screen.json'));
    store.apply(renameDocument('scr_b', 'screens/HOME.screen.json'));
    store.apply(renameDocument('scr_home', 'screens/b.screen.json'));
    const parked = 'screens/B.screen.json.renaming';
    expect(store.savePlan().renames).toEqual([
      { from: 'screens/B.screen.json', to: parked },
      { from: HOME, to: 'screens/b.screen.json' },
      { from: parked, to: 'screens/HOME.screen.json' },
    ]);
  });

  it('a language whose file cannot be read is not added a second time', () => {
    const store = load({ path: 'locales/fr-FR.strings.json', text: 'x' });
    expect(() => store.apply(addLocale('fr-FR'))).toThrow('locales/fr-FR.strings.json');
  });
});

describe('07.2 what a save has done so far', () => {
  it('07.2 records one step after the other; the rest stays for the next save', () => {
    const store = load(
      screenFile(screen('scr_b', 'B'), 'b'),
      screenFile(screen('scr_c', 'C'), 'c'),
    );
    store.apply(renameDocument('scr_home', 'screens/start.screen.json'));
    store.apply(edit(0.5));
    store.apply(edit(0.5, 'scr_b'));
    store.apply(deleteDocument('scr_c'));
    expect(store.removedDocs()).toEqual(['scr_c']);
    const plan = store.savePlan();

    store.markSaved({ ...NOTHING, renames: plan.renames }, plan);
    expect(store.fileOf('scr_home')).toBe('screens/start.screen.json');
    expect(store.dirtyDocs()).toEqual(['scr_b', 'scr_home']);
    expect(store.savePlan()).toMatchObject({ renames: [], deletes: ['screens/c.screen.json'] });

    // An edit made while its file was written is not on disk yet.
    store.apply(edit(0.6, 'scr_b'));
    store.markSaved({ ...NOTHING, writes: plan.writes }, plan);
    expect(store.dirtyDocs()).toEqual(['scr_b']);
    store.undo();
    expect(store.dirtyDocs()).toEqual([]);

    store.markSaved({ ...NOTHING, deletes: plan.deletes }, plan);
    expect(store.removedDocs()).toEqual([]);
    expect(store.savePlan()).toEqual(NOTHING);
  });

  it('07.2 a document that came back while its file went to the trash is written anew', () => {
    const store = load(screenFile(screen('scr_b', 'B'), 'b'));
    store.apply(deleteDocument('scr_b'));
    const plan = store.savePlan();
    store.undo();
    expect(store.dirtyDocs()).toEqual([]);
    store.markSaved(plan);
    expect(store.fileOf('scr_b')).toBeUndefined();
    expect(store.savePlan().writes.map((w) => w.path)).toEqual(['screens/b.screen.json']);
  });

  it('07.2 knows the file of a document, whatever the document is called now', () => {
    const store = load(screenFile(screen('scr_b', 'B'), 'b'));
    store.apply(renameDocument('scr_home', 'screens/start.screen.json'));
    store.apply(renameDocument('scr_b', HOME));
    store.apply(newScreen('screens/new.screen.json'));
    expect(store.docOfFile(HOME)?.id).toBe('scr_home');
    expect(store.docByPath(HOME)?.id).toBe('scr_b');
    expect(store.docOfFile('screens/new.screen.json')).toBeUndefined();
    expect(store.fileOf('scr_new')).toBeUndefined();
    store.apply(deleteDocument('scr_b'));
    expect(store.fileOf('scr_b')).toBe('screens/b.screen.json');
    expect(store.docOfFile('screens/b.screen.json')).toBeUndefined();
  });
});

describe('07.2 what others do to the files', () => {
  it('07.2 a file that is gone is written again by the next save', () => {
    const store = load();
    expect(store.dirtyDocs()).toEqual([]);
    store.fileGone(HOME);
    expect(store.dirtyDocs()).toEqual(['scr_home']);
    expect(store.savePlan().writes.map((w) => w.path)).toEqual([HOME]);
  });

  it('07.2 a file that cannot be read for now is a problem of its document', () => {
    const store = load();
    store.fileUnreadable(HOME, 'Access is denied');
    const about = () => store.validate(['scr_home']).map((p) => [p.code, p.message]);
    expect(about()).toEqual([['load.unreadable', 'The file cannot be read: Access is denied']]);
    expect(store.getDoc('scr_home')).toBeDefined();
    store.fileUnreadable(HOME, null);
    expect(about()).toEqual([]);
    // Files that are no documents have no problems.
    store.fileUnreadable('notes.txt', 'Access is denied');
    expect(store.validate().filter((p) => p.file === 'notes.txt')).toEqual([]);
  });

  it('07.2 documents follow their moved files, and undo does not move them back', () => {
    const store = load(screenFile(screen('scr_b', 'B'), 'b'));
    store.apply(edit(0.5));
    store.apply(renameDocument('scr_b', 'screens/mine.screen.json'));
    const change = store.filesMoved(
      new Map([
        ['scr_home', 'screens/start/home.screen.json'],
        ['scr_b', 'screens/theirs.screen.json'],
        ['scr_gone', 'screens/gone.screen.json'],
        ['tokens', 'screens/tokens.screen.json'],
      ]),
    );
    expect(change?.origin).toBe('external');
    expect(store.getDoc('scr_home')?.path).toBe('screens/start/home.screen.json');
    // Renamed here too: this name wins with the next save.
    expect(store.getDoc('scr_b')?.path).toBe('screens/mine.screen.json');
    expect(store.getDoc('tokens')?.path).toBe('themes/tokens.json');
    expect(store.savePlan()).toMatchObject({
      renames: [{ from: 'screens/theirs.screen.json', to: 'screens/mine.screen.json' }],
      writes: [{ path: 'screens/start/home.screen.json' }],
    });
    store.undo();
    store.undo();
    expect(store.getDoc('scr_home')?.path).toBe('screens/start/home.screen.json');
    expect(store.dirtyDocs()).toEqual(['scr_b']);
  });

  it('07.2 a document makes room for a file that took its name', () => {
    const store = load();
    store.apply(newScreen('screens/new.screen.json'));
    store.relocate('scr_new', 'screens/new-2.screen.json');
    store.reloadFromDisk('screens/new.screen.json', JSON.stringify(screen('scr_x', 'Theirs')));
    expect(store.docByPath('screens/new.screen.json')?.id).toBe('scr_x');
    expect(store.savePlan().writes.map((w) => w.path)).toEqual(['screens/new-2.screen.json']);
  });

  it('07.2 the version on disk brings its name', () => {
    const store = load();
    store.apply(renameDocument('scr_home', 'screens/start.screen.json'));
    store.reloadFromDisk(HOME, JSON.stringify(screen('scr_home', 'Theirs')));
    expect(store.getDoc('scr_home')).toMatchObject({ path: HOME, data: { name: 'Theirs' } });
    expect(store.savePlan()).toEqual(NOTHING);
  });
});
