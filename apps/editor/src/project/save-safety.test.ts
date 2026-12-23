/** 07 § 7.2 "Save": nothing is lost when a file cannot be read or written, or changed meanwhile. */
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import {
  autosaved,
  backups,
  closeEditors,
  contentOf,
  crash,
  filesOf,
  HOME,
  openEditor,
  outside,
  platformWith,
  questions,
  refuse,
  ROOT,
  SAMPLE,
  screensOf,
  screenText,
  setOpacity,
  toasts,
  withConflictMarks,
} from './test-project';

afterEach(() => {
  closeEditors();
  vi.restoreAllMocks();
});

const TOKENS = 'themes/tokens.json';
const DE = 'locales/de-DE.strings.json';
const deText = M.serialize('strings', {
  format: 'hmicraft.strings',
  formatVersion: 1,
  locale: 'de-DE',
  strings: { 'home.range': 'Reichweite', 'home.title': 'Übersicht' },
});
const brokenHome = withConflictMarks(
  SAMPLE[HOME]!,
  '  "name": "Home",',
  '  "name": "Home of my colleague",',
);

describe('07.2 files that HmiCraft cannot read', () => {
  it('translations with Git conflict marks are left alone, also when a text is added', async () => {
    const broken = withConflictMarks(
      deText,
      '  "strings": { "home.range": "Reichweite", "home.title": "Übersicht" }',
      '  "strings": { "home.range": "Restreichweite", "home.title": "Übersicht" }',
    );
    const platform = platformWith({ [DE]: broken });
    const { c, store, session } = await openEditor(platform);
    expect(c.strings('de-DE')).toBeNull();
    expect(c.stringsProblem('de-DE')).toMatch(/^Invalid JSON at line \d+, column 1/);
    expect(store.validate()).toContainEqual(
      expect.objectContaining({ severity: 'error', file: DE, code: 'parse.invalidJson' }),
    );
    expect(c.addStringKey('menu.new', 'New')).toBe(true);
    expect(await c.save()).toMatchObject({ complete: true });
    expect((await filesOf(platform))[DE]).toBe(broken);

    // Repaired in another program: it is there again.
    await platform.fs.writeTextAtomic(`${ROOT}/${DE}`, deText);
    await outside(session);
    expect(c.strings('de-DE')).toMatchObject({ 'home.range': 'Reichweite' });
    expect(c.stringsProblem('de-DE')).toBeNull();
    expect(store.validate().filter((p) => p.file === DE && p.severity === 'error')).toEqual([]);
  });

  it('a token cannot be added while tokens.json is broken', async () => {
    const broken = SAMPLE[TOKENS]!.replace(',', '');
    const platform = platformWith({ [TOKENS]: broken });
    const { c, session } = await openEditor(platform);
    toasts();
    c.addToken('color.accent', 'color');
    expect(toasts()).toEqual([
      expect.stringMatching(/^error: themes\/tokens\.json cannot be used \(Invalid JSON at line/),
    ]);
    expect(session.isDirty()).toBe(false);
    await c.save();
    expect((await filesOf(platform))[TOKENS]).toBe(broken);
  });

  it('no document takes the name of a broken file', async () => {
    const path = 'screens/settings.screen.json';
    const broken = '{ "id": "scr_settings", ... a day of work, and one slip }';
    const platform = platformWith({ [path]: broken });
    const { c, store } = await openEditor(platform);
    expect(c.commitRename('scr_home', 'Settings')).toBeNull();
    expect(store.getDoc('scr_home')!.path).toBe('screens/settings-2.screen.json');
    expect(await c.save()).toMatchObject({ complete: true });
    expect((await filesOf(platform))[path]).toBe(broken);
  });

  it('a file that breaks meanwhile is reported, and not replaced without a question', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    toasts();
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, brokenHome);
    await outside(session);
    expect(toasts()).toEqual([
      expect.stringMatching(
        /^error: screens\/home\.screen\.json was changed on disk\. Invalid JSON/,
      ),
    ]);
    expect(questions()).toEqual([]);
    expect(store.validate()).toContainEqual(
      expect.objectContaining({ severity: 'error', file: HOME, docId: 'scr_home' }),
    );

    store.apply(setOpacity('scr_home', 0.5));
    expect(await c.save()).toMatchObject({ complete: false });
    expect(useEditor.getState().conflicts).toMatchObject([
      { path: HOME, problem: expect.stringMatching(/^Invalid JSON/) as string },
    ]);
    expect((await filesOf(platform))[HOME]).toBe(brokenHome);

    // "Keep mine" goes on with the save, and the other version is not lost.
    c.keepMine(HOME, brokenHome);
    expect(await c.save()).toMatchObject({ complete: true });
    expect((await filesOf(platform))[HOME]).toBe(store.serialize('scr_home'));
    expect(await backups(platform)).toEqual({ [HOME]: brokenHome });
    expect(questions()).toEqual([]);
    expect(store.unreadable(HOME)).toBeUndefined();
  });

  it('such a file is asked about once for each save, and no more after Undo', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, brokenHome);
    await outside(session);
    store.apply(setOpacity('scr_home', 0.5));
    const events: string[] = [];
    session.on((e) => {
      if (e.type === 'conflict' || e.type === 'settled') events.push(e.type);
    });
    for (let i = 0; i < 2; i++) expect(await c.save()).toMatchObject({ complete: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(events).toEqual(['conflict', 'conflict']);

    c.undo();
    expect(await c.save()).toEqual({ count: 0, complete: true });
    expect(questions()).toEqual([]);
    expect((await filesOf(platform))[HOME]).toBe(brokenHome);
  });

  it('the version on disk can be taken once it is repaired', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    const mine = store.serialize('scr_home');
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, brokenHome);
    await outside(session);
    expect(questions()).toEqual([HOME]);
    toasts();
    await c.takeDisk(HOME);
    expect(toasts()).toEqual([
      expect.stringMatching(/^error: screens\/home\.screen\.json cannot be read: Invalid JSON/),
    ]);
    expect(questions()).toEqual([HOME]);
    expect(store.serialize('scr_home')).toBe(mine);

    const theirs = screenText('scr_home', 'Home of my colleague');
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, theirs);
    await outside(session);
    expect(useEditor.getState().conflicts).toEqual([
      { path: HOME, diskText: theirs, problem: null },
    ]);
    await c.takeDisk(HOME);
    expect(questions()).toEqual([]);
    expect(store.serialize('scr_home')).toBe(theirs);
    expect(session.isDirty()).toBe(false);
    expect(await backups(platform)).toEqual({ [HOME]: mine });
  });

  it('one that cannot even be opened is reported, and the rest of the project opens', async () => {
    const platform = platformWith({ [DE]: deText });
    const release = refuse(platform, 'readText', DE, 'stream did not contain valid UTF-8');
    const { c, store, session } = await openEditor(platform);
    expect(store.getDoc('scr_home')).toBeDefined();
    expect(c.stringsProblem('de-DE')).toBe(
      'The file cannot be read: stream did not contain valid UTF-8',
    );
    release();
    await platform.fs.writeTextAtomic(`${ROOT}/${DE}`, deText);
    await outside(session);
    expect(c.strings('de-DE')).toMatchObject({ 'home.range': 'Reichweite' });
  });
});

describe('07.2 a save that fails', () => {
  it('waits a moment for a file that another program holds', async () => {
    const platform = platformWith();
    const { c, store } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    const release = refuse(platform, 'writeTextAtomic', HOME);
    setTimeout(release, 100);
    toasts();
    expect(await c.save()).toEqual({ count: 1, complete: true });
    expect(toasts()).toEqual([expect.stringMatching(/^info: Saved/)]);
  });

  it('after a rename: the next one goes on where it stopped', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    c.commitRename('scr_home', 'Dashboard');
    c.addToken('color.accent', 'color');
    const release = refuse(platform, 'writeTextAtomic', 'dashboard.screen.json');
    toasts();
    expect(await c.save()).toMatchObject({ complete: false });
    expect(toasts()).toEqual([
      'info: Saved 2 files',
      expect.stringMatching(
        /^error: Could not save screens\/dashboard\.screen\.json: The process cannot access/,
      ),
    ]);
    // The others are saved, and the store knows where the file is now.
    expect((await filesOf(platform))[TOKENS]).toContain('color.accent');
    expect(await screensOf(platform)).toEqual(['screens/dashboard.screen.json']);
    expect(store.dirtyDocs()).toEqual(['scr_home']);

    release();
    store.apply(setOpacity('scr_home', 0.5));
    expect(await c.save()).toEqual({ count: 1, complete: true });
    expect(await filesOf(platform)).toEqual(contentOf(store));
    expect(session.isDirty()).toBe(false);
  });

  it('after a rename that is taken back', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    c.commitRename('scr_home', 'Dashboard');
    const release = refuse(platform, 'writeTextAtomic', 'dashboard.screen.json');
    await c.save();
    release();
    c.undo();
    store.apply(setOpacity('scr_home', 0.5));
    expect(await c.save()).toMatchObject({ complete: true });
    expect(await screensOf(platform)).toEqual([HOME]);
    expect(await filesOf(platform)).toEqual(contentOf(store));
    crash({ c });
    const again = await openEditor(platform);
    expect(again.load.problems).toEqual([]);
    expect(contentOf(again.store)).toEqual(contentOf(store));
    session.dispose();
  });

  it('a rename that is refused: the document keeps its old file until it works', async () => {
    const platform = platformWith();
    const { c, store } = await openEditor(platform);
    c.commitRename('scr_home', 'Dashboard');
    const release = refuse(platform, 'rename', HOME);
    toasts();
    expect(await c.save()).toMatchObject({ count: 0, complete: false });
    expect(toasts()).toEqual([expect.stringMatching(/^error: Could not save screens\/dashboard/)]);
    expect(await filesOf(platform)).toEqual(SAMPLE);
    release();
    expect(await c.save()).toMatchObject({ complete: true });
    expect(await filesOf(platform)).toEqual(contentOf(store));
  });

  it('two deletions, one of them refused', async () => {
    const platform = platformWith({
      'screens/a.screen.json': screenText('scr_a', 'A'),
      'screens/b.screen.json': screenText('scr_b', 'B'),
    });
    const { c, store, session } = await openEditor(platform);
    store.apply(M.deleteDocument('scr_a'));
    store.apply(M.deleteDocument('scr_b'));
    const release = refuse(platform, 'trash', 'b.screen.json');
    toasts();
    expect(await c.save()).toMatchObject({ count: 1, complete: false });
    expect(toasts()).toEqual([
      'info: Saved 1 file',
      expect.stringMatching(/^error: Could not save screens\/b\.screen\.json: The process cannot/),
    ]);
    expect(await screensOf(platform)).toEqual(['screens/b.screen.json', HOME]);
    expect(session.isDirty()).toBe(true);
    release();
    expect(await c.save()).toEqual({ count: 1, complete: true });
    expect(await screensOf(platform)).toEqual([HOME]);
    expect(session.isDirty()).toBe(false);
  });

  it('a screen that was deleted here and in the file manager', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    store.apply(M.deleteDocument('scr_home'));
    await platform.fs.trash(`${ROOT}/${HOME}`);
    toasts();
    expect(await c.save()).toMatchObject({ complete: true });
    expect(session.isDirty()).toBe(false);
    expect(toasts().filter((t) => t.startsWith('error'))).toEqual([]);
  });

  it('a full disk stops one file, not the others', async () => {
    const platform = platformWith();
    const { c, store } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    c.addToken('color.accent', 'color');
    c.setString('en-US', 'home.title', 'Start');
    const release = refuse(platform, 'writeTextAtomic', HOME, 'There is not enough space (112)');
    expect(await c.save()).toEqual({ count: 2, complete: false });
    expect(store.dirtyDocs()).toEqual(['scr_home']);
    // What is not saved is in the autosave.
    expect(await autosaved(platform)).toEqual([HOME]);
    release();
    expect(await c.save()).toEqual({ count: 1, complete: true });
    expect(await filesOf(platform)).toEqual(contentOf(store));
    expect(await autosaved(platform)).toEqual([]);
  });

  it('never makes the folder of a project that was moved again', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    await platform.fs.rename(ROOT, '/moved');
    toasts();
    expect(await c.save()).toEqual({ count: 0, complete: false });
    expect(toasts()).toEqual([
      expect.stringMatching(/^error: Save failed: The project folder cannot be reached/),
    ]);
    await expect(platform.fs.list(ROOT, { recursive: true })).rejects.toThrow();
    expect(session.isDirty()).toBe(true);
  });
});

describe('07.2 work goes on during a save', () => {
  it('Undo of a deletion while the trash is busy brings the file back', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    const real = platform.fs.trash;
    platform.fs.trash = async (p) => {
      await new Promise((r) => setTimeout(r, 40));
      return real(p);
    };
    store.apply(M.deleteDocument('scr_home'));
    const saving = c.save();
    await new Promise((r) => setTimeout(r, 10));
    c.undo();
    await saving;
    await outside(session);
    expect(store.getDoc('scr_home')).toBeDefined();
    expect(session.isDirty()).toBe(true);
    expect(await c.save()).toMatchObject({ complete: true });
    expect(await filesOf(platform)).toEqual(SAMPLE);
  });

  it('an edit made during a save is saved by the next one, also when it was pressed at once', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    const first = c.save();
    await Promise.resolve();
    store.apply(setOpacity('scr_home', 0.6));
    const second = c.save();
    await Promise.all([first, second]);
    expect(session.isDirty()).toBe(false);
    expect((await filesOf(platform))[HOME]).toContain('0.6');
  });
});

describe('07.2 somebody else changed the file', () => {
  const theirs = screenText('scr_home', 'Home of my colleague');

  it('just now: the save asks instead of writing over it', async () => {
    const platform = platformWith();
    const { c, store } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    c.addToken('color.accent', 'color');
    // No word from the watcher yet.
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, theirs);
    expect(await c.save()).toEqual({ count: 1, complete: false });
    expect(questions()).toEqual([HOME]);
    expect((await filesOf(platform))[HOME]).toBe(theirs);
    expect((await filesOf(platform))[TOKENS]).toContain('color.accent');
  });

  it('Ctrl+S while the question is open writes nothing', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, theirs);
    await outside(session);
    expect(questions()).toEqual([HOME]);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }));
    await outside(session);
    expect((await filesOf(platform))[HOME]).toBe(theirs);
    await c.takeDisk(HOME);
    expect(store.serialize('scr_home')).toBe(theirs);
  });

  it('"Decide later": the file waits, everything else is saved, the next save asks again', async () => {
    const platform = platformWith();
    const { c, store, session } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, theirs);
    await outside(session);
    c.decideLater(HOME);
    expect(questions()).toEqual([]);
    c.addToken('color.accent', 'color');
    expect(await c.save()).toEqual({ count: 1, complete: false });
    expect(questions()).toEqual([HOME]);
    expect((await filesOf(platform))[HOME]).toBe(theirs);
    expect(await autosaved(platform)).toEqual([HOME]);

    // The answer lets the held save go on.
    c.keepMine(HOME, theirs);
    await vi.waitFor(() => expect(session.isDirty()).toBe(false));
    await c.save();
    expect(await filesOf(platform)).toEqual(contentOf(store));
    expect(await backups(platform)).toEqual({ [HOME]: theirs });
  });

  it('with the change that was made here too: nothing to ask, nothing to save', async () => {
    const platform = platformWith();
    const { store, session } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, store.serialize('scr_home'));
    await outside(session);
    expect(questions()).toEqual([]);
    expect(session.isDirty()).toBe(false);
    expect(store.canUndo()).toBe(true);
  });

  it('and changed it back: the question goes away', async () => {
    const platform = platformWith();
    const { store, session } = await openEditor(platform);
    store.apply(setOpacity('scr_home', 0.5));
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, theirs);
    await outside(session);
    expect(questions()).toEqual([HOME]);
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, SAMPLE[HOME]!);
    await outside(session);
    expect(questions()).toEqual([]);
    expect(store.dirtyDocs()).toEqual(['scr_home']);
  });
});
