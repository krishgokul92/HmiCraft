/**
 * The player web page (08 § 8.4 device preview, 08 § 8.6 web export): scale modes, the page
 * config, token URLs and the reconnecting device connection.
 */
import { describe, expect, it } from 'vitest';

import {
  DeviceConnection,
  backoffDelay,
  type BrowserSocket,
  type ConnectionState,
} from './device-connection';
import { fitScaled, visiblePart } from './scale';
import {
  engineFiles,
  parseConfig,
  serializeConfig,
  socketUrl,
  tokenFrom,
  withConfig,
  withToken,
  type StaticConfig,
} from './web-config';

const DEVICE = {
  id: 'dev_center',
  name: 'Center',
  width: 1920,
  height: 1080,
  dpr: 1,
  class: 'embedded',
};

describe('08.4 scale modes (fit / fill / 1:1)', () => {
  it('fit letterboxes the whole screen', () => {
    const f = fitScaled('fit', 1000, 1000, 1920, 1080);
    expect(f.scale).toBeCloseTo(1000 / 1920);
    expect(f).toMatchObject({ x: 0, width: 1000, height: 563 });
    expect(f.y).toBe(Math.floor((1000 - 563) / 2));
    expect(visiblePart(f, 1000, 1000)).toEqual({ x: 0, y: f.y, width: 1000, height: 563 });
  });

  it('fill covers the viewport and crops the overflow evenly', () => {
    const f = fitScaled('fill', 1000, 1000, 1920, 1080);
    expect(f.scale).toBeCloseTo(1000 / 1080);
    expect(f.height).toBe(1000);
    expect(f.width).toBe(Math.round(1920 * (1000 / 1080)));
    expect(f.x).toBeLessThan(0);
    // Only the visible part needs a canvas.
    expect(visiblePart(f, 1000, 1000)).toEqual({ x: 0, y: 0, width: 1000, height: 1000 });
  });

  it('1:1 maps one design px to one CSS px, centered', () => {
    const big = fitScaled('1:1', 800, 600, 1920, 1080);
    expect(big).toMatchObject({ scale: 1, width: 1920, height: 1080, x: -560, y: -240 });
    expect(visiblePart(big, 800, 600)).toEqual({ x: 0, y: 0, width: 800, height: 600 });
    const small = fitScaled('1:1', 2560, 1440, 1920, 1080);
    expect(small).toMatchObject({ scale: 1, x: 320, y: 180 });
    expect(visiblePart(small, 2560, 1440)).toEqual({ x: 320, y: 180, width: 1920, height: 1080 });
  });
});

describe('player page config', () => {
  const config: StaticConfig = {
    mode: 'static',
    bundleUrl: 'bundle.json',
    deviceProfile: DEVICE as StaticConfig['deviceProfile'],
    startScreen: 'scr_shell',
    theme: 'night',
    locale: 'de-DE',
    seed: 7,
    badge: true,
    dataFeeds: false,
  };

  it('round-trips the export options; anything else is device mode', () => {
    expect(parseConfig(serializeConfig(config))).toEqual(config);
    expect(parseConfig(null)).toEqual({ mode: 'device' });
    expect(parseConfig('{"mode":"device"}')).toEqual({ mode: 'device' });
    expect(parseConfig('not json')).toEqual({ mode: 'device' });
    expect(parseConfig('{"mode":"static"}')).toEqual({ mode: 'device' });
    const partial = parseConfig(JSON.stringify({ mode: 'static', deviceProfile: DEVICE }));
    expect(partial).toMatchObject({
      bundleUrl: 'bundle.json',
      startScreen: null,
      badge: true,
      dataFeeds: false,
    });
  });

  it('writes the config into the page, safe inside <script>', () => {
    const page =
      '<html><head><title>HmiCraft prototype</title>' +
      '<script id="hmicraft-config" type="application/json">{"mode":"device"}</script></head></html>';
    const out = withConfig(page, { ...config, startScreen: '</script><b>' }, 'Drive <Demo>');
    expect(out).toContain('<title>Drive &lt;Demo&gt;</title>');
    expect(out).not.toContain('</script><b>');
    const json = /application\/json">([^<]*)<\/script>/.exec(out)?.[1];
    expect(parseConfig(json)).toMatchObject({ startScreen: '</script><b>' });
    expect(() => withConfig('<html></html>', config)).toThrow();
  });

  it('carries the access token on every URL the device page makes', () => {
    expect(tokenFrom('?t=abc_-1')).toBe('abc_-1');
    expect(tokenFrom('?x=1')).toBeNull();
    expect(withToken('bundle.json', 'tok')).toBe('bundle.json?t=tok');
    expect(withToken('assets/a?v=2#x', 'tok')).toBe('assets/a?v=2&t=tok#x');
    expect(withToken('bundle.json', null)).toBe('bundle.json');
    expect(socketUrl({ protocol: 'http:', host: '192.168.1.23:7420', pathname: '/' }, 'tok')).toBe(
      'ws://192.168.1.23:7420/ws?t=tok',
    );
    expect(socketUrl({ protocol: 'https:', host: 'h', pathname: '/x/index.html' }, null)).toBe(
      'wss://h/x/ws',
    );
    const files = {
      wasm: './player/artz_editor-x.wasm',
      font: './player/Inter-y.woff2',
      logic: './player/artz_logic-z.wasm',
    };
    expect(engineFiles('http://192.168.1.23:7420/?t=tok', 'tok', files)).toEqual({
      wasm: 'http://192.168.1.23:7420/player/artz_editor-x.wasm?t=tok',
      font: 'http://192.168.1.23:7420/player/Inter-y.woff2?t=tok',
      logic: 'http://192.168.1.23:7420/player/artz_logic-z.wasm?t=tok',
    });
    expect(engineFiles('https://example.com/demo/index.html', null, files).logic).toBe(
      'https://example.com/demo/player/artz_logic-z.wasm',
    );
  });
});

/** A WebSocket stand-in the test opens and closes by hand. */
class FakeSocket implements BrowserSocket {
  readyState = 0;
  sent: string[] = [];
  closed = false;
  private readonly listeners = new Map<string, Set<(e: { data?: unknown }) => void>>();
  constructor(readonly url: string) {}
  addEventListener(type: string, fn: (e: { data?: unknown }) => void): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn);
  }
  removeEventListener(type: string, fn: (e: { data?: unknown }) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = 3;
  }
  fire(type: string, data?: unknown): void {
    if (type === 'open') this.readyState = 1;
    if (type === 'close') this.readyState = 3;
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ data });
  }
}

function fakeTimers() {
  let now = 0;
  const pending: { at: number; fn: () => void; id: number }[] = [];
  let next = 1;
  return {
    timers: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = next++;
        pending.push({ at: now + ms, fn, id });
        return id;
      },
      clearTimeout: (h: unknown) => {
        const i = pending.findIndex((p) => p.id === h);
        if (i >= 0) pending.splice(i, 1);
      },
    },
    advance(ms: number) {
      now += ms;
      for (;;) {
        pending.sort((a, b) => a.at - b.at);
        const due = pending[0];
        if (!due || due.at > now) break;
        pending.shift();
        due.fn();
      }
    },
    get pending() {
      return pending.length;
    },
  };
}

describe('08.4 device connection: reconnect with exponential backoff (max 5 s)', () => {
  it('backs off 0.5, 1, 2, 4, then 5 s', () => {
    expect([0, 1, 2, 3, 4, 5, 50].map((a) => backoffDelay(a))).toEqual([
      500, 1000, 2000, 4000, 5000, 5000, 5000,
    ]);
  });

  it('reconnects after drops, resets the backoff once connected, and stops when disposed', () => {
    const sockets: FakeSocket[] = [];
    const states: ConnectionState[] = [];
    const connects: boolean[] = [];
    const t = fakeTimers();
    const conn = new DeviceConnection({
      url: 'ws://h/ws?t=tok',
      createSocket: (url) => {
        const s = new FakeSocket(url);
        sockets.push(s);
        return s;
      },
      onConnect: (port, first) => {
        connects.push(first);
        port.postMessage('{"hello":1}');
      },
      onState: (s) => states.push(s),
      timers: t.timers,
    });
    conn.start();
    expect(sockets).toHaveLength(1);
    sockets[0]!.fire('open');
    expect(connects).toEqual([true]);
    expect(sockets[0]!.sent).toEqual(['{"hello":1}']);
    expect(states.at(-1)).toEqual({ status: 'connected' });

    // Drop: retry after 0.5 s, then 1 s, 2 s while the server stays away.
    sockets[0]!.fire('close');
    expect(states.at(-1)).toEqual({ status: 'disconnected', retryInMs: 500 });
    t.advance(499);
    expect(sockets).toHaveLength(1);
    t.advance(1);
    expect(sockets).toHaveLength(2);
    sockets[1]!.fire('close');
    expect(states.at(-1)).toEqual({ status: 'disconnected', retryInMs: 1000 });
    t.advance(1000);
    sockets[2]!.fire('error');
    sockets[2]!.fire('close');
    expect(states.at(-1)).toEqual({ status: 'disconnected', retryInMs: 2000 });
    for (let i = 0; i < 6; i++) {
      t.advance(5000);
      sockets.at(-1)!.fire('close');
    }
    expect(states.at(-1)).toEqual({ status: 'disconnected', retryInMs: 5000 });

    // Back: a new protocol session on the new socket; the backoff starts over.
    t.advance(5000);
    sockets.at(-1)!.fire('open');
    expect(connects).toEqual([true, false]);
    sockets.at(-1)!.fire('close');
    expect(states.at(-1)).toEqual({ status: 'disconnected', retryInMs: 500 });

    conn.dispose();
    t.advance(10_000);
    expect(t.pending).toBe(0);
    const count = sockets.length;
    t.advance(10_000);
    expect(sockets).toHaveLength(count);
  });

  it('"Reconnect" closes the current socket and connects again at once', () => {
    const sockets: FakeSocket[] = [];
    const t = fakeTimers();
    const conn = new DeviceConnection({
      url: 'ws://h/ws',
      createSocket: (url) => {
        const s = new FakeSocket(url);
        sockets.push(s);
        return s;
      },
      onConnect: () => {},
      timers: t.timers,
    });
    conn.start();
    sockets[0]!.fire('open');
    conn.reconnectNow();
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets).toHaveLength(2);
    // The old socket's late close event does not schedule another attempt.
    sockets[0]!.fire('close');
    expect(t.pending).toBe(0);
    conn.dispose();
  });
});
