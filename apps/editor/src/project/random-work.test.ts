/**
 * 07 § 7.2: random work in the editor (new, rename, move, duplicate, delete, edit, undo, redo,
 * save, crash) while others change the same files and some operations are refused for a while.
 * - No version that somebody else wrote is ever replaced without being loaded or copied first.
 * - Once every question is answered and everything is saved, the files are the documents of the
 *   editor, and a fresh open gives the same project.
 */
import { afterEach, describe, it, vi } from 'vitest';

import type { MemoryPlatform } from '../platform/memory';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import {
  backups,
  caseless,
  closeEditors,
  contentOf,
  crash,
  filesOf,
  openEditor,
  outside,
  platformWith,
  refuse,
  ROOT,
  screenText,
} from './test-project';

/** More seeds for a longer search: `RANDOM_WORK=1-2000`, or `RANDOM_WORK=7,12` for some. */
const SEEDS = (process.env['RANDOM_WORK'] ?? '1-40').split(',').flatMap((range) => {
  const [first = 1, last = first] = range.split('-').map(Number);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
});

const NAMES = ['A', 'B', 'C', 'a', 'media/A', 'Media/b', '/A', 'Home', 'home', 'Now playing'];
const OUTSIDE = ['a', 'b', 'c', 'A', 'media/a', 'Media/b', 'home', 'Home', 'other/a'];

afterEach(() => {
  closeEditors();
  vi.restoreAllMocks();
});

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One project, one user and somebody else; throws with what they did when something is wrong. */
async function work(seed: number): Promise<void> {
  const random = rng(seed);
  const pick = <T>(a: readonly T[]): T => a[Math.floor(random() * a.length)]!;
  const chance = (p: number): boolean => random() < p;
  const log: string[] = [];
  const fail = (why: string): never => {
    throw new Error(`${why}\n  ${log.join('\n  ')}`);
  };

  const make = (): MemoryPlatform =>
    platformWith({
      'screens/a.screen.json': screenText('scr_a', 'A'),
      'screens/media/b.screen.json': screenText('scr_b', 'B'),
    });
  const windows = seed % 2 === 0;
  const platform = windows ? caseless(make()) : make();
  /** Names that differ only in upper and lower case are for a disk that takes them for one. */
  const spelled = (name: string): string => (windows ? name : name.toLowerCase());
  const at = (path: string): string => `${ROOT}/${path}`;

  /** The disk as others see it; the session's calls are watched, and refused now and then. */
  const disk = { fs: { ...platform.fs } };
  const byOthers = async (what: string, change: Promise<void>): Promise<void> => {
    log.push(`others: ${what}`);
    // The editor may have moved the file at this very moment.
    await change.catch((error: unknown) => log.push(`  ${String(error)}`));
  };
  // What the session may replace: versions that it wrote or loaded, or that are in the backup.
  const known = new Set<string>(Object.values(await filesOf(disk)));
  const read = (path: string): Promise<string | null> => disk.fs.readText(path).catch(() => null);
  const mayReplace = async (path: string): Promise<void> => {
    const text = path.includes('/.hmicraft/') ? null : await read(path);
    if (text !== null && !known.has(text) && !Object.values(await backups(disk)).includes(text))
      log.push(`LOST: ${path.slice(ROOT.length + 1)} = ${text}`);
  };
  platform.fs.writeTextAtomic = async (path, text) => {
    await mayReplace(path);
    known.add(text);
    return disk.fs.writeTextAtomic(path, text);
  };
  platform.fs.rename = async (from, to) => {
    if (from.toLowerCase() !== to.toLowerCase()) await mayReplace(to);
    return disk.fs.rename(from, to);
  };

  const loaded = (store = e.store): void => {
    for (const text of Object.values(contentOf(store))) known.add(text);
  };
  const start = async (): Promise<Awaited<ReturnType<typeof openEditor>>> => {
    const editor = await openEditor(platform);
    editor.session.on((x) => {
      log.push(`  ${JSON.stringify(x).slice(0, 150)}`);
      if (x.type === 'reloaded') loaded(editor.store);
    });
    return editor;
  };
  let e = await start();
  /** After the last answer the editor goes on with a save by itself. */
  const idle = async (): Promise<void> => {
    const session = e.session as unknown as { lastWork: Promise<unknown> };
    for (let last; last !== session.lastWork;) await (last = session.lastWork);
  };
  let faults: (() => void)[] = [];

  const userStep = (): void => {
    const { c, store } = e;
    const hosts = [...store.listDocs('screen'), ...store.listDocs('component')];
    const doc = hosts.length > 0 ? pick(hosts) : undefined;
    const n = Math.floor(random() * 12);
    if (n === 0) {
      c.newDocument(pick(['screen', 'component'] as const));
      log.push('new');
    } else if (n <= 3 && doc) {
      const name = spelled(pick(NAMES));
      const why = c.commitRename(doc.id, name);
      log.push(`rename ${doc.path} to ${name}: ${why ?? store.getDoc(doc.id)!.path}`);
    } else if (n === 4 && doc) {
      c.duplicateDocument(doc.id);
      log.push(`duplicate ${doc.path}`);
    } else if (n === 5 && doc) {
      store.apply(M.deleteDocument(doc.id));
      log.push(`delete ${doc.path}`);
    } else if (n <= 8 && doc) {
      const root = (doc.data.root as { id: string }).id;
      const value = Math.round(random() * 1e6) / 1e6;
      store.apply(M.setProps(doc.id, [{ nodeId: root, prop: 'opacity', value }], 'Edit'));
      log.push(`edit ${doc.path} ${value}`);
    } else if (n <= 10) {
      c.undo();
      log.push('undo');
    } else {
      c.redo();
      log.push('redo');
    }
  };

  const othersStep = async (): Promise<void> => {
    const files = Object.entries(await filesOf(disk)).filter(([p]) => p.startsWith('screens/'));
    if (files.length === 0) return;
    const [path, text] = pick(files);
    const to = `screens/${spelled(pick(OUTSIDE))}.screen.json`;
    const free = (await read(at(to))) === null;
    const n = Math.floor(random() * 9);
    const changed = text.replace(/("name": )"[^"]*"/, `$1"Theirs ${Math.floor(random() * 1e9)}"`);
    if (n <= 2) await byOthers(`change ${path}`, disk.fs.writeTextAtomic(at(path), changed));
    else if (n === 3) await byOthers(`delete ${path}`, disk.fs.trash(at(path)));
    else if (n === 4 && free)
      await byOthers(`move ${path} to ${to}`, disk.fs.rename(at(path), at(to)));
    else if (n === 5 && free)
      await byOthers(`copy ${path} to ${to}`, disk.fs.writeTextAtomic(at(to), text));
    else if (n === 6)
      await byOthers(
        `break ${path}`,
        disk.fs.writeTextAtomic(at(path), `<<<<<<< HEAD\n${changed}`),
      );
    else if (n === 7) {
      const [other, there] = pick(files);
      await byOthers(`swap ${path} and ${other}`, disk.fs.writeTextAtomic(at(path), there));
      await disk.fs.writeTextAtomic(at(other), text).catch(() => undefined);
    } else if (n === 8 && path.split('/').length > 2) {
      const folder = path.slice(0, path.lastIndexOf('/'));
      const next = `screens/${spelled(pick(['media', 'Media', 'driver', 'other']))}`;
      const taken = (await disk.fs.list(ROOT, { recursive: true })).some(
        (x) => x.path.toLowerCase() === at(next).toLowerCase(),
      );
      if (!taken)
        await byOthers(
          `rename the folder ${folder} to ${next}`,
          disk.fs.rename(at(folder), at(next)),
        );
    }
  };

  const answer = async (later: boolean): Promise<void> => {
    for (const q of [...useEditor.getState().conflicts]) {
      const n = random();
      if (later && n < 0.2) {
        log.push(`${q.path}: later`);
        e.c.decideLater(q.path);
      } else if (n < 0.6 && q.problem === null) {
        log.push(`${q.path}: take the version on disk`);
        await e.c.takeDisk(q.path);
      } else {
        log.push(`${q.path}: keep mine`);
        e.c.keepMine(q.path, q.diskText);
      }
      await idle();
      loaded();
    }
  };

  const look = async (): Promise<void> => {
    await outside(e.session);
    loaded();
  };

  /** Copies and broken files are reported. Others remove them; false when there are none left. */
  const tidy = async (): Promise<boolean> => {
    await look();
    await idle();
    const bad = Object.keys(await filesOf(disk)).filter((p) => e.store.unreadable(p) !== undefined);
    for (const path of bad) await byOthers(`remove ${path}`, disk.fs.trash(at(path)));
    if (bad.length > 0) await look();
    return bad.length > 0;
  };

  /**
   * Everything works again, every question is answered and everything saved: compares. What is on
   * disk then is a document of the editor, or was reported.
   */
  const settle = async (): Promise<void> => {
    log.push('settle');
    for (const end of faults.splice(0)) end();
    await idle();
    // As every half a minute: files that could not be read are tried again.
    (e.session as unknown as { retryUnreadable(): void }).retryUnreadable();
    for (let i = 0; ; i++) {
      const tidied = await tidy();
      await answer(false);
      const { complete } = await e.c.save();
      loaded();
      if (complete && !tidied && !(await tidy()) && !e.session.isDirty()) break;
      if (i === 8) {
        const { conflicts, toasts } = useEditor.getState();
        fail(`not saved: ${e.session.isDirty()} ${JSON.stringify([conflicts, toasts])}`);
      }
    }
    if (e.session.isDirty()) fail(`dirty after the save: ${e.store.dirtyDocs().join()}`);
    const files = await filesOf(disk);
    const docs = contentOf(e.store);
    const different = [...new Set([...Object.keys(files), ...Object.keys(docs)])]
      .sort()
      .filter((path) => files[path] !== docs[path])
      .map((path) => `${path} on disk: ${files[path]}\n  in the editor: ${docs[path]}`);
    if (different.length > 0) fail(different.join('\n  '));
    const errors = e.store
      .validate()
      .filter((p) => p.code.startsWith('parse.') || p.code.startsWith('load.'));
    if (errors.length > 0) fail(`problems ${JSON.stringify(errors)}`);
    const lost = log.find((l) => l.startsWith('LOST'));
    if (lost !== undefined) fail(lost);
    const editor = useEditor.getState().session;
    const fresh = await openEditor(platform);
    if (fresh.load.problems.length > 0 || fresh.recovery.length > 0)
      fail(`fresh open: ${JSON.stringify([fresh.load.problems, fresh.recovery])}`);
    if (JSON.stringify(contentOf(fresh.store)) !== JSON.stringify(docs)) fail('fresh open differs');
    crash(fresh);
    useEditor.getState().setSession(editor);
  };

  for (let i = 0; i < 50; i++) {
    const n = random();
    if (n < 0.45) userStep();
    else if (n < 0.62) await othersStep();
    else if (n < 0.72) await look();
    else if (n < 0.8) await answer(true);
    else if (n < 0.84) {
      const op = pick(['writeTextAtomic', 'trash', 'rename', 'readText'] as const);
      const name = pick(['a.screen.json', 'home.screen.json', 'b.screen.json', '.screen.json']);
      log.push(`refuse ${op} ${name}`);
      faults.push(refuse(platform, op, name));
    } else if (n < 0.87) {
      log.push('it works again');
      for (const end of faults.splice(0)) end();
    } else if (n < 0.95) {
      log.push('save');
      const saving = e.c.save();
      if (chance(0.4)) {
        await Promise.resolve();
        userStep();
      }
      await saving;
      loaded();
    } else if (n < 0.97 && faults.length === 0) {
      await e.session.autosave();
      log.push('crash');
      crash(e);
      useEditor.setState({ conflicts: [], recovery: [] });
      e = await start();
      loaded();
      const chosen = e.recovery.filter(() => chance(0.8));
      log.push(`restore ${chosen.map((r) => r.path).join(' ')} of ${e.recovery.length}`);
      await e.c.restore(chosen);
    } else await settle();
  }
  await settle();
  faults = [];
}

describe('07.2 random work', () => {
  it('loses nothing, and the files are the documents', async () => {
    // Pauses before another try would only make this slow.
    const wait = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) =>
      wait(fn, (ms ?? 0) >= 60 && (ms ?? 0) <= 600 ? 0 : ms)) as typeof setTimeout);
    const failures: string[] = [];
    for (const seed of SEEDS) {
      await work(seed).catch((e: unknown) => failures.push(`Seed ${seed}: ${String(e)}`));
      closeEditors();
    }
    if (failures.length > 0) throw new Error(failures.join('\n\n'));
  }, 600_000);
});
