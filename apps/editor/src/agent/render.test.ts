/**
 * How many pictures are drawn at the same time (09 § 9.4): each has an engine with a WebGL context
 * of its own, and a page has room for few.
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { takeShot } from './render';
import { fakeCanvas, testHost } from './test-host';

beforeAll(fakeCanvas);

/** A host that counts the engines it made and still has. */
function counting() {
  const host = testHost();
  const real = host.deps.createBackend;
  const count = { made: 0, now: 0, most: 0 };
  host.deps = {
    ...host.deps,
    createBackend: async (o) => {
      count.made++;
      count.now++;
      count.most = Math.max(count.most, count.now);
      const backend = await real(o);
      const dispose = backend.dispose.bind(backend);
      backend.dispose = () => {
        count.now--;
        dispose();
      };
      return backend;
    },
  };
  return { host, count };
}

const screenOf = (host: ReturnType<typeof testHost>) => host.store.listDocs('screen')[0]!.id;

describe('pictures asked for at once', () => {
  it('are drawn three at a time, and all of them come', async () => {
    const { host, count } = counting();
    const docId = screenOf(host);
    const shots = await Promise.all(Array.from({ length: 8 }, () => takeShot(host, { docId })));
    expect(shots).toHaveLength(8);
    expect(count).toEqual({ made: 8, now: 0, most: 3 });
  });

  it('do not wait for one that failed', async () => {
    const { host, count } = counting();
    const docId = screenOf(host);
    const good = host.deps.createBackend;
    host.deps = { ...host.deps, createBackend: () => Promise.reject(new Error('no WebGL 2')) };
    for (let i = 0; i < 4; i++)
      await expect(takeShot(host, { docId })).rejects.toThrow('no WebGL 2');
    host.deps = { ...host.deps, createBackend: good };
    // A failure after the engine started gives its engine back too.
    for (let i = 0; i < 4; i++)
      await expect(takeShot(host, { docId, nodeId: 'n_nothing' })).rejects.toThrow('not visible');
    expect(count.now).toBe(0);
    await expect(takeShot(host, { docId })).resolves.toBeDefined();
  });
});
