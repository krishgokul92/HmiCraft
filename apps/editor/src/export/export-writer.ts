/**
 * Writes a web export (08 § 8.6) into the folder the user picked, through `PlatformServices`
 * (scoped like every other write: the desktop shell only allows the picked folder).
 *
 * The folder must be empty or hold an earlier web export; an earlier export's files that the
 * new one does not have (an old player script, assets no longer used) go to the trash, so the
 * folder ends up with exactly the new files. Asset files are copied by the shell, not passed
 * through the webview.
 */
import { relativePath } from '../platform/paths';
import type { PlatformServices } from '../platform/types';
import { fileSize, type ExportFile } from './web-export';

export class ExportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportError';
  }
}

export interface ExportResult {
  dir: string;
  files: number;
  bytes: number;
  /** Files and folders of an earlier export moved to the trash. */
  removed: number;
}

const MARKER = '{"format":"hmicraft.bundle"';

/** True if `dir` (its listing) holds an earlier web export: a `bundle.json` of ours. */
async function isEarlierExport(platform: PlatformServices, dir: string): Promise<boolean> {
  try {
    const text = await platform.fs.readText(`${dir}/bundle.json`);
    return text.startsWith(MARKER);
  } catch {
    return false;
  }
}

/** Writes `files` into `dir`. Throws `ExportError` for a folder that cannot take the export. */
export async function writeWebExport(
  platform: PlatformServices,
  dir: string,
  files: readonly ExportFile[],
  projectRoot: string,
): Promise<ExportResult> {
  if (relativePath(projectRoot, dir) !== null || relativePath(dir, projectRoot) !== null) {
    throw new ExportError(
      'Choose a folder outside the project: the export must not end up inside it (or contain it).',
    );
  }
  const existing = await platform.fs.list(dir, { recursive: true }).catch(() => []);
  if (existing.length > 0 && !(await isEarlierExport(platform, dir))) {
    throw new ExportError(
      'That folder is not empty. Choose an empty folder, or one that holds an earlier web export.',
    );
  }
  let bytes = 0;
  for (const f of files) {
    const target = `${dir}/${f.path}`;
    if (f.kind === 'text') await platform.fs.writeTextAtomic(target, f.text);
    else if (f.kind === 'bytes') await platform.fs.writeBinaryAtomic(target, f.bytes);
    else await platform.fs.copyFile(f.from, target);
    bytes += fileSize(f);
  }
  // Leftovers of the earlier export: folders the new export does not use, then single files.
  const keep = new Set(files.map((f) => `${dir}/${f.path}`));
  const keptDirs = new Set<string>();
  for (const f of files) {
    const parts = f.path.split('/');
    for (let i = 1; i < parts.length; i++) keptDirs.add(`${dir}/${parts.slice(0, i).join('/')}`);
  }
  const trashed: string[] = [];
  const under = (path: string) => trashed.some((t) => relativePath(t, path) !== null);
  for (const e of [...existing].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (under(e.path)) continue;
    const stale = e.isDir ? !keptDirs.has(e.path) : !keep.has(e.path);
    if (!stale) continue;
    await platform.fs.trash(e.path);
    trashed.push(e.path);
  }
  return { dir, files: files.length, bytes, removed: trashed.length };
}
