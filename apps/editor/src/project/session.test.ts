import type { Command, JsonObject } from '@hmicraft/model';
import { afterEach, describe, expect, it } from 'vitest';

import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import { modelApi } from '../shell/model-commands';
import { AUTOSAVE_PATH, ProjectSession, type SessionEvent } from './session';

const ROOT = SAMPLE_PROJECT_ROOT;
const HOME = `${ROOT}/screens/home.screen.json`;
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A raw command that sets the root fill of the sample's home screen. */
function setRootFill(fill: string): Command {
  return {
    label: 'Change fill',
    run(draft) {
      const doc = draft.doc('scr_home')!;
      const root = doc.root as JsonObject;
      const props = (root.props ?? {}) as JsonObject;
      props.fill = fill;
      root.props = props;
    },
  };
}

const sessions: ProjectSession[] = [];
async function open(platform: MemoryPlatform) {
  const r = await ProjectSession.open(platform, ROOT, modelApi, {
    autosaveIntervalMs: null,
    now: () => Date.now(),
  });
  sessions.push(r.session);
  return r;
}
afterEach(() => {
  for (const s of sessions.splice(0)) s.dispose();
});

describe('07.2 project lifecycle', () => {
  it('opens only document files and ignores editor-local folders', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    const { session } = await open(platform);
    const paths = session.store.listDocs().map((d) => d.path);
    expect(paths).toContain('project.hmc.json');
    expect(paths).toContain('screens/home.screen.json');
    expect(paths.some((p) => p.startsWith('.hmicraft'))).toBe(false);
    expect(paths).not.toContain('README.txt');
  });

  it('saves dirty documents atomically and becomes clean', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    const { session } = await open(platform);
    session.store.apply(setRootFill('#FF0000FF'));
    expect(session.isDirty()).toBe(true);
    await session.save();
    expect(session.isDirty()).toBe(false);
    expect(await platform.fs.readText(HOME)).toBe(session.store.serialize('scr_home'));
    expect(await platform.fs.readText(HOME)).toContain('#FF0000FF');
  });

  it('ignores watch events caused by its own writes', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    const { session } = await open(platform);
    const events: SessionEvent[] = [];
    session.on((e) => events.push(e));
    session.store.apply(setRootFill('#00FF00FF'));
    await session.save();
    await wait(250);
    await session.flushExternalChanges();
    expect(events.filter((e) => e.type === 'reloaded' || e.type === 'conflict')).toEqual([]);
  });

  it('reloads clean documents changed on disk', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    const { session } = await open(platform);
    const events: SessionEvent[] = [];
    session.on((e) => events.push(e));
    const changed = (await platform.fs.readText(HOME)).replace('"name": "Home"', '"name": "Start"');
    await platform.fs.writeTextAtomic(HOME, changed);
    await wait(10);
    await session.flushExternalChanges();
    expect(events).toContainEqual({ type: 'reloaded', path: 'screens/home.screen.json' });
    expect(session.store.getDoc('scr_home')?.data.name).toBe('Start');
    expect(session.isDirty()).toBe(false);
  });

  it('reports a conflict when a dirty document changes on disk', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    const { session } = await open(platform);
    const events: SessionEvent[] = [];
    session.on((e) => events.push(e));
    session.store.apply(setRootFill('#123456FF'));
    await platform.fs.writeTextAtomic(
      HOME,
      (await platform.fs.readText(HOME)).replace('Home', 'Elsewhere'),
    );
    await wait(10);
    await session.flushExternalChanges();
    expect(events.some((e) => e.type === 'conflict' && e.path === 'screens/home.screen.json')).toBe(
      true,
    );
    await session.takeDiskVersion('screens/home.screen.json');
    expect(session.store.getDoc('scr_home')?.data.name).toBe('Elsewhere');
  });

  it('keeps what can be restored until the user has answered', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    const first = await open(platform);
    first.session.store.apply(setRootFill('#ABCDEFFF'));
    await first.session.autosave();
    first.session.dispose();
    const stored = () => platform.fs.readText(`${ROOT}/${AUTOSAVE_PATH}`);

    // Neither the timer nor a save clears it; closing without an answer asks again next time.
    const second = await open(platform);
    expect(second.recovery).toHaveLength(1);
    await second.session.autosave();
    await second.session.save();
    expect(await stored()).toContain('#ABCDEFFF');
    second.session.dispose();

    const third = await open(platform);
    expect(third.recovery).toHaveLength(1);
    await third.session.discardAutosaves();
    expect(await stored()).not.toContain('#ABCDEFFF');
  });

  it('autosaves dirty documents and offers them for recovery on the next open', async () => {
    const platform = new MemoryPlatform({ files: SAMPLE_PROJECT_FILES });
    const first = await open(platform);
    first.session.store.apply(setRootFill('#ABCDEFFF'));
    await first.session.autosave();
    expect(await platform.fs.readText(`${ROOT}/${AUTOSAVE_PATH}`)).toContain('#ABCDEFFF');
    first.session.dispose();

    // The real file was never written; the next open finds the autosave.
    const second = await open(platform);
    expect(second.recovery.map((r) => r.path)).toEqual(['screens/home.screen.json']);
    second.session.restore(second.recovery, (cands) => ({
      label: 'Restore autosave',
      run(draft) {
        for (const c of cands) {
          const doc = draft.base.docByPath(c.path);
          const target = doc && draft.doc(doc.id);
          if (!target) continue;
          const data = JSON.parse(c.text) as JsonObject;
          for (const k of Object.keys(target)) delete target[k];
          Object.assign(target, data);
        }
      },
    }));
    expect(second.session.store.serialize('scr_home')).toContain('#ABCDEFFF');
    expect(second.session.isDirty()).toBe(true);
  });

  it('opens projects with a newer formatVersion read-only', async () => {
    const files = { ...SAMPLE_PROJECT_FILES };
    files[HOME] = files[HOME]!.replace('"formatVersion": 1', '"formatVersion": 99');
    const platform = new MemoryPlatform({ files });
    const { session, load } = await open(platform);
    expect(load.newerVersionPaths).toEqual(['screens/home.screen.json']);
    expect(session.store.readOnly).toBe(true);
    expect(session.store.apply(setRootFill('#000000FF'))).toBeNull();
  });
});
