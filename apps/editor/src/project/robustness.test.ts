/**
 * 10 § 10.3 "Robustness" with the in-memory platform and the real golden demo
 * (`samples/drive-demo`):
 *
 * - corrupt, missing and newer-version documents open without crashing, are reported with the
 *   right problem codes, and Play still runs (04 § 4.6 "Validation never blocks loading");
 * - killing the editor mid-edit loses at most the autosave interval (30 s), and the next open
 *   offers the autosaved work for recovery (07 § 7.2, 09 § 9.6 "Reliability");
 * - a migrated project's original files are backed up before the first save (04 § 4.5).
 */
import {
  createMigrationRegistry,
  loadProject,
  type Command,
  type DocKind,
  type JsonObject,
} from '@hmicraft/model';
import { NullRenderBackend } from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import type { DeviceProfile } from '@hmicraft/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DRIVE_DEMO_FILES, DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { MemoryPlatform } from '../platform/memory';
import * as M from '../shell/model-commands';
import {
  AUTOSAVE_INTERVAL_MS,
  AUTOSAVE_PATH,
  BACKUP_DIR,
  ProjectSession,
  type ModelApi,
  type SessionEvent,
} from './session';

const ROOT = DRIVE_DEMO_ROOT;
const abs = (rel: string): string => `${ROOT}/${rel}`;
const HOME = 'screens/home.screen.json';
const BUTTON = 'components/std/button.component.json';

/** Virtual clock shared by the platform (file mtimes) and the session (autosave stamps). */
let clock = 1_800_000_000_000;
const now = (): number => clock;

function demoFiles(change: (files: Record<string, string>) => void = () => {}) {
  const files = { ...DRIVE_DEMO_FILES };
  change(files);
  return files;
}

const sessions: ProjectSession[] = [];
async function open(
  platform: MemoryPlatform,
  opts: { autosaveIntervalMs?: number | null; model?: ModelApi } = {},
) {
  const r = await ProjectSession.open(platform, ROOT, opts.model ?? M.modelApi, {
    now,
    autosaveIntervalMs: opts.autosaveIntervalMs === undefined ? null : opts.autosaveIntervalMs,
  });
  sessions.push(r.session);
  return r;
}

afterEach(() => {
  for (const s of sessions.splice(0)) s.dispose();
  vi.useRealTimers();
});

/** Sets the speed text of the Home screen's root (a raw command, like an Inspector edit). */
function setHomeName(name: string): Command {
  return {
    label: 'Rename',
    run(draft) {
      const doc = draft.doc('scr_home')!;
      doc['name'] = name;
    },
  };
}

/** Builds the Play bundle like the editor and runs it headless for a few frames. */
function playHeadless(session: ProjectSession): { errors: string[]; frames: number } {
  const store = session.store;
  const bundle = M.bundle(store, (doc) => `memory:${doc.path}`);
  const project = bundle.project as unknown as {
    deviceProfiles: DeviceProfile[];
    defaultLocale: string;
    defaultTheme: string;
  };
  const player = createPlayer();
  const errors: string[] = [];
  player.onLog((e) => {
    if (e.level === 'error') errors.push(e.message);
  });
  const backend = new NullRenderBackend();
  player.load(bundle, {
    mode: 'play',
    deviceProfile: project.deviceProfiles[0] as DeviceProfile,
    locale: project.defaultLocale,
    theme: project.defaultTheme,
    seed: 0,
    backend,
  });
  let frames = 0;
  for (let i = 0; i < 30; i++) {
    player.step(16);
    frames++;
  }
  player.dispose();
  return { errors, frames };
}

describe('10.3 corrupt, missing and newer-version documents (04.6, 04.5)', () => {
  it('04.6 the intact golden demo opens with no load problems and plays', async () => {
    const { session, load } = await open(new MemoryPlatform({ files: demoFiles() }));
    expect(load.problems).toEqual([]);
    expect(session.problems(load).filter((p) => p.severity === 'error')).toEqual([]);
    expect(playHeadless(session)).toEqual({ errors: [], frames: 30 });
  });

  it.each([
    ['truncated', (t: string) => t.slice(0, Math.floor(t.length / 2)), 'parse.invalidJson'],
    ['empty', () => '', 'parse.invalidJson'],
    ['binary garbage', () => '\u0000\u0001PK\u0003\u0004��', 'parse.invalidJson'],
    ['a trailing comma', (t: string) => t.replace(/\n}\n$/, ',\n}\n'), 'parse.invalidJson'],
    ['not an object', () => '[1, 2, 3]\n', 'format.missing'],
    ['nested 100,000 deep', () => '['.repeat(100_000), 'parse.invalidJson'],
  ])(
    '04.6 a %s screen is reported; the rest of the project opens and plays',
    async (_, mangle, code) => {
      const platform = new MemoryPlatform({
        files: demoFiles((f) => {
          f[abs(HOME)] = mangle(f[abs(HOME)] as string);
        }),
      });
      const { session, load } = await open(platform);
      expect(load.problems.map((p) => [p.code, p.file])).toEqual([[code, HOME]]);
      if (code === 'parse.invalidJson') {
        expect(load.problems[0]).toMatchObject({
          severity: 'error',
          line: expect.any(Number),
          column: expect.any(Number),
        });
      }
      // Everything else is loaded; references to the broken document are reported, not thrown.
      expect(session.store.getDoc('scr_home')).toBeUndefined();
      expect(session.store.getDoc('scr_shell')).toBeDefined();
      const problems = session.problems(load);
      expect(problems.some((p) => p.code === 'ref.unknownDoc' && p.docId === 'scr_shell')).toBe(
        true,
      );
      // Play still starts: the shell shows, the missing page is reported in the Console.
      expect(playHeadless(session).frames).toBe(30);
      // The rest of the project can still be edited and saved.
      session.store.apply(
        M.setProps('scr_shell', [{ nodeId: 'n_root', prop: 'opacity', value: 0.5 }], 'Edit'),
      );
      await session.save();
      expect(await platform.fs.readText(abs('screens/shell.screen.json'))).toContain(
        '"opacity": 0.5',
      );
      // The broken file is never overwritten.
      expect(await platform.fs.readText(abs(HOME))).toBe(
        mangle(DRIVE_DEMO_FILES[abs(HOME)] as string),
      );
    },
  );

  it('04.6 a document that breaks the schema is loaded and reported (layer 2)', async () => {
    const platform = new MemoryPlatform({
      files: demoFiles((f) => {
        f[abs(HOME)] = (f[abs(HOME)] as string).replace('"root": {', '"rooot": {');
      }),
    });
    const { session, load } = await open(platform);
    expect(load.problems).toEqual([]);
    const codes = session
      .problems(load)
      .filter((p) => p.docId === 'scr_home')
      .map((p) => p.code);
    expect(codes).toContain('schema.required');
    expect(playHeadless(session).frames).toBe(30);
  });

  it('04.6 a missing component or screen is reported as ref.unknownDoc and Play still runs', async () => {
    const platform = new MemoryPlatform({
      files: demoFiles((f) => {
        delete f[abs(BUTTON)];
        delete f[abs('screens/settings.screen.json')];
      }),
    });
    const { session, load } = await open(platform);
    expect(load.problems).toEqual([]);
    const unknown = session.problems(load).filter((p) => p.code === 'ref.unknownDoc');
    expect(unknown.length).toBeGreaterThan(0);
    expect(new Set(unknown.map((p) => p.severity))).toEqual(new Set(['error']));
    expect(playHeadless(session).frames).toBe(30);
  });

  it('04.6 a folder without project.hmc.json opens without crashing (the editor says so)', async () => {
    const platform = new MemoryPlatform({
      files: demoFiles((f) => {
        delete f[abs('project.hmc.json')];
      }),
    });
    const { session, load } = await open(platform);
    expect(load.problems).toEqual([]);
    expect(session.store.listDocs('project')).toEqual([]);
    expect(() => session.problems(load)).not.toThrow();
  });

  it('04.5 a newer-version document opens the project read-only and is reported', async () => {
    const platform = new MemoryPlatform({
      files: demoFiles((f) => {
        f[abs(HOME)] = (f[abs(HOME)] as string).replace('"formatVersion": 1', '"formatVersion": 2');
      }),
    });
    const { session, load } = await open(platform);
    expect(load.newerVersionPaths).toEqual([HOME]);
    expect(session.store.readOnly).toBe(true);
    expect(
      session
        .problems(load)
        .filter((p) => p.docId === 'scr_home')
        .map((p) => p.code),
    ).toEqual(['format.unsupportedVersion']);
    const events: SessionEvent[] = [];
    session.on((e) => events.push(e));
    expect(session.store.apply(setHomeName('Changed'))).toBeNull();
    await session.save();
    expect(events.map((e) => e.type)).toEqual(['error']);
    expect(await platform.fs.readText(abs(HOME))).toBe(
      DRIVE_DEMO_FILES[abs(HOME)]?.replace('"formatVersion": 1', '"formatVersion": 2'),
    );
    // Play still works on a read-only project.
    expect(playHeadless(session).frames).toBe(30);
  });

  it('07.2 a corrupt autosave file is ignored on open', async () => {
    const platform = new MemoryPlatform({
      files: demoFiles((f) => {
        f[abs(AUTOSAVE_PATH)] = '{"savedAtMs": 1, "docs": ';
      }),
    });
    const { recovery, load } = await open(platform);
    expect(recovery).toEqual([]);
    expect(load.problems).toEqual([]);
  });
});

describe('10.3 killing the editor mid-edit loses at most 30 s (07.2, 09.6)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  });

  /** Advances the virtual clock and the fake timers together. */
  async function advance(ms: number): Promise<void> {
    const step = 1000;
    for (let done = 0; done < ms; done += step) {
      const d = Math.min(step, ms - done);
      clock += d;
      await vi.advanceTimersByTimeAsync(d);
    }
  }

  async function autosavedName(platform: MemoryPlatform): Promise<string | null> {
    try {
      const file = JSON.parse(await platform.fs.readText(abs(AUTOSAVE_PATH))) as {
        docs: Record<string, string>;
      };
      const text = file.docs[HOME];
      return text === undefined ? null : String((JSON.parse(text) as JsonObject)['name']);
    } catch {
      return null;
    }
  }

  it('07.2 the autosave interval is 30 s', () => {
    expect(AUTOSAVE_INTERVAL_MS).toBe(30_000);
  });

  it('07.2 autosave runs every 30 s; a kill loses only the edits since the last tick; recovery is offered', async () => {
    const platform = new MemoryPlatform({ files: demoFiles(), now });
    const { session } = await open(platform, { autosaveIntervalMs: AUTOSAVE_INTERVAL_MS });

    // An edit right after opening is in the autosave by the first tick, 30 s later, not before.
    session.store.apply(setHomeName('First edit'));
    await advance(29_000);
    expect(await autosavedName(platform)).toBeNull();
    await advance(1_000);
    expect(await autosavedName(platform)).toBe('First edit');

    // Edits at any point of the next period reach the autosave at the next tick.
    for (const [offset, name] of [
      [1_000, 'Second edit'],
      [29_000, 'Third edit'],
    ] as const) {
      await advance(offset);
      session.store.apply(setHomeName(name));
      await advance(30_000 - offset);
      expect(await autosavedName(platform)).toBe(name);
    }

    // The real file was never written.
    expect(await platform.fs.readText(abs(HOME))).toBe(DRIVE_DEMO_FILES[abs(HOME)]);

    // An edit 20 s before the kill is lost (20 s < 30 s); everything before the last tick is not.
    await advance(10_000);
    session.store.apply(setHomeName('Lost edit'));
    await advance(20_000 - 1);
    session.dispose(); // the process dies: no save, no further autosave
    await advance(60_000);
    expect(await autosavedName(platform)).toBe('Third edit');

    // The next open offers the autosaved work.
    const second = await open(platform);
    expect(second.recovery.map((r) => r.path)).toEqual([HOME]);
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
    expect(second.session.store.getDoc('scr_home')?.data['name']).toBe('Third edit');
    expect(second.session.isDirty()).toBe(true);
  });

  it('07.2 after a save the autosave is cleared, so the next open offers nothing', async () => {
    const platform = new MemoryPlatform({ files: demoFiles(), now });
    const { session } = await open(platform, { autosaveIntervalMs: AUTOSAVE_INTERVAL_MS });
    session.store.apply(setHomeName('Saved edit'));
    await advance(30_000);
    expect(await autosavedName(platform)).toBe('Saved edit');
    await session.save();
    expect(await autosavedName(platform)).toBeNull();
    session.dispose();
    const second = await open(platform);
    expect(second.recovery).toEqual([]);
    expect(second.session.store.getDoc('scr_home')?.data['name']).toBe('Saved edit');
  });

  it('07.2 a file saved on disk after the autosave wins: no recovery offered', async () => {
    const platform = new MemoryPlatform({ files: demoFiles(), now });
    const { session } = await open(platform, { autosaveIntervalMs: AUTOSAVE_INTERVAL_MS });
    session.store.apply(setHomeName('Autosaved'));
    await advance(30_000);
    session.dispose();
    await advance(5_000);
    // Someone else (another editor, git) writes the file after the autosave.
    await platform.fs.writeTextAtomic(
      abs(HOME),
      (DRIVE_DEMO_FILES[abs(HOME)] as string).replace('"name": "Home"', '"name": "External"'),
    );
    const second = await open(platform);
    expect(second.recovery).toEqual([]);
  });
});

describe('04.5 migrated projects are backed up before the first save', () => {
  /** The editor's model API with a fake v0 → v1 step for screens (`title` → `name`). */
  const migratingModel: ModelApi = {
    ...M.modelApi,
    loadProject(files) {
      const registry = createMigrationRegistry();
      registry.register('screen' as DocKind, 0, (d) => {
        const { title, ...rest } = d;
        return { ...rest, name: typeof title === 'string' ? title : 'Untitled' };
      });
      return loadProject(files, { migrations: registry });
    },
  };

  it('04.5 the original files go to .hmicraft/backup/<timestamp>/ once, before writing', async () => {
    const legacy = (DRIVE_DEMO_FILES[abs(HOME)] as string)
      .replace('"formatVersion": 1', '"formatVersion": 0')
      .replace('"name": "Home"', '"title": "Home"');
    const platform = new MemoryPlatform({
      files: demoFiles((f) => {
        f[abs(HOME)] = legacy;
      }),
      now,
    });
    const { session, load } = await open(platform, { model: migratingModel });
    expect(load.migratedDocIds).toEqual(['scr_home']);
    expect(load.problems).toEqual([]);
    expect(session.isDirty()).toBe(true);
    const events: SessionEvent[] = [];
    session.on((e) => events.push(e));

    await session.save();
    const stamp = new Date(clock).toISOString().replace(/:/g, '-');
    const dir = `${BACKUP_DIR}/${stamp}`;
    expect(events.map((e) => e.type)).toEqual(['backup', 'saved']);
    expect(events[0]).toEqual({ type: 'backup', dir, count: 1 });
    expect(await platform.fs.readText(abs(`${dir}/${HOME}`))).toBe(legacy);
    const saved = JSON.parse(await platform.fs.readText(abs(HOME))) as JsonObject;
    expect(saved['formatVersion']).toBe(1);
    expect(saved['name']).toBe('Home');

    // Later saves do not back up again.
    clock += 60_000;
    session.store.apply(setHomeName('Later'));
    await session.save();
    expect(events.filter((e) => e.type === 'backup')).toHaveLength(1);
    const backups = await platform.fs.list(abs(BACKUP_DIR), { recursive: false });
    expect(backups.map((e) => e.name)).toEqual([stamp]);
  });

  it('04.5 a scene of format 1 is upgraded on open: its lamp is turned, the original backed up', async () => {
    const SCENE = 'scenes/car.scene3d.json';
    const scene = JSON.parse(DRIVE_DEMO_FILES[abs(SCENE)] as string) as JsonObject;
    const sun = ((scene['root'] as JsonObject)['children'] as JsonObject[]).find(
      (c) => c['id'] === 'n_sun',
    ) as JsonObject;
    sun['props'] = { rotation: [-50, 30, 0], intensity: 2.5, castShadow: true };
    const legacy = `${JSON.stringify({ ...scene, formatVersion: 1 }, null, 2)}\n`;
    const platform = new MemoryPlatform({
      files: demoFiles((f) => {
        f[abs(SCENE)] = legacy;
      }),
      now,
    });
    const { session, load } = await open(platform);
    expect(load.migratedDocIds).toEqual(['s3d_car']);
    const events: SessionEvent[] = [];
    session.on((e) => events.push(e));
    await session.save();
    expect(events.map((e) => e.type)).toEqual(['backup', 'saved']);
    const dir = `${BACKUP_DIR}/${new Date(clock).toISOString().replace(/:/g, '-')}`;
    expect(await platform.fs.readText(abs(`${dir}/${SCENE}`))).toBe(legacy);
    // Saved as the sample has it: the sample was converted with the same step.
    expect(await platform.fs.readText(abs(SCENE))).toBe(DRIVE_DEMO_FILES[abs(SCENE)]);
  });

  it('04.5 an unmigrated project writes no backup', async () => {
    const platform = new MemoryPlatform({ files: demoFiles(), now });
    const { session } = await open(platform);
    const events: SessionEvent[] = [];
    session.on((e) => events.push(e));
    session.store.apply(setHomeName('Edited'));
    await session.save();
    expect(events.map((e) => e.type)).toEqual(['saved']);
    await expect(platform.fs.list(abs(BACKUP_DIR), { recursive: false })).rejects.toThrow();
  });
});
