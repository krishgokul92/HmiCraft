/**
 * Adds parts of the 3D library (07 § 7.13) to a project: a car or another model as an asset, or a
 * whole scene (driver assistance, one car) with every model it needs. Files the project already
 * has are used again. Everything one call adds is one undo step; the files themselves stay on disk.
 */
import {
  createDataSource,
  createDocument,
  freeScenePath,
  generateUniqueId,
  type Command,
  type DocId,
  type JsonObject,
  type ProjectStore,
} from '@hmicraft/model';
import {
  LIBRARY_MODELS,
  LIBRARY_SCENES,
  type LibraryCar,
  type LibraryModelId,
  type LibraryScene,
} from '@hmicraft/std-library';

import { assetFile, assetKindOfFile } from './asset-info';
import { folderOf, type ImportSource } from './asset-import';

/** Vite gives the address of each file; a model is only loaded when someone adds it. */
const URLS = import.meta.glob<string>('../../../../packages/std-library/assets/models/*', {
  query: '?url',
  import: 'default',
  eager: true,
});

/** Reads a file of the library as the app ships it. */
export async function readLibraryFile(file: string): Promise<Uint8Array> {
  const url = Object.entries(URLS).find(([path]) => path.endsWith(`/${file}`))?.[1];
  if (url === undefined) throw new Error(`The library has no file ${file}`);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${file} could not be read from the library`);
  return new Uint8Array(await response.arrayBuffer());
}

export interface LibraryHost {
  store: ProjectStore;
  /** Reads a file by its path in the project folder. */
  readProjectFile(path: string): Promise<Uint8Array>;
  readLibraryFile(file: string): Promise<Uint8Array>;
  /**
   * Imports files; `also` gets the new asset ids, in order, and runs in the same undo step.
   * Throws when a file cannot be imported.
   */
  importAll(sources: readonly ImportSource[], label: string, also?: Also): Promise<string[]>;
  apply(command: Command): void;
}

type Draft = Parameters<Command['run']>[0];
export type Also = (draft: Draft, ids: readonly string[]) => void;

export interface AddedScene {
  docId: DocId;
  scene: LibraryScene;
  /** Asset ids by model, and which of them are new. */
  ids: Partial<Record<LibraryModelId, string>>;
  added: LibraryModelId[];
  /** Params of the 3D view; with a demo they follow its data source. */
  params: JsonObject;
  /** Name of the demo's data source. */
  source?: string;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** The asset that already holds a model of the library, or undefined. */
async function existing(
  host: LibraryHost,
  file: string,
  bytes: Uint8Array,
): Promise<string | undefined> {
  const kind = assetKindOfFile(file);
  if (kind === null) return undefined;
  const doc = host.store.docByPath(`${folderOf(kind)}/${file}.meta.json`);
  if (doc === undefined) return undefined;
  const now = await host.readProjectFile(assetFile(doc)).catch(() => null);
  return now !== null && sameBytes(now, bytes) ? doc.id : undefined;
}

async function collect(host: LibraryHost, models: readonly LibraryModelId[]) {
  const ids: Partial<Record<LibraryModelId, string>> = {};
  const missing: { id: LibraryModelId; source: ImportSource }[] = [];
  for (const id of models) {
    const { file } = LIBRARY_MODELS[id];
    const bytes = await host.readLibraryFile(file);
    const have = await existing(host, file, bytes);
    if (have !== undefined) ids[id] = have;
    else missing.push({ id, source: { name: file, read: () => Promise.resolve(bytes) } });
  }
  return { ids, missing };
}

/** Adds one model or environment; returns its asset id. */
export async function addLibraryModel(
  host: LibraryHost,
  id: LibraryModelId,
): Promise<{ assetId: string; added: boolean }> {
  const { ids, missing } = await collect(host, [id]);
  if (ids[id] !== undefined) return { assetId: ids[id], added: false };
  const [assetId] = await host.importAll(
    missing.map((m) => m.source),
    `Add ${LIBRARY_MODELS[id].title}`,
  );
  return { assetId: assetId!, added: true };
}

/** A name for `data.<name>` that no source has yet. */
function freeSource(store: ProjectStore, name: string): string {
  const used = new Set(store.listDocs('data').map((d) => d.data['name']));
  let free = name;
  for (let i = 2; used.has(free); i++) free = `${name}${i}`;
  return free;
}

/** Adds a scene of the library with its models and, unless `demo` is false, its recorded drive. */
export async function addLibraryScene(
  host: LibraryHost,
  id: LibraryScene['id'],
  options: { name?: string; car?: LibraryCar; demo?: boolean } = {},
): Promise<AddedScene> {
  const scene = LIBRARY_SCENES.find((s) => s.id === id)!;
  const car = options.car ?? 'suv';
  const demo = options.demo === false ? undefined : scene.demo;
  const source = demo && freeSource(host.store, demo.source);
  const { ids, missing } = await collect(host, [
    car,
    ...scene.models,
    ...(demo ? [demo.model] : []),
  ]);
  const docId = generateUniqueId('s3d', (x) => host.store.getDoc(x) !== undefined);
  const name = options.name ?? scene.title.replace(/ scene$/, '');
  const create = (draft: Draft): void => {
    const data: JsonObject = {
      format: 'hmicraft.scene3d',
      formatVersion: 2,
      id: docId,
      name,
      ...scene.build(ids as Record<LibraryModelId, string>, car),
    };
    createDocument({ kind: 'scene3d', path: freeScenePath(draft, name), data }).run(draft);
    if (demo && source)
      createDataSource({ name: source, fields: demo.fields(ids[demo.model]!) }).run(draft);
  };
  const label = `Add ${scene.title.toLowerCase()}`;
  if (missing.length === 0) host.apply({ label, run: create });
  else
    await host.importAll(
      missing.map((m) => m.source),
      label,
      (draft, added) => {
        missing.forEach((m, i) => {
          ids[m.id] = added[i]!;
        });
        create(draft);
      },
    );
  return {
    docId,
    scene,
    ids,
    added: missing.map((m) => m.id),
    params: demo && source ? demo.params(source) : {},
    ...(source === undefined ? {} : { source }),
  };
}
