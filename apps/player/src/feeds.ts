/**
 * The player's transport for external data feeds (P1, 08 § 8.5): a WebSocket client per feed,
 * given to runtime-core as its `FeedTransport`. runtime-core decides which feeds to open and
 * parses their JSON; this module only connects, reports the connection state and reconnects.
 *
 * - **Reconnect** with exponential backoff: 0.5 s after the first failure, doubling up to 5 s
 *   (like device preview, 08 § 8.4); a successful open resets it.
 * - **States:** `connecting` while a socket opens, `open`, and `closed` (with the reason) while
 *   waiting to retry. A URL the page's CSP does not allow (09 § 9.7) fails like an unreachable
 *   one.
 * - Text frames are passed on; binary frames are passed as an empty message (runtime-core warns
 *   that a message is not JSON). Sends while not open are dropped.
 */
import type { FeedConnection, FeedEvents, FeedTransport } from '@hmicraft/runtime-core';

/** The part of the WebSocket API the transport uses. */
export interface FeedSocket {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: { code: number; reason: string; wasClean?: boolean }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface FeedTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface WebSocketFeedOptions {
  /** Opens a socket; may throw (e.g. a malformed URL). */
  create(url: string): FeedSocket;
  timers: FeedTimers;
  /** First retry delay, ms (default 500). */
  minDelayMs?: number;
  /** Longest retry delay, ms (default 5000). */
  maxDelayMs?: number;
}

/** `WebSocket.OPEN`. */
const OPEN = 1;

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

class FeedLink implements FeedConnection {
  private socket: FeedSocket | null = null;
  private timer: unknown = null;
  private delay: number;
  private closed = false;
  /** An `error` event came before `close` (browsers give no details). */
  private failed = false;

  constructor(
    private readonly url: string,
    private readonly events: FeedEvents,
    private readonly options: WebSocketFeedOptions,
  ) {
    this.delay = options.minDelayMs ?? 500;
    this.open();
  }

  private open(): void {
    this.timer = null;
    if (this.closed) return;
    this.failed = false;
    this.events.state('connecting');
    let socket: FeedSocket;
    try {
      socket = this.options.create(this.url);
    } catch (e) {
      this.events.state('closed', messageOf(e));
      this.retry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      if (this.closed || this.socket !== socket) return;
      this.delay = this.options.minDelayMs ?? 500;
      this.events.state('open');
    };
    socket.onmessage = (ev) => {
      if (this.closed || this.socket !== socket) return;
      this.events.message(typeof ev.data === 'string' ? ev.data : '');
    };
    socket.onerror = () => {
      this.failed = true;
    };
    socket.onclose = (ev) => {
      if (this.closed || this.socket !== socket) return;
      this.socket = null;
      const reason =
        ev.reason !== ''
          ? ev.reason
          : this.failed || ev.code === 1006
            ? 'connection failed'
            : `closed (code ${ev.code})`;
      this.events.state('closed', reason);
      this.retry();
    };
  }

  private retry(): void {
    if (this.closed) return;
    const delay = this.delay;
    this.delay = Math.min(this.options.maxDelayMs ?? 5000, delay * 2);
    this.timer = this.options.timers.setTimeout(() => this.open(), delay);
  }

  send(text: string): void {
    const socket = this.socket;
    if (this.closed || socket === null || socket.readyState !== OPEN) return;
    try {
      socket.send(text);
    } catch {
      // Dropped, like any send while not open.
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.timer !== null) this.options.timers.clearTimeout(this.timer);
    this.timer = null;
    const socket = this.socket;
    this.socket = null;
    if (socket !== null) {
      socket.onopen = socket.onclose = socket.onerror = socket.onmessage = null;
      try {
        socket.close(1000);
      } catch {
        // Best effort.
      }
    }
  }
}

/** A `FeedTransport` of WebSocket clients with auto-reconnect. */
export class WebSocketFeedTransport implements FeedTransport {
  constructor(private readonly options: WebSocketFeedOptions) {}

  connect(url: string, events: FeedEvents): FeedConnection {
    return new FeedLink(url, events, this.options);
  }
}

/** The browser's WebSocket and timers of `win`. */
export function browserFeeds(win: Window & typeof globalThis): WebSocketFeedTransport {
  return new WebSocketFeedTransport({
    create: (url) => new win.WebSocket(url) as unknown as FeedSocket,
    timers: {
      setTimeout: (fn, ms) => win.setTimeout(fn, ms),
      clearTimeout: (handle) => win.clearTimeout(handle as number),
    },
  });
}
