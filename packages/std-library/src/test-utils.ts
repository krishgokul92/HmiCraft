/**
 * Test helpers: component files on disk, document walking and template loading. Node only
 * (excluded from the package's main tsconfig).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadProject, serializeDocument, type ProjectFile } from '@hmicraft/model';

import { isJsonObject, type JsonObject, type JsonValue } from './json';
import { templateFiles, type TemplateId } from './templates';

/** Root of the @hmicraft/std-library package. */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** `components/std` inside this package. */
export const STD_DIR = join(PACKAGE_ROOT, 'components', 'std');

/** File names in `components/std`, sorted. */
export function stdFileNames(): string[] {
  return readdirSync(STD_DIR)
    .filter((f) => f.endsWith('.component.json'))
    .sort();
}

/** Text of a file in `components/std`. */
export function readStdFile(name: string): string {
  return readFileSync(join(STD_DIR, name), 'utf8');
}

/** A deterministic id generator: `<prefix>_t<counter>`. */
export function counterIds(): (prefix: string) => string {
  let i = 0;
  return (prefix) => `${prefix}_t${String(++i)}`;
}

/** The files of a template as the editor writes them: serialized by the model. */
export function templateProjectFiles(id: TemplateId, name = 'Test project'): ProjectFile[] {
  return templateFiles(id, name, counterIds()).map((f) => ({
    path: f.path,
    text: serializeDocument(f.kind, f.data),
  }));
}

/** Loads a template into a model store. */
export function loadTemplate(id: TemplateId): ReturnType<typeof loadProject> {
  return loadProject(templateProjectFiles(id));
}

/** A node visited by `walkNodes`. */
export interface VisitedNode {
  node: JsonObject;
  type: string;
  props: JsonObject;
}

/** Visits every node of a host document's tree, parent first. */
export function walkNodes(doc: JsonObject, fn: (v: VisitedNode) => void): void {
  const visit = (node: JsonValue | undefined): void => {
    if (!isJsonObject(node)) return;
    const props = isJsonObject(node['props']) ? node['props'] : {};
    fn({ node, type: String(node['type']), props });
    const children = node['children'];
    if (Array.isArray(children)) children.forEach(visit);
  };
  visit(doc['root']);
}

/** Every state override of a host document. */
export function overridesOf(doc: JsonObject): JsonObject[] {
  const out: JsonObject[] = [];
  const groups = doc['stateGroups'];
  if (!Array.isArray(groups)) return out;
  for (const g of groups) {
    if (!isJsonObject(g) || !Array.isArray(g['states'])) continue;
    for (const s of g['states']) {
      if (!isJsonObject(s) || !Array.isArray(s['overrides'])) continue;
      for (const o of s['overrides']) if (isJsonObject(o)) out.push(o);
    }
  }
  return out;
}

/** Calls `fn` for every string and every `$token`/`$bind` object anywhere in a value. */
export function walkValues(
  value: JsonValue,
  fn: (v: JsonValue, path: readonly (string | number)[]) => void,
  path: (string | number)[] = [],
): void {
  fn(value, path);
  if (Array.isArray(value)) value.forEach((v, i) => walkValues(v, fn, [...path, i]));
  else if (isJsonObject(value)) {
    for (const [k, v] of Object.entries(value)) walkValues(v, fn, [...path, k]);
  }
}

/** Expression sources of a document: `$bind`, `when`. */
export function expressionsOf(doc: JsonObject): string[] {
  const out: string[] = [];
  walkValues(doc, (v, path) => {
    if (isJsonObject(v) && typeof v['$bind'] === 'string') out.push(v['$bind']);
    if (typeof v === 'string' && path[path.length - 1] === 'when') out.push(v);
  });
  return out;
}
