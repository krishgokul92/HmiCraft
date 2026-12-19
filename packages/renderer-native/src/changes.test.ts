import { describe, expect, it } from 'vitest';

import { ABSENT, ChangeWriter, encode } from './changes';

/** Reads what `encode` writes, as `artz::host::JsonReader` does (json.h). */
function decode(bytes: Uint8Array): unknown {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const u32 = () => {
    const v = view.getUint32(at, true);
    at += 4;
    return v;
  };
  const texts: string[] = [];
  for (let n = u32(); n > 0; n--) {
    const size = u32();
    texts.push(new TextDecoder().decode(bytes.subarray(at, at + size)));
    at += size;
  }
  const value = (): unknown => {
    const tag = view.getUint8(at++);
    switch (tag) {
      case 0:
        return null;
      case 1:
        return false;
      case 2:
        return true;
      case 3: {
        const v = view.getFloat64(at, true);
        at += 8;
        return v;
      }
      case 4:
        return texts[u32()];
      case 5: {
        const out: unknown[] = [];
        for (let n = u32(); n > 0; n--) out.push(value());
        return out;
      }
      case 6: {
        const out: Record<string, unknown> = {};
        for (let n = u32(); n > 0; n--) {
          const key = texts[u32()] as string;
          out[key] = value();
        }
        return out;
      }
      case 7:
        return 'ABSENT';
      default:
        throw new Error(`tag ${tag}`);
    }
  };
  const out = value();
  expect(at).toBe(bytes.length);
  return out;
}

describe('09.4 changes for the native drawing', () => {
  it('encodes values as the engine reads them', () => {
    const value = {
      fill: '#FF0000FF',
      size: { width: 10.5, height: -2 },
      list: [1, 'a', true, false, null, ['x']],
      text: 'Grüße 漢字 🚗',
      gone: ABSENT,
    };
    expect(decode(encode(value))).toEqual({ ...value, gone: 'ABSENT' });
  });

  it('keeps each text once', () => {
    const once = encode(['#FFFFFFFF', '#FFFFFFFF', { fill: '#FFFFFFFF' }]);
    const twice = encode(['#FFFFFFFF', '#000000FF', { fill: '#FFFFFFFF' }]);
    expect(twice.length - once.length).toBe(4 + 9);
  });

  it('writes the changes in order and starts afresh after take', () => {
    const w = new ChangeWriter();
    w.create(1, 'rect');
    w.update(1, { props: { fill: '#000000FF' }, size: { width: 4, height: 2 } });
    w.create(2, 'group');
    w.children(2, [1]);
    w.root(2);
    w.remove(1);
    w.root(null);
    expect(w.size).toBe(7);
    expect(decode(w.take())).toEqual([
      [0, 1, 'rect'],
      [1, 1, { props: { fill: '#000000FF' }, size: { width: 4, height: 2 } }],
      [0, 2, 'group'],
      [2, 2, [1]],
      [4, 2],
      [3, 1],
      [4, -1],
    ]);
    expect(w.size).toBe(0);
    expect(decode(w.take())).toEqual([]);
  });

  it('grows past its first buffer', () => {
    const big = Array.from({ length: 5000 }, (_, i) => i * 0.5);
    expect(decode(encode(big))).toEqual(big);
  });
});
