import { readFileSync } from 'node:fs';
import { brotliDecompressSync, deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { fontCharacters, unpackFont, type Decompress } from '../src/fonts';

const INTER = new Uint8Array(
  readFileSync(new URL('../../std-library/assets/fonts/InterVariable.woff2', import.meta.url)),
);
const decompress: Decompress = (format, data) =>
  Promise.resolve(
    new Uint8Array(format === 'brotli' ? brotliDecompressSync(data) : inflateSync(data)),
  );

interface Table {
  tag: string;
  data: Uint8Array;
}

function tables(font: Uint8Array): Table[] {
  const v = new DataView(font.buffer, font.byteOffset, font.byteLength);
  return Array.from({ length: v.getUint16(4) }, (_, i) => {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(...font.subarray(at, at + 4));
    const offset = v.getUint32(at + 8);
    return { tag, data: font.subarray(offset, offset + v.getUint32(at + 12)) };
  });
}

/** The sum of a whole font file, which the format fixes. */
function sum(font: Uint8Array): number {
  const v = new DataView(font.buffer, font.byteOffset, font.byteLength);
  let s = 0;
  for (let i = 0; i + 4 <= font.length; i += 4) s = (s + v.getUint32(i)) >>> 0;
  return s;
}

/** Packs a font as WOFF, each table on its own. */
function toWoff(font: Uint8Array): Uint8Array {
  const list = tables(font).map((t) => {
    const packed = new Uint8Array(deflateSync(t.data));
    return { ...t, packed: packed.length < t.data.length ? packed : t.data };
  });
  const head = 44 + list.length * 20;
  const size = list.reduce((n, t) => n + Math.ceil(t.packed.length / 4) * 4, head);
  const out = new Uint8Array(size);
  const v = new DataView(out.buffer);
  v.setUint32(0, 0x774f4646);
  v.setUint32(4, 0x00010000);
  v.setUint32(8, size);
  v.setUint16(12, list.length);
  let at = head;
  list.forEach((t, i) => {
    const entry = 44 + i * 20;
    for (let k = 0; k < 4; k++) out[entry + k] = t.tag.charCodeAt(k);
    v.setUint32(entry + 4, at);
    v.setUint32(entry + 8, t.packed.length);
    v.setUint32(entry + 12, t.data.length);
    out.set(t.packed, at);
    at += Math.ceil(t.packed.length / 4) * 4;
  });
  return out;
}

async function unpacked(file: Uint8Array): Promise<Uint8Array> {
  const r = await unpackFont(file, decompress);
  if (!r.ok) throw new Error(r.error);
  return r.font;
}

describe('fonts', () => {
  it('unpacks WOFF2 into a valid TrueType file', async () => {
    const font = await unpacked(INTER);
    expect(tables(font).map((t) => t.tag)).toEqual([
      'GDEF',
      'GPOS',
      'GSUB',
      'HVAR',
      'MVAR',
      'OS/2',
      'STAT',
      'avar',
      'cmap',
      'fvar',
      'glyf',
      'gvar',
      'head',
      'hhea',
      'hmtx',
      'loca',
      'maxp',
      'name',
      'post',
    ]);
    // The checksum in "head" makes the sum of every font this number.
    expect(sum(font)).toBe(0xb1b0afba);
    const loca = tables(font).find((t) => t.tag === 'loca')!.data;
    const glyf = tables(font).find((t) => t.tag === 'glyf')!.data;
    const last = new DataView(loca.buffer, loca.byteOffset).getUint32(loca.length - 4);
    expect(last).toBe(glyf.length);
  });

  it('gives the same bytes every time and leaves unpacked fonts alone', async () => {
    const font = await unpacked(INTER);
    expect(Buffer.compare(font, await unpacked(INTER))).toBe(0);
    expect(await unpacked(font)).toBe(font);
  });

  it('unpacks WOFF', async () => {
    const font = await unpacked(INTER);
    expect(Buffer.compare(await unpacked(toWoff(font)), font)).toBe(0);
  });

  it('lists the characters of a font', async () => {
    const characters = fontCharacters(await unpacked(INTER))!;
    expect(characters.size).toBe(2852);
    for (const c of 'AzЖΩäß0€→') expect(characters.has(c.codePointAt(0)!)).toBe(true);
    for (const c of '中あ가') expect(characters.has(c.codePointAt(0)!)).toBe(false);
  });

  it('answers with an error for anything else, and for damaged fonts', async () => {
    expect(await unpackFont(new Uint8Array(0), decompress)).toMatchObject({ ok: false });
    expect(await unpackFont(new TextEncoder().encode('<svg/>'), decompress)).toMatchObject({
      ok: false,
    });
    let seed = 7;
    const random = (below: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % below;
    };
    for (let i = 0; i < 60; i++) {
      const damaged = INTER.slice(0, i % 5 === 0 ? random(INTER.length) : INTER.length);
      // The directory, or the data behind it.
      const at = i % 2 === 0 ? random(120) : random(INTER.length);
      if (at < damaged.length) damaged[at] = random(256);
      const r = await unpackFont(damaged, decompress);
      if (r.ok) expect(r.font.length).toBeGreaterThan(0);
      else expect(r.error).not.toBe('');
    }
  });
});
