/** 07 § 7.2 "External changes": files that others change, move, add or delete meanwhile. */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MemoryPlatform } from '../platform/memory';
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
} from './test-project';

afterEach(closeEditors);

const theirs = screenText('scr_home', 'Home of my colleague');
const DASHBOARD = 'screens/dashboard.screen.json';

const write = (platform: MemoryPlatform, path: string, text: string) =>
  platform.fs.writeTextAtomic(`${ROOT}/${path}`, text);
const remove = (platform: MemoryPlatform, path: string) => platform.fs.trash(`${ROOT}/${path}`);
/** As Git does it: the new file is written, the old one removed. */
async function move(platform: MemoryPlatform, from: string, to: string): Promise<void> {
  await write(platform, to, await platform.fs.readText(`${ROOT}/${from}`));
  await remove(platform, from);
}

/** The project is what a fresh open of its files gives, with nothing unsaved. */
async function expectInStep(
  platform: MemoryPlatform,
  { store, session }: Awaited<ReturnType<typeof openEditor>>,
): Promise<void> {
  expect(session.isDirty()).toBe(false);
  const fresh = await openEditor(platform);
  expect(contentOf(store)).toEqual(contentOf(fresh.store));
  expect(fresh.load.problems).toEqual([]);
  crash(fresh);
}

describe('07.2 a document renamed here, whose file changes outside', () => {
  async function renamed() {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.c.commitRename('scr_home', 'Dashboard');
    e.store.apply(setOpacity('scr_home', 0.5));
    toasts();
    return { ...e, platform };
  }

  it('changed: mine is kept, and saved under the new name', async () => {
    const e = await renamed();
    const mine = e.store.serialize('scr_home');
    await write(e.platform, HOME, theirs);
    await outside(e.session);
    expect(questions()).toEqual([HOME]);
    expect(e.store.serialize('scr_home')).toBe(mine);
    e.c.keepMine(HOME, theirs);
    expect(await e.c.save()).toMatchObject({ complete: true });
    expect(await screensOf(e.platform)).toEqual([DASHBOARD]);
    expect((await filesOf(e.platform))[DASHBOARD]).toBe(mine);
    expect(Object.values(await backups(e.platform))).toEqual([theirs]);
    await expectInStep(e.platform, e);
  });

  it('changed: theirs is taken, with its name', async () => {
    const e = await renamed();
    const mine = e.store.serialize('scr_home');
    await write(e.platform, HOME, theirs);
    await outside(e.session);
    await e.c.takeDisk(HOME);
    expect(questions()).toEqual([]);
    expect(e.store.getDoc('scr_home')?.path).toBe(HOME);
    expect(Object.values(await backups(e.platform))).toEqual([mine]);
    await expectInStep(e.platform, e);
  });

  it('deleted: "Keep mine" writes it again', async () => {
    const e = await renamed();
    await remove(e.platform, HOME);
    await outside(e.session);
    expect(useEditor.getState().conflicts).toEqual([{ path: HOME, diskText: null, problem: null }]);
    e.c.keepMine(HOME, null);
    expect(await e.c.save()).toMatchObject({ complete: true });
    expect(await screensOf(e.platform)).toEqual([DASHBOARD]);
    await expectInStep(e.platform, e);
  });

  it('deleted: "Delete here too" keeps a copy', async () => {
    const e = await renamed();
    const mine = e.store.serialize('scr_home');
    await remove(e.platform, HOME);
    await outside(e.session);
    await e.c.takeDisk(HOME);
    expect(e.store.getDoc('scr_home')).toBeUndefined();
    expect(Object.values(await backups(e.platform))).toEqual([mine]);
    await expectInStep(e.platform, e);
  });
});

describe('07.2 files that move outside', () => {
  it.each(['screens/a.screen.json', 'screens/z.screen.json'])(
    'the screen goes along to %s',
    async (to) => {
      const platform = platformWith();
      const e = await openEditor(platform);
      toasts();
      await move(platform, HOME, to);
      await outside(e.session);
      expect(e.store.getDoc('scr_home')?.path).toBe(to);
      expect(toasts()).toEqual([`info: Reloaded ${to} (changed on disk)`]);
      await expectInStep(platform, e);
    },
  );

  it('also when the two halves are noticed apart', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_home', 0.5));
    await remove(platform, HOME);
    await outside(e.session);
    expect(questions()).toEqual([HOME]);
    await write(platform, DASHBOARD, SAMPLE[HOME]!);
    await outside(e.session);
    expect(questions()).toEqual([]);
    expect(e.store.getDoc('scr_home')?.path).toBe(DASHBOARD);
    expect(e.store.dirtyDocs()).toEqual(['scr_home']);
  });

  it('with my unsaved changes, which go into the moved file', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_home', 0.5));
    await move(platform, HOME, DASHBOARD);
    await outside(e.session);
    expect(questions()).toEqual([]);
    expect(await e.c.save()).toEqual({ count: 1, complete: true });
    expect(await screensOf(platform)).toEqual([DASHBOARD]);
    expect((await filesOf(platform))[DASHBOARD]).toContain('0.5');
    await expectInStep(platform, e);
  });

  it('and change on the way: a question about the file where it is now', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_home', 0.5));
    await write(platform, DASHBOARD, theirs);
    await remove(platform, HOME);
    await outside(e.session);
    expect(questions()).toEqual([DASHBOARD]);
    e.c.keepMine(DASHBOARD, theirs);
    await e.c.save();
    expect(await screensOf(platform)).toEqual([DASHBOARD]);
    await expectInStep(platform, e);
  });

  it('another screen, to the name of a file that was deleted: nothing is left to ask', async () => {
    const platform = platformWith({ 'screens/a.screen.json': screenText('scr_a', 'A') });
    const e = await openEditor(platform);
    e.c.commitRename('scr_home', 'Dashboard');
    await remove(platform, HOME);
    await outside(e.session);
    expect(questions()).toEqual([HOME]);
    await move(platform, 'screens/a.screen.json', HOME);
    await outside(e.session);
    expect(questions()).toEqual([]);
    expect(await e.c.save()).toMatchObject({ complete: true });
    expect(await screensOf(platform)).toEqual([DASHBOARD, HOME]);
    await expectInStep(platform, e);
  });

  it('a renamed folder, however many screens are in it', async () => {
    const platform = platformWith({
      'screens/main/a.screen.json': screenText('scr_a', 'A'),
      'screens/main/b.screen.json': screenText('scr_b', 'B'),
    });
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_b', 0.5));
    toasts();
    await platform.fs.rename(`${ROOT}/screens/main`, `${ROOT}/screens/driver`);
    await outside(e.session);
    expect(toasts()).toEqual(['info: Reloaded 2 files (changed on disk)']);
    expect(e.store.getDoc('scr_a')?.path).toBe('screens/driver/a.screen.json');
    expect(e.store.dirtyDocs()).toEqual(['scr_b']);
    await e.c.save();
    expect(await screensOf(platform)).toEqual([
      'screens/driver/a.screen.json',
      'screens/driver/b.screen.json',
      HOME,
    ]);
    await expectInStep(platform, e);
  });

  it('a renamed folder that nobody noticed before the save', async () => {
    const platform = platformWith({ 'screens/main/a.screen.json': screenText('scr_a', 'A') });
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_a', 0.5));
    await platform.fs.rename(`${ROOT}/screens/main`, `${ROOT}/screens/driver`);
    expect(await e.c.save()).toMatchObject({ complete: true });
    expect(await screensOf(platform)).toEqual(['screens/driver/a.screen.json', HOME]);
    await outside(e.session);
    await expectInStep(platform, e);
  });

  it('two files that changed places', async () => {
    const A = 'screens/a.screen.json';
    const B = 'screens/b.screen.json';
    const platform = platformWith({ [A]: screenText('scr_a', 'A'), [B]: screenText('scr_b', 'B') });
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_a', 0.5));
    await write(platform, A, screenText('scr_b', 'B'));
    await write(platform, B, screenText('scr_a', 'A'));
    await outside(e.session);
    expect(questions()).toEqual([]);
    expect(e.store.getDoc('scr_a')?.path).toBe(B);
    expect(e.store.getDoc('scr_b')?.path).toBe(A);
    await e.c.save();
    await expectInStep(platform, e);
    expect(e.store.serialize('scr_a')).toContain('0.5');
  });

  it('a new spelling of the same name', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_home', 0.5));
    await platform.fs.rename(`${ROOT}/${HOME}`, `${ROOT}/screens/Home.screen.json`);
    await outside(e.session);
    expect(questions()).toEqual([]);
    expect(e.store.getDoc('scr_home')?.path).toBe('screens/Home.screen.json');
    await e.c.save();
    expect(await screensOf(platform)).toEqual(['screens/Home.screen.json']);
    await expectInStep(platform, e);
  });
});

describe('07.2 files that others add', () => {
  it('a copy of a screen is reported, and takes over when the original goes', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    toasts();
    const copy = 'screens/home - copy.screen.json';
    await write(platform, copy, SAMPLE[HOME]!);
    await outside(e.session);
    expect(toasts()).toEqual([
      `error: ${copy} was changed on disk. Id "scr_home" is already used by ${HOME}; this file is ignored`,
    ]);
    expect(e.store.getDoc('scr_home')?.path).toBe(HOME);
    await remove(platform, HOME);
    await outside(e.session);
    expect(e.store.getDoc('scr_home')?.path).toBe(copy);
    await expectInStep(platform, e);
  });

  it('under the name of a new screen here, which gives way', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.c.newDocument('screen');
    const mine = e.store.listDocs('screen').find((d) => d.id !== 'scr_home')!;
    toasts();
    await write(platform, mine.path, screenText('scr_theirs', 'Theirs'));
    await outside(e.session);
    const path = mine.path.replace('.screen.json', '-2.screen.json');
    expect(e.store.getDoc('scr_theirs')?.path).toBe(mine.path);
    expect(e.store.getDoc(mine.id)?.path).toBe(path);
    expect(toasts()).toEqual([
      `info: ${mine.path} is another document on disk now. Yours will be saved as ${path}`,
      `info: Reloaded ${mine.path} (changed on disk)`,
    ]);
    expect(await e.c.save()).toMatchObject({ complete: true });
    await expectInStep(platform, e);
  });

  it('the token file, while there are unsaved tokens here: a question', async () => {
    const platform = platformWith();
    await remove(platform, 'themes/tokens.json');
    const e = await openEditor(platform);
    e.c.addToken('color.accent', 'color');
    await write(platform, 'themes/tokens.json', SAMPLE['themes/tokens.json']!);
    await outside(e.session);
    expect(questions()).toEqual(['themes/tokens.json']);
    await e.c.takeDisk('themes/tokens.json');
    await expectInStep(platform, e);
  });
});

describe('07.2 deleted and busy files', () => {
  it('an unchanged screen that is deleted outside goes', async () => {
    const platform = platformWith({ 'screens/a.screen.json': screenText('scr_a', 'A') });
    const e = await openEditor(platform);
    toasts();
    await remove(platform, 'screens/a.screen.json');
    await outside(e.session);
    expect(e.store.getDoc('scr_a')).toBeUndefined();
    expect(toasts()).toEqual(['info: Reloaded screens/a.screen.json (changed on disk)']);
    await expectInStep(platform, e);
  });

  it('a file that another program holds is not a deleted one', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    toasts();
    const release = refuse(platform, 'readText', HOME);
    await write(platform, HOME, theirs);
    await outside(e.session);
    expect(e.store.serialize('scr_home')).toBe(SAMPLE[HOME]);
    expect(toasts()).toEqual([]);
    release();
    await vi.waitFor(() => expect(e.store.serialize('scr_home')).toBe(theirs), { timeout: 3000 });
    await expectInStep(platform, e);
  });

  it('a save leaves a file alone that is held by another program', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_home', 0.5));
    await write(platform, HOME, theirs);
    const release = refuse(platform, 'readText', HOME);
    expect(await e.c.save()).toMatchObject({ count: 0, complete: false });
    release();
    expect((await filesOf(platform))[HOME]).toBe(theirs);
    await e.c.save();
    expect(questions()).toEqual([HOME]);
  });

  it('a project folder that is away for a while loses nothing', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    toasts();
    await platform.fs.rename(ROOT, '/away');
    await outside(e.session);
    expect(contentOf(e.store)).toEqual(SAMPLE);
    await platform.fs.rename('/away', ROOT);
    await outside(e.session);
    expect(contentOf(e.store)).toEqual(SAMPLE);
    e.store.apply(setOpacity('scr_home', 0.5));
    expect(await e.c.save()).toMatchObject({ complete: true });
    await expectInStep(platform, e);
  });
});

describe('07.2 a project folder that is moved while it is open', () => {
  it('is not made again by an autosave, and nothing is lost', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_home', 0.5));
    const all = contentOf(e.store);
    await platform.fs.rename(ROOT, '/moved');
    toasts();
    await e.session.autosave();
    await e.session.autosave();
    await e.session.writeWorkspace({ layout: {} });
    await e.session.writeEditorJson('panels.json', {});
    expect(toasts()).toEqual([
      expect.stringMatching(/^error: Autosave failed: The project folder cannot be reached/),
    ]);
    await expect(platform.fs.list(ROOT, { recursive: true })).rejects.toThrow();
    await outside(e.session);
    expect(contentOf(e.store)).toEqual(all);
    // It is there again: the work goes on.
    await platform.fs.rename('/moved', ROOT);
    await outside(e.session);
    await e.session.autosave();
    expect(await autosaved(platform)).toEqual([HOME]);
    expect(await e.c.save()).toMatchObject({ complete: true });
    await expectInStep(platform, e);
  });

  it('is told from one whose files were deleted, whatever made it again', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_home', 0.5));
    const all = contentOf(e.store);
    await platform.fs.rename(ROOT, '/moved');
    await write(platform, '.hmicraft/chats/index.json', '[]');
    await write(platform, 'design/brief.md', 'A calm cluster');
    toasts();
    await outside(e.session);
    expect(await e.c.save()).toEqual({ count: 0, complete: false });
    expect(toasts().at(-1)).toMatch(/^error: Save failed: The project folder cannot be reached/);
    expect(contentOf(e.store)).toEqual(all);
    expect(questions()).toEqual([]);
    expect(e.session.isDirty()).toBe(true);
    expect(await screensOf(platform, '/moved')).toEqual([HOME]);
  });
});

describe('07.2 a newer version of HmiCraft saves a file meanwhile', () => {
  it('unsaved changes stay, are asked about on closing and are in the autosave', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.store.apply(setOpacity('scr_home', 0.5));
    const mine = e.store.serialize('scr_home');
    const newer = screenText('scr_new', 'New').replace('"formatVersion": 1', '"formatVersion": 99');
    await write(platform, 'screens/new.screen.json', newer);
    await outside(e.session);
    expect(e.store.readOnly).toBe(true);
    expect(e.session.isDirty()).toBe(true);
    await e.session.autosave();
    // Closed without saving, because it cannot be saved: the changes are kept for later.
    await e.session.forgetUnsaved();
    expect(await autosaved(platform)).toEqual([HOME]);
    crash(e);

    // Opened like this, nothing is unsaved here, and nothing can be brought back.
    const b = await openEditor(platform);
    expect(b.session.isDirty()).toBe(false);
    expect(b.recovery).toEqual([]);
    await b.session.autosave();
    await b.session.forgetUnsaved();
    expect(await autosaved(platform)).toEqual([HOME]);
    // The file goes again: now it can.
    await remove(platform, 'screens/new.screen.json');
    await outside(b.session);
    const { recovery } = useEditor.getState();
    expect(recovery).toMatchObject([{ path: HOME, text: mine }]);
    await b.c.restore(recovery);
    expect(b.store.serialize('scr_home')).toBe(mine);
    expect(b.session.isDirty()).toBe(true);
    expect(await b.c.save()).toMatchObject({ complete: true });
    await expectInStep(platform, b);
  });
});

describe('07.2 deleted here, changed there', () => {
  it('a screen comes back with a change by others that nobody here has seen', async () => {
    const platform = platformWith();
    const e = await openEditor(platform);
    e.store.apply(M.deleteDocument('scr_home'));
    await write(platform, HOME, theirs);
    await outside(e.session);
    expect(e.store.serialize('scr_home')).toBe(theirs);
    await expectInStep(platform, e);
  });
});
