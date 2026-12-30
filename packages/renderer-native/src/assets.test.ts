/** 09 § 9.4 loading many assets leaves the page time for messages and frames. */
import { describe, expect, it } from 'vitest';

import { inTurn, vectorScale } from './assets';

describe('09.4 asset preparation', () => {
  it('works on one asset at a time, in order, and lets messages through in between', async () => {
    const seen: string[] = [];
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => seen.push(`message ${String(e.data)}`);
    const work = (name: string) => () => {
      seen.push(`start ${name}`);
      // A message that comes in while the page is busy.
      port2.postMessage(name);
      return Promise.resolve().then(() => {
        seen.push(`end ${name}`);
        return name;
      });
    };
    const results = await Promise.all([inTurn(work('a')), inTurn(work('b')), inTurn(work('c'))]);
    port1.close();
    expect(results).toEqual(['a', 'b', 'c']);
    expect(seen.slice(0, 8)).toEqual([
      'start a',
      'end a',
      'message a',
      'start b',
      'end b',
      'message b',
      'start c',
      'end c',
    ]);
  });

  it('goes on after an asset that cannot be prepared', async () => {
    const broken = inTurn(() => Promise.reject(new Error('damaged')));
    const next = inTurn(() => Promise.resolve('fine'));
    await expect(broken).rejects.toThrow('damaged');
    await expect(next).resolves.toBe('fine');
  });

  it('02.12 draws vector pictures in powers of two, never larger than graphics chips take', () => {
    expect(vectorScale(0.3, 100, 50)).toBe(1);
    expect(vectorScale(2.5, 100, 50)).toBe(4);
    expect(vectorScale(100, 1000, 50)).toBe(4.096);
  });
});
