import { describe, expect, it } from 'vitest';

import { writeData } from './data';
import { buildPackage } from './package';
import { TextTable } from './tables';
import { readTexts, TestReader } from './test-utils';
import { Writer } from './writer';

/** Stands in for XXH64: the number of bytes and the first one. */
const hash = (b: Uint8Array): bigint => BigInt(b.length) * 1000n + BigInt(b[0] ?? 0);

describe('package file', () => {
  it('puts the sections in order, each at a multiple of 16', () => {
    const file = buildPackage(
      [
        { kind: 'TEXT', number: 0, data: new Uint8Array([1, 2, 3]) },
        { kind: 'DOCS', number: 0, data: new Uint8Array(0) },
        { kind: 'FONT', number: 0, data: new Uint8Array(17).fill(9) },
      ],
      hash,
    );
    const r = new TestReader(file);
    expect(String.fromCharCode(...file.subarray(0, 4))).toBe('HCPK');
    r.at = 8;
    expect([r.u32(), r.u32(), r.u64(), r.u32(), r.u32()]).toEqual([
      1,
      0,
      BigInt(file.length),
      3,
      0,
    ]);
    expect(r.u64()).toBe(hash(file.subarray(64, 64 + 96)));
    r.at = 56;
    expect(r.u64()).toBe(hash(file.subarray(0, 56)));
    const entries = Array.from({ length: 3 }, () => {
      const kind = String.fromCharCode(r.u8(), r.u8(), r.u8(), r.u8());
      return [kind, r.u32(), Number(r.u64()), Number(r.u64()), Number(r.u64())];
    });
    expect(entries).toEqual([
      ['TEXT', 0, 160, 3, 3001],
      ['DOCS', 0, 176, 0, 0],
      ['FONT', 0, 176, 17, 17009],
    ]);
    expect(file.length).toBe(193);
    expect([...file.subarray(160, 176)]).toEqual([1, 2, 3, ...Array<number>(13).fill(0)]);
  });

  it('writes whole numbers in as few bytes as they need', () => {
    const numbers = [0, 127, 128, 16383, 16384, 2 ** 32 - 1];
    const signed = [0, -1, 1, 63, -64, 2 ** 31 - 1, -(2 ** 31)];
    const out = new Writer();
    numbers.forEach((n) => out.v(n));
    signed.forEach((n) => out.z(n));
    const r = new TestReader(out.finish());
    expect(numbers.map(() => r.v())).toEqual(numbers);
    expect(signed.map(() => r.z())).toEqual(signed);
    expect(() => out.v(2 ** 32)).toThrow(RangeError);
    expect(() => out.v(-1)).toThrow(RangeError);
  });

  it('stores texts once, in one byte per character where that is enough', () => {
    const t = new TextTable();
    expect(['a', 'ä', 'a', '', '😀', '\udc00'].map((s) => t.add(s))).toEqual([0, 1, 0, 2, 3, 4]);
    const section = t.build();
    expect(readTexts(section)).toEqual(['a', 'ä', '', '😀', '\udc00']);
    // Count, five entries, "a" and a gap, then 1 + 2 + 1 units of two bytes.
    expect(section.length).toBe(4 + 5 * 8 + 2 + 8);
  });
});

describe('recorded data', () => {
  it('keeps numbers and says why a cell has none', () => {
    const texts = new TextTable();
    const r = writeData('t,speed\n0,1.5\n1,\n2,fast\n3\n4,-2e3\n', texts);
    if (!r.ok) throw new Error(r.error);
    expect(r).toMatchObject({ rows: 5, badRows: 1 });
    const d = new TestReader(r.section);
    expect([d.u32(), d.u32(), d.u32(), d.u32(), d.u32(), d.u32()]).toEqual([5, 2, 0, 0, 1, 0]);
    expect(texts.texts).toEqual(['t', 'speed']);
    const cell = (): number | string => {
      const low = d.u32();
      const high = d.u32();
      if (high === 0x7ff80000) return `gap ${low}`;
      d.at -= 8;
      return d.f64();
    };
    expect(Array.from({ length: 10 }, cell)).toEqual([
      0,
      1,
      2,
      'gap 2',
      4,
      1.5,
      'gap 1',
      'gap 0',
      'gap 2',
      -2000,
    ]);
    expect(d.finished).toBe(true);
  });

  it('passes on what is wrong with a file', () => {
    expect(writeData('', new TextTable())).toMatchObject({ ok: false });
  });
});
