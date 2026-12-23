/** For tests: a project open in the editor, and what became of its files. */
import { joinPath } from '../platform/paths';
import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import type { PlatformServices } from '../platform/types';
import { EditorController } from '../shell/editor-controller';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { AUTOSAVE_PATH, ProjectSession } from './session';

export const ROOT = SAMPLE_PROJECT_ROOT;
export const HOME = 'screens/home.screen.json';

/** The sample's files as HmiCraft writes them, by project-relative path. */
export const SAMPLE: Readonly<Record<string, string>> = (() => {
  const files = Object.entries(SAMPLE_PROJECT_FILES)
    .map(([path, text]) => ({ path: path.slice(ROOT.length + 1), text }))
    .filter((f) => M.modelApi.classifyDocument(f.path) !== null);
  const { store } = M.modelApi.loadProject(files);
  return Object.fromEntries(store.listDocs().map((d) => [d.path, store.serialize(d.id)]));
})();

/** A platform with the sample project plus these files (project-relative paths). */
export function platformWith(
  files: Readonly<Record<string, string>> = {},
  options: ConstructorParameters<typeof MemoryPlatform>[0] = {},
): MemoryPlatform {
  const all = Object.entries({ ...SAMPLE, ...files });
  return new MemoryPlatform({
    ...options,
    files: { ...options.files, ...Object.fromEntries(all.map(([p, t]) => [`${ROOT}/${p}`, t])) },
  });
}

/** The sample's Home screen as another document. */
export function screenText(id: string, name: string): string {
  const home = JSON.parse(SAMPLE[HOME]!) as Record<string, unknown>;
  return M.serialize('screen', { ...home, id, name } as never);
}

const open: EditorController[] = [];

export async function openEditor(platform: PlatformServices, root = ROOT) {
  const { session, recovery, load } = await ProjectSession.open(platform, root, M.modelApi, {
    autosaveIntervalMs: null,
  });
  useEditor.getState().setSession(session);
  const c = new EditorController(session, () => {});
  open.push(c);
  return { c, session, store: session.store, recovery, load };
}

/** Ends an editor as a crash does: nothing is saved, asked or tidied up. */
export function crash({ c }: { c: EditorController }): void {
  open.splice(open.indexOf(c), 1);
  c.dispose();
}

/** For `afterEach`. */
export function closeEditors(): void {
  for (const c of open.splice(0)) c.dispose();
  useEditor.getState().setSession(null);
  useEditor.setState({ toasts: [], conflicts: [], recovery: [] });
}

/** The messages since the last call. */
export function toasts(): string[] {
  const texts = useEditor.getState().toasts.map((t) => `${t.kind}: ${t.text}`);
  useEditor.setState({ toasts: [] });
  return texts;
}

/** The files that HmiCraft asks about. */
export const questions = (): string[] => useEditor.getState().conflicts.map((c) => c.path);

/** Lets the watcher speak and the session follow. */
export async function outside(session: ProjectSession): Promise<void> {
  await new Promise((r) => setTimeout(r, 5));
  await session.flushExternalChanges();
}

export const setOpacity = (docId: string, value: number) =>
  M.setProps(docId, [{ nodeId: 'n_root', prop: 'opacity', value }], 'Edit');

/** The project's document files, without those in `.hmicraft/`, by project-relative path. */
export async function filesOf(
  platform: Pick<PlatformServices, 'fs'>,
  root = ROOT,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await platform.fs.list(root, { recursive: true })) {
    const rel = e.path.slice(root.length + 1);
    if (e.isDir || M.modelApi.classifyDocument(rel) === null) continue;
    // The editor may have moved it since the folder was listed.
    const text = await platform.fs.readText(e.path).catch(() => null);
    if (text !== null) out[rel] = text;
  }
  return out;
}

export async function screensOf(platform: PlatformServices, root = ROOT): Promise<string[]> {
  return Object.keys(await filesOf(platform, root))
    .filter((p) => p.startsWith('screens/'))
    .sort();
}

/** The copies in `.hmicraft/backup/<time>/`, by project-relative path. */
export async function backups(
  platform: Pick<PlatformServices, 'fs'>,
  root = ROOT,
): Promise<Record<string, string>> {
  const folder = joinPath(root, '.hmicraft/backup');
  const out: Record<string, string> = {};
  const entries = await platform.fs.list(folder, { recursive: true }).catch(() => []);
  for (const e of entries) {
    if (e.isDir) continue;
    const rel = e.path.slice(folder.length + 1);
    out[rel.slice(rel.indexOf('/') + 1)] = await platform.fs.readText(e.path);
  }
  return out;
}

/** What the autosave file holds: the paths of changed documents, and the ids of deleted ones. */
export async function autosaved(platform: PlatformServices, root = ROOT): Promise<string[]> {
  const text = await platform.fs.readText(joinPath(root, AUTOSAVE_PATH));
  const { docs, removed = [] } = JSON.parse(text) as { docs: object; removed?: string[] };
  return [...Object.keys(docs), ...removed];
}

/** What the project is, for comparing: every document with its path and content. */
export function contentOf(store: ProjectSession['store']): Record<string, string> {
  return Object.fromEntries(store.listDocs().map((d) => [d.path, store.serialize(d.id)]));
}

/** `git merge` leaves such a file behind when a line was changed on both sides. */
export function withConflictMarks(text: string, line: string, other: string): string {
  const out = text.replace(line, `<<<<<<< HEAD\n${line}\n=======\n${other}\n>>>>>>> main`);
  if (out === text) throw new Error(`No line "${line}"`);
  return out;
}

const there = (entries: readonly { path: string }[], path: string): boolean =>
  entries.some((e) => e.path === path);

/** Makes `Home` and `home` one file, as they are on Windows. */
export function caseless(platform: MemoryPlatform): MemoryPlatform {
  const real = { ...platform.fs };
  /** The path as it is spelled on disk, as far as it is there. */
  const spell = async (path: string): Promise<string> => {
    const names = new Map<string, string>();
    for (const e of await real.list('/', { recursive: true }))
      names.set(e.path.toLowerCase(), e.path);
    let out = '';
    for (const name of path.split('/').slice(1)) {
      const next = `${out}/${name}`;
      out = names.get(next.toLowerCase()) ?? next;
    }
    return out;
  };
  Object.assign(platform.fs, {
    readText: async (p: string) => real.readText(await spell(p)),
    writeTextAtomic: async (p: string, text: string) => real.writeTextAtomic(await spell(p), text),
    trash: async (p: string) => real.trash(await spell(p)),
    list: async (p: string, o: { recursive: boolean }) => real.list(await spell(p), o),
    rename: async (from: string, to: string) => {
      const [a, b] = [await spell(from), await spell(to)];
      // The file gets the new spelling, in a folder that keeps its own.
      const target = `${b.slice(0, b.lastIndexOf('/') + 1)}${to.slice(to.lastIndexOf('/') + 1)}`;
      if (a !== b && b !== target && there(await real.list('/', { recursive: true }), b)) {
        await real.trash(b);
        platform.trashed.delete(b); // replaced, not in the trash
      }
      await real.rename(a, target);
    },
  });
  return platform;
}

/** Refuses an operation on files whose path ends in `path` until the returned function is called. */
export function refuse(
  platform: PlatformServices,
  op: 'writeTextAtomic' | 'readText' | 'trash' | 'rename',
  path: string,
  why = 'The process cannot access the file because it is being used by another process. (os error 32)',
): () => void {
  const fs = platform.fs as unknown as Record<string, (...a: string[]) => Promise<unknown>>;
  const real = fs[op]!;
  let refusing = true;
  fs[op] = (...args) =>
    refusing && args.some((a) => a.endsWith(path)) ? Promise.reject(why) : real(...args);
  return () => {
    refusing = false;
  };
}
