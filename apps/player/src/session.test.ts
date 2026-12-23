/**
 * End-to-end test of the player shell without a browser: the golden demo (samples/drive-demo)
 * is loaded with @hmicraft/model, sent by an `EditorEndpoint` over an in-memory channel, and
 * played by a `PlayerSession` on runtime-core's `NullRenderBackend`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildBundle, loadProject, type ProjectFile, type ProjectStore } from '@hmicraft/model';
import {
  EditorEndpoint,
  PlayerEndpoint,
  createMemoryPair,
  envelope,
  type Envelope,
  type InitPayload,
  type PerfPayload,
  type PlayOptions,
  type PortLike,
} from '@hmicraft/protocol';
import { loadNativeLogic } from '@hmicraft/logic-native';
import { NullRenderBackend, type BundleAsset } from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import type { DeviceProfile } from '@hmicraft/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { ObjectUrlApi } from './assets';
import {
  PlayerSession,
  type BackendExtras,
  type OverlayState,
  type RedrawFlash,
  type SessionView,
} from './session';
import { PLAYER_VERSION } from './version';

const DEMO = fileURLToPath(new URL('../../../samples/drive-demo/', import.meta.url));

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)],
  );
}

function loadDemo(): ProjectStore {
  const files: ProjectFile[] = listFiles(DEMO)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ path: relative(DEMO, f).replace(/\\/g, '/'), text: readFileSync(f, 'utf8') }));
  return loadProject(files).store;
}

const CAPS = {
  webgl2: true,
  maxTextureSize: 8192,
  renderer: 'null',
  dpr: 1,
  screen: [1280, 720] as const,
  touch: false,
};

class RecordingView implements SessionView {
  options: Readonly<PlayOptions> | null = null;
  overlays: OverlayState[] = [];
  perf: (PerfPayload | null)[] = [];
  errors: string[] = [];
  flashes: (readonly RedrawFlash[] | null)[] = [];
  redrawFlashes(f: readonly RedrawFlash[] | null): void {
    this.flashes.push(f);
  }
  setOptions(o: Readonly<PlayOptions>): void {
    this.options = o;
  }
  setOverlays(o: OverlayState): void {
    this.overlays.push(o);
  }
  setPerf(p: PerfPayload | null): void {
    this.perf.push(p);
  }
  showError(title: string, message: string): void {
    this.errors.push(`${title}: ${message}`);
  }
}

function fakeUrls(): ObjectUrlApi & {
  created: string[];
  revoked: string[];
  mimes: (string | undefined)[];
} {
  let n = 0;
  const created: string[] = [];
  const revoked: string[] = [];
  const mimes: (string | undefined)[] = [];
  return {
    created,
    revoked,
    mimes,
    create: (_bytes, mime) => {
      const url = `blob:player/${++n}`;
      created.push(url);
      mimes.push(mime);
      return url;
    },
    revoke: (url) => revoked.push(url),
  };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setup() {
  const store = loadDemo();
  const [editorPort, playerPort] = createMemoryPair();
  const fromPlayer: Envelope[] = [];
  editorPort.onMessage((d) => fromPlayer.push(d as Envelope));
  const editor = new EditorEndpoint(editorPort, {
    getDoc: (id) => store.getDoc(id)?.data,
    includeDoc: (id) => store.getDoc(id)?.kind !== 'asset',
    helloTimeoutMs: 0,
  });
  const endpoint = new PlayerEndpoint(playerPort);
  const view = new RecordingView();
  const urls = fakeUrls();
  let clock = 0;
  const backends: NullRenderBackend[] = [];
  const extras: BackendExtras[] = [];
  /** Sizes of the logic modules `init.engine` brought (`own`: none). */
  const nativeLogic: (number | 'own')[] = [];
  const session = new PlayerSession(endpoint, {
    createBackend: (_device, e) => {
      extras.push(e);
      const b = new NullRenderBackend();
      backends.push(b);
      return Promise.resolve(b);
    },
    // The logic the editor sent, by its size, or the page's own (`own`).
    createPlayer: async (wasm, bundle) => {
      nativeLogic.push(wasm === null ? 'own' : wasm.byteLength);
      const logic = wasm === null ? null : await loadNativeLogic(new Uint8Array(wasm));
      logic?.prepare(bundle);
      return logic?.createPlayer() ?? createPlayer();
    },
    now: () => clock,
    wallClock: () => 1_700_000_000_000,
    objectUrls: urls,
    fetchJson: () => Promise.reject(new Error('no network in tests')),
    view,
  });
  const project = store.listDocs('project')[0]!.data;
  const device = (project['deviceProfiles'] as unknown as DeviceProfile[])[0]!;
  const bundle = buildBundle(store, { assetUrl: (d) => `asset://localhost/${d.path}` });
  const fontPath = join(DEMO, 'assets/fonts/InterVariable.woff2');
  const fontBytes = new Uint8Array(readFileSync(fontPath)).buffer;
  const init: InitPayload = {
    bundle,
    deviceProfile: device,
    startScreen: null,
    locale: 'en-US',
    theme: 'night',
    seed: 7,
    options: { showTouches: true },
    assets: { ast_stdInter: { bytes: fontBytes, mime: 'font/woff2' } },
  };
  const advance = (ms: number): void => {
    clock += ms;
  };
  return {
    store,
    editor,
    endpoint,
    session,
    view,
    urls,
    backends,
    extras,
    nativeLogic,
    init,
    fromPlayer,
    advance,
    editorPort,
  };
}

async function started(s: ReturnType<typeof setup>) {
  s.session.start(CAPS);
  const ready = await s.editor.init(s.init);
  return ready;
}

const ofType = (list: Envelope[], type: string) => list.filter((e) => e.type === type);

describe('PlayerSession (drive-demo over an in-memory channel)', () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });
  afterEach(() => {
    s.session.dispose();
    s.editor.close();
  });

  it('08.3 handshake: hello with capabilities, init, ready', async () => {
    const ready = await started(s);
    expect(ready.loadMs).toBeGreaterThanOrEqual(0);
    expect(s.editor.status).toBe('running');
    expect(s.editor.hello).toMatchObject({
      protocol: 1,
      player: PLAYER_VERSION,
      capabilities: CAPS,
    });
    expect(s.session.status).toBe('running');
    expect(s.view.options).toMatchObject({ showTouches: true, perfHud: false, inspect: false });
    // Play mode rendered the start screen through the backend.
    const backend = s.backends[0]!;
    expect(backend.calls.some((c) => c.method === 'setRoot' && c.id !== null)).toBe(true);
  });

  it('loads asset bytes through object URLs created in the player', async () => {
    await started(s);
    const loads = s.backends[0]!.calls.filter(
      (c): c is { method: 'loadAsset'; asset: BundleAsset } => c.method === 'loadAsset',
    );
    const font = loads.find((c) => c.asset.id === 'ast_stdInter');
    expect(font?.asset.url).toBe('blob:player/1');
    expect(s.urls.created).toEqual(['blob:player/1']);
  });

  it('assetChanged with bytes reloads the asset and releases the old URL', async () => {
    await started(s);
    const bytes = new ArrayBuffer(8);
    s.editor.assetChanged({
      assetId: 'ast_stdInter',
      url: '',
      hash: 'sha256:1',
      meta: { kind: 'font', family: 'Inter' },
      bytes,
      mime: 'font/woff2',
    });
    await settle();
    const loads = s.backends[0]!.calls.filter(
      (c): c is { method: 'loadAsset'; asset: BundleAsset } => c.method === 'loadAsset',
    );
    expect(loads.at(-1)?.asset).toMatchObject({
      id: 'ast_stdInter',
      kind: 'font',
      url: 'blob:player/2',
    });
    expect(s.urls.revoked).toEqual(['blob:player/1']);
  });

  it("init.engine: the drawing's files become object URLs, the logic's module makes the player", async () => {
    const wasm = readFileSync(
      new URL('../../../packages/logic-native/src/generated/artz_logic.wasm', import.meta.url),
    );
    s.session.start(CAPS);
    await s.editor.init({
      ...s.init,
      assets: {},
      engine: {
        wasm: new ArrayBuffer(8),
        font: new ArrayBuffer(4),
        logic: new Uint8Array(wasm).buffer,
      },
    });
    expect(s.extras[0]).toEqual({ engineFiles: { wasm: 'blob:player/1', font: 'blob:player/2' } });
    expect(s.urls.mimes).toEqual(['application/wasm', 'font/woff2']);
    expect(s.nativeLogic).toEqual([wasm.length]);
    expect(s.session.status).toBe('running');
    const backend = s.backends[0]!;
    expect(backend.calls.some((c) => c.method === 'setRoot' && c.id !== null)).toBe(true);
    // Without it, the page's own files; the old object URLs go with the backend.
    await s.editor.init({ ...s.init, assets: {} });
    expect(s.extras[1]).toEqual({});
    expect(s.nativeLogic).toEqual([wasm.length, 'own']);
    expect(s.urls.revoked).toEqual(['blob:player/1', 'blob:player/2']);
  });

  it('08.3 assetChanged of a model reloads it through the runtime (model info, placed models)', async () => {
    await started(s);
    s.editor.navigate('scr_vehicle');
    await settle();
    s.session.frame(16);
    s.session.frame(16);
    expect(s.backends[0]!.redrawHistory().at(-1)).toEqual([]);
    const meta = s.store.getDoc('ast_carGlb')?.data ?? {};
    const stats = { ...(meta['stats'] as Record<string, unknown>), clips: ['DoorsOpen', 'Wave'] };
    const logs: string[] = [];
    s.editor.on('log', (l) => logs.push(l.message));
    s.editor.assetChanged({
      assetId: 'ast_carGlb',
      url: '',
      hash: 'sha256:2',
      meta: { ...meta, stats },
      bytes: new ArrayBuffer(16),
      mime: 'model/gltf-binary',
    });
    await settle();
    const loads = s.backends[0]!.calls.filter(
      (c): c is { method: 'loadAsset'; asset: BundleAsset } => c.method === 'loadAsset',
    );
    const reload = loads.at(-1)?.asset;
    expect(reload).toMatchObject({ id: 'ast_carGlb', kind: 'model' });
    expect(reload?.url).toBe(s.urls.created.at(-1));
    // The runtime took the new model: the car's view draws again (05 § 5.12), state is kept.
    s.session.frame(16);
    expect(s.backends[0]!.redrawHistory().at(-1)).toHaveLength(1);
    const snap = await s.editor.getSnapshot({});
    expect(snap.navigators[0]?.stack).toEqual(['root/scr_vehicle@0']);
    expect(logs.filter((m) => m.includes('failed to reload'))).toEqual([]);
  });

  it('07.15 3D redraw flashes: the viewports a frame drew again, while the switch is on', async () => {
    await started(s);
    s.editor.setOptions({ redrawFlashes: true });
    s.editor.navigate('scr_vehicle');
    await settle();
    s.session.frame(16);
    const drawn = s.view.flashes.flatMap((f) => f ?? []);
    const vp = drawn.find((f) => f.path === 'root/scr_vehicle@0/n_viewport');
    expect(vp?.quad).toHaveLength(4);
    // An idle frame draws no 3D: an empty list (the view fades what it shows).
    s.session.frame(16);
    expect(s.view.flashes.at(-1)).toEqual([]);
    s.editor.setOptions({ redrawFlashes: false });
    await settle();
    expect(s.view.flashes.at(-1)).toBeNull();
    const count = s.view.flashes.length;
    s.session.frame(16);
    expect(s.view.flashes).toHaveLength(count);
  });

  it('messages sent before ready are handled after it, in order', async () => {
    s.session.start(CAPS);
    const ready = s.editor.init(s.init);
    const snap = s.editor.getSnapshot({ includeData: ['data.vehicle.speed'] }, 0);
    await ready;
    const result = await snap;
    expect(result.navigators[0]?.host).toBe('root');
    expect(result.values).toEqual({});
    expect(typeof result.data).toBe('object');
  });

  it('08.3 applies docPatch when baseRev matches and asks for resync otherwise', async () => {
    await started(s);
    s.editor.queuePatch('scr_shell', [{ op: 'replace', path: '/name', value: 'Shell 2' }]);
    s.editor.flushPatches();
    await settle();
    expect(s.endpoint.revisions.get('scr_shell')).toBe(1);
    expect(ofType(s.fromPlayer, 'resync')).toHaveLength(0);

    // A patch against a revision the player does not have: resync, answered by docSet.
    s.editorPort.postMessage(
      envelope('docPatch', 900, null, {
        docId: 'scr_shell',
        baseRev: 41,
        rev: 42,
        ops: [{ op: 'replace', path: '/name', value: 'X' }],
      }),
    );
    await settle();
    const resyncs = ofType(s.fromPlayer, 'resync');
    expect(resyncs).toHaveLength(1);
    expect(resyncs[0]).toMatchObject({ re: 900, payload: { docId: 'scr_shell' } });
    expect(s.endpoint.revisions.get('scr_shell')).toBe(s.editor.revision('scr_shell'));
    expect(s.endpoint.revisions.isResyncing('scr_shell')).toBe(false);
  });

  it('a patch the runtime cannot apply is logged as info and resynced', async () => {
    await started(s);
    const logs: string[] = [];
    s.editor.on('log', (l) => logs.push(`${l.level}: ${l.message}`));
    s.editor.queuePatch('scr_shell', [{ op: 'remove', path: '/root/children/999' }]);
    s.editor.flushPatches();
    await settle();
    expect(logs.some((l) => l.startsWith('info: A change to scr_shell could not be applied'))).toBe(
      true,
    );
    expect(ofType(s.fromPlayer, 'resync')).toHaveLength(1);
    expect(s.endpoint.revisions.isResyncing('scr_shell')).toBe(false);
  });

  it('docSet and docRemove update revisions', async () => {
    await started(s);
    s.editor.queueDocSet('cmp_stdButton');
    s.editor.flushPatches();
    await settle();
    expect(s.endpoint.revisions.get('cmp_stdButton')).toBe(1);
    s.editor.queueDocRemove('scr_settings');
    s.editor.flushPatches();
    await settle();
    expect(s.endpoint.revisions.get('scr_settings')).toBe(0);
  });

  it('Inspect mode: a tap sends picked instead of reaching the prototype', async () => {
    await started(s);
    const picked: unknown[] = [];
    s.editor.on('picked', (p) => picked.push(p));
    s.editor.setOptions({ inspect: true });
    await settle();
    s.session.input({ type: 'pointerDown', x: 960, y: 540, t: 1, pointerId: 1 });
    await settle();
    expect(picked).toHaveLength(1);
    const p = picked[0] as { nodePath: string | null; paths: string[] };
    // The full-screen dimming layer (hitTest never) is skipped in favour of a real node.
    expect(p.paths).toContain(p.nodePath);
    expect(p.nodePath).not.toBe('root/scr_shell@0/n_dim');
    expect(p.paths.length).toBeGreaterThan(0);
    expect(p.paths.every((path) => path.startsWith('root/'))).toBe(true);
  });

  it('highlight and layout bounds produce overlay quads in design px', async () => {
    await started(s);
    s.editor.highlight('root/scr_shell@0/n_root');
    await settle();
    const last = s.view.overlays.at(-1)!;
    expect(last.highlight).toEqual([
      [0, 0],
      [1920, 0],
      [1920, 1080],
      [0, 1080],
    ]);
    s.editor.setOptions({ layoutBounds: true });
    await settle();
    s.session.frame(16);
    expect(s.view.overlays.at(-1)!.bounds.length).toBeGreaterThan(5);
    s.editor.highlight(null);
    s.editor.setOptions({ layoutBounds: false });
    await settle();
    expect(s.view.overlays.at(-1)).toEqual({ highlight: null, hover: null, bounds: [] });
  });

  it('sends perf once per second while the HUD is on', async () => {
    await started(s);
    const perf: PerfPayload[] = [];
    s.editor.on('perf', (p) => perf.push(p));
    for (let i = 0; i < 70; i++) {
      s.advance(16);
      s.session.frame(16);
    }
    await settle();
    expect(perf).toHaveLength(0);
    s.editor.setOptions({ perfHud: true });
    await settle();
    for (let i = 0; i < 70; i++) {
      s.advance(16);
      s.session.frame(16);
    }
    await settle();
    expect(perf).toHaveLength(1);
    expect(perf[0]).toMatchObject({ drawCalls: 0, triangles: 0, textureMB: 0 });
    expect(perf[0]!.fps).toBeGreaterThan(0);
    expect(typeof perf[0]!.bindings).toBe('number');
    expect(s.view.perf.at(-1)).toEqual(perf[0]);
  });

  it('commands reach the runtime without errors', async () => {
    await started(s);
    const logs: string[] = [];
    s.editor.on('log', (l) => logs.push(l.message));
    s.editor.control('pause');
    s.editor.control('step');
    s.editor.control('timeScale', 0.5);
    s.editor.control('resume');
    s.editor.navigate('scr_home');
    s.editor.dataOverride('data.vehicle.speed', 88);
    s.editor.setOptions({ theme: 'day', locale: 'de-DE' });
    s.editor.control('restart');
    await settle();
    s.session.frame(16);
    expect(logs.filter((m) => m.startsWith('Player shell error'))).toEqual([]);
    expect(s.session.status).toBe('running');
  });

  it('starts without simulation, and turns it on and off', async () => {
    s.session.start(CAPS);
    await s.editor.init({ ...s.init, simulate: false });
    const speed = async (): Promise<unknown> => {
      s.session.frame(16);
      const snap = s.editor.getSnapshot({ includeData: ['data.vehicle.speed'] });
      await settle();
      const got = await snap;
      return [got.simulated, got.data?.['data.vehicle.speed']];
    };
    expect(await speed()).toEqual([false, null]);
    s.editor.simulate(true);
    await settle();
    expect(await speed()).toEqual([true, expect.any(Number)]);
    s.editor.simulate(false);
    await settle();
    expect(await speed()).toEqual([false, null]);
  });

  it('an invalid bundle is a fatal load error', async () => {
    s.session.start(CAPS);
    const ready = s.editor.init({ ...s.init, bundle: {} as never });
    await expect(ready).rejects.toThrow(/player\.load: Could not start the prototype/);
    expect(s.editor.status).toBe('failed');
    expect(s.view.errors).toHaveLength(1);
    expect(s.session.status).toBe('failed');
  });
});

describe('PlayerSession transport', () => {
  it('closing the channel disposes the session', async () => {
    const [a, b]: [PortLike, PortLike] = createMemoryPair();
    const endpoint = new PlayerEndpoint(b);
    const view = new RecordingView();
    const session = new PlayerSession(endpoint, {
      createBackend: () => Promise.resolve(new NullRenderBackend()),
      createPlayer: () => Promise.resolve(createPlayer()),
      now: () => 0,
      objectUrls: fakeUrls(),
      fetchJson: () => Promise.reject(new Error('none')),
      view,
    });
    session.start(CAPS);
    a.close();
    await settle();
    expect(session.status).toBe('disposed');
  });
});
