/**
 * The device page's connection to the editor's preview server (08 § 8.4): a WebSocket to `/ws`
 * that is opened again with exponential backoff (at most 5 s apart) whenever it drops. The
 * prototype keeps running meanwhile; each new socket becomes a new protocol session (the player
 * says `hello` again and the editor answers with `init`).
 */
import { webSocketPort, type PortLike, type WebSocketLike } from '@hmicraft/protocol';

/** What the connection needs from a DOM `WebSocket`. */
export interface BrowserSocket extends WebSocketLike {
  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (event: { data?: unknown }) => void,
  ): void;
  removeEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (event: { data?: unknown }) => void,
  ): void;
}

export interface ConnectionTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export type ConnectionState =
  | { status: 'connecting' }
  | { status: 'connected' }
  /** `retryInMs`: when the next attempt starts. */
  | { status: 'disconnected'; retryInMs: number };

export interface DeviceConnectionOptions {
  url: string;
  createSocket(url: string): BrowserSocket;
  /** A socket opened: run the protocol on `port`. `first` is true for the first one. */
  onConnect(port: PortLike, first: boolean): void;
  onState?(state: ConnectionState): void;
  timers?: ConnectionTimers;
  /** First retry delay, ms. Default 500. */
  baseDelayMs?: number;
  /** Longest retry delay, ms. Default 5000 (08 § 8.4). */
  maxDelayMs?: number;
}

export const BASE_RETRY_MS = 500;
export const MAX_RETRY_MS = 5000;

/** Delay before retry number `attempt` (0-based): 500, 1000, 2000, 4000, 5000, 5000, … ms. */
export function backoffDelay(attempt: number, base = BASE_RETRY_MS, max = MAX_RETRY_MS): number {
  const n = Math.max(0, Math.min(30, Math.floor(attempt)));
  return Math.min(max, base * 2 ** n);
}

const systemTimers: ConnectionTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export class DeviceConnection {
  private socket: BrowserSocket | null = null;
  private detach: (() => void) | null = null;
  private timer: unknown = null;
  private attempt = 0;
  private connectedOnce = false;
  private disposed = false;
  private readonly timers: ConnectionTimers;

  constructor(private readonly options: DeviceConnectionOptions) {
    this.timers = options.timers ?? systemTimers;
  }

  /** Opens the first connection. */
  start(): void {
    if (this.disposed || this.socket !== null || this.timer !== null) return;
    this.open();
  }

  /** Closes the current socket (if any) and connects again at once (the menu's "Reconnect"). */
  reconnectNow(): void {
    if (this.disposed) return;
    this.cancelTimer();
    this.drop(true);
    this.attempt = 0;
    this.open();
  }

  /** Stops for good. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cancelTimer();
    this.drop(true);
  }

  private open(): void {
    let socket: BrowserSocket;
    this.options.onState?.({ status: 'connecting' });
    try {
      socket = this.options.createSocket(this.options.url);
    } catch {
      this.retry();
      return;
    }
    this.socket = socket;
    const onOpen = (): void => {
      if (this.socket !== socket) return;
      this.attempt = 0;
      const first = !this.connectedOnce;
      this.connectedOnce = true;
      this.options.onState?.({ status: 'connected' });
      this.options.onConnect(webSocketPort(socket), first);
    };
    const onClose = (): void => {
      if (this.socket !== socket) return;
      this.drop(false);
      this.retry();
    };
    socket.addEventListener('open', onOpen);
    socket.addEventListener('close', onClose);
    this.detach = () => {
      socket.removeEventListener('open', onOpen);
      socket.removeEventListener('close', onClose);
    };
  }

  /** Forgets the current socket; closes it if asked (its own `close` event is then ignored). */
  private drop(close: boolean): void {
    const socket = this.socket;
    this.detach?.();
    this.detach = null;
    this.socket = null;
    if (close && socket !== null) {
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    }
  }

  private retry(): void {
    if (this.disposed) return;
    const delay = backoffDelay(this.attempt, this.options.baseDelayMs, this.options.maxDelayMs);
    this.attempt++;
    this.options.onState?.({ status: 'disconnected', retryInMs: delay });
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      if (!this.disposed) this.open();
    }, delay);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }
}
