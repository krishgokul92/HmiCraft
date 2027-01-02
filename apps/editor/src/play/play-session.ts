/**
 * In-editor Play (07 § 7.15, 08 § 8.1): runs the project in the sandboxed player iframe and
 * talks to it over the protocol (08 § 8.3).
 *
 * - **Start:** builds the bundle from the current documents and sends it with the asset bytes
 *   (the sandboxed page cannot read the editor's asset URLs), and three.js's Draco and KTX2
 *   decoder files when the project has models or `.ktx2` assets (the Play page bundles none).
 * - **Hot reload:** every model change is forwarded as document patches; a changed asset is
 *   re-sent with its bytes.
 * - **Controls:** pause, step, time scale, debug switches, theme and locale follow the editor.
 * - **Console:** `log` and `trace` messages become Console entries that reveal their node.
 * - **Data panel:** live data values are polled 4× a second; overrides are forwarded.
 * - **Watchdog:** no `pong` within 2 s (8 s while a run starts) shows "Prototype stopped responding".
 */
import { NATIVE_LOGIC_FILES } from '@hmicraft/logic-native/files';
import {
  deliveredProject,
  EDITOR_SETTINGS,
  type Doc,
  type ProjectStore,
  type StoreChange,
} from '@hmicraft/model';
import { HOST_KEY_MESSAGE, HOST_KEYS, createPlayFrame, type PlayFrame } from '@hmicraft/player';
import {
  EditorEndpoint,
  messagePortPort,
  type AssetBytes,
  type CompanionInit,
  type InitPayload,
  type PlayerStatus,
  type SetOptionsPayload,
  type TracePayload,
  type VehiclePayload,
} from '@hmicraft/protocol';
import { NATIVE_ENGINE_FILES } from '@hmicraft/renderer-native/files';
import type { BundleDocument, DeviceProfile } from '@hmicraft/schema';

import { onAssetFileChanged } from '../assets/asset-files';
import { dataRows, type FieldDef } from '../panels/DataPanel';
import { useEditor } from '../state/editor-store';
import {
  usePlay,
  type ConsoleEntry,
  type ConsoleKind,
  type PlayOptions,
  type PlayStatus,
} from '../state/play-store';
import { liveInstances, useMapLive } from '../state-map/live';
import { useCanLive } from '../can/can-live';
import { hasCanCatalog } from '../can/catalog';
import type { VehicleRun } from '../vehicle/displays';
import { useOtherProjects } from '../vehicle/other-projects';
import { useVehicleLink } from '../vehicle/vehicle-link';
import { useVehicle } from '../vehicle/vehicle-store';
import { RunFeeds, useFeedConsent } from './feed-consent';
import { modelPathOf, resolveNodePath, type PathTarget } from './node-path';
import type { PlayerAttach } from './PlayView';

/** What a Play run needs from the editor. */
export interface PlayHost {
  store(): ProjectStore;
  /** The project folder: the user's answers about its data feeds are kept for it. */
  root: string;
  device(): DeviceProfile;
  bundle(): BundleDocument;
  /** Bytes of an asset document's file, or null if it cannot be read. */
  readAsset(assetDoc: Doc): Promise<AssetBytes | null>;
  /**
   * P1: the URL of the Play page for a run that connects the data feeds with these URLs. The page's
   * CSP lets it connect to exactly those (09 § 9.7), so a change to that list restarts the run.
   * Default: `playPageUrl` (the page next to the editor's, feeds in the query for the dev
   * server's CSP). The desktop app serves it from its own `hmicraft-play:` scheme.
   */
  playPage?(feeds: readonly string[]): Promise<string>;
  /**
   * The in-vehicle view (07 § 7.15): the displays of the vehicle and what they show, for a run that
   * starts at this screen (null: the project's). Null: no display shows anything, or the view is
   * off; the project runs on its device then.
   */
  vehicle?(startScreen: string | null): VehicleRun | null;
  /** Another project that a display of the vehicle shows, without its data feeds; null: it is gone. */
  otherProject?(
    folder: string,
  ): Promise<{ bundle: BundleDocument; assets: Record<string, AssetBytes> } | null>;
}

/** The player page: `play.html` next to the editor's `index.html` (dev server and build). */
export const PLAY_PAGE = 'play.html';

/**
 * The Play page URL with the feed URLs as `feed` query parameters. The dev server
 * (vite.config.ts `playCsp`) answers with a CSP whose `connect-src` lists them; other servers
 * ignore them.
 */
export function playPageUrl(page: string, feeds: readonly string[]): string {
  const url = new URL(page, document.baseURI);
  for (const feed of feeds) url.searchParams.append('feed', feed);
  return url.href;
}

const LIVE_DATA_MS = 250;
const CONSOLE_FLUSH_MS = 100;
const TRACE_KINDS: ReadonlySet<string> = new Set<ConsoleKind>([
  'event',
  'trigger',
  'action',
  'state',
  'nav',
  'data',
  'dropped',
]);

const STATUS: Record<PlayerStatus, PlayStatus | null> = {
  connecting: 'starting',
  loading: 'starting',
  running: 'running',
  unresponsive: 'notResponding',
  failed: 'failed',
  closed: null,
};

/**
 * The engine's files for the sandboxed Play page (`init.engine`): its drawing's module and
 * built-in font and its logic's module, fresh copies (they are transferred).
 */
async function engineBytes(): Promise<{
  wasm: ArrayBuffer;
  font: ArrayBuffer;
  logic: ArrayBuffer;
}> {
  const read = async (url: string) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
    return r.arrayBuffer();
  };
  const [wasm, font, logic] = await Promise.all([
    read(NATIVE_ENGINE_FILES.wasm),
    read(NATIVE_ENGINE_FILES.font),
    read(NATIVE_LOGIC_FILES.wasm),
  ]);
  return { wasm, font, logic };
}

/** `log` and `trace` payloads as Console entries. */
export function traceToEntry(
  p: TracePayload,
  where: (path: string) => PathTarget | null,
): Omit<ConsoleEntry, 'id'> {
  const kind: ConsoleKind = TRACE_KINDS.has(p.kind) ? (p.kind as ConsoleKind) : 'log';
  const target = p.path ? where(p.path) : null;
  const message =
    p.kind === 'dropped'
      ? `${p.count ?? 0} trace entries dropped (more than 200 per second)`
      : [describeDetail(p.detail), p.path ? `@ ${p.path}` : ''].filter((s) => s !== '').join(' ') ||
        p.kind;
  return {
    t: p.t,
    kind,
    message,
    ...(target ? { docId: target.docId } : {}),
    ...(target?.nodeId ? { nodeId: target.nodeId } : {}),
  };
}

/** A short one-line form of a trace entry's `detail`. */
export function describeDetail(detail: unknown): string {
  if (detail === undefined || detail === null) return '';
  if (typeof detail === 'string') return detail;
  if (typeof detail !== 'object') return String(detail);
  const parts: string[] = [];
  for (const [k, v] of Object.entries(detail as Record<string, unknown>)) {
    if (v === undefined) continue;
    const text = typeof v === 'string' ? v : JSON.stringify(v);
    parts.push(`${k}: ${text.length > 80 ? `${text.slice(0, 77)}…` : text}`);
  }
  const line = parts.join(', ');
  return line.length > 240 ? `${line.slice(0, 237)}…` : line;
}

/** Data paths the Data panel shows (`data.vehicle.speed`), leaves only. */
export function liveDataPaths(store: ProjectStore): string[] {
  const docs = store.listDocs('data').map((d) => ({
    id: d.id,
    name: typeof d.data.name === 'string' ? d.data.name : d.id,
    fields: (d.data.fields ?? {}) as Readonly<Record<string, FieldDef>>,
  }));
  return dataRows(docs)
    .filter((r) => r.def !== null && !r.def.fields)
    .map((r) => r.path);
}

/** The theme and locale a run starts with: the editor's preview choice, else the project's. */
export function themeAndLocale(store: ProjectStore): { theme: string; locale: string } {
  const data = store.listDocs('project')[0]?.data ?? {};
  const ui = useEditor.getState();
  return {
    theme: ui.previewTheme ?? (typeof data.defaultTheme === 'string' ? data.defaultTheme : 'day'),
    locale:
      ui.previewLocale ?? (typeof data.defaultLocale === 'string' ? data.defaultLocale : 'en-US'),
  };
}

/** The project's random seed (`settings.randomSeed`, default 0). */
export function seedOf(store: ProjectStore): number {
  const settings = store.listDocs('project')[0]?.data.settings as
    { randomSeed?: unknown } | undefined;
  return typeof settings?.randomSeed === 'number' ? settings.randomSeed : 0;
}

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `sha256:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function isHostKey(v: unknown): v is { key: string; shiftKey?: boolean } {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return r['type'] === HOST_KEY_MESSAGE && typeof r['key'] === 'string' && HOST_KEYS.has(r['key']);
}

function optionsDiff(prev: PlayOptions, next: PlayOptions): SetOptionsPayload {
  const out: SetOptionsPayload = {};
  for (const key of Object.keys(next) as (keyof PlayOptions)[])
    if (prev[key] !== next[key]) out[key] = next[key];
  return out;
}

/** How `forwardChanges` treats a model change. */
export interface ForwardHooks {
  /** The feeds this player connects; it does not hear of the others. */
  feeds: RunFeeds;
  /** True if the change needs a new run (`restart`) instead of a hot reload. */
  needsRestart?(change: StoreChange): boolean;
  restart(): void;
  /** An asset document changed (added, edited or its file replaced): reload it in the player. */
  asset(doc: Doc): void;
}

/**
 * A change of settings that only the editor uses (the in-vehicle view, the client demo). Players do
 * not know them (`buildBundle`), and a change of the project document would start the prototype anew.
 */
function isEditorSetting(patch: { path: string; value?: unknown }): boolean {
  const own = (key: string | undefined): boolean =>
    (EDITOR_SETTINGS as readonly (string | undefined)[]).includes(key);
  if (patch.path !== '/settings')
    return patch.path.startsWith('/settings/') && own(patch.path.split('/')[2]);
  const value = patch.value;
  if (typeof value !== 'object' || value === null) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every(own);
}

/**
 * Hot reload (08 § 8.3): forwards every model change to a running player as document patches
 * (batched by the endpoint), and reports changed asset documents. Shared by in-editor Play and
 * on-device preview, so devices stay in sync exactly like the Play tab. Returns the unsubscribe
 * function.
 */
export function forwardChanges(
  store: ProjectStore,
  endpoint: EditorEndpoint,
  hooks: ForwardHooks,
): () => void {
  // The project as a player has it, with or without an empty `settings`: undoing the first of the
  // editor's own settings takes `settings` away, which says nothing of what was in it.
  const project = () => store.listDocs('project')[0];
  const delivered = (): string => {
    const { settings, ...rest } = deliveredProject(project()?.data ?? {});
    return JSON.stringify([rest, settings ?? {}]);
  };
  let before = delivered();
  return store.subscribe((change) => {
    if (hooks.needsRestart?.(change)) {
      hooks.restart();
      return;
    }
    const id = project()?.id;
    const same =
      id !== undefined && change.docIds.includes(id) && before === (before = delivered());
    const patches = change.patches.filter((p) => !(p.docId === id && (same || isEditorSetting(p))));
    endpoint.queuePatches(hooks.feeds.patches(patches));
    for (const id of change.docIds) {
      const doc = store.getDoc(id);
      if (doc?.kind === 'asset') hooks.asset(doc);
    }
  });
}

/** The Play tab's `attach`: one call per run (`runId`); the returned cleanup ends the run. */
export function createPlayAttach(host: PlayHost, page: string = PLAY_PAGE): PlayerAttach {
  return (stage, runId) => {
    const play = usePlay.getState();
    if (play.status === 'stopped') return () => {};
    const store = host.store();
    // P1 feeds (08 § 8.5): those that are enabled now and that the user allowed. The page's CSP
    // lets it connect to exactly them (09 § 9.7).
    const feeds = new RunFeeds(store, host.root);
    let frame: PlayFrame | null = null;
    const cleanups: (() => void)[] = [() => frame?.dispose()];
    let ep: EditorEndpoint | null = null;
    let disposed = false;
    let lastError: string | null = null;
    /** Overlay id → component document, from the latest snapshot (for node paths). */
    const overlayDocs = new Map<string, string>();
    const where = (path: string) => resolveNodePath(store, path, (id) => overlayDocs.get(id));

    const current = () => !disposed && usePlay.getState().runId === runId;
    const setStatus = (status: PlayStatus, error?: string) => {
      if (current()) usePlay.getState().setStatus(status, error);
    };

    // Console entries arrive up to 200/s: add them in batches.
    let pending: Omit<ConsoleEntry, 'id'>[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const addEntry = (e: Omit<ConsoleEntry, 'id'>) => {
      pending.push(e);
      flushTimer ??= setTimeout(() => {
        flushTimer = null;
        const list = pending;
        pending = [];
        if (current()) usePlay.getState().addEntries(list);
      }, CONSOLE_FLUSH_MS);
    };
    cleanups.push(() => {
      if (flushTimer !== null) clearTimeout(flushTimer);
    });

    const run = async () => {
      let port: MessagePort;
      try {
        const src = await (host.playPage
          ? host.playPage(feeds.urls)
          : Promise.resolve(playPageUrl(page, feeds.urls)));
        if (disposed) return;
        frame = createPlayFrame(stage, src);
        port = await frame.port;
      } catch (e) {
        setStatus('failed', e instanceof Error ? e.message : String(e));
        return;
      }
      if (disposed) {
        port.close();
        return;
      }
      const endpoint = new EditorEndpoint(messagePortPort(port), {
        getDoc: (id) => feeds.data(store.getDoc(id)),
        includeDoc: (id) => store.getDoc(id)?.kind !== 'asset',
      });
      ep = endpoint;
      cleanups.push(() => endpoint.close());
      endpoint.onStatus((s) => {
        const mapped = STATUS[s];
        if (mapped) setStatus(mapped, mapped === 'failed' ? (lastError ?? undefined) : undefined);
      });
      endpoint.onError((e) => {
        lastError = e.message;
        addEntry({ t: 0, kind: 'log', level: 'error', message: `${e.code}: ${e.message}` });
        // A player `error` sets the status to failed before its message arrives here.
        if (e.fatal || endpoint.status === 'failed') setStatus('failed', e.message);
      });
      endpoint.on('log', (p) =>
        addEntry({
          t: p.t,
          kind: 'log',
          level: p.level,
          message: p.message,
          ...(p.docId ? { docId: p.docId } : {}),
          ...(p.nodeId ? { nodeId: p.nodeId } : {}),
        }),
      );
      // The runtime mirrors every warning and error to `log`; its `log` traces would repeat them.
      endpoint.on('trace', (p) => {
        if (p.kind !== 'log') addEntry(traceToEntry(p, where));
      });
      endpoint.on('perf', (p) => {
        if (current()) usePlay.getState().setPerf(p);
      });
      // The Inspector shows the picked node's live values; opening its document here would
      // cover the Play tab.
      const pick = (path: string | null): void => {
        endpoint.highlight(path);
        const target = path ? where(path) : null;
        if (current())
          usePlay.getState().setPicked(path === null ? null : { path, ...(target ?? {}) });
      };
      endpoint.on('picked', (p) => pick(p.nodePath));

      // Read every asset file before building the bundle, so both see the same documents.
      const assets: Record<string, AssetBytes> = {};
      await Promise.all(
        store.listDocs('asset').map(async (doc) => {
          const bytes = await host.readAsset(doc).catch(() => null);
          if (bytes) assets[doc.id] = bytes;
        }),
      );
      // The engine's files, as bytes for the sandbox.
      let engine: Awaited<ReturnType<typeof engineBytes>>;
      try {
        engine = await engineBytes();
      } catch (e) {
        if (!disposed)
          setStatus(
            'failed',
            `The engine cannot be loaded: ${e instanceof Error ? e.message : String(e)}`,
          );
        return;
      }
      if (disposed) return;

      const state = usePlay.getState();
      const vehicle = host.vehicle?.(state.startScreen) ?? null;
      // Switching the device restarts the run (07 § 7.15); other changes hot-reload.
      const runsOn = () =>
        JSON.stringify(host.vehicle?.(state.startScreen)?.displays ?? host.device());
      const deviceKey = runsOn();
      const [first, ...others] = vehicle?.displays ?? [];
      const companions = await Promise.all(
        others.map(async ({ deviceProfile, startScreen, project }): Promise<CompanionInit> => {
          const other = project === undefined ? null : await host.otherProject?.(project);
          return { deviceProfile, startScreen, ...(other ?? {}) };
        }),
      );
      if (disposed) return;
      const init: InitPayload = {
        bundle: feeds.bundle(host.bundle()),
        deviceProfile: first?.deviceProfile ?? host.device(),
        startScreen: first?.startScreen ?? state.startScreen,
        ...(companions.length > 0 ? { companions } : {}),
        ...themeAndLocale(store),
        seed: seedOf(store),
        options: state.options,
        simulate: state.simulation,
        assets,
        engine,
      };
      const off = forwardChanges(store, endpoint, {
        feeds,
        needsRestart: (change) =>
          runsOn() !== deviceKey ||
          // Another set of feeds needs a page with another CSP (09 § 9.7).
          (change.docIds.some((id) => store.getDoc(id)?.kind === 'data' || !store.getDoc(id)) &&
            feeds.changed()),
        restart: () => {
          if (current()) usePlay.getState().restart();
        },
        asset: (doc) => void sendAsset(endpoint, doc),
      });
      cleanups.push(off);
      // So does another project on one of the displays when it was read or changed, also while its
      // files were on their way.
      const follow = (): void => {
        if (current() && runsOn() !== deviceKey) usePlay.getState().restart();
      };
      cleanups.push(useOtherProjects.subscribe(follow));
      if (companions.length > 0) follow();
      if (disposed) return;
      // So does turning the in-vehicle view on or off: other displays run then.
      cleanups.push(
        useVehicle.subscribe((s, prev) => {
          if (s.on !== prev.on && current()) usePlay.getState().restart();
        }),
      );
      // 07 § 7.11 hot reload: an asset file changed on disk while its meta did not.
      cleanups.push(
        onAssetFileChanged((id) => {
          const doc = store.getDoc(id);
          if (doc?.kind === 'asset') void sendAsset(endpoint, doc);
        }),
      );
      // Before it loads: its displays are in place from the first frame then.
      if (vehicle !== null) connectVehicle(endpoint, vehicle, pick);
      try {
        await endpoint.init(init, {
          transfer: [
            ...Object.values(assets).map((a) => a.bytes),
            ...companions.flatMap((c) => Object.values(c.assets ?? {}).map((a) => a.bytes)),
            engine.wasm,
            engine.font,
            engine.logic,
          ],
        });
      } catch (e) {
        setStatus('failed', lastError ?? (e instanceof Error ? e.message : String(e)));
        return;
      }
      if (disposed) return;
      // Controls set while the player was loading.
      const now = usePlay.getState();
      if (now.paused) endpoint.control('pause');
      if (now.timeScale !== 1) endpoint.control('timeScale', now.timeScale);
      if (now.simulation !== state.simulation) endpoint.simulate(now.simulation);
      for (const [path, value] of Object.entries(now.dataOverrides))
        endpoint.dataOverride(path, value);
      // The CAN tab (07 § 7.23) asks the player for frames, replays and the simulated bus.
      useCanLive.getState().connect({
        frame: (f) => endpoint.canFrame(f),
        replay: (frames, speed, loop) =>
          endpoint.canReplay(frames === null ? null : { frames, speed, loop }),
        simulate: (source, message, on) => endpoint.canSimulate(source, message, on),
      });
      pollLiveData(endpoint);
    };

    /** The in-vehicle view tells the page where its displays are seen, and hears of their light. */
    const connectVehicle = (
      endpoint: EditorEndpoint,
      vehicle: VehicleRun,
      pick: (path: string | null) => void,
    ) => {
      const connection = {
        roles: vehicle.roles,
        others: vehicle.displays.map((d) => d.project !== undefined),
        sizes: vehicle.displays.map(({ deviceProfile: d }) => ({
          width: d.width,
          height: d.height,
        })),
        send: (p: VehiclePayload) => {
          if (!disposed) endpoint.vehicle(p);
        },
        picture: (display: number, width: number, height: number) =>
          endpoint.getPicture({ display, width, height }),
        texts: () => endpoint.getTexts(),
        where,
        highlight: (path: string | null) => {
          if (!disposed) endpoint.highlight(path);
        },
        pick,
      };
      endpoint.on('displayLight', (p) => {
        if (current()) useVehicleLink.setState({ light: p.colors });
      });
      endpoint.on('look', (p) => useVehicleLink.getState().look?.(p));
      useVehicleLink.getState().connect(connection);
      cleanups.push(() => {
        if (useVehicleLink.getState().connection === connection)
          useVehicleLink.getState().connect(null);
      });
    };

    const sendAsset = async (endpoint: EditorEndpoint, doc: Doc) => {
      const bytes = await host.readAsset(doc).catch(() => null);
      if (!bytes || disposed) return;
      endpoint.assetChanged(
        {
          assetId: doc.id,
          url: '',
          hash: await sha256(bytes.bytes),
          meta: doc.data,
          bytes: bytes.bytes,
          ...(bytes.mime ? { mime: bytes.mime } : {}),
        },
        { transfer: [bytes.bytes] },
      );
    };

    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    const pollLiveData = (endpoint: EditorEndpoint) => {
      pollTimer = null;
      if (disposed) return;
      const next = () => {
        if (!disposed) pollTimer = setTimeout(() => pollLiveData(endpoint), LIVE_DATA_MS);
      };
      if (endpoint.status !== 'running') {
        next();
        return;
      }
      const picked = usePlay.getState().picked?.path;
      // The CAN tab's bus log: the frames after the newest one taken in (08 § 8.3 `includeCan`).
      const can = hasCanCatalog(store);
      // A picked glTF part (`…/n_car#DoorL`) shows its model's values (part overrides included).
      const valuesOf = picked === undefined ? undefined : modelPathOf(picked);
      endpoint
        .getSnapshot({
          includeData: liveDataPaths(store),
          ...(valuesOf ? { includeValues: [valuesOf] } : {}),
          ...(can ? { includeCan: useCanLive.getState().seq } : {}),
        })
        .then((snap) => {
          if (!current()) return;
          overlayDocs.clear();
          for (const o of snap.overlays ?? []) overlayDocs.set(o.id, o.component);
          // The State map's live view (07 § 7.22): every instance's current states.
          useMapLive.getState().update(
            liveInstances(store, snap.states, (id) => overlayDocs.get(id)),
            performance.now(),
          );
          const play = usePlay.getState();
          if (snap.data) play.setLiveData(snap.data);
          play.setFeeds(snap.feeds ?? []);
          if (picked && valuesOf && play.picked?.path === picked)
            play.setLiveValues(snap.values[valuesOf] ?? null);
          if (snap.can) useCanLive.getState().update(snap.can);
        })
        .catch(() => {})
        .finally(next);
    };
    cleanups.push(() => {
      if (pollTimer !== null) clearTimeout(pollTimer);
      useMapLive.getState().clear();
      useCanLive.getState().clear();
    });

    // Editor → player controls.
    cleanups.push(
      usePlay.subscribe((s, prev) => {
        if (!ep || s.runId !== runId) return;
        if (s.paused !== prev.paused) ep.control(s.paused ? 'pause' : 'resume');
        if (s.timeScale !== prev.timeScale) ep.control('timeScale', s.timeScale);
        if (s.simulation !== prev.simulation) ep.simulate(s.simulation);
        if (s.options !== prev.options) {
          const diff = optionsDiff(prev.options, s.options);
          if (Object.keys(diff).length > 0) ep.setOptions(diff);
          if (prev.options.inspect && !s.options.inspect) ep.highlight(null);
        }
        if (s.dataOverrides !== prev.dataOverrides) {
          for (const [path, value] of Object.entries(s.dataOverrides))
            if (prev.dataOverrides[path] !== value) ep.dataOverride(path, value);
          for (const path of Object.keys(prev.dataOverrides))
            if (!(path in s.dataOverrides)) ep.dataOverride(path, null);
        }
      }),
      // The user allowed a feed: a new run connects it.
      useFeedConsent.subscribe(() => {
        if (current() && feeds.changed()) usePlay.getState().restart();
      }),
      useEditor.subscribe((s, prev) => {
        if (!ep) return;
        if (s.previewTheme !== prev.previewTheme || s.previewLocale !== prev.previewLocale)
          ep.setOptions(themeAndLocale(store));
      }),
    );
    const onStep = () => ep?.control('step');
    window.addEventListener('hmicraft:play-step', onStep);
    cleanups.push(() => window.removeEventListener('hmicraft:play-step', onStep));
    // Keys the editor keeps while the prototype has focus (F5 stops Play): replay them here.
    const onHostKey = (e: MessageEvent) => {
      const data: unknown = e.data;
      if (frame === null || e.source !== frame.iframe.contentWindow || !isHostKey(data)) return;
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: data.key, shiftKey: data.shiftKey === true }),
      );
    };
    window.addEventListener('message', onHostKey);
    cleanups.push(() => window.removeEventListener('message', onHostKey));

    void run();
    return () => {
      disposed = true;
      for (const fn of cleanups.reverse()) fn();
    };
  };
}
