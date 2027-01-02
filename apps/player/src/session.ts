/**
 * `PlayerSession`: the player's side of a Play session (08 § 8.3), independent of the DOM. It
 * answers the handshake, loads the bundle into a runtime-core `Player` in play mode, applies hot
 * reloads with document revisions, runs commands, and reports logs, traces, perf, picks and
 * snapshots. The host supplies the render backend, the clock and a view for overlays; the DOM
 * shell (`dom-shell.ts`) drives `frame()` from `requestAnimationFrame` and feeds `input()`.
 *
 * Messages that arrive while the bundle loads are queued and handled in order afterwards
 * (`ping` is answered at once by the endpoint).
 */
import {
  DEFAULT_PLAY_OPTIONS,
  ERROR_CODES,
  PROTOCOL_VERSION,
  type AssetChangedPayload,
  type Capabilities,
  type ControlPayload,
  type DocPatchPayload,
  type DocSetPayload,
  type EditorMessages,
  type Envelope,
  type GetSnapshotPayload,
  type InitPayload,
  type LogPayload,
  type PerfPayload,
  type PicturePayload,
  type PlayOptions,
  type PlayerEndpoint,
  type SetOptionsPayload,
  type ShownText,
  type SnapshotPayload,
  type TracePayload,
  type VehiclePayload,
} from '@hmicraft/protocol';
import {
  docIdOf,
  type BundleAsset,
  type ControlCommand,
  type FeedTransport,
  type InputEvent,
  type LogEntry,
  type Player,
  type Quad,
  type RenderBackend,
  type TraceEntry,
} from '@hmicraft/runtime-core';
import type { BundleDocument, DeviceProfile } from '@hmicraft/schema';

import { AssetUrls, assetKindOf, type ObjectUrlApi } from './assets';
import { layoutNodes, layoutPaths } from './bounds';
import { inspect3d, inspectQuad } from './inspect3d';
import { DocStore } from './docs';
import { clampDt } from './fit';
import { PerfMeter, type PerfSample } from './perf';
import { following, isShared, sharedFields, type SharedFields } from './shared-data';
import { shownTexts } from './texts';
import { PLAYER_VERSION } from './version';

/** Rendering counters a backend may offer (renderer-web's `PixiBackend.frameStats`). */
export interface BackendFrameCounters {
  drawCalls: number;
  triangles: number;
  textureMB: number;
}

export type ShellBackend = RenderBackend & { frameStats?(): BackendFrameCounters };

/** A `viewport3d` that drew its scene again this frame (`FrameStats.redraw3d`), for 07 § 7.15. */
export interface RedrawFlash {
  /** Node path of the viewport. */
  path: string;
  /** Its box in root design px. */
  quad: Quad;
}

/** Overlay geometry in root design px. */
export interface OverlayState {
  /** Outline requested by the editor (`highlight`). */
  highlight: Quad | null;
  /** Inspect mode: the node under the pointer. */
  hover: Quad | null;
  /** Layout bounds of every node (`layoutBounds`). */
  bounds: readonly Quad[];
}

/** What the session shows; the DOM shell implements it. */
export interface SessionView {
  setOptions(options: Readonly<PlayOptions>): void;
  setOverlays(overlays: OverlayState): void;
  /** HUD numbers, or null to hide the HUD. */
  setPerf(perf: PerfPayload | null): void;
  /** A fatal error: the prototype stopped. */
  showError(title: string, message: string): void;
  /** Removes the error page again (device preview: a new connection starts over). Optional. */
  clearError?(): void;
  /**
   * "3D redraw flashes" (07 § 7.15, `PlayOptions.redrawFlashes`): called every frame while the
   * switch is on, with the viewports that drew again in that frame (often none); the view
   * outlines them briefly. `null`: the switch went off, remove every flash. Optional.
   */
  redrawFlashes?(flashes: readonly RedrawFlash[] | null): void;
}

/** What the session adds to a backend it asks for. */
export interface BackendExtras {
  /**
   * The engine's drawing from object URLs of the module and the built-in font the editor sent
   * (`init.engine`, an extension). Absent: the page's own files.
   */
  engineFiles?: { wasm: string; font: string };
}

export interface SessionHost {
  /**
   * Creates the render backend for a device screen (design px). `display`: 0 for the prototype
   * itself, then the further displays of `init.companions`.
   */
  createBackend(
    device: DeviceProfile,
    extras: BackendExtras,
    display: number,
  ): Promise<ShellBackend>;
  /**
   * A player of the engine's logic: from the module the editor sent (`init.engine.logic`), else
   * from the page's own. `bundle` is the one it will load: it may be packed meanwhile.
   */
  createPlayer(logic: ArrayBuffer | null, bundle: BundleDocument): Promise<Player>;
  /** Monotonic milliseconds (performance.now). */
  now(): number;
  /** Wall clock for `time.now` (06 § 6.4). Default `Date.now`. */
  wallClock?(): number;
  objectUrls: ObjectUrlApi;
  /** Loads `init.bundleUrl` (device preview). */
  fetchJson(url: string): Promise<unknown>;
  view: SessionView;
  /** The view of a further display (`init.companions`). Absent: it shows no overlays. */
  companionView?(display: number): SessionView;
  /**
   * Device preview (08 § 8.4): keep running when the connection closes (default false: the
   * session disposes with it). `reconnect` then continues on a new connection.
   */
  survivesDisconnect?: boolean;
  /** The in-vehicle view: where the displays are seen, or null for the flat view. */
  vehicle?(payload: VehiclePayload): void;
  /** The picture of a display as it is now. Null: it cannot be made. */
  picture?(display: number, width: number, height: number): PicturePayload | null;
  /**
   * P1 external data feeds (08 § 8.5): the transport runtime-core connects them with (the DOM
   * shell: WebSocket with auto-reconnect, `feeds.ts`). Absent: feeds stay off.
   */
  feeds?: FeedTransport;
  /**
   * P1 sequences: reads a CSV data asset that came without bytes (device preview, web export:
   * the asset URL). Absent: only assets sent as bytes (`init.assets`) can be read.
   */
  fetchText?(url: string): Promise<string>;
}

export type SessionState = 'idle' | 'loading' | 'running' | 'failed' | 'disposed';

/** `control step` without a value advances one 60 Hz frame. */
export const DEFAULT_STEP_MS = 1000 / 60;
/** Consecutive failing frames before the player gives up (the runtime should never throw). */
const MAX_FRAME_FAILURES = 3;
/** How often the layout-bounds path list is rebuilt, ms. */
const BOUNDS_REFRESH_MS = 500;

const EMPTY_OVERLAYS: OverlayState = { highlight: null, hover: null, bounds: [] };

/** A further display of the same vehicle (`init.companions`). */
interface Companion {
  display: number;
  device: DeviceProfile;
  player: Player;
  backend: ShellBackend;
  view: SessionView | null;
  hoverPath: string | null;
  offs: (() => void)[];
  /** Null: it runs the same project as the first display. */
  other: OtherProject | null;
}

/** A project of its own on a further display. */
interface OtherProject {
  bundle: BundleDocument;
  assets: AssetUrls;
  docs: DocStore;
  /** CSV files, by asset id. */
  data: ReadonlyMap<string, ArrayBuffer>;
  shared: SharedFields;
  /** What was copied last of each shared value. */
  copied: Map<string, unknown>;
  themes: readonly string[];
  locales: readonly string[];
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];
}

/** The wanted theme or language if a project has it, else its first one. */
const known = (wanted: string, has: readonly string[]): string =>
  has.includes(wanted) ? wanted : (has[0] ?? wanted);

/** Bytes of the CSV files among the assets of a bundle, by asset id. */
function dataBytesOf(
  bundle: Readonly<Record<string, unknown>>,
  bytes: InitPayload['assets'],
): Map<string, ArrayBuffer> {
  const out = new Map<string, ArrayBuffer>();
  const assets = Array.isArray(bundle['assets']) ? (bundle['assets'] as unknown[]) : [];
  for (const a of assets) {
    if (!isRecord(a) || a['kind'] !== 'data' || typeof a['id'] !== 'string') continue;
    const data = bytes?.[a['id']]?.bytes;
    if (data instanceof ArrayBuffer) out.set(a['id'], data);
  }
  return out;
}

/** The boolean switches of a partial options object (anything else is ignored). */
function optionSwitches(v: unknown): Partial<PlayOptions> {
  const out: Partial<PlayOptions> = {};
  if (!isRecord(v)) return out;
  for (const key of Object.keys(DEFAULT_PLAY_OPTIONS) as (keyof PlayOptions)[]) {
    const value = v[key];
    if (typeof value === 'boolean') out[key] = value;
  }
  return out;
}

function toLog(e: LogEntry): LogPayload {
  const out: LogPayload = { level: e.level, message: e.message, t: e.t };
  if (e.docId !== undefined) out.docId = e.docId;
  if (e.nodeId !== undefined) out.nodeId = e.nodeId;
  return out;
}

function toTrace(e: TraceEntry): TracePayload {
  const out: TracePayload = { t: e.t, kind: e.kind };
  if (e.path !== undefined) out.path = e.path;
  if (e.detail !== undefined) out.detail = e.detail;
  return out;
}

export class PlayerSession {
  private state: SessionState = 'idle';
  /** The device profile being played, once loaded. */
  device: DeviceProfile | null = null;
  private player: Player | null = null;
  private backend: ShellBackend | null = null;
  private companions: Companion[] = [];
  /** The display whose prototype chose a theme or language in this frame. */
  private lookChosenBy: Player | null = null;
  /** Devices of the further displays, once loaded. */
  get companionDevices(): readonly DeviceProfile[] {
    return this.companions.map((c) => c.device);
  }
  private docs = new DocStore([]);
  private readonly assets: AssetUrls;
  private readonly perf = new PerfMeter();
  private options: PlayOptions = { ...DEFAULT_PLAY_OPTIONS };
  private queue: (() => void)[] = [];
  private loadGeneration = 0;
  private failures = 0;
  private lastT = 0;
  private highlightPath: string | null = null;
  private hoverPath: string | null = null;
  private overlaysShown = false;
  private boundsPaths: string[] = [];
  private boundsAt = -Infinity;
  private boundsVersion = -1;
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private readonly offs: (() => void)[] = [];
  private playerOffs: (() => void)[] = [];
  /** Object URLs of `init.engine`, revoked with the backend that uses them. */
  private engineUrls: string[] = [];
  /** Object URLs replaced by `assetChanged`, released once that asset's reload settled. */
  private readonly replacedUrls = new Map<string, string[]>();
  /** Bytes of the CSV data assets (P1 sequences), by asset id, from `init` and `assetChanged`. */
  private readonly dataBytes = new Map<string, ArrayBuffer>();

  /** `hello.capabilities`, kept for `reconnect`. */
  private capabilities: Capabilities | null = null;

  constructor(
    private endpoint: PlayerEndpoint,
    private readonly host: SessionHost,
  ) {
    this.assets = new AssetUrls(host.objectUrls);
  }

  /** Current state. */
  get status(): SessionState {
    return this.state;
  }

  /** Subscribes to the editor's messages and sends `hello`. */
  start(capabilities: Capabilities): void {
    const ep = this.endpoint;
    const on = <K extends keyof EditorMessages & string>(
      type: K,
      fn: (payload: EditorMessages[K], env: Envelope<K, EditorMessages[K]>) => void,
    ): void => {
      this.offs.push(ep.on(type, (p, env) => this.enqueue(() => fn(p, env))));
    };
    this.offs.push(ep.on('init', (p, env) => this.onInit(p, env.seq)));
    on('docPatch', (p, env) => this.onDocPatch(p, env.seq));
    on('docSet', (p) => this.onDocSet(p));
    on('docRemove', (p) => this.onDocRemove(p.docId));
    on('assetChanged', (p) => this.onAssetChanged(p));
    on('control', (p) => this.onControl(p));
    on('navigate', (p) => this.player?.resetRoot(String(p.screen)));
    // Another project follows the first one in what they share.
    on('dataOverride', (p) =>
      this.withProject((pl) => pl.setDataOverride(String(p.path), p.value ?? null)),
    );
    on('dataWrite', (p) => this.withProject((pl) => pl.writeData(String(p.path), p.value ?? null)));
    // P1 CAN (05 § 5.9.1): frames, recordings and the simulated bus from the editor's CAN tab.
    on('canFrame', (p) => this.withProject((pl) => pl.canFrame(p)));
    on('canReplay', (p) =>
      this.withProject((pl) =>
        pl.canReplay(p === null ? null : p.frames, {
          ...(typeof p?.speed === 'number' ? { speed: p.speed } : {}),
          loop: p?.loop === true,
        }),
      ),
    );
    on('canSimulate', (p) =>
      this.withProject(
        (pl) => void pl.canSimulate(String(p.source), String(p.message), p.on === true),
      ),
    );
    on('simulate', (p) => this.withPlayer((pl) => pl.simulate(p.on === true)));
    on('setOptions', (p) => this.onSetOptions(p));
    on('highlight', (p) => {
      this.highlightPath = typeof p.nodePath === 'string' ? p.nodePath : null;
      this.updateOverlays(true);
    });
    on('getSnapshot', (p, env) => this.onGetSnapshot(p, env.seq));
    // Not queued: known while the prototype loads, its displays are in place from the first frame.
    // `null` arrives as an empty payload.
    this.offs.push(
      ep.on('vehicle', (p) => this.host.vehicle?.(Array.isArray(p?.displays) ? p : null)),
    );
    on('getPicture', (p, env) => {
      const picture = this.host.picture?.(p.display, p.width, p.height) ?? null;
      const none: PicturePayload = { width: 0, height: 0, pixels: new ArrayBuffer(0) };
      this.endpoint.picture(picture ?? none, env.seq);
    });
    on('getTexts', (_p, env) => {
      void this.texts().then((displays) => this.endpoint.texts({ displays }, env.seq));
    });
    if (!this.host.survivesDisconnect) this.offs.push(ep.onClose(() => this.dispose()));
    this.capabilities = capabilities;
    ep.hello({ protocol: PROTOCOL_VERSION, player: PLAYER_VERSION, capabilities });
  }

  /**
   * Device preview (08 § 8.4): continues on a new connection after the old one dropped. The
   * prototype keeps running until the editor answers the new `hello` with `init`, which loads
   * the current project again (patches sent while disconnected are not replayed). A session
   * that stopped with a fatal error starts over.
   */
  reconnect(endpoint: PlayerEndpoint): void {
    if (this.state === 'disposed' || this.capabilities === null) return;
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.queue = [];
    if (this.endpoint !== endpoint) this.endpoint.close();
    this.endpoint = endpoint;
    if (this.state === 'failed') {
      this.state = 'idle';
      this.host.view.clearError?.();
    }
    this.start(this.capabilities);
  }

  /** Runs one display frame: `step(dt)` with dt clamped to [0, 100] ms (05 § 5.3). */
  frame(dtMs: number): void {
    const player = this.player;
    if (this.state !== 'running' || player === null) return;
    const t0 = this.host.now();
    try {
      const stats = player.step(clampDt(dtMs));
      // The other displays make the same step; what one writes the others have in the next.
      for (const c of this.companions) {
        this.copyShared(player, c);
        c.player.step(clampDt(dtMs));
      }
      if (this.lookChosenBy !== null) this.shareLook(this.lookChosenBy);
      this.lastT = stats.t;
      this.failures = 0;
      if (this.options.redrawFlashes) this.flashRedraws(player, stats.redraw3d ?? []);
    } catch (e) {
      // The runtime never throws (05 § 5.14); if it does anyway, stop after a few frames.
      this.failures++;
      this.log('error', `Frame failed: ${messageOf(e)}`);
      if (this.failures >= MAX_FRAME_FAILURES) {
        this.fatal(ERROR_CODES.crashed, `The prototype stopped: ${messageOf(e)}`);
        return;
      }
    }
    const t1 = this.host.now();
    const sample = this.perf.frame(t1, t1 - t0);
    if (sample !== null) this.reportPerf(sample);
    this.updateOverlays(false);
  }

  /**
   * Input in root design px (05 § 5.7). In Inspect mode, pointer input picks nodes instead of
   * reaching the prototype; keys still reach it. `display`: which one it is for (keys go to all).
   */
  input(ev: InputEvent, display = 0): void {
    const companion = this.companions.find((c) => c.display === display) ?? null;
    if (ev.type === 'keyDown' || ev.type === 'keyUp') {
      for (const c of this.companions) c.player.dispatch(ev);
    } else if (display > 0 && companion === null) {
      return;
    }
    const player = companion?.player ?? this.player;
    if (this.state !== 'running' || player === null) return;
    // The editor knows nothing of the nodes of another project.
    if (this.options.inspect && companion?.other && ev.type !== 'keyDown' && ev.type !== 'keyUp')
      return;
    if (this.options.inspect && ev.type !== 'keyDown' && ev.type !== 'keyUp') {
      if (ev.type === 'pointerDown') {
        const paths = [...player.pick(ev.x, ev.y)];
        const target = this.inspectTarget(player, paths);
        // 07 § 7.15: on a viewport3d the model (glTF part) under the tap is the picked node.
        const in3d = inspect3d(player, target, ev.x, ev.y);
        this.endpoint.picked({ nodePath: in3d[0] ?? target, paths: [...in3d, ...paths] });
      } else if (ev.type === 'pointerMove') {
        const target = this.inspectTarget(player, player.pick(ev.x, ev.y));
        const hover = inspect3d(player, target, ev.x, ev.y)[0] ?? target;
        this.hoverPath = companion === null ? hover : null;
        for (const c of this.companions) c.hoverPath = c === companion ? hover : null;
      }
      return;
    }
    if (ev.type === 'pointerDown' || ev.type === 'pointerMove') {
      if (ev.type === 'pointerDown' || this.activePointers.has(ev.pointerId ?? 1)) {
        this.activePointers.set(ev.pointerId ?? 1, { x: ev.x, y: ev.y });
      }
    } else if (ev.type === 'pointerUp' || ev.type === 'pointerCancel') {
      this.activePointers.delete(ev.pointerId ?? 1);
    }
    player.dispatch(ev);
  }

  /** 07 § 7.15 "3D redraw flashes": the boxes of the viewports this frame drew again. */
  private flashRedraws(player: Player, paths: readonly string[]): void {
    const flashes: RedrawFlash[] = [];
    for (const path of paths) {
      const quad = player.getWorldBox(path);
      if (quad !== null) flashes.push({ path, quad });
    }
    this.host.view.redrawFlashes?.(flashes);
  }

  /** Current switches. */
  get playOptions(): Readonly<PlayOptions> {
    return this.options;
  }

  /** Stops everything and closes the endpoint. */
  dispose(): void {
    if (this.state === 'disposed') return;
    this.state = 'disposed';
    this.queue = [];
    for (const off of this.offs) off();
    this.offs.length = 0;
    this.teardown();
    this.assets.dispose();
    this.endpoint.close();
  }

  // ------------------------------------------------------------------- loading

  private enqueue(fn: () => void): void {
    if (this.state === 'running') this.safely(fn);
    else if (this.state === 'idle' || this.state === 'loading') this.queue.push(fn);
  }

  private onInit(payload: InitPayload, initSeq: number): void {
    if (this.state === 'disposed' || this.state === 'failed') return;
    if (this.state === 'loading') {
      // A newer init replaces the one being loaded; queued messages belonged to the old one.
      this.queue = [];
    }
    void this.load(payload, initSeq);
  }

  private async load(payload: InitPayload, initSeq: number): Promise<void> {
    const generation = ++this.loadGeneration;
    const started = this.host.now();
    this.state = 'loading';
    this.teardown();
    try {
      const raw: unknown =
        payload.bundle ??
        (typeof payload.bundleUrl === 'string'
          ? await this.host.fetchJson(payload.bundleUrl)
          : undefined);
      if (generation !== this.loadGeneration || this.state !== 'loading') return;
      if (!isRecord(raw) || !isRecord(raw['project'])) throw new Error('The bundle is invalid');
      const device = payload.deviceProfile;
      if (!isRecord(device) || !(device.width > 0) || !(device.height > 0)) {
        throw new Error('The device profile has no size');
      }
      this.keepDataBytes(raw, payload.assets);
      const bundle = this.assets.prepareBundle(raw as unknown as BundleDocument, payload.assets);
      const documents = (bundle as unknown as { documents?: unknown }).documents;
      this.docs = new DocStore(Array.isArray(documents) ? documents : []);
      this.options = { ...DEFAULT_PLAY_OPTIONS, ...optionSwitches(payload.options) };
      this.highlightPath = null;
      this.hoverPath = null;
      const engine = isRecord(payload.engine) ? payload.engine : null;
      const engineFiles = this.engineFiles(engine);
      // The logic gets ready while the drawing does.
      const logic = engine?.['logic'] instanceof ArrayBuffer ? engine['logic'] : null;
      const nextPlayer = this.host.createPlayer(logic, bundle);
      nextPlayer.catch(() => undefined);
      const extras = engineFiles !== null ? { engineFiles } : {};
      const more = this.companionInits(payload).map(async (c, i) => {
        const display = i + 1;
        const other = c.project === null ? null : this.otherProject(bundle, c.project);
        const b = await this.host.createBackend(c.deviceProfile, extras, display);
        const p = await this.host.createPlayer(logic, other?.bundle ?? bundle);
        return { ...c, display, backend: b, player: p, other };
      });
      const backend = await this.host.createBackend(device, extras, 0);
      const others = await Promise.all(more);
      if (generation !== this.loadGeneration || this.state !== 'loading') {
        backend.dispose();
        for (const o of others) {
          o.player.dispose();
          o.backend.dispose();
          o.other?.assets.dispose();
        }
        void nextPlayer.then((p) => p.dispose());
        return;
      }
      for (const o of others) {
        this.companions.push({
          display: o.display,
          device: o.deviceProfile,
          player: o.player,
          backend: o.backend,
          view: this.host.companionView?.(o.display) ?? null,
          hoverPath: null,
          offs: [],
          other: o.other,
        });
      }
      this.backend = backend;
      // Loads requested by the runtime (now or after a restart) use the newest asset URLs.
      for (const [b, urls] of [
        [backend, this.assets] as const,
        ...this.companions.map((c) => [c.backend, c.other?.assets ?? this.assets] as const),
      ]) {
        const loadAsset = b.loadAsset.bind(b);
        b.loadAsset = (asset) => loadAsset({ ...asset, url: urls.urlOf(asset.id) ?? asset.url });
      }
      const player = await nextPlayer;
      if (generation !== this.loadGeneration || this.state !== 'loading') {
        player.dispose();
        return;
      }
      this.player = player;
      this.device = device;
      const wall = this.host.wallClock ?? (() => Date.now());
      player.setClock(wall);
      this.playerOffs = [
        player.onLog((e) => this.endpoint.log(toLog(e))),
        player.onTrace((e) => {
          if (e.kind === 'asset') this.assetSettled(e.detail);
          this.endpoint.trace(toTrace(e));
        }),
      ];
      const startScreen = typeof payload.startScreen === 'string' ? payload.startScreen : '';
      const common = {
        mode: 'play' as const,
        locale: String(payload.locale),
        theme: String(payload.theme),
        seed: typeof payload.seed === 'number' && Number.isFinite(payload.seed) ? payload.seed : 0,
        // P1: CSVs of sequences, and external data feeds (08 § 8.5).
        readDataAsset: (asset: BundleAsset) => this.readDataAsset(asset),
        ...(this.host.feeds !== undefined ? { feeds: this.host.feeds } : {}),
        simulate: payload.simulate !== false,
      };
      player.load(bundle, {
        ...common,
        deviceProfile: device,
        backend,
        ...(startScreen !== '' ? { rootDocId: startScreen } : {}),
      });
      others.forEach((o, i) => {
        const c = this.companions[i];
        if (c === undefined) return;
        this.joinCompanion(player, c, wall);
        const { other } = c;
        c.player.load(other?.bundle ?? bundle, {
          ...common,
          ...(other === null
            ? {}
            : {
                locale: known(common.locale, other.locales),
                theme: known(common.theme, other.themes),
                readDataAsset: (asset: BundleAsset) => this.readDataAsset(asset, other),
              }),
          deviceProfile: c.device,
          backend: c.backend,
          ...(o.startScreen !== '' ? { rootDocId: o.startScreen } : {}),
        });
        this.copyShared(player, c);
        c.player.step(0);
      });
      this.lastT = player.step(0).t;
      this.perf.reset();
      this.state = 'running';
      this.host.view.setOptions(this.options);
      for (const c of this.companions) c.view?.setOptions(this.options);
      this.host.view.setPerf(null);
      this.updateOverlays(true);
      this.endpoint.ready(Math.round(this.host.now() - started), initSeq);
      const queued = this.queue;
      this.queue = [];
      for (const fn of queued) {
        if (this.state !== 'running') break;
        this.safely(fn);
      }
    } catch (e) {
      if (generation !== this.loadGeneration) return;
      this.fatal(ERROR_CODES.loadFailed, `Could not start the prototype: ${messageOf(e)}`);
    }
  }

  /** The further displays that `init` names, without those that make no sense. */
  private companionInits(payload: InitPayload): {
    deviceProfile: DeviceProfile;
    startScreen: string;
    project: { bundle: BundleDocument; assets: InitPayload['assets'] } | null;
  }[] {
    const list: readonly unknown[] = Array.isArray(payload.companions) ? payload.companions : [];
    return list.flatMap((c) => {
      if (!isRecord(c) || !isRecord(c['deviceProfile'])) return [];
      const deviceProfile = c['deviceProfile'] as unknown as DeviceProfile;
      if (!(deviceProfile.width > 0) || !(deviceProfile.height > 0)) return [];
      const startScreen = typeof c['startScreen'] === 'string' ? c['startScreen'] : '';
      const bundle = c['bundle'];
      const project =
        isRecord(bundle) && isRecord(bundle['project'])
          ? {
              bundle: bundle as unknown as BundleDocument,
              assets: isRecord(c['assets']) ? (c['assets'] as InitPayload['assets']) : undefined,
            }
          : null;
      return [{ deviceProfile, startScreen, project }];
    });
  }

  /** Gets another project ready for a further display: what it shares with the first one, it follows. */
  private otherProject(
    first: BundleDocument,
    { bundle: raw, assets: bytes }: { bundle: BundleDocument; assets: InitPayload['assets'] },
  ): OtherProject {
    const assets = new AssetUrls(this.host.objectUrls);
    const shared = sharedFields(first, raw);
    const bundle = following(assets.prepareBundle(raw, bytes), shared.values);
    const { documents, project } = bundle as unknown as { documents?: unknown; project: unknown };
    const settings = isRecord(project) ? project : {};
    return {
      bundle,
      assets,
      docs: new DocStore(Array.isArray(documents) ? documents : []),
      data: dataBytesOf(raw as unknown as Readonly<Record<string, unknown>>, bytes),
      shared,
      copied: new Map(),
      themes: stringList(settings['themes']),
      locales: stringList(settings['locales']),
    };
  }

  /** The values that both projects have: another one follows the first. */
  private copyShared(player: Player, c: Companion): void {
    if (c.other === null) return;
    const { shared, copied } = c.other;
    for (const path of shared.values) {
      const value = player.getData(path);
      if (value === undefined || copied.get(path) === value) continue;
      copied.set(path, value);
      c.player.writeData(path, value);
    }
  }

  /**
   * Ties a further display to the first one, as in a vehicle: the clock, what the prototype writes
   * to its data, and the theme and language it chooses.
   */
  private joinCompanion(player: Player, c: Companion, wall: () => number): void {
    c.player.setClock(wall);
    const { other } = c;
    const share = (from: Player, to: Player): void => {
      c.offs.push(
        from.onWrite((path, value) => {
          if (other !== null && !isShared(other.shared, path)) return;
          // It has the value already: the first display says when it changes again.
          if (from === c.player) other?.copied.set(path, value);
          to.writeData(path, value);
        }),
        from.onTrace((e) => {
          if (e.kind !== 'action' || !isRecord(e.detail)) return;
          const name = e.detail['name'];
          if (name === 'setTheme' || name === 'setLocale') this.lookChosenBy = from;
        }),
      );
    };
    share(player, c.player);
    share(c.player, player);
    // Writes of one display to another, when there are more than two.
    for (const other of this.companions) {
      if (other.display < c.display) {
        share(other.player, c.player);
        share(c.player, other.player);
      }
    }
    c.offs.push(
      c.player.onLog((e) => {
        const entry = toLog(e);
        // Its nodes are not those of the project that the editor shows.
        if (other !== null) {
          delete entry.docId;
          delete entry.nodeId;
        }
        this.endpoint.log(entry);
      }),
      c.player.onTrace((e) => {
        if (e.kind !== 'asset' && other === null) this.endpoint.trace(toTrace(e));
      }),
    );
  }

  private teardown(): void {
    for (const c of this.companions) {
      for (const off of c.offs) off();
      try {
        c.player.dispose();
        c.backend.dispose();
        c.other?.assets.dispose();
      } catch {
        // Best effort.
      }
    }
    this.companions = [];
    this.lookChosenBy = null;
    for (const off of this.playerOffs) off();
    this.playerOffs = [];
    this.activePointers.clear();
    try {
      this.player?.dispose();
    } catch {
      // Best effort.
    }
    try {
      this.backend?.dispose();
    } catch {
      // Best effort.
    }
    this.player = null;
    this.backend = null;
    for (const url of this.engineUrls) this.host.objectUrls.revoke(url);
    this.engineUrls = [];
    for (const urls of this.replacedUrls.values()) for (const url of urls) this.assets.release(url);
    this.replacedUrls.clear();
  }

  /** Remembers the bytes of the bundle's `data` assets sent with `init` (P1 sequences). */
  private keepDataBytes(
    bundle: Readonly<Record<string, unknown>>,
    bytes: InitPayload['assets'],
  ): void {
    this.dataBytes.clear();
    for (const [id, data] of dataBytesOf(bundle, bytes)) this.dataBytes.set(id, data);
  }

  /**
   * runtime-core's `readDataAsset`: the CSV text of a data asset, at once from the bytes the
   * editor sent (UTF-8, a BOM dropped), else fetched from its URL when the host can.
   */
  private readDataAsset(
    asset: BundleAsset,
    other: OtherProject | null = null,
  ): string | Promise<string> {
    const bytes = (other?.data ?? this.dataBytes).get(asset.id);
    if (bytes !== undefined) return new TextDecoder().decode(bytes);
    const fetchText = this.host.fetchText;
    if (fetchText === undefined) throw new Error(`No file was sent for data asset ${asset.id}`);
    return fetchText((other?.assets ?? this.assets).urlOf(asset.id) ?? asset.url);
  }

  /** Object URLs of the engine files the editor sent (`init.engine`), or null. */
  private engineFiles(raw: unknown): { wasm: string; font: string } | null {
    if (
      !isRecord(raw) ||
      !(raw['wasm'] instanceof ArrayBuffer) ||
      !(raw['font'] instanceof ArrayBuffer)
    ) {
      return null;
    }
    const wasm = this.host.objectUrls.create(raw['wasm'], 'application/wasm');
    const font = this.host.objectUrls.create(raw['font'], 'font/woff2');
    this.engineUrls.push(wasm, font);
    return { wasm, font };
  }

  private fatal(code: string, message: string): void {
    if (this.state === 'disposed') return;
    this.state = 'failed';
    this.queue = [];
    this.teardown();
    this.endpoint.error(code, message);
    this.host.view.setPerf(null);
    this.host.view.setOverlays(EMPTY_OVERLAYS);
    this.host.view.showError('The prototype stopped', message);
  }

  // ------------------------------------------------------------------- hot reload (08 § 8.3)

  private onDocPatch(p: DocPatchPayload, seq: number): void {
    const player = this.player;
    if (player === null || typeof p.docId !== 'string' || !Array.isArray(p.ops)) return;
    const revisions = this.endpoint.revisions;
    const decision = revisions.checkPatch(p.docId, p.baseRev);
    if (decision === 'ignore') return;
    if (decision === 'resync') {
      this.endpoint.resync(p.docId, seq);
      return;
    }
    for (const c of this.sameProject()) {
      const r = c.player.applyDocChange({ type: 'docPatch', docId: p.docId, ops: p.ops });
      // The first display asks for the whole document then; without it, this one keeps the old.
      if (!r.ok) this.log('info', `A display kept its ${p.docId}: ${r.error ?? 'unknown error'}`);
    }
    const result = player.applyDocChange({ type: 'docPatch', docId: p.docId, ops: p.ops });
    if (result.ok) {
      revisions.applied(p.docId, p.rev);
      if (!this.docs.patch(p.docId, p.ops) && this.docs.get(p.docId) !== undefined) {
        // Our copy disagrees with the runtime's: ask for the whole document.
        if (revisions.failed(p.docId)) this.endpoint.resync(p.docId, seq);
      }
      return;
    }
    // 08 § 8.3: a patch that can't be applied is logged as info; the whole document follows.
    this.log(
      'info',
      `A change to ${p.docId} could not be applied (${result.error ?? 'unknown error'}); reloading the document`,
      p.docId,
    );
    if (revisions.failed(p.docId)) this.endpoint.resync(p.docId, seq);
  }

  private onDocSet(p: DocSetPayload): void {
    const player = this.player;
    if (player === null || !isRecord(p.doc)) return;
    const docId = typeof p.docId === 'string' ? p.docId : docIdOf(p.doc);
    if (docId === null) {
      this.log('warn', 'Ignoring a document without a known format or id');
      return;
    }
    for (const c of this.sameProject()) c.player.applyDocChange({ type: 'docSet', doc: p.doc });
    const result = player.applyDocChange({ type: 'docSet', doc: p.doc });
    this.endpoint.revisions.set(docId, typeof p.rev === 'number' ? p.rev : 0);
    this.docs.set(docId, p.doc);
    if (!result.ok) {
      this.log(
        'error',
        `Document ${docId} could not be loaded: ${result.error ?? 'unknown error'}`,
        docId,
      );
    }
  }

  private onDocRemove(docId: string): void {
    const player = this.player;
    if (player === null || typeof docId !== 'string') return;
    for (const c of this.sameProject()) c.player.applyDocChange({ type: 'docRemove', docId });
    const result = player.applyDocChange({ type: 'docRemove', docId });
    this.endpoint.revisions.remove(docId);
    this.docs.remove(docId);
    if (!result.ok && result.error !== undefined) {
      this.log('warn', `Document ${docId} could not be removed: ${result.error}`, docId);
    }
  }

  private onAssetChanged(p: AssetChangedPayload): void {
    const player = this.player;
    if (player === null || typeof p.assetId !== 'string') return;
    const meta = isRecord(p.meta) ? p.meta : {};
    const kind = assetKindOf(meta, p.kind);
    if (kind === null) {
      this.log('warn', `Asset ${p.assetId} has no known kind; not reloaded`);
      return;
    }
    if (kind === 'data') {
      if (p.bytes instanceof ArrayBuffer) this.dataBytes.set(p.assetId, p.bytes);
      else this.dataBytes.delete(p.assetId);
    }
    const { url, replaced } = this.assets.update(
      p.assetId,
      typeof p.url === 'string' ? p.url : '',
      p.bytes,
      p.mime,
    );
    if (url === '') {
      this.log('warn', `Asset ${p.assetId} changed without a URL or bytes`);
      return;
    }
    // 08 § 8.3 "Asset: reload. Nodes keep their state." The runtime reloads it through the
    // backend and updates what depends on it (placed models, model info, hug images, fonts).
    if (replaced !== null) {
      if (kind === 'data') this.assets.release(replaced);
      else
        this.replacedUrls.set(p.assetId, [...(this.replacedUrls.get(p.assetId) ?? []), replaced]);
    }
    for (const c of this.sameProject()) c.player.reloadAsset({ id: p.assetId, kind, url, meta });
    player.reloadAsset({ id: p.assetId, kind, url, meta });
  }

  /**
   * An asset load settled (`asset.loaded` / `asset.failed` trace): object URLs it replaced can
   * go, and a failed hot reload is reported.
   */
  private assetSettled(detail: unknown): void {
    if (!isRecord(detail) || typeof detail['id'] !== 'string') return;
    const id = detail['id'];
    const replaced = this.replacedUrls.get(id);
    if (replaced === undefined) return;
    this.replacedUrls.delete(id);
    for (const url of replaced) this.assets.release(url);
    if (detail['code'] === 'asset.failed') {
      const error = typeof detail['error'] === 'string' ? detail['error'] : 'unknown error';
      this.log('warn', `Asset ${id} failed to reload: ${error}`);
    }
  }

  // ------------------------------------------------------------------- commands

  private onControl(p: ControlPayload): void {
    let cmd: ControlCommand | null = null;
    switch (p.cmd) {
      case 'pause':
      case 'resume':
      case 'restart':
        cmd = { type: p.cmd };
        break;
      case 'step': {
        const dt =
          typeof p.value === 'number' && Number.isFinite(p.value) ? p.value : DEFAULT_STEP_MS;
        cmd = { type: 'step', dtMs: clampDt(dt) };
        break;
      }
      case 'timeScale':
        if (typeof p.value === 'number' && Number.isFinite(p.value)) {
          cmd = { type: 'timeScale', value: p.value };
        }
        break;
      default:
        break;
    }
    if (cmd === null) {
      this.log('warn', `Ignoring control '${String(p.cmd)}'`);
      return;
    }
    const command = cmd;
    this.withPlayer((pl) => pl.control(command));
    if (command.type === 'restart') this.activePointers.clear();
  }

  private onSetOptions(p: SetOptionsPayload): void {
    const player = this.player;
    const { theme, locale } = p;
    if (typeof theme === 'string') this.setThemes(theme);
    if (typeof locale === 'string') this.setLocales(locale);
    const switches = optionSwitches(p);
    if (Object.keys(switches).length === 0) return;
    const wasInspect = this.options.inspect;
    this.options = { ...this.options, ...switches };
    if (this.options.inspect && !wasInspect && player) {
      // Entering Inspect mode cancels a gesture in progress.
      for (const [pointerId, at] of this.activePointers) {
        player.dispatch({ type: 'pointerCancel', x: at.x, y: at.y, t: this.host.now(), pointerId });
      }
      this.activePointers.clear();
    }
    if (!this.options.inspect) {
      this.hoverPath = null;
      for (const c of this.companions) c.hoverPath = null;
    }
    if (!this.options.redrawFlashes) this.host.view.redrawFlashes?.(null);
    if (!this.wantsPerf()) this.host.view.setPerf(null);
    this.host.view.setOptions(this.options);
    for (const c of this.companions) c.view?.setOptions(this.options);
    this.updateOverlays(true);
  }

  private onGetSnapshot(p: GetSnapshotPayload, seq: number): void {
    const player = this.player;
    if (player === null) return;
    const includeValues = stringList(p.includeValues);
    const snap = player.snapshot({
      ...(includeValues.length > 0 ? { includeValues } : {}),
      ...(typeof p.includeCan === 'number' ? { includeCan: p.includeCan } : {}),
    });
    const payload: SnapshotPayload = {
      t: snap.t,
      navigators: snap.navigators,
      states: snap.states,
      values: snap.values ?? {},
      overlays: snap.overlays,
      paused: snap.paused,
      timeScale: snap.timeScale,
      simulated: snap.simulated,
    };
    if (snap.theme !== undefined) payload.theme = snap.theme;
    if (snap.locale !== undefined) payload.locale = snap.locale;
    if (snap.feeds !== undefined) payload.feeds = snap.feeds;
    if (snap.can !== undefined) payload.can = snap.can;
    // The State map and the Inspector show nodes of every display.
    for (const c of this.sameProject()) {
      const more = c.player.snapshot(includeValues.length > 0 ? { includeValues } : {});
      payload.states = { ...more.states, ...payload.states };
      payload.values = { ...(more.values ?? {}), ...payload.values };
      if (more.overlays.length > 0) {
        payload.overlays = [...(payload.overlays ?? []), ...more.overlays];
      }
    }
    const includeData = stringList(p.includeData);
    if (includeData.length > 0) {
      const data: Record<string, unknown> = {};
      for (const path of includeData) {
        const value = player.getData(path);
        if (value !== undefined) data[path] = value;
      }
      payload.data = data;
    }
    this.endpoint.snapshot(payload, seq);
  }

  // ------------------------------------------------------------------- perf and overlays

  private wantsPerf(): boolean {
    return this.options.perfHud || this.options.inspect || this.options.perf;
  }

  private reportPerf(sample: PerfSample): void {
    if (!this.wantsPerf() || this.player === null) return;
    const counters = { drawCalls: 0, triangles: 0, textureMB: 0 };
    for (const b of [this.backend, ...this.companions.map((c) => c.backend)]) {
      const own = b?.frameStats?.();
      counters.drawCalls += own?.drawCalls ?? 0;
      counters.triangles += own?.triangles ?? 0;
      counters.textureMB += own?.textureMB ?? 0;
    }
    const stats = this.player.stats();
    const payload: PerfPayload = {
      fps: sample.fps,
      frameP50: sample.frameP50,
      frameP95: sample.frameP95,
      drawCalls: counters.drawCalls,
      triangles: counters.triangles,
      textureMB: Math.round(counters.textureMB * 100) / 100,
      bindings: stats.bindings,
      nodes: stats.nodes,
    };
    this.endpoint.perf(payload);
    this.host.view.setPerf(this.options.perfHud ? payload : null);
  }

  private updateOverlays(force: boolean): void {
    const player = this.player;
    if (player === null) return;
    const hover = this.options.inspect ? this.hoverPath : null;
    this.updateCompanionOverlays(force);
    if (!this.options.layoutBounds && this.highlightPath === null && hover === null) {
      if (this.overlaysShown || force) this.host.view.setOverlays(EMPTY_OVERLAYS);
      this.overlaysShown = false;
      return;
    }
    let bounds: Quad[] = [];
    if (this.options.layoutBounds) {
      const now = this.host.now();
      if (
        force ||
        now - this.boundsAt >= BOUNDS_REFRESH_MS ||
        this.boundsVersion !== this.docs.version
      ) {
        const snap = player.snapshot();
        this.boundsPaths = layoutPaths({
          doc: (id) => this.docs.get(id),
          navigators: snap.navigators,
          overlays: snap.overlays,
          exists: (path) => player.getWorldBox(path) !== null,
        });
        this.boundsAt = now;
        this.boundsVersion = this.docs.version;
      }
      bounds = this.boundsPaths.flatMap((path) => {
        const q = player.getWorldBox(path);
        return q === null ? [] : [q];
      });
    }
    this.host.view.setOverlays({
      highlight: this.highlightPath === null ? null : inspectQuad(player, this.highlightPath),
      hover: hover === null ? null : inspectQuad(player, hover),
      bounds,
    });
    this.overlaysShown = true;
  }

  /**
   * The texts that each display shows now, for the in-vehicle view. One display after the other, so
   * that no frame waits for all of them.
   */
  private async texts(): Promise<ShownText[][]> {
    const read = (
      player: Player,
      backend: RenderBackend,
      device: DeviceProfile,
      docs: DocStore,
    ): ShownText[] => {
      const snap = player.snapshot();
      const nodes = layoutNodes({
        doc: (id) => docs.get(id),
        navigators: snap.navigators,
        overlays: snap.overlays,
        exists: (path) => player.getWorldBox(path) !== null,
      });
      return shownTexts(player, backend, device, nodes);
    };
    const out: ShownText[][] = [];
    for (let i = 0; ; i++) {
      // Asked for again after each pause: the run may have ended or changed.
      const { player, backend, device } = this;
      const at = i === 0 ? { player, backend, device } : this.companions[i - 1];
      if (this.state !== 'running' || !at?.player || !at.backend || !at.device) break;
      const { player: p, backend: b, device: d } = at;
      const docs = ('other' in at ? at.other?.docs : undefined) ?? this.docs;
      out.push([]);
      this.safely(() => (out[i] = read(p, b, d, docs)));
      await new Promise((done) => setTimeout(done));
    }
    return out;
  }

  /** A display changed the theme or the language: the others follow. */
  private shareLook(from: Player): void {
    this.lookChosenBy = null;
    const { theme, locale } = from.snapshot();
    if (theme !== undefined) this.setThemes(theme, from);
    if (locale !== undefined) this.setLocales(locale, from);
  }

  /** On every display whose project has this theme. */
  private setThemes(theme: string, but: Player | null = null): void {
    if (this.player !== but) this.player?.setTheme(theme);
    for (const c of this.companions)
      if (c.player !== but && (c.other === null || c.other.themes.includes(theme)))
        c.player.setTheme(theme);
  }

  private setLocales(locale: string, but: Player | null = null): void {
    if (this.player !== but) this.player?.setLocale(locale);
    for (const c of this.companions)
      if (c.player !== but && (c.other === null || c.other.locales.includes(locale)))
        c.player.setLocale(locale);
  }

  /** Outlines on the further displays: the highlighted node if it is there, and the hovered one. */
  private updateCompanionOverlays(force: boolean): void {
    const quiet = this.highlightPath === null && !this.options.inspect;
    if (quiet && !force && !this.overlaysShown) return;
    for (const c of this.companions) {
      c.view?.setOverlays({
        highlight:
          this.highlightPath === null || c.other !== null
            ? null
            : inspectQuad(c.player, this.highlightPath),
        hover:
          this.options.inspect && c.hoverPath !== null ? inspectQuad(c.player, c.hoverPath) : null,
        bounds: [],
      });
    }
  }

  // ------------------------------------------------------------------- helpers

  /**
   * The node an Inspect tap is about: the top-most picked node that is not a pure decoration
   * (`hitTest: never` or fully transparent, e.g. a full-screen dimming layer), else the top-most.
   */
  private inspectTarget(player: Player, paths: readonly string[]): string | null {
    for (const path of paths) {
      const hitTest = player.getDisplayedValue(path, 'hitTest')?.value;
      const opacity = player.getDisplayedValue(path, 'opacity')?.value;
      if (hitTest === 'never' || opacity === 0) continue;
      return path;
    }
    return paths[0] ?? null;
  }

  /** The further displays that run the project of the first one. */
  private sameProject(): Companion[] {
    return this.companions.filter((c) => c.other === null);
  }

  /** Every display: they have the same controls. */
  private withPlayer(fn: (player: Player) => void): void {
    if (this.player === null) return;
    fn(this.player);
    for (const c of this.companions) fn(c.player);
  }

  /** The displays that run the project of the first one. */
  private withProject(fn: (player: Player) => void): void {
    if (this.player === null) return;
    fn(this.player);
    for (const c of this.sameProject()) fn(c.player);
  }

  private log(level: LogPayload['level'], message: string, docId?: string): void {
    const entry: LogPayload = { level, message, t: this.lastT };
    if (docId !== undefined) entry.docId = docId;
    this.endpoint.log(entry);
  }

  private safely(fn: () => void): void {
    try {
      fn();
    } catch (e) {
      this.log('error', `Player shell error: ${messageOf(e)}`);
    }
  }
}
