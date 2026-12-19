/**
 * "Open sample" (07 § 7.2, 07 § 7.21): the bundled golden demo (10 § 10.2), copied into the
 * sample folder before it opens.
 *
 * - The desktop app's sample folder is `samples/DriveDemo` in its app-data folder
 *   (`PlatformServices.dialogs.sampleFolder`). The first "Open sample" copies the whole demo
 *   there; later ones open that copy as it is, with the user's saved changes. To start over from
 *   the shipped demo, delete the folder.
 * - The plain-browser build preloads the demo's documents into memory (`createPlatform`), so only
 *   its binary assets and font are added.
 */
import { STD_FONT_PATH } from '@hmicraft/std-library';

import {
  DRIVE_DEMO_BINARY_PATHS,
  DRIVE_DEMO_FILES,
  DRIVE_DEMO_ROOT,
  installDriveDemoBinaries,
} from '../platform/drive-demo';
import { joinPath, relativePath } from '../platform/paths';
import type { PlatformServices } from '../platform/types';
import { installStdFont } from './std-font';
import { PROJECT_GITIGNORE } from './templates';

const PROJECT_FILE = 'project.hmc.json';

export interface SampleInstall {
  /** Files written now. */
  written: number;
  /** Bundled files that are still missing (assets that could not be loaded). */
  missing: string[];
}

/** The sample's files, relative to its folder: documents, assets, the Inter font, `.gitignore`. */
export function sampleFiles(): string[] {
  return [
    ...Object.keys(DRIVE_DEMO_FILES).map((p) => p.slice(DRIVE_DEMO_ROOT.length + 1)),
    ...DRIVE_DEMO_BINARY_PATHS,
    STD_FONT_PATH,
    '.gitignore',
  ];
}

async function filesIn(platform: PlatformServices, root: string): Promise<Set<string>> {
  const entries = await platform.fs.list(root, { recursive: true }).catch(() => []);
  return new Set(entries.filter((e) => !e.isDir).map((e) => relativePath(root, e.path) ?? ''));
}

/** Adds the demo's binary assets and the Inter font that `root` lacks. Returns the count. */
async function addAssets(
  platform: PlatformServices,
  root: string,
  have: Set<string>,
): Promise<number> {
  let written = await installDriveDemoBinaries(
    (rel, bytes) => platform.fs.writeBinaryAtomic(joinPath(root, rel), bytes),
    (rel) => have.has(rel),
  );
  if (!have.has(STD_FONT_PATH) && (await installStdFont(platform, root))) written++;
  return written;
}

async function result(
  platform: PlatformServices,
  root: string,
  written: number,
): Promise<SampleInstall> {
  const have = await filesIn(platform, root);
  return { written, missing: sampleFiles().filter((rel) => !have.has(rel)) };
}

/**
 * Copies the bundled sample into `root` unless it already holds a project (an earlier copy,
 * opened as it is). `project.hmc.json` is written last, so an interrupted copy is completed by
 * the next call.
 */
export async function installSample(
  platform: PlatformServices,
  root: string,
): Promise<SampleInstall> {
  const have = await filesIn(platform, root);
  if (have.has(PROJECT_FILE)) return result(platform, root, 0);
  let written = 0;
  const docs = Object.entries(DRIVE_DEMO_FILES).map(
    ([path, text]) => [path.slice(DRIVE_DEMO_ROOT.length + 1), text] as const,
  );
  for (const [rel, text] of docs) {
    if (rel === PROJECT_FILE || have.has(rel)) continue;
    await platform.fs.writeTextAtomic(joinPath(root, rel), text);
    written++;
  }
  if (!have.has('.gitignore')) {
    await platform.fs.writeTextAtomic(joinPath(root, '.gitignore'), PROJECT_GITIGNORE);
    written++;
  }
  written += await addAssets(platform, root, have);
  const project = docs.find(([rel]) => rel === PROJECT_FILE);
  if (project) {
    await platform.fs.writeTextAtomic(joinPath(root, PROJECT_FILE), project[1]);
    written++;
  }
  return result(platform, root, written);
}

/** For a sample whose documents are preloaded (the plain-browser build): adds missing assets. */
export async function installSampleAssets(
  platform: PlatformServices,
  root: string,
): Promise<SampleInstall> {
  return result(platform, root, await addAssets(platform, root, await filesIn(platform, root)));
}
