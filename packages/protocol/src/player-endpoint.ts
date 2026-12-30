/**
 * The player's end of the protocol (08 § 8.3): `hello`, typed senders for everything the
 * player reports, automatic `pong`, the trace rate limit and document revisions.
 *
 * ```ts
 * const ep = new PlayerEndpoint(messagePortPort(port));
 * ep.on('init', (init, env) => { …load…; ep.ready(loadMs, env.seq); });
 * ep.hello({ protocol: PROTOCOL_VERSION, player: '1.0.0', capabilities });
 * ```
 */
import { Endpoint, type EndpointOptions } from './endpoint';
import { PROTOCOL_VERSION, type Envelope } from './envelope';
import {
  EDITOR_MESSAGE_TYPES,
  ERROR_CODES,
  type DisplayLightPayload,
  type EditorMessages,
  type HelloPayload,
  type LogPayload,
  type LookPayload,
  type PerfPayload,
  type PickedPayload,
  type PicturePayload,
  type PlayerMessages,
  type SnapshotPayload,
  type TextsPayload,
  type TracePayload,
} from './messages';
import type { PortLike } from './port';
import { DocRevisions } from './revisions';
import { TRACE_LIMIT_PER_SECOND, TraceLimiter } from './trace-limiter';

export interface PlayerEndpointOptions extends EndpointOptions {
  /** Trace messages per second before collapsing (08 § 8.3). Default 200. */
  traceLimit?: number;
  /** Answer `ping` with `pong` automatically. Default true. */
  autoPong?: boolean;
}

export class PlayerEndpoint extends Endpoint<EditorMessages, PlayerMessages> {
  /** Revisions of the player's documents; reset by every `init`. */
  readonly revisions = new DocRevisions();
  private readonly limiter: TraceLimiter;

  constructor(port: PortLike, options: PlayerEndpointOptions = {}) {
    super(port, new Set<string>(EDITOR_MESSAGE_TYPES), options);
    this.limiter = new TraceLimiter(
      (entry) => this.send('trace', entry),
      this.timers,
      options.traceLimit ?? TRACE_LIMIT_PER_SECOND,
    );
    if (options.autoPong ?? true)
      this.on('ping', (_p, env) => this.send('pong', {}, { re: env.seq }));
  }

  /** Starts the handshake. `protocol` defaults to this package's version. */
  hello(payload: Omit<HelloPayload, 'protocol'> & { protocol?: number }): number {
    return this.send('hello', { ...payload, protocol: payload.protocol ?? PROTOCOL_VERSION });
  }

  /** Answers `init` (pass its `seq`). */
  ready(loadMs: number, initSeq: number | null): number {
    return this.send('ready', { loadMs }, { re: initSeq });
  }

  /** Asks the editor for the whole document (answered with `docSet`). */
  resync(docId: string, re: number | null = null): number {
    return this.send('resync', { docId }, { re });
  }

  log(entry: LogPayload): number {
    return this.send('log', entry);
  }

  /** Sends a trace entry through the rate limit. Returns false if it was dropped. */
  trace(entry: TracePayload): boolean {
    if (this.closed) return false;
    return this.limiter.push(entry);
  }

  perf(payload: PerfPayload): number {
    return this.send('perf', payload);
  }

  picked(payload: PickedPayload): number {
    return this.send('picked', payload);
  }

  /** Answers `getSnapshot` (pass its `seq`). */
  snapshot(payload: SnapshotPayload, re: number | null): number {
    return this.send('snapshot', payload, { re });
  }

  displayLight(payload: DisplayLightPayload): number {
    return this.send('displayLight', payload);
  }

  look(payload: LookPayload): number {
    return this.send('look', payload);
  }

  /** Answers `getPicture` (pass its `seq`). */
  picture(payload: PicturePayload, re: number | null): number {
    return this.send('picture', payload, { re, transfer: [payload.pixels] });
  }

  /** Answers `getTexts` (pass its `seq`). */
  texts(payload: TextsPayload, re: number | null): number {
    return this.send('texts', payload, { re });
  }

  /** Reports a fatal error: the player stopped. */
  error(code: string, message: string): number {
    return this.send('error', { code, message });
  }

  protected override onIncoming(env: Envelope): void {
    if (env.type === 'init') this.revisions.reset();
  }

  protected override onVersionMismatch(message: string): void {
    this.error(ERROR_CODES.version, message);
    super.onVersionMismatch(message);
  }

  protected override onClosing(): void {
    this.limiter.dispose();
  }
}
