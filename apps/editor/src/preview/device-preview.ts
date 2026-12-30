/**
 * "Preview on device" (08 § 8.4): the editor's side of the preview server.
 *
 * - **Start:** publishes the player page (with this run's token on its file URLs) and the
 *   project's asset files, then shows the link and QR code.
 * - **Each device** that opens `/ws` gets its own `EditorEndpoint` over JSON text frames (the
 *   server relays them), so devices run exactly the protocol of the Play tab: `init` with a
 *   versioned `bundle.json`, then live document patches and asset reloads through the same
 *   `forwardChanges` as Play. Theme and locale follow the editor's preview switchers; changing
 *   the device profile restarts the devices. `perf` gives the fps in the device list.
 * - **Stop sharing** (or closing the project) closes every connection and stops the server.
 */
import type { Doc, ProjectStore } from '@hmicraft/model';
import { withToken } from '@hmicraft/player';
import { EditorEndpoint, jsonCodec, type PortLike, type PlayerStatus } from '@hmicraft/protocol';
import type { BundleDocument, DeviceProfile } from '@hmicraft/schema';

import { onAssetFileChanged } from '../assets/asset-files';
import { sha256Text } from '../export/sha256';
import { RunFeeds, useFeedConsent } from '../play/feed-consent';
import { forwardChanges, seedOf, themeAndLocale } from '../play/play-session';
import { ASSET_MIME } from '../project/asset-bytes';
import { joinPath } from '../platform/paths';
import type {
  PlatformServices,
  PreviewServer,
  PreviewServerEvent,
  PreviewServerInfo,
} from '../platform/types';
import { useEditor } from '../state/editor-store';
import { devicePage, loadPlayerWeb, type PlayerWebFile } from './player-web';
import { usePreview, type DeviceStatus } from './preview-store';
import { deviceName } from './user-agent';

export interface DevicePreviewHost {
  platform: PlatformServices;
  store(): ProjectStore;
  /** Absolute project folder. */
  root: string;
  /** The active device profile. */
  device(): DeviceProfile;
  /** The bundle with these asset URLs (04 § 4.8). */
  bundle(assetUrl: (assetDoc: Doc) => string): BundleDocument;
  /** The player web page; default: read from the editor's own files. */
  playerWeb?(): Promise<PlayerWebFile[]>;
}

const STATUS: Record<PlayerStatus, DeviceStatus | null> = {
  connecting: 'connecting',
  loading: 'loading',
  running: 'running',
  unresponsive: 'notResponding',
  failed: 'failed',
  closed: null,
};

/** How often a device's bundle is rebuilt when the project keeps changing while it loads. */
const MAX_BUNDLE_TRIES = 5;

/**
 * One device's end of the relay: protocol text frames go out through the server in order (one
 * batch in flight at a time), and come in through `deliver`.
 */
class DevicePort implements PortLike {
  private readonly listeners = new Set<(data: unknown) => void>();
  private readonly closeListeners = new Set<() => void>();
  private queue: string[] = [];
  private sending = false;
  private isClosed = false;

  constructor(
    private readonly server: PreviewServer,
    readonly id: number,
  ) {}

  postMessage(data: unknown): void {
    if (this.isClosed) return;
    this.queue.push(typeof data === 'string' ? data : JSON.stringify(data));
    if (!this.sending) void this.flush();
  }

  private async flush(): Promise<void> {
    this.sending = true;
    while (this.queue.length > 0 && !this.isClosed) {
      const batch = this.queue;
      this.queue = [];
      try {
        await this.server.send(this.id, batch);
      } catch {
        // The device went away; its disconnect event follows.
      }
    }
    this.sending = false;
  }

  onMessage(fn: (data: unknown) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onClose(fn: () => void): () => void {
    this.closeListeners.add(fn);
    return () => this.closeListeners.delete(fn);
  }

  /** A frame from the device. */
  deliver(text: string): void {
    if (!this.isClosed) for (const fn of [...this.listeners]) fn(text);
  }

  /** The device disconnected. */
  closedByDevice(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    for (const fn of [...this.closeListeners]) fn();
  }

  /** The editor closes the connection (Disconnect, or the endpoint closed). */
  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.queue = [];
    void this.server.disconnect(this.id).catch(() => {});
  }
}

interface DeviceLink {
  id: number;
  port: DevicePort;
  endpoint: EditorEndpoint;
  /** Stops forwarding model changes (one subscription per `init`). */
  off: (() => void) | null;
  /** The data feeds the device connects, as of the last `init`. */
  feeds: RunFeeds;
  /** Bumped by each `init`, so an older one's late steps do nothing. */
  initRun: number;
}

const encoder = new TextEncoder();

export class DevicePreview {
  private readonly server: PreviewServer | undefined;
  private info: PreviewServerInfo | null = null;
  private readonly links = new Map<number, DeviceLink>();
  /** Model changes so far, to notice edits made while a device's bundle was published. */
  private changes = 0;
  private bundleVersion = 0;
  /** Asset id → version in its URL, bumped whenever the asset changes (devices reload it). */
  private readonly assetVersions = new Map<string, number>();
  private readonly offs: (() => void)[] = [];
  private assetTimer: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by every start and stop: events of an older server run are ignored. */
  private run = 0;

  constructor(private readonly host: DevicePreviewHost) {
    this.server = host.platform.previewServer;
  }

  /** False where the platform has no preview server (the plain-browser build). */
  get available(): boolean {
    return this.server !== undefined;
  }

  /** Reads the network interfaces into the store (for the dialog). */
  async refreshInterfaces(): Promise<void> {
    if (!this.server) return;
    try {
      usePreview.getState().setInterfaces(await this.server.interfaces());
    } catch {
      usePreview.getState().setInterfaces([]);
    }
  }

  /** Starts sharing on `address` and `port` (or the next free port), with a new token. */
  async start(settings: { address: string; port: number }): Promise<void> {
    const server = this.server;
    if (!server) {
      usePreview.getState().failed('Device preview needs the HmiCraft desktop app.');
      return;
    }
    this.teardown();
    const run = ++this.run;
    usePreview.getState().starting();
    try {
      const files = await (this.host.playerWeb ?? (() => loadPlayerWeb()))();
      if (run !== this.run) return;
      const info = await server.start(settings, (e) => this.onEvent(run, e));
      if (run !== this.run) {
        void server.stop();
        return;
      }
      this.info = info;
      for (const f of files) {
        // The server's routes: `/` and `/player/*` (the manifest and notices stay behind).
        if (f.path !== 'index.html' && !f.path.startsWith('player/')) continue;
        const bytes =
          f.path === 'index.html'
            ? encoder.encode(devicePage(new TextDecoder().decode(f.bytes), info.token))
            : f.bytes;
        await server.putFile(f.path, bytes, f.mime);
      }
      await this.publishAssets();
      if (run !== this.run) return;
      const store = this.host.store();
      this.offs.push(
        store.subscribe((change) => {
          this.changes++;
          let assets = false;
          for (const id of change.docIds) {
            const doc = store.getDoc(id);
            if (doc?.kind === 'asset' || (doc === undefined && id.startsWith('ast_'))) {
              this.assetVersions.set(id, (this.assetVersions.get(id) ?? 0) + 1);
              assets = true;
            }
          }
          if (assets) this.scheduleAssets();
        }),
        // 07 § 7.11 hot reload: an asset file changed on disk while its meta did not.
        onAssetFileChanged((id) => {
          const doc = store.getDoc(id);
          if (doc?.kind !== 'asset') return;
          this.assetVersions.set(id, (this.assetVersions.get(id) ?? 0) + 1);
          for (const link of this.links.values()) {
            if (link.endpoint.closed) continue;
            link.endpoint.assetChanged({
              assetId: doc.id,
              url: this.assetUrl(doc),
              hash: `sha256:${sha256Text(`${this.assetUrl(doc)}\n${JSON.stringify(doc.data)}`)}`,
              meta: doc.data,
            });
          }
        }),
        useEditor.subscribe((s, prev) => {
          if (s.previewTheme === prev.previewTheme && s.previewLocale === prev.previewLocale)
            return;
          const options = themeAndLocale(this.host.store());
          for (const link of this.links.values()) link.endpoint.setOptions(options);
        }),
        // The user allowed a feed: the devices that already show the project start again with it.
        useFeedConsent.subscribe(() => {
          for (const link of this.links.values())
            if (link.initRun > 0 && link.feeds.changed()) void this.init(link);
        }),
      );
      usePreview.getState().started(info, settings.port);
    } catch (e) {
      if (run !== this.run) return;
      this.teardown();
      void server.stop().catch(() => {});
      usePreview.getState().failed(e instanceof Error ? e.message : String(e));
    }
  }

  /** Stop sharing: closes every device connection and stops the server. */
  async stop(): Promise<void> {
    this.run++;
    const wasOn = this.info !== null || usePreview.getState().status !== 'off';
    this.teardown();
    usePreview.getState().stopped();
    if (wasOn) await this.server?.stop().catch(() => {});
  }

  /**
   * Sharing is off by default (08 § 8.4): stops a server that an earlier page load (e.g. a
   * webview reload) left running, without waiting.
   */
  stopStale(): void {
    this.run++;
    this.teardown();
    usePreview.getState().stopped();
    void this.server?.stop().catch(() => {});
  }

  /** Closes one device's connection (it may reconnect on its own). */
  disconnect(id: number): void {
    const link = this.links.get(id);
    if (link) link.endpoint.close();
    else void this.server?.disconnect(id);
  }

  /** The project closes: stop sharing. */
  dispose(): void {
    void this.stop();
  }

  // ------------------------------------------------------------------------------- internals

  private teardown(): void {
    for (const off of this.offs) off();
    this.offs.length = 0;
    if (this.assetTimer !== null) clearTimeout(this.assetTimer);
    this.assetTimer = null;
    for (const link of this.links.values()) {
      link.off?.();
      link.port.closedByDevice();
      link.endpoint.close();
    }
    this.links.clear();
    this.info = null;
  }

  private assetUrl(doc: Doc): string {
    const token = this.info?.token ?? null;
    return withToken(`assets/${doc.id}?v=${this.assetVersions.get(doc.id) ?? 0}`, token);
  }

  /** `GET /assets/<id>` serves the project's asset files (read from disk by the server). */
  private async publishAssets(): Promise<void> {
    if (!this.server || !this.info) return;
    const assets = this.host
      .store()
      .listDocs('asset')
      .flatMap((doc) => {
        const rel = doc.path.replace(/\.meta\.json$/, '');
        if (rel === doc.path) return [];
        const ext = rel.split('.').pop()?.toLowerCase() ?? '';
        return [
          {
            id: doc.id,
            path: joinPath(this.host.root, rel),
            mime: ASSET_MIME[ext] ?? 'application/octet-stream',
          },
        ];
      });
    await this.server.setAssets(assets);
  }

  private scheduleAssets(): void {
    if (this.assetTimer !== null) clearTimeout(this.assetTimer);
    this.assetTimer = setTimeout(() => {
      this.assetTimer = null;
      void this.publishAssets().catch(() => {});
    }, 100);
  }

  private onEvent(run: number, e: PreviewServerEvent): void {
    if (run !== this.run || !this.server) return;
    if (e.kind === 'connect') this.connect(e.id, e.address, e.userAgent);
    else if (e.kind === 'message') this.links.get(e.id)?.port.deliver(e.text);
    else {
      const link = this.links.get(e.id);
      if (link) {
        this.links.delete(e.id);
        link.off?.();
        link.port.closedByDevice();
        link.endpoint.close();
      }
      usePreview.getState().removeDevice(e.id);
    }
  }

  private connect(id: number, address: string, userAgent: string): void {
    const server = this.server;
    if (!server) return;
    const store = this.host.store();
    const port = new DevicePort(server, id);
    const endpoint = new EditorEndpoint(port, {
      codec: jsonCodec,
      getDoc: (docId) => link.feeds.data(store.getDoc(docId)),
      includeDoc: (docId) => store.getDoc(docId)?.kind !== 'asset',
      helloTimeoutMs: 15000,
    });
    const feeds = new RunFeeds(store, this.host.root);
    const link: DeviceLink = { id, port, endpoint, off: null, feeds, initRun: 0 };
    this.links.set(id, link);
    const ui = usePreview.getState();
    ui.upsertDevice({
      id,
      name: deviceName(userAgent),
      userAgent,
      address,
      status: 'connecting',
      fps: null,
    });
    endpoint.onStatus((s) => {
      const status = STATUS[s];
      if (status) usePreview.getState().updateDevice(id, { status });
    });
    endpoint.onError((err) => usePreview.getState().updateDevice(id, { error: err.message }));
    endpoint.on('perf', (p) => {
      if (typeof p.fps === 'number') usePreview.getState().updateDevice(id, { fps: p.fps });
    });
    endpoint.onClose(() => {
      link.off?.();
      link.off = null;
    });
    void endpoint.whenHello().then(
      (hello) => {
        const screen = hello.capabilities?.screen;
        if (Array.isArray(screen) && screen.length === 2)
          usePreview.getState().updateDevice(id, { screen: [screen[0], screen[1]] });
        void this.init(link);
      },
      () => {},
    );
  }

  /**
   * Sends `init` to a device: publishes the current bundle as `bundle.json?v=<n>` (built again if
   * the project changed meanwhile, so the bundle and the following patches match) and forwards
   * model changes from then on. Called again when the device profile changes.
   */
  private async init(link: DeviceLink): Promise<void> {
    const server = this.server;
    const info = this.info;
    if (!server || !info || link.endpoint.closed) return;
    const initRun = ++link.initRun;
    link.off?.();
    link.off = null;
    const store = this.host.store();
    let version: number;
    for (let i = 0; ; i++) {
      const before = this.changes;
      version = ++this.bundleVersion;
      link.feeds = new RunFeeds(store, this.host.root);
      const bundle = link.feeds.bundle(this.host.bundle((doc) => this.assetUrl(doc)));
      try {
        await server.putFile(
          `bundle.json?v=${version}`,
          encoder.encode(JSON.stringify(bundle)),
          'application/json',
        );
      } catch (e) {
        usePreview.getState().updateDevice(link.id, {
          status: 'failed',
          error: e instanceof Error ? e.message : String(e),
        });
        return;
      }
      if (link.endpoint.closed || initRun !== link.initRun) return;
      if (this.changes === before || i + 1 >= MAX_BUNDLE_TRIES) break;
    }
    const device = this.host.device();
    const deviceKey = JSON.stringify(device);
    const ready = link.endpoint.init({
      bundleUrl: withToken(`bundle.json?v=${version}`, info.token),
      deviceProfile: device,
      startScreen: null,
      ...themeAndLocale(store),
      seed: seedOf(store),
      options: { perf: true },
    });
    link.off = forwardChanges(store, link.endpoint, {
      feeds: link.feeds,
      needsRestart: () => JSON.stringify(this.host.device()) !== deviceKey || link.feeds.changed(),
      restart: () => void this.init(link),
      asset: (doc) =>
        link.endpoint.assetChanged({
          assetId: doc.id,
          url: this.assetUrl(doc),
          hash: `sha256:${sha256Text(`${this.assetUrl(doc)}\n${JSON.stringify(doc.data)}`)}`,
          meta: doc.data,
        }),
    });
    ready.then(
      () => usePreview.getState().updateDevice(link.id, { error: undefined }),
      (e: unknown) => {
        if (initRun !== link.initRun) return;
        usePreview.getState().updateDevice(link.id, {
          status: link.endpoint.closed ? 'failed' : (STATUS[link.endpoint.status] ?? 'failed'),
          error: e instanceof Error ? e.message : String(e),
        });
      },
    );
  }
}
