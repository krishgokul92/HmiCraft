/**
 * P1 sequences and feeds through the Player (05 § 5.9, 08 § 8.5): what the conformance fixtures
 * cannot script (asynchronous CSV reads, hosts without a reader or a transport, dispose).
 */
import { describe, expect, it } from 'vitest';

import type { FeedConnection, FeedEvents, FeedTransport } from '@hmicraft/runtime-core';
import type { PlayerOptions } from '@hmicraft/runtime-core';
import { bundle, flushAsync, loadPlayer, node, screen } from './test-utils';

const CSV = 't,v\n0,10\n1000,110\n';

function docs(feed?: Record<string, unknown>): Record<string, unknown>[] {
  const data: Record<string, unknown> = {
    format: 'hmicraft.data',
    formatVersion: 1,
    id: 'ds_v',
    name: 'v',
    fields: {
      s: { kind: 'sequence', source: 'ast_trip', column: 'v', timeColumn: 't' },
      x: { kind: 'value', type: 'number', value: 1 },
    },
  };
  if (feed !== undefined) data['feed'] = feed;
  return [
    screen(
      'scr_main',
      node('n_root', 'group', {}, [node('n_bar', 'rect', { width: { $bind: 'data.v.s ?? 0' } })]),
    ),
    data,
  ];
}

const assets = [
  {
    id: 'ast_trip',
    kind: 'data',
    url: 'assets/data/trip.csv',
    meta: { format: 'hmicraft.asset', formatVersion: 1, id: 'ast_trip', kind: 'data' },
    hash: 'sha256:0',
  },
];

/** A promise and its resolver. */
function deferred<T>(): { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('05.9 sequences read asynchronously', () => {
  it('05.16 design mode shows the first sample once the CSV has been read', async () => {
    const read = deferred<string>();
    const { player, traces } = loadPlayer(bundle(docs(), { assets }), {
      readDataAsset: () => read.promise,
    });
    player.step(0);
    expect(player.getDisplayedValue('root/scr_main@0/n_bar', 'width')?.value).toBe(0);
    read.resolve(CSV);
    await flushAsync();
    player.step(0);
    expect(player.getDisplayedValue('root/scr_main@0/n_bar', 'width')?.value).toBe(10);
    expect(traces.filter((t) => t.kind === 'asset').map((t) => t.detail)).toEqual([
      { code: 'asset.loaded', id: 'ast_trip', assetKind: 'data' },
    ]);
  });

  it('Play mode: null until read, then the sample at the current time in phase 4', async () => {
    const read = deferred<string>();
    const { player } = loadPlayer(bundle(docs(), { assets }), {
      mode: 'play',
      readDataAsset: () => read.promise,
    });
    player.step(100);
    expect(player.getData('data.v.s')).toBeNull();
    read.resolve(CSV);
    await flushAsync();
    expect(player.getData('data.v.s')).toBeNull(); // applied in the next step
    player.step(100);
    expect(player.getData('data.v.s')).toBe(30);
    expect(player.getDisplayedValue('root/scr_main@0/n_bar', 'width')?.value).toBe(30);
  });

  it('a failed read is traced and the sequence stays null with a warning', async () => {
    const { player, traces } = loadPlayer(bundle(docs(), { assets }), {
      mode: 'play',
      readDataAsset: () => Promise.reject(new Error('disk on fire')),
    });
    await flushAsync();
    player.step(16);
    expect(player.getData('data.v.s')).toBeNull();
    expect(
      traces
        .filter((t) => t.kind === 'asset' || t.kind === 'warning')
        .map((t) => (t.detail as { code: string }).code),
    ).toEqual(['asset.failed', 'data.sequenceUnavailable']);
  });

  it('without a reader, sequences are unavailable', () => {
    const { player, traces } = loadPlayer(bundle(docs(), { assets }), { mode: 'play' });
    player.step(16);
    expect(player.getData('data.v.s')).toBeNull();
    expect(traces.find((t) => t.kind === 'warning')?.detail).toEqual({
      code: 'data.sequenceUnavailable',
      message: 'Sequence data.v.s: this player cannot read data assets',
    });
  });

  it('a CSV larger than 50 MB is refused', () => {
    const { player, traces } = loadPlayer(bundle(docs(), { assets }), {
      mode: 'play',
      readDataAsset: () => `t,v\n${'0,1\n'.repeat(13_200_000)}`,
    });
    expect(player.getData('data.v.s')).toBeNull();
    expect(traces.find((t) => t.kind === 'asset')?.detail).toMatchObject({
      code: 'asset.failed',
      error: 'The CSV file is larger than 50 MB',
    });
  });
});

class FakeFeeds implements FeedTransport {
  readonly opened: { url: string; events: FeedEvents; closed: boolean; sent: string[] }[] = [];
  connect(url: string, events: FeedEvents): FeedConnection {
    const c = { url, events, closed: false, sent: [] as string[] };
    this.opened.push(c);
    return {
      send: (text) => c.sent.push(text),
      close: () => {
        c.closed = true;
      },
    };
  }
}

describe('08.5 feeds', () => {
  const feed = { url: 'ws://127.0.0.1:9100', enabled: true, sendWrites: true };

  it('connect only in Play mode with a transport', () => {
    const feeds = new FakeFeeds();
    loadPlayer(bundle(docs(feed), { assets }), { feeds });
    expect(feeds.opened).toEqual([]);
    const play = loadPlayer(bundle(docs(feed), { assets }), { mode: 'play' });
    expect(play.player.snapshot().feeds).toBeUndefined();
    loadPlayer(bundle(docs(feed), { assets }), { mode: 'play', feeds });
    expect(feeds.opened.map((c) => c.url)).toEqual(['ws://127.0.0.1:9100']);
  });

  it('do not connect to an address that a browser and Windows read as two computers', () => {
    const feeds = new FakeFeeds();
    const odd = { ...feed, url: 'wss://127.0.0.1\\@evil.example/x' };
    loadPlayer(bundle(docs(odd), { assets }), { mode: 'play', feeds });
    expect(feeds.opened).toEqual([]);
  });

  it('closes connections on dispose and on a new load; late messages are ignored', () => {
    const feeds = new FakeFeeds();
    const { player, backend } = loadPlayer(bundle(docs(feed), { assets }), {
      mode: 'play',
      feeds,
    });
    const first = feeds.opened[0];
    const options: PlayerOptions = {
      mode: 'play',
      feeds,
      deviceProfile: { id: 'dev_test', name: 'Test', width: 1000, height: 600, class: 'desktop' },
      locale: 'en-US',
      theme: 'day',
      seed: 0,
      backend,
    };
    player.load(bundle(docs(feed), { assets }), options);
    expect(first?.closed).toBe(true);
    first?.events.message('{"type":"set","path":"data.v.x","value":5}');
    player.step(16);
    expect(player.getData('data.v.x')).toBe(1);
    const second = feeds.opened[1];
    player.dispose();
    expect(second?.closed).toBe(true);
  });

  it('a removed data document closes its feed (hot reload)', () => {
    const feeds = new FakeFeeds();
    const { player } = loadPlayer(bundle(docs(feed), { assets }), { mode: 'play', feeds });
    expect(player.applyDocChange({ type: 'docRemove', docId: 'ds_v' }).ok).toBe(true);
    expect(feeds.opened[0]?.closed).toBe(true);
    expect(player.snapshot().feeds).toBeUndefined();
  });
});

describe('05.9 the Drive Demo drive cycle (P1 demo)', () => {
  it('plays the recorded cycle in a loop and Settings can switch the Home speed to it', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { REPO_ROOT, buildBundle } = await import('./test-utils');
    const demo = join(REPO_ROOT, 'samples/drive-demo');
    const { bundle: b } = buildBundle(demo);
    const { player, traces } = loadPlayer(b, {
      mode: 'play',
      deviceProfile: b.project.deviceProfiles[0] as PlayerOptions['deviceProfile'],
      theme: 'night',
      readDataAsset: (asset) => readFileSync(join(demo, asset.url), 'utf8'),
    });
    expect(traces.filter((t) => t.kind === 'warning' || t.kind === 'error')).toEqual([]);
    expect(player.getData('data.vehicle.cycleSpeed')).toBe(0);
    for (let i = 0; i < 700; i++) player.step(100); // 70 s: on the highway leg
    const fast = player.getData('data.vehicle.cycleSpeed') as number;
    expect(fast).toBeGreaterThan(120);
    const gauge = 'root/scr_shell@0/n_host/scr_home@0';
    expect(player.snapshot().states[gauge]?.['speedMode']).toBeDefined();
    player.setDataOverride('data.settings.speedSource', 'cycle');
    player.setDataOverride('data.vehicle.speed', 10); // the sine signal is slow now
    player.step(16);
    expect(player.snapshot().states[gauge]?.['speedMode']).toBe('warning');
    player.setDataOverride('data.settings.speedSource', null);
    player.step(16);
    expect(player.snapshot().states[gauge]?.['speedMode']).toBe('normal');
    // 120 s later the loop is back at the same point of the cycle.
    const at = player.getData('data.vehicle.cycleSpeed');
    for (let i = 0; i < 1200; i++) player.step(100);
    expect(player.getData('data.vehicle.cycleSpeed')).toBeCloseTo(at as number, 9);
  }, 60_000);
});
