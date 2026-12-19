/**
 * The common half of both endpoints: envelopes and `seq`/`re` bookkeeping, typed handlers,
 * request/response, the version check and closing (08 § 8.3).
 */
import { type Codec, structuredCloneCodec } from './codec';
import { checkEnvelope, envelope, type Envelope } from './envelope';
import { ERROR_CODES } from './messages';
import type { PortLike } from './port';
import { consoleLogger, systemTimers, type Logger, type Timers } from './timers';

/** A protocol-level failure reported by an endpoint. Fatal errors close the endpoint. */
export interface ProtocolError {
  /** One of `ERROR_CODES`, or the player's own code for `player.error`. */
  code: string;
  message: string;
  fatal: boolean;
}

export interface EndpointOptions {
  /** Default `structuredCloneCodec` (MessageChannel). Use `jsonCodec` over WebSocket. */
  codec?: Codec;
  /** Default `systemTimers`. */
  timers?: Timers;
  /** Receives warnings (unknown types, malformed messages). Default: the console. */
  logger?: Logger;
}

export interface SendOptions {
  /** `seq` of the message being answered. Default null. */
  re?: number | null;
  /** Objects to transfer instead of copying (MessagePort only), e.g. asset ArrayBuffers. */
  transfer?: readonly object[];
}

/** Handler of one message type: the payload and the whole envelope. */
export type MessageHandler<T extends string, P> = (payload: P, envelope: Envelope<T, P>) => void;

/** Rejection reason of a request whose answer did not arrive. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly code: 'timeout' | 'closed' | 'failed',
  ) {
    super(message);
    this.name = 'RequestError';
  }
}

interface Pending {
  type: string;
  resolve(payload: unknown): void;
  reject(error: Error): void;
  timer: unknown;
}

type AnyHandler = (payload: unknown, envelope: Envelope) => void;

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export abstract class Endpoint<In extends object, Out extends object> {
  protected readonly codec: Codec;
  protected readonly timers: Timers;
  protected readonly logger: Logger;
  private seq = 0;
  private isClosed = false;
  private readonly handlers = new Map<string, Set<AnyHandler>>();
  private readonly errorHandlers = new Set<(error: ProtocolError) => void>();
  private readonly closeHandlers = new Set<() => void>();
  private readonly pending = new Map<number, Pending>();
  private readonly warned = new Set<string>();
  private readonly detach: (() => void)[] = [];

  protected constructor(
    protected readonly port: PortLike,
    private readonly known: ReadonlySet<string>,
    options: EndpointOptions,
  ) {
    this.codec = options.codec ?? structuredCloneCodec;
    this.timers = options.timers ?? systemTimers;
    this.logger = options.logger ?? consoleLogger;
    this.detach.push(port.onMessage((data) => this.receive(data)));
    const offClose = port.onClose?.(() => this.close());
    if (offClose) this.detach.push(offClose);
  }

  /** True once closed (by either side, a fatal error, or `close()`). */
  get closed(): boolean {
    return this.isClosed;
  }

  /**
   * Sends a message and returns its `seq`, or -1 if the endpoint is closed. Never throws:
   * transport failures are logged.
   */
  send<K extends keyof Out & string>(type: K, payload: Out[K], options: SendOptions = {}): number {
    if (this.isClosed) return -1;
    const seq = ++this.seq;
    try {
      this.port.postMessage(
        this.codec.encode(envelope(type, seq, options.re ?? null, payload)),
        options.transfer,
      );
    } catch (e) {
      this.logger.error(`Could not send '${type}': ${messageOf(e)}`);
    }
    return seq;
  }

  /** Subscribes to one message type. Returns the unsubscribe function. */
  on<K extends keyof In & string>(type: K, fn: MessageHandler<K, In[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    const h = fn as unknown as AnyHandler;
    set.add(h);
    return () => {
      set.delete(h);
    };
  }

  /** Subscribes to protocol errors (version mismatch, handshake timeout, player failure). */
  onError(fn: (error: ProtocolError) => void): () => void {
    this.errorHandlers.add(fn);
    return () => this.errorHandlers.delete(fn);
  }

  /** Subscribes to the endpoint closing. */
  onClose(fn: () => void): () => void {
    this.closeHandlers.add(fn);
    return () => this.closeHandlers.delete(fn);
  }

  /** Closes the endpoint and its port. Pending requests reject. Idempotent. */
  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.onClosing();
    for (const [, p] of this.pending) {
      this.timers.clearTimeout(p.timer);
      p.reject(new RequestError('The connection closed', 'closed'));
    }
    this.pending.clear();
    for (const off of this.detach) off();
    this.detach.length = 0;
    try {
      this.port.close();
    } catch (e) {
      this.logger.warn(`Closing the port failed: ${messageOf(e)}`);
    }
    for (const fn of [...this.closeHandlers]) this.safely(() => fn());
    this.closeHandlers.clear();
    this.handlers.clear();
    this.errorHandlers.clear();
  }

  /**
   * Sends a request and resolves with the payload of the first `responseType` message whose
   * `re` is the request's `seq`. Rejects with `RequestError` on timeout or close.
   */
  protected request<K extends keyof Out & string, R extends keyof In & string>(
    type: K,
    payload: Out[K],
    responseType: R,
    timeoutMs: number,
    options: Omit<SendOptions, 're'> = {},
  ): Promise<In[R]> {
    if (this.isClosed) {
      return Promise.reject(new RequestError('The connection is closed', 'closed'));
    }
    return new Promise<In[R]>((resolve, reject) => {
      const seq = this.send(type, payload, options);
      const timer =
        timeoutMs > 0
          ? this.timers.setTimeout(() => {
              if (!this.pending.delete(seq)) return;
              reject(
                new RequestError(
                  `No '${responseType}' for '${type}' within ${timeoutMs} ms`,
                  'timeout',
                ),
              );
            }, timeoutMs)
          : null;
      this.pending.set(seq, {
        type: responseType,
        resolve: (p) => resolve(p as In[R]),
        reject,
        timer,
      });
    });
  }

  /** Rejects every pending request (e.g. when the player reports a fatal error). */
  protected rejectPending(error: Error): void {
    for (const [, p] of this.pending) {
      this.timers.clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
  }

  /** Reports an error; fatal errors close the endpoint afterwards. */
  protected fail(error: ProtocolError): void {
    if (this.isClosed) return;
    if (!error.fatal) this.logger.warn(`${error.code}: ${error.message}`);
    for (const fn of [...this.errorHandlers]) this.safely(() => fn(error));
    if (error.fatal) this.close();
  }

  /** Called on a message with a different `v`. Default: a fatal `protocol.version` error. */
  protected onVersionMismatch(message: string): void {
    this.fail({ code: ERROR_CODES.version, message, fatal: true });
  }

  /** Called for every valid, known message before the handlers run. */
  protected onIncoming(_envelope: Envelope): void {}

  /** Called once while closing, before the port closes (stop timers here). */
  protected onClosing(): void {}

  /** Logs a warning once per distinct text (unknown types and malformed messages repeat). */
  protected warnOnce(message: string): void {
    if (this.warned.has(message)) return;
    if (this.warned.size < 100) this.warned.add(message);
    this.logger.warn(message);
  }

  private receive(data: unknown): void {
    if (this.isClosed) return;
    let raw: unknown;
    try {
      raw = this.codec.decode(data);
    } catch (e) {
      this.warnOnce(`Ignoring an undecodable message: ${messageOf(e)}`);
      return;
    }
    const check = checkEnvelope(raw);
    if (!check.ok) {
      if (check.reason === 'version') this.onVersionMismatch(check.message);
      else this.warnOnce(`Ignoring a malformed message: ${check.message}`);
      return;
    }
    const env = check.envelope;
    if (!this.known.has(env.type)) {
      this.warnOnce(`Ignoring unknown message type '${env.type}'`);
      return;
    }
    if (env.re !== null) {
      const p = this.pending.get(env.re);
      if (p && p.type === env.type) {
        this.pending.delete(env.re);
        this.timers.clearTimeout(p.timer);
        p.resolve(env.payload);
      }
    }
    this.safely(() => this.onIncoming(env));
    if (this.isClosed) return;
    const set = this.handlers.get(env.type);
    if (set) for (const fn of [...set]) this.safely(() => fn(env.payload, env));
  }

  private safely(fn: () => void): void {
    try {
      fn();
    } catch (e) {
      this.logger.error(`Handler failed: ${messageOf(e)}`);
    }
  }
}
