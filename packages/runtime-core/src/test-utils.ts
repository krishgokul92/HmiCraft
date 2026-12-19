/**
 * Test helpers: in-memory bundles and fixture-file access (`@hmicraft/runtime-core/test-utils`).
 * Node only (excluded from the package's main tsconfig). A player for them: `loadPlayer` of
 * `@hmicraft/logic-native`'s tests.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { DeviceProfile } from '@hmicraft/schema';

import type { Bundle } from './player';

/** Root of the @hmicraft/runtime-core package. */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Root of the repository. */
export const REPO_ROOT = resolve(PACKAGE_ROOT, '../..');
/** The conformance suite (09 § 9.5). */
export const CONFORMANCE_DIR = join(REPO_ROOT, 'conformance');
/** Docs/spec. */
export const SPEC_DIR = join(REPO_ROOT, 'Docs/spec');

/** Reads and parses a JSON file. */
export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/** Files under `dir`, recursively, as paths relative to it with forward slashes, sorted. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full).replace(/\\/g, '/'));
    }
  };
  walk(dir);
  return out;
}

type Json = Record<string, unknown>;

/** A 2D node for tests. */
export function node(
  id: string,
  type: string,
  props: Json = {},
  children?: Json[],
  extra: Json = {},
): Json {
  const n: Json = { id, type, name: id, ...extra };
  if (Object.keys(props).length > 0) n['props'] = props;
  if (children !== undefined) n['children'] = children;
  return n;
}

/** A device profile for tests. */
export function device(width: number, height: number): DeviceProfile {
  return { id: 'dev_test', name: 'Test', width, height, class: 'desktop' };
}

/** A project document for tests. */
export function project(extra: Json = {}): Json {
  return {
    format: 'hmicraft.project',
    formatVersion: 1,
    id: 'prj_test',
    name: 'Test',
    startScreen: 'scr_main',
    locales: ['en-US', 'de-DE'],
    defaultLocale: 'en-US',
    themes: ['day', 'night'],
    defaultTheme: 'day',
    deviceProfiles: [device(1000, 600)],
    ...extra,
  };
}

/** A screen document for tests. */
export function screen(id: string, root: Json, extra: Json = {}): Json {
  return { format: 'hmicraft.screen', formatVersion: 1, id, name: id, root, ...extra };
}

/** A component document for tests. */
export function component(id: string, root: Json, extra: Json = {}): Json {
  return { format: 'hmicraft.component', formatVersion: 1, id, name: id, root, ...extra };
}

/** A tokens document. */
export function tokensDoc(tokens: Json): Json {
  return { format: 'hmicraft.tokens', formatVersion: 1, tokens };
}

/** A strings document. */
export function stringsDoc(locale: string, strings: Record<string, string>): Json {
  return { format: 'hmicraft.strings', formatVersion: 1, locale, strings };
}

/** A bundle for tests. */
export function bundle(documents: Json[], extra: { project?: Json; assets?: Json[] } = {}): Bundle {
  const b: unknown = {
    format: 'hmicraft.bundle',
    formatVersion: 1,
    project: extra.project ?? project(),
    documents,
    assets: extra.assets ?? [],
  };
  return b as Bundle;
}

/** Lets pending promise callbacks (asset loads) run. */
export async function flushAsync(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
  await new Promise<void>((r) => setTimeout(r, 0));
}

const DOC_PATTERNS: readonly RegExp[] = [
  /^project\.hmc\.json$/,
  /^screens\/.+\.screen\.json$/,
  /^components\/.+\.component\.json$/,
  /^scenes\/.+\.scene3d\.json$/,
  /^themes\/tokens\.json$/,
  /^locales\/[^/]+\.strings\.json$/,
  /^data\/.+\.data\.json$/,
];

const ASSET_META = /^assets\/(.+)\.meta\.json$/;

/**
 * Builds the bundle of a project folder (04 § 4.8) like the editor does in memory: the project,
 * every document matching the patterns of 02 § 2.1, and one asset per asset meta file (`assets/…/<file>.meta.json`).
 */
export function buildBundle(dir: string): {
  bundle: Bundle;
  files: { path: string; doc: unknown }[];
} {
  const files: { path: string; doc: unknown }[] = [];
  const documents: unknown[] = [];
  const assets: unknown[] = [];
  let project: unknown;
  for (const path of listFiles(dir)) {
    const asset = ASSET_META.exec(path);
    if (asset !== null) {
      const meta = readJson(join(dir, path)) as Record<string, unknown>;
      files.push({ path, doc: meta });
      assets.push({
        id: meta['id'],
        kind: meta['kind'],
        url: `assets/${asset[1] as string}`,
        meta,
        hash: `sha256:${'0'.repeat(64)}`,
      });
      continue;
    }
    if (!DOC_PATTERNS.some((p) => p.test(path))) continue;
    const doc = readJson(join(dir, path));
    files.push({ path, doc });
    if (path === 'project.hmc.json') project = doc;
    else documents.push(doc);
  }
  const bundle: unknown = {
    format: 'hmicraft.bundle',
    formatVersion: 1,
    project,
    documents,
    assets,
  };
  return { bundle: bundle as Bundle, files };
}
