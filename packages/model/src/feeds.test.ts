import { describe, expect, it } from 'vitest';

import { createAssetMeta } from './scene3d-commands';
import { setDataFeed, updateDataField } from './data-commands';
import { enabledFeedUrls, enabledFeeds, feedHost, isLoopbackUrl, loopbackFeeds } from './feeds';
import { loadProject, type Store } from './store';
import { baseProjectFiles, screenFile } from './test-utils';
import type { JsonObject, Problem, ProjectFile } from './types';

const file = (path: string, data: JsonObject): ProjectFile => ({
  path,
  text: JSON.stringify(data),
});

function dataDoc(id: string, name: string, fields: JsonObject, feed?: JsonObject): JsonObject {
  return {
    format: 'hmicraft.data',
    formatVersion: 1,
    id,
    name,
    fields,
    ...(feed !== undefined ? { feed } : {}),
  };
}

function project(extra: ProjectFile[]): Store {
  const home = {
    format: 'hmicraft.screen',
    formatVersion: 1,
    id: 'scr_home',
    name: 'Home',
    root: {
      id: 'n_root',
      type: 'group',
      name: 'root',
      props: { opacity: { $bind: 'data.v.s / 100 + data.w.x * 0 + data.u.y * 0' } },
    },
  };
  return loadProject(baseProjectFiles([screenFile(home), ...extra])).store;
}

describe('08.5 enabled feeds and loopback', () => {
  const store = project([
    file(
      'data/v.data.json',
      dataDoc(
        'ds_v',
        'v',
        { s: { kind: 'value', type: 'number', value: 1 } },
        {
          url: 'ws://127.0.0.1:9100',
          enabled: true,
          sendWrites: true,
        },
      ),
    ),
    file(
      'data/w.data.json',
      dataDoc(
        'ds_w',
        'w',
        { x: { kind: 'value', type: 'number', value: 1 } },
        {
          url: 'wss://feeds.example.com/car',
          enabled: true,
        },
      ),
    ),
    file(
      'data/u.data.json',
      dataDoc(
        'ds_u',
        'u',
        { y: { kind: 'value', type: 'number', value: 1 } },
        {
          url: 'ws://localhost:9200',
        },
      ),
    ),
  ]);

  it('lists enabled feeds by source; disabled ones are off', () => {
    expect(enabledFeeds(store)).toEqual([
      { docId: 'ds_v', source: 'v', url: 'ws://127.0.0.1:9100', sendWrites: true },
      { docId: 'ds_w', source: 'w', url: 'wss://feeds.example.com/car', sendWrites: false },
    ]);
    expect(enabledFeedUrls(store)).toEqual(['ws://127.0.0.1:9100', 'wss://feeds.example.com/car']);
    expect(loopbackFeeds(store)).toEqual(['ws://127.0.0.1:9100']);
  });

  it('follows edits of the feed settings', () => {
    store.apply(setDataFeed('ds_u', { url: 'ws://localhost:9200', enabled: true }));
    expect(loopbackFeeds(store)).toEqual(['ws://127.0.0.1:9100', 'ws://localhost:9200']);
    expect(store.getDoc('ds_u')?.data['feed']).toEqual({
      url: 'ws://localhost:9200',
      enabled: true,
    });
    store.apply(setDataFeed('ds_u', null));
    expect(store.getDoc('ds_u')?.data['feed']).toBeUndefined();
    store.undo();
    expect(store.getDoc('ds_u')?.data['feed']).toEqual({
      url: 'ws://localhost:9200',
      enabled: true,
    });
    expect(() => setDataFeed('ds_u', { url: 'http://x' })).toThrow('is not a ws:// or wss:// URL');
  });

  it('an address that names another computer to a browser than to Windows is none', () => {
    const odd = project([
      file(
        'data/v.data.json',
        dataDoc(
          'ds_v',
          'v',
          { x: { kind: 'value', type: 'number', value: 1 } },
          { url: 'wss://127.0.0.1\\@evil.example/x', enabled: true },
        ),
      ),
    ]);
    expect(enabledFeeds(odd)).toEqual([]);
    for (const url of ['wss://127.0.0.1\\@evil.example/x', 'wss://a b/x'])
      expect(() => setDataFeed('ds_v', { url }), url).toThrow('is not a ws:// or wss:// URL');
  });

  it('recognizes loopback hosts', () => {
    for (const url of [
      'ws://127.0.0.1:9100',
      'ws://127.5.6.7',
      'ws://localhost/x',
      'wss://LOCALHOST:1',
      'ws://app.localhost:80',
      'ws://[::1]:9100',
      'ws://0.0.0.0:1',
      'ws://user@127.0.0.1:1',
      'ws://[::ffff:127.0.0.1]:9',
    ]) {
      expect(isLoopbackUrl(url), url).toBe(true);
    }
    for (const url of [
      'ws://192.168.1.23:9100',
      'wss://example.com',
      'ws://localhost.example.com',
      'http://127.0.0.1',
    ]) {
      expect(isLoopbackUrl(url), url).toBe(false);
    }
    expect(feedHost('ws://[::1]:9100/feed')).toBe('::1');
    expect(feedHost('ws://Example.COM:80/x?y')).toBe('example.com');
  });
});

describe('07.9 lint: sequences (P1)', () => {
  const lint = (problems: readonly Problem[]): string[] =>
    problems
      .filter((p) => p.code.startsWith('lint.') && p.code !== 'lint.unusedAsset')
      .map((p) => `${p.severity} ${p.code} ${p.file ?? ''}${p.path}`);

  const trip = file('assets/data/trip.csv.meta.json', {
    format: 'hmicraft.asset',
    formatVersion: 1,
    id: 'ast_trip',
    kind: 'data',
    columns: ['t', 'speed', 'gear', 'odd'],
    stats: { rows: 10, numeric: ['t', 'speed', 'odd'], ascending: ['t', 'speed'], badRows: 2 },
  });
  const store = project([
    trip,
    file(
      'data/v.data.json',
      dataDoc('ds_v', 'v', {
        s: { kind: 'sequence', source: 'ast_trip', column: 'speed', timeColumn: 't' },
      }),
    ),
    file(
      'data/w.data.json',
      dataDoc('ds_w', 'w', { x: { kind: 'value', type: 'number', value: 1 } }),
    ),
    file(
      'data/u.data.json',
      dataDoc('ds_u', 'u', { y: { kind: 'value', type: 'number', value: 1 } }),
    ),
  ]);

  it('reports bad rows on the meta, non-numeric columns and backward time columns', () => {
    expect(lint(store.validate(['ast_trip', 'ds_v']))).toEqual([
      'warning lint.csvBadRows assets/data/trip.csv.meta.json/stats/badRows',
    ]);
    store.apply(updateDataField('ds_v', 's', { column: 'gear', timeColumn: 'odd', timeUnit: 's' }));
    const problems = store.validate(['ds_v']);
    expect(lint(problems)).toEqual([
      'warning lint.sequenceNotNumeric data/v.data.json/fields/s/column',
      'warning lint.sequenceTimeOrder data/v.data.json/fields/s/timeColumn',
    ]);
    expect(problems.find((p) => p.code === 'lint.sequenceTimeOrder')?.message).toBe(
      'Time column "odd" goes back in time; the sequence skips the rows that do',
    );
    // An unknown column is a reference error, not lint.
    store.apply(updateDataField('ds_v', 's', { column: 'nope', timeColumn: undefined }));
    expect(store.validate(['ds_v']).map((p) => p.code)).toEqual(['ref.unknownColumn']);
  });

  it('createAssetMeta stores CSV stats (badRows only when > 0)', () => {
    const cmd = createAssetMeta(
      'assets/data/new.csv',
      {
        kind: 'data',
        columns: ['t', 'v'],
        stats: { rows: 3, numeric: ['t', 'v'], ascending: ['t'], badRows: 0 },
      },
      { id: 'ast_newCsv' },
    );
    store.apply(cmd);
    expect(store.getDoc('ast_newCsv')?.data).toEqual({
      format: 'hmicraft.asset',
      formatVersion: 1,
      id: 'ast_newCsv',
      kind: 'data',
      columns: ['t', 'v'],
      stats: { rows: 3, numeric: ['t', 'v'], ascending: ['t'] },
    });
    expect(store.validate(['ast_newCsv']).filter((p) => p.severity === 'error')).toEqual([]);
  });
});
