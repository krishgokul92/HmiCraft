/**
 * The editor's end of the protocol (08 § 8.3): handshake, patch batching with document
 * revisions, commands, snapshot requests and the ping/pong watchdog (08 § 8.1: no `pong` within
 * 2 s means "Prototype stopped responding").
 *
 * ```ts
 * const ep = new EditorEndpoint(messagePortPort(channel.port1), { getDoc: (id) => store.getDoc(id)?.data });
 * ep.onStatus((s) => …);                       // 'unresponsive' → show "Restart"
 * ep.on('log', (entry) => console.add(entry));
 * await ep.init({ bundle, deviceProfile, locale, theme, seed, options });
 * store.subscribe((change) => ep.queuePatches(change.patches));
 * ```
 */
import { PatchBatcher, type DocScopedPatch, type PendingChange } from './batcher';
import { Endpoint, RequestError, type EndpointOptions, type SendOptions } from './endpoint';
import { PROTOCOL_VERSION, type Envelope } from './envelope';
import {
  ERROR_CODES,
  PLAYER_MESSAGE_TYPES,
  type AssetChangedPayload,
  type CanFramePayload,
  type CanReplayPayload,
  type ControlCmd,
  type DocData,
  type EditorMessages,
  type ErrorPayload,
  type GetPicturePayload,
  type GetSnapshotPayload,
  type HelloPayload,
  type InitPayload,
  type JsonPatchOp,
  type PicturePayload,
  type PlayerMessages,
  type ReadyPayload,
  type SetOptionsPayload,
  type SnapshotPayload,
  type TextsPayload,
  type VehiclePayload,
} from './messages';
import type { PortLike } from './port';

/**
 * - `connecting`: waiting for `hello`;
 * - `loading`: `init` sent, waiting for `ready`;
 * - `running`: `ready` received;
 * - `unresponsive`: no `pong` within `pongTimeoutMs` (back to the previous status on the next
 *   `pong`);
 * - `failed`: the player reported a fatal `error`;
 * - `closed`: the endpoint is closed.
 */
export type PlayerStatus =
  'connecting' | 'loading' | 'running' | 'unresponsive' | 'failed' | 'closed';

export interface EditorEndpointOptions extends EndpointOptions {
  /**
   * Current data of a document by model `DocId`, or undefined if it no longer exists. Used for
   * batched whole-document changes and to answer `resync` with `docSet`.
   */
  getDoc(docId: string): DocData | undefined;
  /** Documents the player receives through `queuePatches` (default: all). */
  includeDoc?(docId: string): boolean;
  /** Patch batching interval, ms. Default 50 (08 § 8.3). */
  batchMs?: number;
  /** Interval between pings, ms. Default 1000. */
  pingIntervalMs?: number;
  /** A ping without `pong` for this long makes the player `unresponsive`. Default 2000 (08 § 8.1). */
  pongTimeoutMs?: number;
  /**
   * The same for pings of the first 10 s after `init`, while the player prepares pictures, models
   * and environments. Default 8000 (08 § 8.1).
   */
  loadingPongTimeoutMs?: number;
  /** Fatal `protocol.helloTimeout` error if no `hello` arrives in time; 0 disables. Default 10000. */
  helloTimeoutMs?: number;
}

const DEFAULT_BATCH_MS = 50;
const DEFAULT_PING_MS = 1000;
const DEFAULT_PONG_TIMEOUT_MS = 2000;
const DEFAULT_LOADING_PONG_TIMEOUT_MS = 8000;
/** How long after `init` a player is busy with loading. */
const LOADING_MS = 10_000;
const DEFAULT_HELLO_TIMEOUT_MS = 10000;
const DEFAULT_SNAPSHOT_TIMEOUT_MS = 2000;

interface Waiter<T> {
  resolve(value: T): void;
  reject(error: Error): void;
}

export class EditorEndpoint extends Endpoint<PlayerMessages, EditorMessages> {
  private statusValue: PlayerStatus = 'connecting';
  private helloValue: HelloPayload | null = null;
  private helloSeq: number | null = null;
  private helloWaiters: Waiter<HelloPayload>[] = [];
  private readyWaiter: (Waiter<ReadyPayload> & { seq: number | null }) | null = null;
  private initSent = false;
  private readonly revs = new Map<string, number>();
  private readonly batcher: PatchBatcher;
  private readonly statusHandlers = new Set<(status: PlayerStatus, prev: PlayerStatus) => void>();
  private readonly getDoc: (docId: string) => DocData | undefined;
  private readonly includeDoc: ((docId: string) => boolean) | undefined;
  private readonly pingIntervalMs: number;
  private readonly pongTimeoutMs: number;
  private readonly loadingPongTimeoutMs: number;
  private watchedSince = 0;
  private helloTimer: unknown = null;
  private pingTimer: unknown = null;
  private pongTimer: unknown = null;
  private outstandingPing: number | null = null;
  private beforeUnresponsive: PlayerStatus = 'loading';

  constructor(port: PortLike, options: EditorEndpointOptions) {
    super(port, new Set<string>(PLAYER_MESSAGE_TYPES), options);
    this.getDoc = options.getDoc;
    this.includeDoc = options.includeDoc;
    this.pingIntervalMs = options.pingIntervalMs ?? DEFAULT_PING_MS;
    this.pongTimeoutMs = options.pongTimeoutMs ?? DEFAULT_PONG_TIMEOUT_MS;
    this.loadingPongTimeoutMs = options.loadingPongTimeoutMs ?? DEFAULT_LOADING_PONG_TIMEOUT_MS;
    this.batcher = new PatchBatcher(this.timers, options.batchMs ?? DEFAULT_BATCH_MS, (changes) =>
      this.sendChanges(changes),
    );
    this.batcher.setHeld(true);
    const helloTimeout = options.helloTimeoutMs ?? DEFAULT_HELLO_TIMEOUT_MS;
    if (helloTimeout > 0) {
      this.helloTimer = this.timers.setTimeout(() => {
        this.helloTimer = null;
        if (this.helloValue === null) {
          this.fail({
            code: ERROR_CODES.helloTimeout,
            message: `The player did not say hello within ${helloTimeout} ms`,
            fatal: true,
          });
        }
      }, helloTimeout);
    }
  }

  /** Current status (see `PlayerStatus`). */
  get status(): PlayerStatus {
    return this.statusValue;
  }

  /** The player's `hello` (capabilities), once received. */
  get hello(): HelloPayload | null {
    return this.helloValue;
  }

  /** Subscribes to status changes. */
  onStatus(fn: (status: PlayerStatus, prev: PlayerStatus) => void): () => void {
    this.statusHandlers.add(fn);
    return () => this.statusHandlers.delete(fn);
  }

  /** Resolves with the player's `hello`; rejects if the endpoint closes first. */
  whenHello(): Promise<HelloPayload> {
    if (this.helloValue) return Promise.resolve(this.helloValue);
    if (this.closed) return Promise.reject(new RequestError('The connection is closed', 'closed'));
    return new Promise((resolve, reject) => this.helloWaiters.push({ resolve, reject }));
  }

  /**
   * Starts Play: sends `init` (after `hello`, waiting for it if needed) and resolves with `ready`.
   * Build the bundle from the current documents right before calling this: changes queued
   * earlier are dropped and every document's revision restarts at 0; changes queued after this
   * call are sent once `init` is out. Rejects if the player reports an `error` or the endpoint
   * closes. Pass asset ArrayBuffers in `transfer` to move instead of copy them.
   */
  init(payload: InitPayload, options: Pick<SendOptions, 'transfer'> = {}): Promise<ReadyPayload> {
    if (this.closed) return Promise.reject(new RequestError('The connection is closed', 'closed'));
    this.batcher.clear();
    this.batcher.setHeld(true);
    this.revs.clear();
    this.initSent = false;
    this.readyWaiter?.reject(new RequestError('Superseded by a new init', 'failed'));
    const ready = new Promise<ReadyPayload>((resolve, reject) => {
      this.readyWaiter = { resolve, reject, seq: null };
    });
    const waiter = this.readyWaiter;
    void this.whenHello().then(
      () => {
        if (this.closed || this.readyWaiter !== waiter || waiter === null) return;
        waiter.seq = this.send('init', payload, { re: this.helloSeq, ...options });
        this.initSent = true;
        this.setStatus('loading');
        this.startWatchdog();
        this.batcher.setHeld(false);
      },
      (e: unknown) => waiter?.reject(e instanceof Error ? e : new Error(String(e))),
    );
    return ready;
  }

  // ------------------------------------------------------------------- document changes

  /** Queues RFC 6902 ops on one document (sent within `batchMs`). */
  queuePatch(docId: string, ops: readonly JsonPatchOp[]): void {
    if (!this.closed) this.batcher.patch(docId, ops);
  }

  /** Queues sending a whole document (read through `getDoc` when the batch is sent). */
  queueDocSet(docId: string): void {
    if (!this.closed) this.batcher.set(docId);
  }

  /** Queues removing a document. */
  queueDocRemove(docId: string): void {
    if (!this.closed) this.batcher.remove(docId);
  }

  /**
   * Queues model patches, e.g. `StoreChange.patches` from `@hmicraft/model` (`{ docId, op,
   * path, value }`; `path: ""` adds, removes or moves a whole document). Documents rejected by
   * `includeDoc` are skipped.
   */
  queuePatches(patches: readonly DocScopedPatch[]): void {
    if (!this.closed) this.batcher.queuePatches(patches, this.includeDoc);
  }

  /** Sends queued changes now instead of at the end of the batch interval (once `init` is out). */
  flushPatches(): void {
    this.batcher.flush();
  }

  /** The revision the player should have of a document (0 until it changes). */
  revision(docId: string): number {
    return this.revs.get(docId) ?? 0;
  }

  // ------------------------------------------------------------------- commands

  /** Reloads an asset (08 § 8.3). Put `bytes` in `transfer` to move instead of copy it. */
  assetChanged(payload: AssetChangedPayload, options: Pick<SendOptions, 'transfer'> = {}): number {
    return this.send('assetChanged', payload, options);
  }

  /** `pause`, `resume`, `restart`, `step` (value: ms) or `timeScale` (value: scale). */
  control(cmd: ControlCmd, value?: number): number {
    return this.send('control', value === undefined ? { cmd } : { cmd, value });
  }

  /** Resets the root navigator to a screen ("Play from here"). */
  navigate(screen: string): number {
    return this.send('navigate', { screen });
  }

  /** Overrides a data value; `null` clears the override. */
  dataOverride(path: string, value: unknown): number {
    return this.send('dataOverride', { path, value });
  }

  /** Writes a data value as the prototype itself does; it can change it again. */
  dataWrite(path: string, value: unknown): number {
    return this.send('dataWrite', { path, value });
  }

  /** P1: a CAN frame from the editor's CAN tab (05 § 5.9.1). */
  canFrame(frame: CanFramePayload): number {
    return this.send('canFrame', frame);
  }

  /** P1: plays a CAN recording in the prototype's time; null stops it. */
  canReplay(replay: CanReplayPayload): number {
    return this.send('canReplay', replay);
  }

  /** P1: turns the simulated bus on or off for one message. */
  canSimulate(source: string, message: string, on: boolean): number {
    return this.send('canSimulate', { source, message, on });
  }

  /** Turns all simulation on or off (05 § 5.9). */
  simulate(on: boolean): number {
    return this.send('simulate', { on });
  }

  /** Changes overlay switches, theme or locale. */
  setOptions(options: SetOptionsPayload): number {
    return this.send('setOptions', options);
  }

  /** Outlines a node, or removes the outline (null). */
  highlight(nodePath: string | null): number {
    return this.send('highlight', { nodePath });
  }

  /**
   * Requests a `snapshot`: navigators, states, the displayed values of `includeValues` and
   * (extension) the data values of `includeData`.
   */
  getSnapshot(
    request: GetSnapshotPayload = {},
    timeoutMs = DEFAULT_SNAPSHOT_TIMEOUT_MS,
  ): Promise<SnapshotPayload> {
    return this.request('getSnapshot', request, 'snapshot', timeoutMs);
  }

  /** The in-vehicle view: where the displays are seen, or null for the flat view. */
  vehicle(payload: VehiclePayload): number {
    return this.send('vehicle', payload);
  }

  /** The picture of a display as it is now, width × height px. */
  getPicture(
    request: GetPicturePayload,
    timeoutMs = DEFAULT_SNAPSHOT_TIMEOUT_MS,
  ): Promise<PicturePayload> {
    return this.request('getPicture', request, 'picture', timeoutMs);
  }

  /** The texts that each display shows now. */
  getTexts(timeoutMs = DEFAULT_SNAPSHOT_TIMEOUT_MS): Promise<TextsPayload> {
    return this.request('getTexts', {}, 'texts', timeoutMs);
  }

  // ------------------------------------------------------------------- internals

  protected override onIncoming(env: Envelope): void {
    switch (env.type) {
      case 'hello':
        this.onHello(env as Envelope<'hello', HelloPayload>);
        break;
      case 'ready':
        this.onReady(env as Envelope<'ready', ReadyPayload>);
        break;
      case 'pong':
        this.onPong(env.re);
        break;
      case 'resync':
        this.onResync(env.payload as PlayerMessages['resync'], env.seq);
        break;
      case 'error':
        this.onPlayerError(env.payload as ErrorPayload);
        break;
      default:
        break;
    }
  }

  protected override onClosing(): void {
    this.stopWatchdog();
    if (this.helloTimer !== null) this.timers.clearTimeout(this.helloTimer);
    this.helloTimer = null;
    this.batcher.clear();
    const error = new RequestError('The connection closed', 'closed');
    for (const w of this.helloWaiters) w.reject(error);
    this.helloWaiters = [];
    this.readyWaiter?.reject(error);
    this.readyWaiter = null;
    this.setStatus('closed');
  }

  private onHello(env: Envelope<'hello', HelloPayload>): void {
    if (this.helloValue !== null) {
      this.warnOnce('Ignoring a second hello');
      return;
    }
    const hello = env.payload;
    if (hello.protocol !== PROTOCOL_VERSION) {
      this.fail({
        code: ERROR_CODES.version,
        message: `The player speaks protocol ${String(hello.protocol)}, the editor ${PROTOCOL_VERSION}`,
        fatal: true,
      });
      return;
    }
    if (this.helloTimer !== null) this.timers.clearTimeout(this.helloTimer);
    this.helloTimer = null;
    this.helloValue = hello;
    this.helloSeq = env.seq;
    const waiters = this.helloWaiters;
    this.helloWaiters = [];
    for (const w of waiters) w.resolve(hello);
  }

  private onReady(env: Envelope<'ready', ReadyPayload>): void {
    const w = this.readyWaiter;
    if (w === null || w.seq === null || (env.re !== null && env.re !== w.seq)) return;
    this.readyWaiter = null;
    this.setStatus('running');
    w.resolve(env.payload);
  }

  private onResync(payload: PlayerMessages['resync'], seq: number): void {
    const docId = payload.docId;
    if (typeof docId !== 'string' || !this.initSent) return;
    this.batcher.cancel(docId);
    this.sendWhole(docId, seq);
  }

  private onPlayerError(payload: ErrorPayload): void {
    const message = typeof payload.message === 'string' ? payload.message : 'Player error';
    const code = typeof payload.code === 'string' ? payload.code : ERROR_CODES.player;
    const error = new RequestError(`${code}: ${message}`, 'failed');
    this.readyWaiter?.reject(error);
    this.readyWaiter = null;
    this.rejectPending(error);
    this.stopWatchdog();
    this.setStatus('failed');
    this.fail({ code, message, fatal: false });
  }

  private sendChanges(changes: readonly [string, PendingChange][]): void {
    for (const [docId, change] of changes) {
      if (change.kind === 'patch') {
        const baseRev = this.revision(docId);
        const rev = baseRev + 1;
        this.revs.set(docId, rev);
        this.send('docPatch', { docId, baseRev, rev, ops: change.ops });
      } else if (change.kind === 'set') {
        this.sendWhole(docId, null);
      } else {
        this.revs.delete(docId);
        this.send('docRemove', { docId });
      }
    }
  }

  /** `docSet` with the current document, or `docRemove` if it is gone. */
  private sendWhole(docId: string, re: number | null): void {
    const doc = this.getDoc(docId);
    if (doc === undefined) {
      this.revs.delete(docId);
      this.send('docRemove', { docId }, { re });
      return;
    }
    const rev = this.revision(docId) + 1;
    this.revs.set(docId, rev);
    this.send('docSet', { doc, rev, docId }, { re });
  }

  private setStatus(status: PlayerStatus): void {
    const prev = this.statusValue;
    if (prev === status || prev === 'closed') return;
    this.statusValue = status;
    for (const fn of [...this.statusHandlers]) {
      try {
        fn(status, prev);
      } catch (e) {
        this.logger.error(`Status handler failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // ------------------------------------------------------------------- watchdog

  private startWatchdog(): void {
    this.stopWatchdog();
    this.watchedSince = this.timers.now();
    this.schedulePing();
  }

  private stopWatchdog(): void {
    if (this.pingTimer !== null) this.timers.clearTimeout(this.pingTimer);
    if (this.pongTimer !== null) this.timers.clearTimeout(this.pongTimer);
    this.pingTimer = null;
    this.pongTimer = null;
    this.outstandingPing = null;
  }

  private schedulePing(): void {
    this.pingTimer = this.timers.setTimeout(() => this.ping(), this.pingIntervalMs);
  }

  private ping(): void {
    this.pingTimer = null;
    if (this.closed || this.statusValue === 'failed') return;
    if (this.outstandingPing === null) {
      this.outstandingPing = this.send('ping', {});
      const loading = this.timers.now() - this.watchedSince < LOADING_MS;
      this.pongTimer = this.timers.setTimeout(
        () => this.onPongTimeout(),
        loading ? this.loadingPongTimeoutMs : this.pongTimeoutMs,
      );
    }
    this.schedulePing();
  }

  private onPong(re: number | null): void {
    if (this.outstandingPing === null) return;
    if (re !== null && re !== this.outstandingPing) return;
    this.outstandingPing = null;
    if (this.pongTimer !== null) this.timers.clearTimeout(this.pongTimer);
    this.pongTimer = null;
    if (this.statusValue === 'unresponsive') this.setStatus(this.beforeUnresponsive);
  }

  private onPongTimeout(): void {
    this.pongTimer = null;
    if (this.statusValue !== 'loading' && this.statusValue !== 'running') return;
    this.beforeUnresponsive = this.statusValue;
    this.setStatus('unresponsive');
  }
}
