import { describe, expect, it, vi } from 'vitest';

import {
  createMemoryPair,
  messagePortPort,
  webSocketPort,
  type MessagePortLike,
  type WebSocketLike,
} from './port';
import { settle } from './test-utils';

describe('createMemoryPair', () => {
  it('delivers asynchronously and in order', async () => {
    const [a, b] = createMemoryPair();
    const got: unknown[] = [];
    b.onMessage((d) => got.push(d));
    a.postMessage(1);
    a.postMessage(2);
    expect(got).toEqual([]);
    await settle();
    expect(got).toEqual([1, 2]);
  });

  it('closing one end closes both; messages to a closed end are dropped', async () => {
    const [a, b] = createMemoryPair();
    const got: unknown[] = [];
    const closedA = vi.fn();
    const closedB = vi.fn();
    a.onClose?.(closedA);
    b.onClose?.(closedB);
    b.onMessage((d) => got.push(d));
    a.postMessage('lost');
    b.close();
    await settle();
    expect(got).toEqual([]);
    expect(closedA).toHaveBeenCalledOnce();
    expect(closedB).toHaveBeenCalledOnce();
    a.postMessage('after');
    await settle();
    expect(got).toEqual([]);
  });

  it('holds messages until the receiver subscribes, in order (like an unstarted MessagePort)', async () => {
    const [a, b] = createMemoryPair();
    a.postMessage(1);
    await settle();
    a.postMessage(2);
    const got: unknown[] = [];
    b.onMessage((d) => got.push(d));
    a.postMessage(3);
    expect(got).toEqual([]);
    await settle();
    expect(got).toEqual([1, 2, 3]);
  });

  it('the peer still receives what was posted before the sender closed', async () => {
    const [a, b] = createMemoryPair();
    const got: unknown[] = [];
    b.onMessage((d) => got.push(d));
    const closed = vi.fn(() => got.push('closed'));
    b.onClose?.(closed);
    a.postMessage('last words');
    a.close();
    await settle();
    expect(got).toEqual(['last words', 'closed']);
  });

  it('clones with the given function', async () => {
    const [a, b] = createMemoryPair({ clone: (d) => JSON.parse(JSON.stringify(d)) as unknown });
    const sent = { x: 1 };
    let received: unknown;
    b.onMessage((d) => (received = d));
    a.postMessage(sent);
    await settle();
    expect(received).toEqual(sent);
    expect(received).not.toBe(sent);
  });
});

describe('messagePortPort', () => {
  it('wraps a MessagePort: start, post with transfer, receive, close', () => {
    const h: { listener: ((e: { data: unknown }) => void) | null } = { listener: null };
    const fake: MessagePortLike & { posted: unknown[][] } = {
      posted: [],
      postMessage(message, transfer) {
        this.posted.push([message, transfer]);
      },
      addEventListener: (_t, l) => (h.listener = l),
      removeEventListener: () => (h.listener = null),
      start: vi.fn(),
      close: vi.fn(),
    };
    const port = messagePortPort(fake);
    expect(fake.start).toHaveBeenCalledOnce();
    const buf = new ArrayBuffer(4);
    port.postMessage('x', [buf]);
    expect(fake.posted).toEqual([['x', [buf]]]);
    const got: unknown[] = [];
    port.onMessage((d) => got.push(d));
    h.listener?.({ data: 'hello' });
    expect(got).toEqual(['hello']);
    port.close();
    port.close();
    expect(fake.close).toHaveBeenCalledOnce();
    expect(h.listener).toBeNull();
    port.postMessage('ignored');
    expect(fake.posted).toHaveLength(1);
  });
});

describe('webSocketPort', () => {
  function fakeSocket() {
    const listeners = new Map<string, (e: { data?: unknown }) => void>();
    const ws: WebSocketLike & { sent: string[]; readyState: number } = {
      readyState: 1,
      sent: [],
      send(data) {
        this.sent.push(data);
      },
      addEventListener: (t, l) => listeners.set(t, l),
      removeEventListener: (t) => listeners.delete(t),
      close: vi.fn(),
    };
    return { ws, listeners };
  }

  it('sends text only while open and reports close', () => {
    const { ws, listeners } = fakeSocket();
    const port = webSocketPort(ws);
    port.postMessage('{"a":1}');
    ws.readyState = 0;
    port.postMessage('{"b":2}');
    expect(ws.sent).toEqual(['{"a":1}']);
    const got: unknown[] = [];
    port.onMessage((d) => got.push(d));
    listeners.get('message')?.({ data: 'frame' });
    expect(got).toEqual(['frame']);
    const closed = vi.fn();
    port.onClose?.(closed);
    listeners.get('close')?.({});
    expect(closed).toHaveBeenCalledOnce();
    port.close();
    expect(ws.close).toHaveBeenCalledOnce();
    expect(listeners.size).toBe(0);
  });
});
