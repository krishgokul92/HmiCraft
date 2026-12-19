/**
 * 10 § 10.3 "Save → reopen → save is byte-identical for all samples, templates and fixtures"
 * (04 § 4.4). One sweep over every project and document the repository ships or tests with:
 *
 * - the golden demo (`samples/drive-demo`) and every project template,
 * - every conformance fixture and golden-image fixture (each is a project),
 * - the standard component library files,
 * - the schema package's valid and invalid document fixtures.
 *
 * "Save" is what the editor writes (`store.serialize`, the text of a save plan); "reopen" loads
 * those texts into a new store. The second save must equal the first, byte for byte. Documents
 * that are written by the serializer in the repository (the demo, the library, conformance
 * fixtures except the few that keep explicit defaults on purpose) must also save unchanged.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

import {
  classifyDocument,
  isIgnoredPath,
  loadProject,
  serializeDocument,
  type DocKind,
  type JsonObject,
  type ProjectFile,
} from '@hmicraft/model';
import { FORMAT_TO_KIND } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import {
  PACKAGE_ROOT,
  STD_DIR,
  readStdFile,
  stdFileNames,
  templateProjectFiles,
} from './test-utils';
import { TEMPLATES } from './templates';

const REPO = resolve(PACKAGE_ROOT, '../..');
const CONFORMANCE = join(REPO, 'conformance');
const GOLDEN = join(CONFORMANCE, 'golden');
const SCHEMA_FIXTURES = join(REPO, 'packages/schema/fixtures');

/**
 * Conformance fixtures whose documents keep explicit default values on purpose
 * (`conformance/tools/canonicalize.ts`): reopen → save is still checked, but not against the file.
 */
const NOT_CANONICAL = new Set(['props-l1-authored', 'constraint-h-left', 'constraint-v-top']);

/** Document files of a project folder, as `{ path, text }` with project-relative paths. */
function projectFiles(dir: string): ProjectFile[] {
  const out: ProjectFile[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const full = join(d, name);
      const rel = relative(dir, full).split(sep).join('/');
      if (isIgnoredPath(rel)) continue;
      if (statSync(full).isDirectory()) walk(full);
      else if (classifyDocument(rel) !== null)
        out.push({ path: rel, text: readFileSync(full, 'utf8') });
    }
  };
  walk(dir);
  return out;
}

/** Saves every document of a loaded project: path → text. */
function saveAll(files: readonly ProjectFile[]): Map<string, string> {
  const { store } = loadProject(files);
  const out = new Map<string, string>();
  for (const doc of store.listDocs()) out.set(doc.path, store.serialize(doc.id));
  return out;
}

interface RoundTrip {
  /** Files the load skipped (unparseable, duplicate id): nothing to save. */
  skipped: string[];
  /** Paths whose second save differs from the first. */
  unstable: string[];
  /** Paths whose first save differs from the file (only meaningful for canonical sources). */
  changed: string[];
}

/** Save → reopen → save for one project. */
function roundTrip(files: readonly ProjectFile[]): RoundTrip {
  const first = saveAll(files);
  const second = saveAll([...first].map(([path, text]) => ({ path, text })));
  const unstable = [...first.keys()].filter((p) => second.get(p) !== first.get(p));
  for (const p of second.keys()) if (!first.has(p)) unstable.push(p);
  const changed = files.filter((f) => first.has(f.path) && first.get(f.path) !== f.text);
  return {
    skipped: files.filter((f) => !first.has(f.path)).map((f) => f.path),
    unstable,
    changed: changed.map((f) => f.path),
  };
}

const fixtureDirs = (root: string): string[] =>
  existsSync(root)
    ? readdirSync(root)
        .filter((n) => !['tools', 'golden', '_shared'].includes(n))
        .filter((n) => statSync(join(root, n)).isDirectory())
        .filter((n) => existsSync(join(root, n, 'project.hmc.json')))
        .sort()
    : [];

describe('10.3 save → reopen → save is byte-identical (04.4)', () => {
  it('04.4 the golden demo saves unchanged, and again after reopening', () => {
    const files = projectFiles(join(REPO, 'samples/drive-demo'));
    expect(files.length).toBeGreaterThan(20);
    expect(roundTrip(files)).toEqual({ skipped: [], unstable: [], changed: [] });
  });

  it.each(TEMPLATES.map((t) => t.id))('04.4 template %s', (id) => {
    // The files as the editor writes them for a new project (App.tsx: serialize each document).
    const files = templateProjectFiles(id, 'Round trip');
    expect(roundTrip(files)).toEqual({ skipped: [], unstable: [], changed: [] });
  });

  it('04.4 the standard component library files', () => {
    const files = stdFileNames().map((name) => ({
      path: `components/std/${name}`,
      text: readStdFile(name),
    }));
    expect(files.length).toBeGreaterThan(10);
    expect(STD_DIR).toContain('components');
    expect(roundTrip(files)).toEqual({ skipped: [], unstable: [], changed: [] });
  });

  it('04.4 every conformance fixture (as a project)', { timeout: 120_000 }, () => {
    const names = fixtureDirs(CONFORMANCE);
    expect(names.length).toBeGreaterThanOrEqual(300);
    const problems: string[] = [];
    for (const name of names) {
      const r = roundTrip(projectFiles(join(CONFORMANCE, name)));
      for (const p of r.skipped) problems.push(`${name}/${p}: not loaded`);
      for (const p of r.unstable) problems.push(`${name}/${p}: second save differs`);
      if (!NOT_CANONICAL.has(name))
        for (const p of r.changed) problems.push(`${name}/${p}: not as the serializer writes it`);
    }
    expect(problems).toEqual([]);
  });

  it('04.4 every golden-image fixture (as a project)', { timeout: 60_000 }, () => {
    // Golden fixtures are formatted by Prettier, not the serializer: only reopen → save is checked.
    const names = fixtureDirs(GOLDEN);
    expect(names.length).toBeGreaterThan(20);
    const problems: string[] = [];
    for (const name of names) {
      const r = roundTrip(projectFiles(join(GOLDEN, name)));
      for (const p of r.skipped) problems.push(`${name}/${p}: not loaded`);
      for (const p of r.unstable) problems.push(`${name}/${p}: second save differs`);
    }
    expect(problems).toEqual([]);
  });

  it('04.4 every schema fixture that is a document (valid and invalid)', () => {
    const problems: string[] = [];
    let count = 0;
    for (const group of ['valid', 'invalid']) {
      const dir = join(SCHEMA_FIXTURES, group);
      for (const name of readdirSync(dir).sort()) {
        if (!name.endsWith('.json') || name === 'expected.json') continue;
        let data: unknown;
        try {
          data = JSON.parse(readFileSync(join(dir, name), 'utf8'));
        } catch {
          continue;
        }
        if (typeof data !== 'object' || data === null || Array.isArray(data)) continue;
        const kind = FORMAT_TO_KIND[String((data as JsonObject)['format'])];
        if (kind === undefined || kind === 'bundle') continue;
        count++;
        const first = serializeDocument(kind as DocKind, data as JsonObject);
        const second = serializeDocument(kind as DocKind, JSON.parse(first) as JsonObject);
        if (second !== first) problems.push(`${group}/${name}: second save differs`);
      }
    }
    expect(count).toBeGreaterThan(30);
    expect(problems).toEqual([]);
  });
});
