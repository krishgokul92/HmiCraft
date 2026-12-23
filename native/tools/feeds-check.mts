/**
 * Data feeds in HmiCraft Player for Windows (08 § 8.5): a small project with a feed, a WebSocket
 * server here, and the program (`--feeds`) between them. The server sends a value; the project
 * writes twice that value back to its data, which a feed with `sendWrites` sends to the server.
 * Then the server closes the connection: the program must connect again by itself, and the same
 * goes once more. Last, CAN through the feed (P1, 05 § 5.9.1): the server sends a frame, the
 * project writes a value that belongs to another CAN signal, and that message's frame must come
 * back over the feed and on the program's output (`--writes`, the C interface's
 * `artz_on_can_send`).
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx D:/HmiCraft/native/tools/feeds-check.mts [--sockets]
 *
 * `--sockets` runs the engine's own WebSocket client (engine/src/feeds_sockets.cpp, what the kits
 * use on QNX, Android and other systems) instead of Windows' WinHTTP.
 *
 * Needs `node native/tools/build.mjs windows --target artz_player`. Output: native/out/feeds/.
 * The program shows a small window for a few seconds.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { join, resolve } from 'node:path';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'native/out/feeds');
const PLAYER = join(REPO, 'native/build/windows-release/HmiCraftPlayer.exe');

const url = (path: string): string => `file:///${path.replaceAll('\\', '/')}`;
const load = async <T,>(path: string): Promise<T> => (await import(url(path))) as T;
const model = await load<typeof import('../../packages/model/src/index')>(
  join(REPO, 'packages/model/src/index.ts'),
);
const { packProject } = await load<typeof import('../../packages/deploy/src/pack')>(
  join(REPO, 'packages/deploy/src/pack.ts'),
);
const { loadPrepare } = await load<typeof import('../../packages/deploy/src/prepare')>(
  join(REPO, 'packages/deploy/src/prepare.ts'),
);
const { nodeHost, readProjectFiles } = await load<typeof import('../../packages/deploy/node/host')>(
  join(REPO, 'packages/deploy/node/host.ts'),
);

// ---------------------------------------------------------------- a WebSocket server, small

/** One connection: sends text, and hands on the text the client sends. */
class Socket {
  private buffer = Buffer.alloc(0);
  constructor(
    private readonly stream: Duplex,
    onText: (text: string) => void,
    onEnd: () => void,
  ) {
    stream.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      for (;;) {
        const frame = this.read();
        if (frame === null) break;
        if (frame.op === 1) onText(frame.data.toString('utf8'));
        if (frame.op === 8) stream.end();
      }
    });
    stream.on('close', onEnd);
    stream.on('error', () => undefined);
  }

  /** A whole frame from the client (masked, not fragmented), or null. */
  private read(): { op: number; data: Buffer } | null {
    const b = this.buffer;
    if (b.length < 2) return null;
    const op = b[0]! & 0x0f;
    let length = b[1]! & 0x7f;
    let at = 2;
    if (length === 126) {
      if (b.length < 4) return null;
      length = b.readUInt16BE(2);
      at = 4;
    } else if (length === 127) {
      if (b.length < 10) return null;
      length = Number(b.readBigUInt64BE(2));
      at = 10;
    }
    if (b.length < at + 4 + length) return null;
    const mask = b.subarray(at, at + 4);
    const data = Buffer.from(b.subarray(at + 4, at + 4 + length));
    for (let i = 0; i < data.length; i++) data[i] = data[i]! ^ mask[i % 4]!;
    this.buffer = b.subarray(at + 4 + length);
    return { op, data };
  }

  send(text: string): void {
    const data = Buffer.from(text, 'utf8');
    const head =
      data.length < 126
        ? Buffer.from([0x81, data.length])
        : Buffer.from([0x81, 126, data.length >> 8, data.length & 0xff]);
    this.stream.write(Buffer.concat([head, data]));
  }

  close(): void {
    this.stream.write(Buffer.from([0x88, 0]));
    this.stream.end();
  }
}

function serve(onSocket: (s: Socket) => void): Promise<{ port: number; stop: () => void }> {
  const server = createServer((_req, res) => res.writeHead(400).end());
  server.on('upgrade', (req: IncomingMessage, stream: Duplex) => {
    const key = req.headers['sec-websocket-key'];
    if (typeof key !== 'string') {
      stream.destroy();
      return;
    }
    const accept = createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    stream.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    onSocket(
      new Socket(
        stream,
        (text) => texts.push(text),
        () => undefined,
      ),
    );
  });
  return new Promise((done) =>
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      done({ port, stop: () => server.close() });
    }),
  );
}

const texts: string[] = [];

// ---------------------------------------------------------------- the project and the run

const sockets: Socket[] = [];
const { port, stop } = await serve((s) => sockets.push(s));

rmSync(OUT, { recursive: true, force: true });
const folder = join(OUT, 'project');
mkdirSync(join(folder, 'screens'), { recursive: true });
mkdirSync(join(folder, 'data'), { recursive: true });
const json = (path: string, value: unknown): void =>
  writeFileSync(join(folder, path), JSON.stringify(value, null, 2));
json('project.hmc.json', {
  format: 'hmicraft.project',
  formatVersion: 1,
  id: 'prj_feeds',
  name: 'Feeds',
  startScreen: 'scr_main',
  locales: ['en-US'],
  defaultLocale: 'en-US',
  themes: ['day'],
  defaultTheme: 'day',
  deviceProfiles: [{ id: 'dev', name: 'Small', width: 320, height: 200, class: 'desktop' }],
});
json('data/v.data.json', {
  format: 'hmicraft.data',
  formatVersion: 1,
  id: 'ds_v',
  name: 'v',
  fields: {
    speed: { kind: 'value', type: 'number', value: 0 },
    echo: { kind: 'value', type: 'number', value: 0 },
    rpm: { kind: 'value', type: 'number', value: 0, can: { message: 'Engine', signal: 'Rpm' } },
    request: { kind: 'value', type: 'integer', value: 0, can: { message: 'Cmd', signal: 'Req' } },
  },
  feed: { url: `ws://127.0.0.1:${port}/feed`, enabled: true, sendWrites: true },
  can: {
    messages: [
      {
        name: 'Engine',
        id: 256,
        length: 2,
        cycleMs: 0,
        signals: [{ name: 'Rpm', start: 0, length: 16 }],
      },
      {
        name: 'Cmd',
        id: 801,
        length: 1,
        cycleMs: 0,
        signals: [{ name: 'Req', start: 0, length: 8 }],
      },
    ],
  },
});
json('screens/main.screen.json', {
  format: 'hmicraft.screen',
  formatVersion: 1,
  id: 'scr_main',
  name: 'Main',
  root: { id: 'n_root', type: 'group', name: 'root' },
  triggers: [
    {
      on: 'dataChanged',
      path: 'data.v.speed',
      do: [{ action: 'setData', path: 'data.v.echo', value: { $bind: 'event.value * 2' } }],
    },
    {
      on: 'dataChanged',
      path: 'data.v.rpm',
      do: [
        { action: 'setData', path: 'data.v.request', value: { $bind: 'round(event.value / 100)' } },
      ],
    },
  ],
});
const { store } = model.loadProject(readProjectFiles(folder));
const packed = await packProject(store, nodeHost(folder, await loadPrepare()), { feeds: true });
if (!packed.ok) throw new Error('The project cannot be packed');
const pkg = join(OUT, 'feeds.hcpkg');
writeFileSync(pkg, packed.bytes);

const ownClient = process.argv.includes('--sockets');
const program = spawn(PLAYER, [pkg, '--feeds', '--quiet', '--writes', '--size', '320x200'], {
  stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, ...(ownClient ? { ARTZ_FEEDS: 'sockets' } : {}) },
});
console.log(ownClient ? "The engine's own WebSocket client:" : "Windows' WebSockets (WinHTTP):");
let output = '';
program.stdout.on('data', (d: Buffer) => (output += d.toString()));
program.stderr.on('data', (d: Buffer) => (output += d.toString()));

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean, ms = 15_000): Promise<number> {
  const start = Date.now();
  while (!ok()) {
    if (Date.now() - start > ms) throw new Error(`Timed out waiting for ${what}\n${output}`);
    await sleep(20);
  }
  return Date.now() - start;
}
const wrote = (value: number): boolean =>
  texts.some((t) => {
    const m = JSON.parse(t) as { type?: string; path?: string; value?: unknown };
    return m.type === 'write' && m.path === 'data.v.echo' && m.value === value;
  });

let failed = false;
try {
  await until('the program to connect', () => sockets.length >= 1);
  sockets[0]!.send(JSON.stringify({ type: 'set', path: 'data.v.speed', value: 21 }));
  const first = await until('the write of 42', () => wrote(42));
  console.log(`connected; a value went in and its write came back (${first} ms)`);
  sockets[0]!.close();
  const again = await until('the program to connect again', () => sockets.length >= 2);
  console.log(`connection closed by the server: connected again after ${again} ms`);
  sockets[1]!.send(JSON.stringify({ type: 'batch', items: [{ path: 'data.v.speed', value: 5 }] }));
  await until('the write of 10', () => wrote(10));
  console.log('a batch went in and its write came back');
  if (!output.includes('data.v.echo'))
    throw new Error(`--writes did not show the writes\n${output}`);
  // 2000 rpm in (0x07D0, Intel order); the project asks for 20, which goes out as 0x321 [14].
  sockets[1]!.send(JSON.stringify({ type: 'can', frames: [{ id: 256, data: 'd007' }] }));
  const canBack = (): boolean =>
    texts.some((t) => {
      const m = JSON.parse(t) as { type?: string; frames?: { id?: number; data?: string }[] };
      return m.type === 'can' && m.frames?.[0]?.id === 801 && m.frames[0].data === '14';
    });
  await until('the CAN frame 0x321', canBack);
  await until('the CAN frame on the output', () => output.includes('can 321 14'));
  console.log('a CAN frame went in and the frame of the value it caused came back');
} catch (e) {
  failed = true;
  console.log(`FAILED: ${e instanceof Error ? e.message : String(e)}`);
} finally {
  program.kill();
  stop();
}
console.log(failed ? 'Feeds check FAILED.' : 'Feeds check passed.');
process.exit(failed ? 1 : 0);
