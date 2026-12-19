import { describe, expect, it } from 'vitest';

import { base64ToBytes, bytesToBase64, jsonCodec, structuredCloneCodec } from './codec';
import { checkEnvelope, envelope, PROTOCOL_VERSION } from './envelope';

const text = (s: string): Uint8Array => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

describe('base64', () => {
  it('matches the RFC 4648 test vectors', () => {
    const vectors: [string, string][] = [
      ['', ''],
      ['f', 'Zg=='],
      ['fo', 'Zm8='],
      ['foo', 'Zm9v'],
      ['foob', 'Zm9vYg=='],
      ['fooba', 'Zm9vYmE='],
      ['foobar', 'Zm9vYmFy'],
    ];
    for (const [plain, encoded] of vectors) {
      expect(bytesToBase64(text(plain))).toBe(encoded);
      expect([...base64ToBytes(encoded)]).toEqual([...text(plain)]);
    }
  });

  it('round-trips every byte value', () => {
    const all = new Uint8Array(256).map((_, i) => i);
    expect([...base64ToBytes(bytesToBase64(all))]).toEqual([...all]);
  });

  it('rejects characters outside the alphabet', () => {
    expect(() => base64ToBytes('Zm9v!')).toThrow(/invalid base64/);
  });
});

describe('codecs', () => {
  it('structured clone passes envelopes through', () => {
    const env = envelope('ping', 1, null, {});
    expect(structuredCloneCodec.encode(env)).toBe(env);
    expect(structuredCloneCodec.decode(env)).toBe(env);
  });

  it('08.3 JSON codec writes text frames with the envelope fields', () => {
    const frame = jsonCodec.encode(envelope('docPatch', 42, null, { docId: 'scr_a' }));
    expect(typeof frame).toBe('string');
    expect(JSON.parse(frame as string)).toEqual({
      v: PROTOCOL_VERSION,
      type: 'docPatch',
      seq: 42,
      re: null,
      payload: { docId: 'scr_a' },
    });
  });

  it('JSON codec round-trips binary values as ArrayBuffers', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255]);
    const env = envelope('assetChanged', 3, 1, {
      assetId: 'ast_logo',
      bytes: bytes.buffer,
      view: bytes.subarray(1, 3),
    });
    const decoded = jsonCodec.decode(jsonCodec.encode(env));
    const check = checkEnvelope(decoded);
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const p = check.envelope.payload as { bytes: ArrayBuffer; view: ArrayBuffer };
    expect(p.bytes).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(p.bytes)]).toEqual([0, 1, 2, 250, 255]);
    expect([...new Uint8Array(p.view)]).toEqual([1, 2]);
  });

  it('JSON codec rejects non-text frames and bad JSON', () => {
    expect(() => jsonCodec.decode(new ArrayBuffer(2))).toThrow(/text frame/);
    expect(() => jsonCodec.decode('{nope')).toThrow();
  });
});

describe('envelope', () => {
  it('accepts a well-formed envelope', () => {
    const check = checkEnvelope({ v: 1, type: 'pong', seq: 7, re: 3, payload: {} });
    expect(check).toEqual({
      ok: true,
      envelope: { v: 1, type: 'pong', seq: 7, re: 3, payload: {} },
    });
  });

  it('defaults a missing re to null and a missing payload to {}', () => {
    const check = checkEnvelope({ v: 1, type: 'ping', seq: 1 });
    expect(check.ok && check.envelope).toEqual({
      v: 1,
      type: 'ping',
      seq: 1,
      re: null,
      payload: {},
    });
  });

  it('08.3 reports a different v as a version mismatch', () => {
    const check = checkEnvelope({ v: 2, type: 'ping', seq: 1, re: null, payload: {} });
    expect(check.ok).toBe(false);
    expect(!check.ok && check.reason).toBe('version');
  });

  it('reports malformed messages', () => {
    for (const bad of [
      null,
      'text',
      [],
      { type: 'ping', seq: 1 },
      { v: 1, seq: 1 },
      { v: 1, type: 'ping', seq: -1 },
      { v: 1, type: 'ping', seq: 1.5 },
      { v: 1, type: 'ping', seq: 1, re: 'x' },
      { v: 1, type: 'ping', seq: 1, payload: [1] },
    ]) {
      const check = checkEnvelope(bad);
      expect(check.ok).toBe(false);
      expect(!check.ok && check.reason).toBe('malformed');
    }
  });
});
