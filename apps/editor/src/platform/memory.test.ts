import { describe, expect, it } from 'vitest';

import { MemoryPlatform } from './memory';
import type { FsEvent } from './types';

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('MemoryPlatform', () => {
  it('reads seeded files and lists folders recursively, sorted', async () => {
    const p = new MemoryPlatform({ files: { '/p/b.txt': 'b', '/p/sub/a.txt': 'a' }, now: () => 5 });
    expect(await p.fs.readText('/p/sub/a.txt')).toBe('a');
    const all = await p.fs.list('/p', { recursive: true });
    expect(all.map((e) => [e.path, e.isDir])).toEqual([
      ['/p/b.txt', false],
      ['/p/sub', true],
      ['/p/sub/a.txt', false],
    ]);
    const top = await p.fs.list('/p', { recursive: false });
    expect(top.map((e) => e.name)).toEqual(['b.txt', 'sub']);
    expect(top[0]).toMatchObject({ size: 1, mtimeMs: 5 });
  });

  it('reports missing files with ENOENT', async () => {
    const p = new MemoryPlatform();
    await expect(p.fs.readText('/nope.json')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(p.fs.list('/nope', { recursive: false })).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('writes atomically, creating parent folders, and round-trips UTF-8 and bytes', async () => {
    const p = new MemoryPlatform();
    await p.fs.writeTextAtomic('/p/screens/home.screen.json', 'Größe ✓\n');
    expect(await p.fs.readText('/p/screens/home.screen.json')).toBe('Größe ✓\n');
    expect((await p.fs.readBinary('/p/screens/home.screen.json')).byteLength).toBe(12);
    expect((await p.fs.list('/p', { recursive: false })).map((e) => e.name)).toEqual(['screens']);
  });

  it('copies, renames files and folders, and trashes without deleting permanently', async () => {
    const p = new MemoryPlatform({ files: { '/p/a/x.json': '1', '/p/a/y.json': '2' } });
    await p.fs.copyFile('/p/a/x.json', '/p/x-copy.json');
    await p.fs.rename('/p/a', '/p/b');
    expect((await p.fs.list('/p', { recursive: true })).map((e) => e.path)).toEqual([
      '/p/b',
      '/p/b/x.json',
      '/p/b/y.json',
      '/p/x-copy.json',
    ]);
    await p.fs.trash('/p/b');
    expect(p.trashed.has('/p/b/x.json')).toBe(true);
    expect((await p.fs.list('/p', { recursive: true })).map((e) => e.path)).toEqual([
      '/p/x-copy.json',
    ]);
  });

  it('delivers watch events asynchronously, only for the watched folder, until unsubscribed', async () => {
    const p = new MemoryPlatform();
    const events: FsEvent[] = [];
    const stop = p.fs.watch('/p', (e) => events.push(e));
    await p.fs.writeTextAtomic('/p/a.json', '{}');
    await p.fs.writeTextAtomic('/other/b.json', '{}');
    expect(events).toEqual([]);
    await flush();
    expect(events).toEqual([{ kind: 'create', paths: ['/p/a.json'] }]);
    stop();
    await p.fs.writeTextAtomic('/p/a.json', '{"x":1}');
    await flush();
    expect(events).toHaveLength(1);
  });

  it('returns configured dialog results and records shell calls', async () => {
    const p = new MemoryPlatform({ pickFolderResult: 'C:\\Projects\\Demo' });
    expect(await p.dialogs.pickFolder()).toBe('C:/Projects/Demo');
    expect(await new MemoryPlatform().dialogs.pickFolder()).toBeNull();
    p.shell.reveal('C:\\Projects\\Demo');
    expect(p.revealed).toEqual(['C:/Projects/Demo']);
  });
});
