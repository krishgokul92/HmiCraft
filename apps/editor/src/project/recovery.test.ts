/** 07 § 7.2 "Autosave and recovery": what Restore brings back after a crash, and what is kept. */
import { afterEach, describe, expect, it } from 'vitest';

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
  ROOT,
  SAMPLE,
  screensOf,
  screenText,
  setOpacity,
  toasts,
  withConflictMarks,
} from './test-project';

afterEach(closeEditors);

/** A PNG of this size, as far as its header goes. */
function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(b.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return b;
}

describe('07.2 recovery', () => {
  it('brings back new documents, which stay in the autosave until they are saved', async () => {
    const platform = platformWith(
      {},
      { files: { '/in/logo.png': png(100, 50) }, pickFilesResult: ['/in/logo.png'] },
    );
    const a = await openEditor(platform);
    a.store.apply(
      M.insertNode('scr_home', 'n_root', 0, {
        id: 'n_needle',
        type: 'rect',
        name: 'needle',
        props: { x: 10, y: 10, width: 80, height: 8, fill: '#FF0000FF' },
      }),
    );
    M.createComponent(a.store, 'scr_home', ['n_needle'], 'Gauge', {});
    a.c.newDocument('screen');
    a.c.newDocument('scene3d');
    await a.c.importAssets();
    a.c.addToken('color.accent', 'color');
    await a.session.autosave();
    const mine = contentOf(a.store);
    crash(a);

    const b = await openEditor(platform);
    expect(b.recovery).toHaveLength(6);
    await b.c.restore(b.recovery);
    expect(contentOf(b.store)).toEqual(mine);
    expect(useEditor.getState().recovery).toEqual([]);

    // Another crash before the save: everything is still there.
    await b.session.autosave();
    expect(await autosaved(platform)).toHaveLength(6);
    crash(b);
    const c = await openEditor(platform);
    await c.c.restore(c.recovery);
    expect(contentOf(c.store)).toEqual(mine);

    expect(await c.c.save()).toEqual({ count: 6, complete: true });
    expect(await autosaved(platform)).toEqual([]);
    crash(c);
    const d = await openEditor(platform);
    expect(d.recovery).toEqual([]);
    expect(d.load.problems).toEqual([]);
    expect(contentOf(d.store)).toEqual(mine);
  });

  it('is one step for Undo', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.c.newDocument('screen');
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    crash(a);
    const b = await openEditor(platform);
    await b.c.restore(b.recovery);
    b.c.undo();
    expect(contentOf(b.store)).toEqual(SAMPLE);
    expect(b.session.isDirty()).toBe(false);
  });

  it('knows a renamed screen by its id', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.c.commitRename('scr_home', 'Dashboard');
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    const mine = contentOf(a.store);
    crash(a);

    const b = await openEditor(platform);
    expect(b.recovery).toMatchObject([{ path: 'screens/dashboard.screen.json', from: HOME }]);
    await b.c.restore(b.recovery);
    expect(contentOf(b.store)).toEqual(mine);
    await b.c.save();
    expect(await screensOf(platform)).toEqual(['screens/dashboard.screen.json']);
    expect(await filesOf(platform)).toEqual(mine);
  });

  it('a screen that took the name of a deleted one', async () => {
    const platform = platformWith({
      'screens/settings.screen.json': screenText('scr_old', 'Settings'),
      'screens/settings-2.screen.json': screenText('scr_new', 'Settings 2'),
    });
    const a = await openEditor(platform);
    a.store.apply(M.deleteDocument('scr_old'));
    a.c.commitRename('scr_new', 'Settings');
    a.store.apply(setOpacity('scr_new', 0.5));
    await a.session.autosave();
    const mine = contentOf(a.store);
    crash(a);

    const b = await openEditor(platform);
    await b.c.restore(b.recovery);
    expect(contentOf(b.store)).toEqual(mine);
    expect(await b.c.save()).toMatchObject({ complete: true });
    expect(await filesOf(platform)).toEqual(mine);
  });

  it('a deleted screen', async () => {
    const platform = platformWith({
      'screens/old.screen.json': screenText('scr_old', 'Old'),
    });
    const a = await openEditor(platform);
    a.store.apply(M.deleteDocument('scr_old'));
    await a.session.autosave();
    crash(a);
    const b = await openEditor(platform);
    expect(b.recovery).toMatchObject([{ path: 'screens/old.screen.json', text: null }]);
    await b.c.restore(b.recovery);
    expect(b.store.getDoc('scr_old')).toBeUndefined();
    await b.c.save();
    expect(await screensOf(platform)).toEqual([HOME]);
    expect([...platform.trashed.keys()]).toEqual([`${ROOT}/screens/old.screen.json`]);
  });

  it('keeps copies of what is not restored', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.store.apply(setOpacity('scr_home', 0.5));
    a.c.addToken('color.accent', 'color');
    await a.session.autosave();
    const mine = contentOf(a.store);
    crash(a);

    const b = await openEditor(platform);
    toasts();
    await b.c.restore(b.recovery.filter((r) => r.path === HOME));
    expect(b.store.serialize('scr_home')).toBe(mine[HOME]);
    expect(b.store.serialize('tokens')).toBe(SAMPLE['themes/tokens.json']);
    expect(await backups(platform)).toEqual({ 'themes/tokens.json': mine['themes/tokens.json'] });
    expect(toasts()).toEqual([
      'info: Restored 1 document from autosave',
      expect.stringMatching(
        /^info: The changes that were not restored are in \.hmicraft\/backup\//,
      ),
    ]);
    expect(await autosaved(platform)).toEqual([HOME]);
  });

  it('Discard: a copy stays, and the next open asks nothing', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    const mine = a.store.serialize('scr_home');
    crash(a);
    const b = await openEditor(platform);
    await b.c.discardRecovery();
    expect(contentOf(b.store)).toEqual(SAMPLE);
    expect(await backups(platform)).toEqual({ [HOME]: mine });
    crash(b);
    expect((await openEditor(platform)).recovery).toEqual([]);
  });

  it('leaves the only copy alone until the question is answered', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    crash(a);
    const b = await openEditor(platform);
    await b.session.autosave(); // the 30 s timer, behind the open question
    await b.session.forgetUnsaved(); // the window is closed
    crash(b);
    expect((await openEditor(platform)).recovery.map((r) => r.path)).toEqual([HOME]);
  });

  it('one that cannot be read is refused, and nothing else changes', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    crash(a);
    const b = await openEditor(platform);
    useEditor.getState().setRecovery(b.recovery);
    const broken = { path: 'screens/x.screen.json', text: '{ "id": ', savedAtMs: 0 };
    toasts();
    await b.c.restore([...b.recovery, broken]);
    expect(toasts()).toEqual([
      expect.stringMatching(/^error: screens\/x\.screen\.json cannot be restored: /),
    ]);
    expect(useEditor.getState().recovery).toEqual(b.recovery);
    expect(contentOf(b.store)).toEqual(SAMPLE);
    await b.c.restore(b.recovery);
    expect(b.store.serialize('scr_home')).toContain('0.5');
  });

  it('over a newer file on disk, of which a copy is kept', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    crash(a);
    await new Promise((r) => setTimeout(r, 5));
    const theirs = screenText('scr_home', 'Home of my colleague');
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, theirs);

    const b = await openEditor(platform);
    expect(b.recovery).toMatchObject([{ path: HOME, newerOnDisk: true, diskText: theirs }]);
    await b.c.restore(b.recovery);
    expect(await b.c.save()).toMatchObject({ complete: true });
    expect((await filesOf(platform))[HOME]).toContain('0.5');
    expect(await backups(platform)).toEqual({ [HOME]: theirs });
  });

  it('asks about a file that others change while the question is open', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    const mine = a.store.serialize('scr_home');
    crash(a);

    const b = await openEditor(platform);
    expect(b.recovery).toHaveLength(1);
    const theirs = screenText('scr_home', 'Home of my colleague');
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, theirs);
    await outside(b.session);
    expect(b.store.serialize('scr_home')).toBe(theirs);
    await b.c.restore(b.recovery);
    expect(useEditor.getState().conflicts).toMatchObject([{ path: HOME, diskText: theirs }]);
    expect(b.store.serialize('scr_home')).toBe(mine);
    // A save leaves their version alone until there is an answer.
    expect(await b.c.save()).toMatchObject({ complete: false });
    expect((await filesOf(platform))[HOME]).toBe(theirs);
    b.c.keepMine(HOME, theirs);
    expect(await b.c.save()).toMatchObject({ complete: true });
    expect((await filesOf(platform))[HOME]).toBe(mine);
    expect(Object.values(await backups(platform))).toEqual([theirs]);
  });

  it('over a file that Git left with conflict marks', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    const mine = a.store.serialize('scr_home');
    crash(a);
    const broken = withConflictMarks(SAMPLE[HOME]!, '  "name": "Home",', '  "name": "Start",');
    await platform.fs.writeTextAtomic(`${ROOT}/${HOME}`, broken);

    const b = await openEditor(platform);
    expect(b.store.getDoc('scr_home')).toBeUndefined();
    await b.c.restore(b.recovery);
    expect(await b.c.save()).toMatchObject({ complete: true });
    expect(await filesOf(platform)).toMatchObject({ [HOME]: mine });
    expect(await backups(platform)).toEqual({ [HOME]: broken });
  });

  it('gives way to a file that somebody else added under the same name', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.c.newDocument('screen');
    await a.session.autosave();
    const [path] = await autosaved(platform);
    const id = a.store.docByPath(path!)!.id;
    crash(a);
    const theirs = screenText('scr_theirs', 'Theirs');
    await platform.fs.writeTextAtomic(`${ROOT}/${path!}`, theirs);

    const b = await openEditor(platform);
    await b.c.restore(b.recovery);
    expect(b.store.docByPath(path!)?.id).toBe('scr_theirs');
    expect(b.store.getDoc(id)?.path).toBe(path!.replace('.screen.json', '-2.screen.json'));
    expect(await b.c.save()).toMatchObject({ complete: true });
    expect((await filesOf(platform))[path!]).toBe(theirs);
    expect(questions()).toEqual([]);
  });

  it('closing without saving is an answer: the next open asks nothing', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    await a.session.forgetUnsaved();
    crash(a);
    const b = await openEditor(platform);
    expect(b.recovery).toEqual([]);
    expect(contentOf(b.store)).toEqual(SAMPLE);
  });

  it('a change that is taken back leaves the autosave', async () => {
    const platform = platformWith();
    const a = await openEditor(platform);
    a.store.apply(setOpacity('scr_home', 0.5));
    await a.session.autosave();
    a.c.undo();
    await a.session.autosave();
    expect(await autosaved(platform)).toEqual([]);
    await outside(a.session);
  });
});
