/**
 * Codecs between envelopes and what a transport carries (08 § 8.3):
 *
 * - `structuredCloneCodec`: MessageChannel/postMessage. The envelope object is passed as is;
 *   the browser's structured clone copies it (ArrayBuffers can be transferred instead).
 * - `jsonCodec`: WebSocket text frames. Binary values (`ArrayBuffer`, typed arrays) become
 *   `{ "$bytes": "<base64>" }` and decode back to an `ArrayBuffer`.
 */
import type { Envelope } from './envelope';

export interface Codec {
  /** Turns an envelope into what the port posts. */
  encode(envelope: Envelope): unknown;
  /** Turns received data into a candidate envelope (checked by `checkEnvelope`). Throws on garbage. */
  decode(data: unknown): unknown;
}

export const structuredCloneCodec: Codec = {
  encode: (envelope) => envelope,
  decode: (data) => data,
};

const BYTES_KEY = '$bytes';
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX: ReadonlyMap<string, number> = new Map([...B64].map((c, i) => [c, i]));

/** Base64 (RFC 4648, with padding) of bytes. */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out +=
      B64.charAt((n >> 18) & 63) +
      B64.charAt((n >> 12) & 63) +
      B64.charAt((n >> 6) & 63) +
      B64.charAt(n & 63);
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = (bytes[i] ?? 0) << 16;
    out += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63) + '==';
  } else if (rest === 2) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8);
    out +=
      B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63) + B64.charAt((n >> 6) & 63) + '=';
  }
  return out;
}

/** Decodes base64 (padding optional). Throws on characters outside the alphabet. */
export function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let acc = 0;
  let o = 0;
  for (const c of clean) {
    const v = B64_INDEX.get(c);
    if (v === undefined) throw new Error(`invalid base64 character '${c}'`);
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, o);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

function isBytesObject(v: unknown): v is { [BYTES_KEY]: string } {
  if (typeof v !== 'object' || v === null) return false;
  const keys = Object.keys(v);
  return (
    keys.length === 1 &&
    keys[0] === BYTES_KEY &&
    typeof (v as Record<string, unknown>)[BYTES_KEY] === 'string'
  );
}

export const jsonCodec: Codec = {
  encode: (envelope) =>
    JSON.stringify(envelope, (_key, value: unknown) => {
      if (value instanceof ArrayBuffer)
        return { [BYTES_KEY]: bytesToBase64(new Uint8Array(value)) };
      if (ArrayBuffer.isView(value)) {
        const view = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        return { [BYTES_KEY]: bytesToBase64(view) };
      }
      return value;
    }),
  decode: (data) => {
    if (typeof data !== 'string') throw new Error('expected a JSON text frame');
    return JSON.parse(data, (_key, value: unknown) =>
      isBytesObject(value) ? toArrayBuffer(base64ToBytes(value[BYTES_KEY])) : value,
    ) as unknown;
  },
};
