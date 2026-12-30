import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BundleDocument } from '@hmicraft/schema';

import { jsonCodec } from './codec';
import { EditorEndpoint, type EditorEndpointOptions, type PlayerStatus } from './editor-endpoint';
import { RequestError } from './endpoint';
import { envelope, type Envelope } from './envelope';
import {
  DEFAULT_PLAY_OPTIONS,
  type DocData,
  type HelloPayload,
  type InitPayload,
  type PlayOptions,
} from './messages';
import { PlayerEndpoint } from './player-endpoint';
import { createMemoryPair, type PortLike } from './port';
import { recordingLogger, settle } from './test-utils';

const HELLO: Omit<HelloPayload, 'protocol'> = {
  player: '1.0.0',
  capabilities: {
    webgl2: true,
    maxTextureSize: 4096,
    renderer: 'test',
    dpr: 1,
    screen: [800, 600],
    touch: false,
  },
};

const INIT: InitPayload = {
  bundle: { format: 'hmicraft.bundle', formatVersion: 1 } as unknown as BundleDocument,
  deviceProfile: { id: 'dev', name: 'Dev', width: 800, height: 480, class: 'desktop' },
  locale: 'en-US',
  theme: 'day',
  seed: 1,
  options: { perfHud: true },
};

/** Records every envelope one side receives (raw, before the endpoint). */
function tap(port: PortLike): Envelope[] {
  const got: Envelope[] = [];
  port.onMessage((d) => got.push(d as Envelope));
  return got;
}

function setup(options: Partial<EditorEndpointOptions> = {}) {
  const [editorPort, playerPort] = createMemoryPair();
  const docs = new Map<string, DocData>([['scr_a', { id: 'scr_a', format: 'hmicraft.screen' }]]);
  const editorLog = recordingLogger();
  const playerLog = recordingLogger();
  const toPlayer = tap(playerPort);
  const toEditor = tap(editorPort);
  const editor = new EditorEndpoint(editorPort, {
    getDoc: (id) => docs.get(id),
    logger: editorLog,
    ...options,
  });
  const player = new PlayerEndpoint(playerPort, { logger: playerLog });
  const statuses: PlayerStatus[] = [];
  editor.onStatus((s) => statuses.push(s));
  return { editor, player, docs, toPlayer, toEditor, editorLog, playerLog, statuses };
}

/** Handshake: player hello, editor init, player ready. */
async function start(s: ReturnType<typeof setup>) {
  s.player.on('init', (_p, env) => s.player.ready(12, env.seq));
  s.player.hello(HELLO);
  const ready = s.editor.init(INIT);
  await vi.advanceTimersByTimeAsync(0);
  return ready;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('handshake', () => {
  it('08.3 hello → init → ready, with seq per sender and re answering', async () => {
    const s = setup();
    const ready = await start(s);
    expect(ready).toEqual({ loadMs: 12 });
    expect(s.editor.status).toBe('running');
    expect(s.statuses).toEqual(['loading', 'running']);
    expect(s.editor.hello?.capabilities.maxTextureSize).toBe(4096);
    const hello = s.toEditor[0]!;
    expect(hello).toMatchObject({ v: 1, type: 'hello', seq: 1, re: null });
    expect(hello.payload).toMatchObject({ protocol: 1, player: '1.0.0' });
    const init = s.toPlayer[0]!;
    expect(init).toMatchObject({ v: 1, type: 'init', seq: 1, re: 1 });
    expect(s.toEditor[1]).toMatchObject({ type: 'ready', seq: 2, re: init.seq });
  });

  it('init before hello waits for it', async () => {
    const s = setup();
    s.player.on('init', (_p, env) => s.player.ready(5, env.seq));
    const ready = s.editor.init(INIT);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.toPlayer).toHaveLength(0);
    expect(s.editor.status).toBe('connecting');
    s.player.hello(HELLO);
    await expect(ready).resolves.toEqual({ loadMs: 5 });
  });

  it('a missing hello is a fatal error after helloTimeoutMs', async () => {
    const s = setup({ helloTimeoutMs: 3000 });
    const errors: string[] = [];
    s.editor.onError((e) => errors.push(`${e.code} ${String(e.fatal)}`));
    const ready = s.editor.init(INIT);
    const settled = expect(ready).rejects.toBeInstanceOf(RequestError);
    await vi.advanceTimersByTimeAsync(3000);
    await settled;
    expect(errors).toEqual(['protocol.helloTimeout true']);
    expect(s.editor.closed).toBe(true);
    expect(s.editor.status).toBe('closed');
  });

  it('a hello with another protocol version closes the session with an error', async () => {
    const s = setup();
    const errors: string[] = [];
    s.editor.onError((e) => errors.push(e.code));
    s.player.hello({ ...HELLO, protocol: 2 });
    await settle();
    expect(errors).toEqual(['protocol.version']);
    expect(s.editor.closed).toBe(true);
  });

  it('a player error rejects init and sets the status to failed', async () => {
    const s = setup();
    s.player.on('init', () =>
      s.player.error('player.webgl2', 'This device does not support WebGL2'),
    );
    s.player.hello(HELLO);
    const errors: string[] = [];
    s.editor.onError((e) => errors.push(`${e.code}: ${e.message}`));
    const ready = s.editor.init(INIT);
    const settled = expect(ready).rejects.toThrow(/WebGL2/);
    await vi.advanceTimersByTimeAsync(0);
    await settled;
    expect(s.editor.status).toBe('failed');
    expect(errors).toEqual(['player.webgl2: This device does not support WebGL2']);
    expect(s.editor.closed).toBe(false);
  });
});

describe('envelope handling', () => {
  it('08.3 ignores unknown types with one warning each', async () => {
    const [raw, playerPort] = createMemoryPair();
    const log = recordingLogger();
    const player = new PlayerEndpoint(playerPort, { logger: log });
    const pings: unknown[] = [];
    player.on('ping', (p) => pings.push(p));
    raw.postMessage(envelope('fancyNewThing', 1, null, {}));
    raw.postMessage(envelope('fancyNewThing', 2, null, {}));
    raw.postMessage(envelope('ping', 3, null, {}));
    // A player-only type is unknown to the player too (devices may send only player types).
    raw.postMessage(envelope('hello', 4, null, {}));
    await settle();
    expect(pings).toHaveLength(1);
    expect(log.warnings).toEqual([
      "Ignoring unknown message type 'fancyNewThing'",
      "Ignoring unknown message type 'hello'",
    ]);
    expect(player.closed).toBe(false);
  });

  it('08.3 a different v closes the session; the player reports it first', async () => {
    const [raw, playerPort] = createMemoryPair();
    const got = tap(raw);
    const player = new PlayerEndpoint(playerPort, { logger: recordingLogger() });
    const closed = vi.fn();
    player.onClose(closed);
    raw.postMessage({ v: 2, type: 'ping', seq: 1, re: null, payload: {} });
    await settle();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ type: 'error', payload: { code: 'protocol.version' } });
    expect(player.closed).toBe(true);
    expect(closed).toHaveBeenCalledOnce();
  });

  it('ignores malformed and undecodable messages', async () => {
    const [raw, editorPort] = createMemoryPair();
    const log = recordingLogger();
    const editor = new EditorEndpoint(editorPort, {
      getDoc: () => undefined,
      logger: log,
      codec: jsonCodec,
    });
    raw.postMessage('{not json');
    raw.postMessage(JSON.stringify({ v: 1, seq: 1 }));
    await settle();
    expect(log.warnings).toHaveLength(2);
    expect(editor.closed).toBe(false);
  });

  it('a throwing handler does not stop the others', async () => {
    const s = setup();
    const seen: string[] = [];
    s.editor.on('log', () => {
      throw new Error('boom');
    });
    s.editor.on('log', (p) => seen.push(p.message));
    s.player.log({ level: 'info', message: 'hi', t: 0 });
    await settle();
    expect(seen).toEqual(['hi']);
    expect(s.editorLog.errors).toEqual(['Handler failed: boom']);
  });

  it('works over JSON text frames', async () => {
    const [a, b] = createMemoryPair();
    const editor = new EditorEndpoint(a, { getDoc: () => undefined, codec: jsonCodec });
    const player = new PlayerEndpoint(b, { codec: jsonCodec });
    const frames = tap(b);
    player.on('init', (_p, env) => player.ready(1, env.seq));
    player.hello(HELLO);
    await expect(
      (async () => {
        const r = editor.init(INIT);
        await vi.advanceTimersByTimeAsync(0);
        return r;
      })(),
    ).resolves.toEqual({ loadMs: 1 });
    expect(typeof frames[0]).toBe('string');
  });

  it('extensions: init.engine bytes and the redrawFlashes switch cross JSON text frames', async () => {
    const [a, b] = createMemoryPair();
    const editor = new EditorEndpoint(a, { getDoc: () => undefined, codec: jsonCodec });
    const player = new PlayerEndpoint(b, { codec: jsonCodec });
    let got: InitPayload | null = null;
    const options: Partial<PlayOptions>[] = [];
    player.on('init', (p, env) => {
      got = p;
      player.ready(1, env.seq);
    });
    player.on('setOptions', (p) => options.push(p));
    player.hello(HELLO);
    const wasm = new Uint8Array([0, 97, 115, 109, 1]).buffer;
    const ready = editor.init({
      ...INIT,
      options: { redrawFlashes: true },
      engine: { wasm, font: new ArrayBuffer(2), logic: new ArrayBuffer(3) },
    });
    editor.setOptions({ redrawFlashes: false });
    await vi.advanceTimersByTimeAsync(0);
    await ready;
    const init = got as InitPayload | null;
    expect(init?.options).toEqual({ redrawFlashes: true });
    const bytes = init?.engine?.wasm;
    expect(bytes).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(bytes as ArrayBuffer)]).toEqual([0, 97, 115, 109, 1]);
    expect(options).toEqual([{ redrawFlashes: false }]);
    expect(DEFAULT_PLAY_OPTIONS.redrawFlashes).toBe(false);
  });
});

describe('patches', () => {
  it('08.3 batches every 50 ms with baseRev/rev per document', async () => {
    const s = setup();
    await start(s);
    s.toPlayer.length = 0;
    s.editor.queuePatch('scr_a', [{ op: 'replace', path: '/name', value: 'A' }]);
    s.editor.queuePatch('scr_a', [{ op: 'replace', path: '/name', value: 'B' }]);
    await vi.advanceTimersByTimeAsync(49);
    expect(s.toPlayer).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.toPlayer.map((e) => [e.type, e.payload])).toEqual([
      [
        'docPatch',
        {
          docId: 'scr_a',
          baseRev: 0,
          rev: 1,
          ops: [
            { op: 'replace', path: '/name', value: 'A' },
            { op: 'replace', path: '/name', value: 'B' },
          ],
        },
      ],
    ]);
    s.editor.queuePatch('scr_a', [{ op: 'remove', path: '/x' }]);
    s.editor.flushPatches();
    await settle();
    expect(s.toPlayer[1]!.payload).toMatchObject({ baseRev: 1, rev: 2 });
    expect(s.editor.revision('scr_a')).toBe(2);
  });

  it('sends whole documents through getDoc, and docRemove when they are gone', async () => {
    const s = setup();
    await start(s);
    s.toPlayer.length = 0;
    s.docs.set('cmp_new', { id: 'cmp_new', format: 'hmicraft.component' });
    s.editor.queuePatches([
      { docId: 'cmp_new', op: 'add', path: '', value: {} },
      { docId: 'scr_gone', op: 'remove', path: '' },
    ]);
    s.editor.queueDocSet('scr_missing');
    await vi.advanceTimersByTimeAsync(50);
    expect(s.toPlayer.map((e) => [e.type, e.payload])).toEqual([
      [
        'docSet',
        { doc: { id: 'cmp_new', format: 'hmicraft.component' }, rev: 1, docId: 'cmp_new' },
      ],
      ['docRemove', { docId: 'scr_missing' }],
      ['docRemove', { docId: 'scr_gone' }],
    ]);
  });

  it('drops changes queued before init and holds those queued before hello', async () => {
    const s = setup();
    s.editor.queuePatch('scr_a', [{ op: 'remove', path: '/early' }]);
    s.player.on('init', (_p, env) => s.player.ready(1, env.seq));
    const ready = s.editor.init(INIT);
    s.editor.queuePatch('scr_a', [{ op: 'remove', path: '/late' }]);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.toPlayer).toHaveLength(0);
    s.player.hello(HELLO);
    await ready;
    await vi.advanceTimersByTimeAsync(50);
    expect(s.toPlayer.map((e) => e.type)).toEqual(['init', 'docPatch']);
    expect(s.toPlayer[1]!.payload).toMatchObject({
      baseRev: 0,
      ops: [{ op: 'remove', path: '/late' }],
    });
  });

  it('08.3 answers resync with docSet (re = the resync) and drops pending ops of that document', async () => {
    const s = setup();
    await start(s);
    s.editor.queuePatch('scr_a', [{ op: 'remove', path: '/x' }]);
    await vi.advanceTimersByTimeAsync(50);
    s.toPlayer.length = 0;
    s.editor.queuePatch('scr_a', [{ op: 'remove', path: '/y' }]);
    const resyncSeq = s.player.resync('scr_a', 99);
    await settle();
    expect(s.toPlayer.map((e) => [e.type, e.re, e.payload])).toEqual([
      ['docSet', resyncSeq, { doc: s.docs.get('scr_a'), rev: 2, docId: 'scr_a' }],
    ]);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.toPlayer).toHaveLength(1);
    expect(s.editor.revision('scr_a')).toBe(2);
  });

  it('includeDoc filters model patches', async () => {
    const s = setup({ includeDoc: (id) => !id.startsWith('ast_') });
    await start(s);
    s.toPlayer.length = 0;
    s.editor.queuePatches([{ docId: 'ast_logo', op: 'replace', path: '/x', value: 1 }]);
    await vi.advanceTimersByTimeAsync(100);
    expect(s.toPlayer).toHaveLength(0);
  });
});

describe('commands and requests', () => {
  it('sends commands with the 08.3 payloads', async () => {
    const s = setup();
    await start(s);
    s.toPlayer.length = 0;
    const bytes = new ArrayBuffer(3);
    s.editor.control('pause');
    s.editor.control('timeScale', 0.5);
    s.editor.navigate('scr_b');
    s.editor.dataOverride('data.vehicle.speed', null);
    s.editor.simulate(false);
    s.editor.setOptions({ inspect: true, theme: 'night' });
    s.editor.highlight('root/scr_a@0/n_1');
    s.editor.assetChanged(
      { assetId: 'ast_1', url: '', hash: 'sha256:00', meta: { kind: 'image' }, bytes },
      { transfer: [bytes] },
    );
    await settle();
    expect(s.toPlayer.map((e) => [e.type, e.payload])).toEqual([
      ['control', { cmd: 'pause' }],
      ['control', { cmd: 'timeScale', value: 0.5 }],
      ['navigate', { screen: 'scr_b' }],
      ['dataOverride', { path: 'data.vehicle.speed', value: null }],
      ['simulate', { on: false }],
      ['setOptions', { inspect: true, theme: 'night' }],
      ['highlight', { nodePath: 'root/scr_a@0/n_1' }],
      [
        'assetChanged',
        { assetId: 'ast_1', url: '', hash: 'sha256:00', meta: { kind: 'image' }, bytes },
      ],
    ]);
  });

  it('getSnapshot resolves with the snapshot answering it (includeValues, includeData)', async () => {
    const s = setup();
    await start(s);
    s.player.on('getSnapshot', (req, env) => {
      const data: Record<string, unknown> = {};
      for (const p of req.includeData ?? []) data[p] = 42;
      s.player.snapshot({ t: 5, navigators: [], states: {}, values: {}, data }, env.seq);
    });
    const snap = s.editor.getSnapshot({ includeData: ['data.vehicle.speed'] });
    await vi.advanceTimersByTimeAsync(0);
    await expect(snap).resolves.toEqual({
      t: 5,
      navigators: [],
      states: {},
      values: {},
      data: { 'data.vehicle.speed': 42 },
    });
  });

  it('getSnapshot rejects on timeout and on close', async () => {
    const s = setup();
    await start(s);
    const late = s.editor.getSnapshot({}, 500);
    const timedOut = expect(late).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(500);
    await timedOut;
    const pending = s.editor.getSnapshot({}, 0);
    s.editor.close();
    await expect(pending).rejects.toMatchObject({ code: 'closed' });
    await expect(s.editor.getSnapshot()).rejects.toMatchObject({ code: 'closed' });
    expect(s.editor.status).toBe('closed');
    expect(s.editor.control('pause')).toBe(-1);
  });
});

describe('watchdog', () => {
  it('08.1 marks the player unresponsive after 2 s without pong, and recovers on pong', async () => {
    const [editorPort, playerPort] = createMemoryPair();
    const editor = new EditorEndpoint(editorPort, {
      getDoc: () => undefined,
      loadingPongTimeoutMs: 2000,
    });
    // A hand-driven player, so pongs can be withheld.
    const pings: Envelope[] = [];
    playerPort.onMessage((d) => {
      const env = d as Envelope;
      if (env.type === 'init') playerPort.postMessage(envelope('ready', 2, env.seq, { loadMs: 1 }));
      if (env.type === 'ping') pings.push(env);
    });
    playerPort.postMessage(envelope('hello', 1, null, { ...HELLO, protocol: 1 }));
    const statuses: PlayerStatus[] = [];
    editor.onStatus((st) => statuses.push(st));
    const ready = editor.init(INIT);
    await vi.advanceTimersByTimeAsync(0);
    await ready;
    await vi.advanceTimersByTimeAsync(1000);
    expect(pings).toHaveLength(1);
    // Only one ping is outstanding at a time.
    await vi.advanceTimersByTimeAsync(1999);
    expect(pings).toHaveLength(1);
    expect(editor.status).toBe('running');
    await vi.advanceTimersByTimeAsync(1);
    expect(editor.status).toBe('unresponsive');
    playerPort.postMessage(envelope('pong', 3, pings[0]!.seq, {}));
    await settle();
    expect(editor.status).toBe('running');
    expect(statuses).toEqual(['loading', 'running', 'unresponsive', 'running']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(pings).toHaveLength(2);
    editor.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('08.1 a player that loads may take 8 s to answer, later one 2 s', async () => {
    const [editorPort, playerPort] = createMemoryPair();
    const editor = new EditorEndpoint(editorPort, { getDoc: () => undefined });
    let answers = false;
    playerPort.onMessage((d) => {
      const env = d as Envelope;
      if (env.type === 'init') playerPort.postMessage(envelope('ready', 2, env.seq, { loadMs: 1 }));
      if (env.type === 'ping' && answers) playerPort.postMessage(envelope('pong', 3, env.seq, {}));
    });
    playerPort.postMessage(envelope('hello', 1, null, { ...HELLO, protocol: 1 }));
    editor.init(INIT).catch(() => {});
    await vi.advanceTimersByTimeAsync(1000 + 7999);
    expect(editor.status).toBe('running');
    await vi.advanceTimersByTimeAsync(1);
    expect(editor.status).toBe('unresponsive');
    // It answers again; ten seconds after `init` the usual 2 s hold.
    editor.init(INIT).catch(() => {});
    answers = true;
    await vi.advanceTimersByTimeAsync(10_500);
    expect(editor.status).toBe('running');
    answers = false;
    await vi.advanceTimersByTimeAsync(1000 + 2000);
    expect(editor.status).toBe('unresponsive');
    editor.close();
  });

  it('the player endpoint answers ping with pong automatically', async () => {
    const s = setup();
    await start(s);
    s.toEditor.length = 0;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(s.editor.status).toBe('running');
    const pongs = s.toEditor.filter((e) => e.type === 'pong');
    expect(pongs.length).toBeGreaterThanOrEqual(9);
    const pingSeqs = s.toPlayer.filter((e) => e.type === 'ping').map((e) => e.seq);
    expect(pongs.map((e) => e.re)).toEqual(pingSeqs.slice(0, pongs.length));
  });
});

describe('player endpoint', () => {
  it('rate-limits traces and resets revisions on init', async () => {
    const s = setup();
    await start(s);
    s.player.revisions.applied('scr_a', 4);
    const traces: unknown[] = [];
    s.editor.on('trace', (t) => traces.push(t));
    for (let i = 0; i < 205; i++) s.player.trace({ t: i, kind: 'event' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(traces).toHaveLength(201);
    expect(traces.at(-1)).toEqual({ t: 204, kind: 'dropped', count: 5 });
    s.editor.init(INIT).catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(s.player.revisions.get('scr_a')).toBe(0);
  });
});
