import type { FeedEvents, FeedState } from '@hmicraft/runtime-core';
import { describe, expect, it } from 'vitest';

import { WebSocketFeedTransport, type FeedSocket } from './feeds';

class FakeSocket implements FeedSocket {
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason: string; wasClean?: boolean }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  sent: string[] = [];
  closedWith: number | null = null;
  constructor(readonly url: string) {}
  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number): void {
    this.closedWith = code ?? 1005;
    this.readyState = 3;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }
  fail(): void {
    this.readyState = 3;
    this.onerror?.({});
    this.onclose?.({ code: 1006, reason: '' });
  }
}

function harness(opts: { throwOnCreate?: boolean } = {}) {
  const sockets: FakeSocket[] = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const transport = new WebSocketFeedTransport({
    create: (url) => {
      if (opts.throwOnCreate === true) throw new Error(`bad url ${url}`);
      const s = new FakeSocket(url);
      sockets.push(s);
      return s;
    },
    timers: {
      setTimeout: (fn, ms) => {
        const t = { fn, ms, cleared: false };
        timers.push(t);
        return t;
      },
      clearTimeout: (h) => {
        (h as { cleared: boolean }).cleared = true;
      },
    },
  });
  const states: [FeedState, string | undefined][] = [];
  const messages: string[] = [];
  const events: FeedEvents = {
    message: (text) => messages.push(text),
    state: (state, error) => states.push([state, error]),
  };
  const fire = (): void => {
    const t = timers.find((x) => !x.cleared && x.fn !== null);
    if (t === undefined) throw new Error('no timer');
    t.cleared = true;
    t.fn();
  };
  return { transport, sockets, timers, states, messages, events, fire };
}

describe('08.5 WebSocket feed transport', () => {
  it('connects, passes text frames, sends only while open', () => {
    const h = harness();
    const conn = h.transport.connect('ws://127.0.0.1:9100', h.events);
    expect(h.states).toEqual([['connecting', undefined]]);
    conn.send('early');
    const s = h.sockets[0]!;
    s.open();
    expect(h.states.at(-1)).toEqual(['open', undefined]);
    s.onmessage?.({ data: '{"type":"set"}' });
    s.onmessage?.({ data: new ArrayBuffer(2) });
    expect(h.messages).toEqual(['{"type":"set"}', '']);
    conn.send('{"type":"write"}');
    expect(s.sent).toEqual(['{"type":"write"}']);
  });

  it('reconnects with exponential backoff up to 5 s; an open resets it', () => {
    const h = harness();
    h.transport.connect('ws://127.0.0.1:9100', h.events);
    for (let i = 0; i < 6; i++) {
      h.sockets.at(-1)!.fail();
      h.fire();
    }
    expect(h.timers.map((t) => t.ms)).toEqual([500, 1000, 2000, 4000, 5000, 5000]);
    expect(h.states.filter(([s]) => s === 'closed')[0]).toEqual(['closed', 'connection failed']);
    h.sockets.at(-1)!.open();
    h.sockets.at(-1)!.fail();
    expect(h.timers.at(-1)!.ms).toBe(500);
    expect(h.sockets).toHaveLength(7);
  });

  it('reports the close reason and a constructor that throws', () => {
    const h = harness();
    h.transport.connect('ws://127.0.0.1:9100', h.events);
    h.sockets[0]!.open();
    h.sockets[0]!.onclose?.({ code: 1001, reason: 'server going away' });
    expect(h.states.at(-1)).toEqual(['closed', 'server going away']);
    const bad = harness({ throwOnCreate: true });
    bad.transport.connect('ws://x', bad.events);
    expect(bad.states).toEqual([
      ['connecting', undefined],
      ['closed', 'bad url ws://x'],
    ]);
    expect(bad.timers).toHaveLength(1);
  });

  it('close stops everything: no events, no retries', () => {
    const h = harness();
    const conn = h.transport.connect('ws://127.0.0.1:9100', h.events);
    h.sockets[0]!.fail();
    conn.close();
    expect(h.timers[0]!.cleared).toBe(true);
    const h2 = harness();
    const c2 = h2.transport.connect('ws://127.0.0.1:9100', h2.events);
    const s = h2.sockets[0]!;
    s.open();
    c2.close();
    expect(s.closedWith).toBe(1000);
    const before = h2.states.length;
    s.onmessage?.({ data: 'late' });
    expect(h2.messages).toEqual([]);
    expect(h2.states).toHaveLength(before);
  });
});
