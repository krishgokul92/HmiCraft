/**
 * `PortLike`: the transport under an endpoint. Adapters wrap a `MessagePort` (in-editor Play),
 * a `WebSocket` (device preview, P1) or an in-memory pair (tests, dev harness).
 *
 * The adapters are typed structurally, so this package needs no DOM typings: a DOM `MessagePort`
 * or `WebSocket` satisfies `MessagePortLike` / `WebSocketLike`.
 */

export interface PortLike {
  /** Sends encoded data. `transfer` lists objects to transfer instead of copy (MessagePort only). */
  postMessage(data: unknown, transfer?: readonly object[]): void;
  /** Subscribes to received data. */
  onMessage(fn: (data: unknown) => void): () => void;
  /** Subscribes to the transport closing on its own (not every transport reports it). */
  onClose?(fn: () => void): () => void;
  /** Closes the transport. Idempotent. */
  close(): void;
}

/** What `messagePortPort` needs from a DOM `MessagePort`. */
export interface MessagePortLike {
  postMessage(message: unknown, transfer: object[]): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  start(): void;
  close(): void;
}

/** Wraps a `MessagePort` (one end of a `MessageChannel`). Starts the port. */
export function messagePortPort(port: MessagePortLike): PortLike {
  let closed = false;
  const listeners = new Set<(data: unknown) => void>();
  const onEvent = (event: { data: unknown }): void => {
    for (const fn of [...listeners]) fn(event.data);
  };
  port.addEventListener('message', onEvent);
  port.start();
  return {
    postMessage(data, transfer) {
      if (!closed) port.postMessage(data, transfer ? [...transfer] : []);
    },
    onMessage(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    close() {
      if (closed) return;
      closed = true;
      listeners.clear();
      port.removeEventListener('message', onEvent);
      port.close();
    },
  };
}

/** What `webSocketPort` needs from a DOM `WebSocket`. */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  addEventListener(type: 'message' | 'close', listener: (event: { data?: unknown }) => void): void;
  removeEventListener(
    type: 'message' | 'close',
    listener: (event: { data?: unknown }) => void,
  ): void;
  close(): void;
}

const WS_OPEN = 1;

/**
 * Wraps an open `WebSocket`. Use it with `jsonCodec` (text frames). Data posted while the socket
 * is not open is dropped: the endpoint's handshake starts over on reconnect.
 */
export function webSocketPort(ws: WebSocketLike): PortLike {
  let closed = false;
  const listeners = new Set<(data: unknown) => void>();
  const closeListeners = new Set<() => void>();
  const onMessage = (event: { data?: unknown }): void => {
    for (const fn of [...listeners]) fn(event.data);
  };
  const onClose = (): void => {
    for (const fn of [...closeListeners]) fn();
  };
  ws.addEventListener('message', onMessage);
  ws.addEventListener('close', onClose);
  return {
    postMessage(data) {
      if (closed || ws.readyState !== WS_OPEN) return;
      ws.send(typeof data === 'string' ? data : JSON.stringify(data));
    },
    onMessage(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onClose(fn) {
      closeListeners.add(fn);
      return () => closeListeners.delete(fn);
    },
    close() {
      if (closed) return;
      closed = true;
      ws.removeEventListener('message', onMessage);
      ws.removeEventListener('close', onClose);
      listeners.clear();
      closeListeners.clear();
      ws.close();
    },
  };
}

export interface MemoryPairOptions {
  /**
   * Copies each message, e.g. `structuredClone`, to catch accidental sharing. Default: none
   * (the receiver gets the sender's object).
   */
  clone?: (data: unknown) => unknown;
}

/**
 * Two connected in-memory ports. Delivery is asynchronous (a microtask), in order, like a
 * MessageChannel. As with a MessagePort that is not started yet, messages that arrive before an
 * end has a listener wait for its first `onMessage`. Closing one end stops it at once; the other
 * end still receives what was posted before, then closes too (and reports it through `onClose`).
 * Messages to a closed end are dropped.
 */
export function createMemoryPair(options: MemoryPairOptions = {}): [PortLike, PortLike] {
  const clone = options.clone ?? ((d: unknown) => d);
  interface Side {
    closed: boolean;
    /** True once the first listener subscribed. */
    started: boolean;
    /** Messages waiting for the start (and its flush) of this end, in order. */
    queue: unknown[];
    flushing: boolean;
    listeners: Set<(data: unknown) => void>;
    closeListeners: Set<() => void>;
  }
  const newSide = (): Side => ({
    closed: false,
    started: false,
    queue: [],
    flushing: false,
    listeners: new Set(),
    closeListeners: new Set(),
  });
  const dispatch = (side: Side, data: unknown): void => {
    for (const fn of [...side.listeners]) fn(data);
  };
  const deliver = (side: Side, data: unknown): void => {
    if (side.closed) return;
    if (!side.started || side.flushing) side.queue.push(data);
    else dispatch(side, data);
  };
  const closeSide = (side: Side): void => {
    if (side.closed) return;
    side.closed = true;
    side.queue = [];
    side.listeners.clear();
    const fns = [...side.closeListeners];
    side.closeListeners.clear();
    for (const fn of fns) fn();
  };
  const make = (mine: Side, peer: Side): PortLike => ({
    postMessage(data) {
      if (mine.closed) return;
      const copy = clone(data);
      void Promise.resolve().then(() => deliver(peer, copy));
    },
    onMessage(fn) {
      if (mine.closed) return () => {};
      mine.listeners.add(fn);
      if (!mine.started) {
        mine.started = true;
        mine.flushing = true;
        void Promise.resolve().then(() => {
          while (mine.queue.length > 0 && !mine.closed) dispatch(mine, mine.queue.shift());
          mine.flushing = false;
        });
      }
      return () => mine.listeners.delete(fn);
    },
    onClose(fn) {
      if (!mine.closed) mine.closeListeners.add(fn);
      return () => mine.closeListeners.delete(fn);
    },
    close() {
      if (mine.closed) return;
      closeSide(mine);
      // After the deliveries already queued, like a disentangled MessagePort.
      void Promise.resolve().then(() => closeSide(peer));
    },
  });
  const a = newSide();
  const b = newSide();
  return [make(a, b), make(b, a)];
}
