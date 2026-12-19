#!/usr/bin/env node
/**
 * A tiny external data feed for testing (P1, spec 08 § 8.5): a WebSocket server that pushes
 * simulated vehicle values to the player and prints the `write` messages it sends back.
 *
 *   node samples/tools/feed-sim.mjs [--port 9100] [--host 127.0.0.1] [--hz 10] [--source vehicle]
 *
 * Then enable the feed of the data source (Data panel → select "vehicle" → Feed URL
 * ws://127.0.0.1:9100, Enabled) and press Play. The Drive Demo's `vehicle` source is preset to
 * that URL (disabled).
 *
 * Messages (one JSON text frame each):
 *   {"type":"batch","items":[{"path":"data.vehicle.speed","value":87.5}, …]}  every 1/hz s
 *   {"type":"set","path":"data.vehicle.gear","value":"D"}                     on gear changes
 *
 * Node has a WebSocket client but no server, so this is a minimal RFC 6455 server without
 * dependencies: the opening handshake, text/close/ping frames (masked client frames,
 * fragmentation), no extensions. It binds to the loopback address by default; it is a test tool,
 * not a production bridge.
 */
/* global process, Buffer, console, setInterval */
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';

const args = new Map();
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1]);
const port = Number(args.get('--port') ?? 9100);
const host = args.get('--host') ?? '127.0.0.1';
const hz = Math.min(60, Math.max(1, Number(args.get('--hz') ?? 10)));
const source = args.get('--source') ?? 'vehicle';
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** A server → client frame (unmasked). */
function frame(opcode, payload) {
  const len = payload.length;
  const head =
    len < 126
      ? Buffer.from([0x80 | opcode, len])
      : len < 65536
        ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 255])
        : (() => {
            const b = Buffer.alloc(10);
            b[0] = 0x80 | opcode;
            b[1] = 127;
            b.writeBigUInt64BE(BigInt(len), 2);
            return b;
          })();
  return Buffer.concat([head, payload]);
}

const sendText = (socket, text) => {
  if (!socket.destroyed) socket.write(frame(0x1, Buffer.from(text, 'utf8')));
};

/** Parses client frames from `state.buf`; calls `onMessage(text)` for complete text messages. */
function readFrames(socket, state, onMessage) {
  for (;;) {
    const b = state.buf;
    if (b.length < 2) return;
    const fin = (b[0] & 0x80) !== 0;
    const opcode = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f;
    let off = 2;
    if (len === 126) {
      if (b.length < 4) return;
      len = b.readUInt16BE(2);
      off = 4;
    } else if (len === 127) {
      if (b.length < 10) return;
      len = Number(b.readBigUInt64BE(2));
      off = 10;
    }
    if (!masked) {
      socket.end(frame(0x8, Buffer.from([0x03, 0xea]))); // 1002: client frames must be masked
      return;
    }
    if (b.length < off + 4 + len) return;
    const mask = b.subarray(off, off + 4);
    const data = Buffer.from(b.subarray(off + 4, off + 4 + len));
    for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
    state.buf = b.subarray(off + 4 + len);
    if (opcode === 0x8) {
      socket.end(frame(0x8, data.subarray(0, 2)));
      return;
    }
    if (opcode === 0x9) {
      socket.write(frame(0xa, data));
      continue;
    }
    if (opcode === 0x1 || opcode === 0x0) {
      state.parts.push(data);
      if (fin) {
        onMessage(Buffer.concat(state.parts).toString('utf8'));
        state.parts = [];
      }
    }
  }
}

/** Simulated values at time `t` s: a slow speed swing, rpm and gear from it, a draining range. */
function sample(t) {
  const speed = Math.max(0, 70 + 60 * Math.sin(t / 6) + 8 * Math.sin(t * 1.3));
  const gear = speed < 1 ? 'N' : 'D';
  const rpm = Math.round(800 + speed * 32);
  const rangeKm = Math.max(0, Math.round(412 - t / 10));
  return { speed: Math.round(speed * 10) / 10, gear, rpm, rangeKm };
}

const clients = new Set();
const server = createServer((socket) => {
  let head = Buffer.alloc(0);
  const onHead = (chunk) => {
    head = Buffer.concat([head, chunk]);
    const end = head.indexOf('\r\n\r\n');
    if (end < 0) {
      if (head.length > 16384) socket.destroy();
      return;
    }
    socket.off('data', onHead);
    const lines = head.subarray(0, end).toString('latin1').split('\r\n');
    const headers = new Map(
      lines.slice(1).map((l) => {
        const i = l.indexOf(':');
        return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()];
      }),
    );
    const key = headers.get('sec-websocket-key');
    if (
      !/^GET /.test(lines[0] ?? '') ||
      headers.get('upgrade')?.toLowerCase() !== 'websocket' ||
      !key
    ) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    const accept = createHash('sha1')
      .update(key + GUID)
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    const state = { buf: head.subarray(end + 4), parts: [] };
    const client = { socket, gear: null };
    clients.add(client);
    console.log(`feed-sim: client connected (origin ${headers.get('origin') ?? 'none'})`);
    readFrames(socket, state, (text) => console.log(`feed-sim: ← ${text}`));
    socket.on('data', (chunk) => {
      state.buf = Buffer.concat([state.buf, chunk]);
      readFrames(socket, state, (text) => console.log(`feed-sim: ← ${text}`));
    });
  };
  socket.on('data', onHead);
  socket.on('error', () => {});
  socket.on('close', () => {
    for (const c of clients) if (c.socket === socket) clients.delete(c);
  });
});

const started = Date.now();
setInterval(() => {
  const v = sample((Date.now() - started) / 1000);
  const batch = JSON.stringify({
    type: 'batch',
    items: [
      { path: `data.${source}.speed`, value: v.speed },
      { path: `data.${source}.rangeKm`, value: v.rangeKm },
    ],
  });
  for (const c of clients) {
    sendText(c.socket, batch);
    if (c.gear !== v.gear) {
      c.gear = v.gear;
      sendText(
        c.socket,
        JSON.stringify({ type: 'set', path: `data.${source}.gear`, value: v.gear }),
      );
    }
  }
}, 1000 / hz);

server.listen(port, host, () => {
  console.log(`feed-sim: ws://${host}:${port} (data.${source}.*, ${hz} Hz). Ctrl+C stops it.`);
});
