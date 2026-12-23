/**
 * Assets panel actions (07 § 7.11) on the in-memory platform: import by dialog and by dropped
 * files (one undo step, stats, free names), re-link (same id, in place or with a new file name),
 * hot reload of files changed on disk (stats recomputed, views reloaded, own writes ignored),
 * delete with a reference check (the file goes to the trash on save), file sizes, and *Create 3D
 * scene with this model*.
 */
import type { JsonObject } from '@hmicraft/model';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CanvasController } from '../canvas/controller';
import { registerController } from '../canvas/registry';
import { MemoryPlatform } from '../platform/memory';
import { SAMPLE_PROJECT_FILES, SAMPLE_PROJECT_ROOT } from '../platform/sample-project';
import { writeGlb } from '../project/gltf';
import { ProjectSession, type SessionEvent } from '../project/session';
import * as M from '../shell/model-commands';
import { useEditor } from '../state/editor-store';
import { AssetController, assetHost } from './asset-controller';
import { assetFileVersion, onAssetFileChanged } from './asset-files';
import { useAssetPanel } from './asset-store';

const ROOT = SAMPLE_PROJECT_ROOT;
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  return b;
}

const svg = (w: number, h: number) =>
  new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"/>`);

function hdr(width: number, height: number): Uint8Array {
  const head = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`;
  const data: number[] = [];
  for (let row = 0; row < height; row++) data.push(...new Array<number>(width * 4).fill(128));
  return Uint8Array.from([...[...head].map((c) => c.charCodeAt(0)), ...data]);
}

const glb = () =>
  writeGlb(
    {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'Body' }],
      materials: [{ name: 'Paint' }],
    },
    null,
  );

const CSV = 't,speed\n0,0\n1,12\n2,30\n';

let platform: MemoryPlatform;
let session: ProjectSession;
let assets: AssetController;
let events: SessionEvent[];

async function open(files: Record<string, Uint8Array | string> = {}, pick: string[] = []) {
  const all: Record<string, string> = { ...SAMPLE_PROJECT_FILES };
  platform = new MemoryPlatform({ files: all, pickFilesResult: pick });
  for (const [path, content] of Object.entries(files)) {
    if (typeof content === 'string') await platform.fs.writeTextAtomic(path, content);
    else await platform.fs.writeBinaryAtomic(path, content);
  }
  const r = await ProjectSession.open(platform, ROOT, M.modelApi, { autosaveIntervalMs: null });
  session = r.session;
  assets = new AssetController(session);
  events = [];
  session.on((e) => {
    events.push(e);
    if (e.type === 'assetFile') void assets.onFileChanged(e.assetId, e.bytes);
  });
  useEditor.setState({ session, openDocs: [], activeDocId: null, docViews: {}, toasts: [] });
  return session.store;
}

/** Lets watcher events through the session's 200 ms coalescing and the async handlers. */
async function settle() {
  await wait(250);
  await session.flushExternalChanges();
  await wait(0);
}

const toasts = () => useEditor.getState().toasts.map((t) => t.text);
const byPath = (path: string) => session.store.docByPath(path);

beforeEach(() => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});

afterEach(() => {
  assets?.dispose();
  session?.dispose();
  vi.restoreAllMocks();
  useEditor.setState({ session: null, toasts: [] });
});

describe('07.11 import', () => {
  it('imports picked files of every kind in one undo step, with stats', async () => {
    const store = await open(
      {
        '/in/logo.png': png(512, 256),
        '/in/Inter-Variable.ttf': Uint8Array.from([0, 1, 0, 0]),
        '/in/car.glb': glb(),
        '/in/studio.hdr': hdr(4, 2),
        '/in/trip.csv': CSV,
        '/in/notes.txt': 'not an asset',
      },
      [
        '/in/logo.png',
        '/in/Inter-Variable.ttf',
        '/in/car.glb',
        '/in/studio.hdr',
        '/in/trip.csv',
        '/in/notes.txt',
      ],
    );
    const before = store.history().applied;
    const ids = await assets.importAssets();
    expect(ids).toHaveLength(5);
    expect(store.history().applied).toBe(before + 1);
    expect(store.history().entries[before]!.label).toBe('Import 5 assets');
    expect(byPath('assets/images/logo.png.meta.json')?.data).toMatchObject({
      kind: 'image',
      stats: { width: 512, height: 256 },
    });
    expect(byPath('assets/fonts/Inter-Variable.ttf.meta.json')?.data).toMatchObject({
      kind: 'font',
      family: 'Inter',
    });
    expect(byPath('assets/models/car.glb.meta.json')?.data).toMatchObject({
      kind: 'model',
      stats: { triangles: 0, materials: ['Paint'], nodes: ['Body'], clips: [] },
    });
    expect(byPath('assets/environments/studio.hdr.meta.json')?.data).toMatchObject({
      kind: 'environment',
      stats: { width: 4, height: 2 },
    });
    expect(byPath('assets/data/trip.csv.meta.json')?.data).toMatchObject({
      kind: 'data',
      columns: ['t', 'speed'],
      stats: { rows: 3, numeric: ['t', 'speed'], ascending: ['t', 'speed'] },
    });
    expect(await platform.fs.readBinary(`${ROOT}/assets/images/logo.png`)).toEqual(png(512, 256));
    expect(toasts()).toContain('notes.txt: not a file type HmiCraft imports');
    expect(toasts()).toContain('Imported 5 assets');
    expect(useAssetPanel.getState().selected).toBe(ids[4]);
    // Undo removes every meta at once.
    store.undo();
    expect(store.listDocs('asset')).toEqual([]);
  });

  it('imports dropped files under free names; its own writes are not hot-reloaded', async () => {
    const store = await open();
    const file = (bytes: Uint8Array, name: string) =>
      new File([bytes.slice().buffer as ArrayBuffer], name);
    const first = await assets.importFiles([file(png(10, 20), 'logo.png')]);
    const second = await assets.importFiles([
      file(png(30, 40), 'logo.png'),
      file(new TextEncoder().encode(CSV), 'trip.csv'),
    ]);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(2);
    expect(store.getDoc(second[0]!)?.path).toBe('assets/images/logo-2.png.meta.json');
    expect(store.getDoc(second[0]!)?.data.stats).toEqual({ width: 30, height: 40 });
    await settle();
    expect(events.filter((e) => e.type === 'assetFile')).toEqual([]);
    expect(assetHost()).toBe(assets);
  });

  it('never takes the place of a file that is there without an asset', async () => {
    const at = (name: string) => platform.fs.readBinary(`${ROOT}/assets/images/${name}`);
    const file = (bytes: Uint8Array, name: string) =>
      new File([bytes.slice().buffer as ArrayBuffer], name);
    const path = (id: string | undefined) => store.getDoc(id!)?.path;
    // Copied into the folder by hand.
    const store = await open({ [`${ROOT}/assets/images/Logo.png`]: png(5, 5) });
    const [first] = await assets.importFiles([file(png(10, 20), 'logo.png')]);
    expect(path(first)).toBe('assets/images/logo-2.png.meta.json');
    expect(await at('Logo.png')).toEqual(png(5, 5));

    // Deleted, but not saved yet: Undo needs the file.
    store.apply(M.deleteDocument(first!));
    const [second] = await assets.importFiles([file(png(30, 40), 'logo-2.png')]);
    expect(path(second)).toBe('assets/images/logo-2-2.png.meta.json');
    store.undo();
    store.undo();
    expect(path(first)).toBe('assets/images/logo-2.png.meta.json');
    expect(await at('logo-2.png')).toEqual(png(10, 20));

    // The very same picture needs no second file.
    const [third] = await assets.importFiles([file(png(5, 5), 'Logo.png')]);
    expect(path(third)).toBe('assets/images/Logo.png.meta.json');

    // Re-link to another type, and back to a new picture of the first type.
    await assets.relinkAsset(first!, [new File([svg(10, 20)], 'logo-2.svg')]);
    const [fourth] = await assets.importFiles([file(png(7, 7), 'logo-2.png')]);
    expect(path(fourth)).toBe('assets/images/logo-2-3.png.meta.json');
    expect(await at('logo-2.png')).toEqual(png(10, 20));
  });

  it('keeps the file of a picture that is deleted and imported again before the save', async () => {
    const file = () => new File([png(9, 9).slice().buffer as ArrayBuffer], 'again.png');
    const store = await open();
    const [first] = await assets.importFiles([file()]);
    await session.save();
    store.apply(M.deleteDocument(first!));
    const both = await assets.importFiles([file(), file()]);
    expect(both.map((id) => store.getDoc(id)?.path)).toEqual([
      'assets/images/again.png.meta.json',
      'assets/images/again-2.png.meta.json',
    ]);
    await session.save();
    expect(await platform.fs.readBinary(`${ROOT}/assets/images/again.png`)).toEqual(png(9, 9));
  });

  it('packs a dropped .gltf with its .bin into one .glb', async () => {
    await open();
    const json = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ uri: 'car.bin', byteLength: 4 }],
      nodes: [{ name: 'Body' }],
      scenes: [{ nodes: [0] }],
      scene: 0,
    });
    const ids = await assets.importFiles([
      new File([json], 'car.gltf'),
      new File([Uint8Array.from([1, 2, 3, 4])], 'car.bin'),
    ]);
    expect(ids).toHaveLength(1);
    expect(session.store.getDoc(ids[0]!)?.path).toBe('assets/models/car.glb.meta.json');
  });
});

describe('07.11 re-link', () => {
  it('replaces the file in place, keeps the id and updates the stats in one step', async () => {
    const store = await open({ '/in/logo.png': png(64, 32), '/in/new.png': png(128, 64) }, [
      '/in/logo.png',
    ]);
    const [id] = await assets.importAssets();
    const relink = new File([png(128, 64).slice().buffer as ArrayBuffer], 'brand.png');
    const before = store.history().applied;
    const version = assetFileVersion(id!);
    expect(await assets.relinkAsset(id!, [relink])).toBe(true);
    expect(store.getDoc(id!)?.path).toBe('assets/images/logo.png.meta.json');
    expect(store.getDoc(id!)?.data.stats).toEqual({ width: 128, height: 64 });
    expect(await platform.fs.readBinary(`${ROOT}/assets/images/logo.png`)).toEqual(png(128, 64));
    expect(store.history().applied).toBe(before + 1);
    expect(assetFileVersion(id!)).toBe(version + 1);
    await settle();
    expect(events.filter((e) => e.type === 'assetFile')).toEqual([]);
  });

  it('a file of another type moves the meta to the new file; undo moves it back', async () => {
    const store = await open({ '/in/logo.png': png(64, 32) }, ['/in/logo.png']);
    const [id] = await assets.importAssets();
    const ok = await assets.relinkAsset(id!, [new File([svg(10, 20)], 'logo.svg')]);
    expect(ok).toBe(true);
    expect(store.getDoc(id!)?.path).toBe('assets/images/logo.svg.meta.json');
    expect(store.getDoc(id!)?.data.stats).toEqual({ width: 10, height: 20 });
    // The old file stays for undo.
    expect(await platform.fs.readBinary(`${ROOT}/assets/images/logo.png`)).toEqual(png(64, 32));
    store.undo();
    expect(store.getDoc(id!)?.path).toBe('assets/images/logo.png.meta.json');
    expect(store.getDoc(id!)?.data.stats).toEqual({ width: 64, height: 32 });
  });

  it('refuses a file of another kind, and asks for a file without one', async () => {
    const store = await open({ '/in/logo.png': png(64, 32), '/in/trip.csv': CSV }, [
      '/in/logo.png',
    ]);
    const [id] = await assets.importAssets();
    expect(await assets.relinkAsset(id!, [new File([CSV], 'trip.csv')])).toBe(false);
    expect(toasts().at(-1)).toMatch(/trip\.csv is not an image/);
    // Without files, the file dialog is used (here: logo.png again, same size).
    const n = store.history().applied;
    expect(await assets.relinkAsset(id!)).toBe(true);
    expect(store.history().applied).toBe(n);
  });
});

describe('07.11 hot reload', () => {
  it('recomputes stats when a file changes on disk; the canvas reloads through the meta', async () => {
    const store = await open({ '/in/logo.png': png(64, 32) }, ['/in/logo.png']);
    const [id] = await assets.importAssets();
    await settle();
    const reloads: string[] = [];
    const off = onAssetFileChanged((a) => reloads.push(a));
    await platform.fs.writeBinaryAtomic(`${ROOT}/assets/images/logo.png`, png(256, 128));
    await settle();
    expect(events.filter((e) => e.type === 'assetFile')).toMatchObject([
      { type: 'assetFile', path: 'assets/images/logo.png', assetId: id },
    ]);
    expect(store.getDoc(id!)?.data.stats).toEqual({ width: 256, height: 128 });
    expect(store.history().entries.at(-1)!.label).toBe('Update logo.png stats');
    expect(assetFileVersion(id!)).toBe(1);
    // The meta changed: views reload through the store, not the file event.
    expect(reloads).toEqual([]);
    // Same size, new pixels: no meta change, so views are told directly.
    const changed = png(256, 128);
    changed[32] = 7;
    await platform.fs.writeBinaryAtomic(`${ROOT}/assets/images/logo.png`, changed);
    await settle();
    expect(reloads).toEqual([id]);
    expect(assetFileVersion(id!)).toBe(2);
    expect(toasts()).toContain('Reloaded logo.png (changed on disk)');
    off();
  });

  it('reports a removed file and ignores files that are not assets', async () => {
    await open({ '/in/logo.png': png(64, 32) }, ['/in/logo.png']);
    const [id] = await assets.importAssets();
    await platform.fs.writeTextAtomic(`${ROOT}/assets/images/readme.txt`, 'x');
    await platform.fs.trash(`${ROOT}/assets/images/logo.png`);
    await settle();
    expect(events.filter((e) => e.type === 'assetFile')).toEqual([
      { type: 'assetFile', path: 'assets/images/logo.png', assetId: id, bytes: null },
    ]);
    expect(toasts()).toContain('logo.png was removed from disk');
  });
});

describe('07.11 delete, sizes and 3D', () => {
  it('deletes after a reference check; the file goes to the trash on save', async () => {
    const store = await open({ '/in/logo.png': png(64, 32) }, ['/in/logo.png']);
    const [id] = await assets.importAssets();
    await session.save();
    // Use it in the home screen.
    store.apply({
      label: 'Use logo',
      run(draft) {
        const root = draft.doc('scr_home')!.root as JsonObject;
        root.children = [{ id: 'n_logo', type: 'image', name: 'logo', props: { source: id! } }];
      },
    });
    expect(assets.assetUsers(id!)).toEqual(['Home']);
    useAssetPanel.getState().select(id!);
    assets.deleteAsset(id!);
    expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/used by: Home/));
    expect(store.getDoc(id!)).toBeUndefined();
    expect(useAssetPanel.getState().selected).toBeNull();
    await session.save();
    expect([...platform.trashed.keys()].sort()).toEqual([
      `${ROOT}/assets/images/logo.png`,
      `${ROOT}/assets/images/logo.png.meta.json`,
    ]);
  });

  it('keeps an asset when the deletion is cancelled', async () => {
    const store = await open({ '/in/logo.png': png(64, 32) }, ['/in/logo.png']);
    const [id] = await assets.importAssets();
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    assets.deleteAsset(id!);
    expect(store.getDoc(id!)).toBeDefined();
  });

  it('lists file sizes by asset id', async () => {
    await open({ '/in/logo.png': png(64, 32), '/in/trip.csv': CSV }, [
      '/in/logo.png',
      '/in/trip.csv',
    ]);
    const [logo, trip] = await assets.importAssets();
    expect(await assets.fileSizes()).toEqual({ [logo!]: 33, [trip!]: CSV.length });
  });

  it('creates a 3D scene with a model, shown in a viewport of the screen, in one step', async () => {
    const store = await open({ '/in/car.glb': glb() }, ['/in/car.glb']);
    const [id] = await assets.importAssets();
    const before = store.history().applied;
    assets.createSceneWithModel(id!, { screenId: 'scr_home', at: { x: 40, y: 60 } });
    expect(store.history().applied).toBe(before + 1);
    const scene = store.listDocs('scene3d')[0]!;
    expect(scene.data.name).toBe('Car');
    const root = store.getDoc('scr_home')!.data.root as { children?: JsonObject[] };
    const viewport = root.children!.find((c) => c.type === 'viewport3d')!;
    expect(viewport).toMatchObject({ scene: scene.id, props: { x: 40, y: 60 } });
    expect(useEditor.getState().docViews['scr_home']?.selection).toEqual([viewport.id]);
    // Without a screen to put it in, nothing happens.
    assets.createSceneWithModel(id!);
    expect(toasts().at(-1)).toBe('Open a screen or component to place the scene in');
  });

  it('a model used by no scene has no clip preview', async () => {
    await open({ '/in/car.glb': glb() }, ['/in/car.glb']);
    const [id] = await assets.importAssets();
    expect(assets.previewClip(id!, 'DoorsOpen')).toBe(false);
    assets.createSceneWithModel(id!, { screenId: 'scr_home', at: { x: 0, y: 0 } });
    const scene = session.store.listDocs('scene3d')[0]!;
    expect(assets.previewClip(id!, 'DoorsOpen')).toBe(true);
    expect(useEditor.getState().openDocs).toContain(scene.id);
  });
});

describe('07.11 drops on a canvas or a scene tab', () => {
  function fakeCanvas() {
    const canvas = {
      insertImage: vi.fn(() => 'n_img'),
      dropTarget: vi.fn((at: readonly [number, number]) => ({
        parentId: 'n_root',
        x: at[0] * 2,
        y: at[1] * 2,
      })),
    };
    registerController('scr_home', canvas as unknown as CanvasController);
    return canvas;
  }

  afterEach(() => registerController('scr_home', null));

  it('an image becomes an image node at its natural size; files are imported first', async () => {
    await open();
    const canvas = fakeCanvas();
    await assets.dropOnCanvas(
      'scr_home',
      { files: [new File([png(48, 24).slice().buffer as ArrayBuffer], 'badge.png')] },
      [10, 20],
    );
    const id = session.store.listDocs('asset')[0]!.id;
    expect(canvas.insertImage).toHaveBeenCalledWith(
      id,
      'badge.png',
      { width: 48, height: 24 },
      [10, 20],
    );
    // An asset dragged from the Assets panel: no import.
    await assets.dropOnCanvas('scr_home', { assetId: id }, [30, 40]);
    expect(canvas.insertImage).toHaveBeenLastCalledWith(
      id,
      'badge.png',
      { width: 48, height: 24 },
      [30, 40],
    );
    expect(session.store.listDocs('asset')).toHaveLength(1);
  });

  it('a glTF on a screen offers Create 3D scene with this model', async () => {
    const store = await open({ '/in/car.glb': glb() }, ['/in/car.glb']);
    const [id] = await assets.importAssets();
    fakeCanvas();
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await assets.dropOnCanvas('scr_home', { assetId: id! }, [50, 60]);
    expect(store.listDocs('scene3d')).toEqual([]);
    await assets.dropOnCanvas('scr_home', { assetId: id! }, [50, 60]);
    expect(window.confirm).toHaveBeenLastCalledWith(
      expect.stringMatching(/^Create 3D scene with this model\?/),
    );
    expect(store.listDocs('scene3d')).toHaveLength(1);
    const root = store.getDoc('scr_home')!.data.root as { children?: JsonObject[] };
    expect(root.children!.find((c) => c.type === 'viewport3d')).toMatchObject({
      props: { x: 100, y: 120 },
    });
  });

  it('other kinds are not placed on a canvas; a model dropped on a scene becomes a node', async () => {
    await open({ '/in/trip.csv': CSV, '/in/car.glb': glb() }, ['/in/trip.csv', '/in/car.glb']);
    const [trip, car] = await assets.importAssets();
    const canvas = fakeCanvas();
    await assets.dropOnCanvas('scr_home', { assetId: trip! }, [0, 0]);
    expect(canvas.insertImage).not.toHaveBeenCalled();
    expect(toasts().at(-1)).toMatch(/Drop images or glTF models on the canvas/);
    const added: string[] = [];
    await assets.dropOnScene({ assetId: car! }, (a) => added.push(a));
    await assets.dropOnScene({ assetId: trip! }, (a) => added.push(a));
    expect(added).toEqual([car]);
  });
});
