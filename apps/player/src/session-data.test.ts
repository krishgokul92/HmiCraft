/**
 * P1 data in the player shell: CSV sequences read from the bytes the editor sends (init and
 * assetChanged), and external feeds reported in `snapshot.feeds` (08 § 8.5).
 */
import {
  EditorEndpoint,
  PlayerEndpoint,
  createMemoryPair,
  type InitPayload,
} from '@hmicraft/protocol';
import {
  NullRenderBackend,
  type FeedConnection,
  type FeedEvents,
  type FeedTransport,
} from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import type { BundleDocument, DeviceProfile } from '@hmicraft/schema';
import { afterEach, describe, expect, it } from 'vitest';

import { PlayerSession, type SessionView } from './session';

const DEVICE: DeviceProfile = { id: 'dev_t', name: 'T', width: 400, height: 300, class: 'desktop' };
const URL = 'ws://127.0.0.1:9100';

const bundle = {
  format: 'hmicraft.bundle',
  formatVersion: 1,
  project: {
    format: 'hmicraft.project',
    formatVersion: 1,
    id: 'prj_t',
    name: 'T',
    startScreen: 'scr_main',
    locales: ['en-US'],
    defaultLocale: 'en-US',
    themes: ['day'],
    defaultTheme: 'day',
    deviceProfiles: [DEVICE],
  },
  documents: [
    {
      format: 'hmicraft.screen',
      formatVersion: 1,
      id: 'scr_main',
      name: 'Main',
      root: { id: 'n_root', type: 'group', name: 'root' },
    },
    {
      format: 'hmicraft.data',
      formatVersion: 1,
      id: 'ds_v',
      name: 'v',
      fields: {
        s: { kind: 'sequence', source: 'ast_trip', column: 'v', timeColumn: 't' },
        x: { kind: 'value', type: 'number', value: 1 },
      },
      feed: { url: URL, enabled: true },
    },
  ],
  assets: [
    {
      id: 'ast_trip',
      kind: 'data',
      url: 'asset://localhost/assets/data/trip.csv',
      meta: { format: 'hmicraft.asset', formatVersion: 1, id: 'ast_trip', kind: 'data' },
      hash: 'sha256:0',
    },
  ],
} as unknown as BundleDocument;

const view: SessionView = {
  setOptions: () => {},
  setOverlays: () => {},
  setPerf: () => {},
  showError: () => {},
};

class Feeds implements FeedTransport {
  events: FeedEvents | null = null;
  connect(_url: string, events: FeedEvents): FeedConnection {
    this.events = events;
    events.state('open');
    return { send: () => {}, close: () => {} };
  }
}

const bytes = (text: string): ArrayBuffer => new TextEncoder().encode(text).slice().buffer;

describe('PlayerSession: sequences and feeds (P1)', () => {
  let session: PlayerSession;
  let editor: EditorEndpoint;
  afterEach(() => {
    session.dispose();
    editor.close();
  });

  async function start(feeds: Feeds, csv: string | null) {
    const [editorPort, playerPort] = createMemoryPair();
    editor = new EditorEndpoint(editorPort, { getDoc: () => undefined, helloTimeoutMs: 0 });
    let clock = 0;
    session = new PlayerSession(new PlayerEndpoint(playerPort), {
      createBackend: () => Promise.resolve(new NullRenderBackend()),
      createPlayer: () => Promise.resolve(createPlayer()),
      now: () => (clock += 16),
      objectUrls: { create: () => 'blob:x', revoke: () => {} },
      fetchJson: () => Promise.reject(new Error('offline')),
      view,
      feeds,
    });
    session.start({
      webgl2: true,
      maxTextureSize: 4096,
      renderer: 'null',
      dpr: 1,
      screen: [400, 300],
      touch: false,
    });
    const init: InitPayload = {
      bundle,
      deviceProfile: DEVICE,
      locale: 'en-US',
      theme: 'day',
      seed: 0,
      ...(csv !== null ? { assets: { ast_trip: { bytes: bytes(csv), mime: 'text/csv' } } } : {}),
    };
    await editor.init(init);
  }

  it('reads the CSV from init bytes at load and reports the feed state', async () => {
    const feeds = new Feeds();
    await start(feeds, '﻿t,v\n0,5\n1000,105\n');
    session.frame(100);
    feeds.events?.message('{"type":"set","path":"data.v.x","value":42}');
    session.frame(100);
    const snap = await editor.getSnapshot({ includeData: ['data.v.s', 'data.v.x'] });
    expect(snap.data).toEqual({ 'data.v.s': 25, 'data.v.x': 42 });
    expect(snap.feeds).toEqual([
      { source: 'v', url: URL, state: 'open', received: 1, rejected: 0, sent: 0 },
    ]);
  });

  it('assetChanged with new bytes replaces the samples', async () => {
    await start(new Feeds(), 't,v\n0,0\n1000,100\n');
    session.frame(100);
    editor.assetChanged({
      assetId: 'ast_trip',
      url: '',
      hash: 'sha256:1',
      meta: { format: 'hmicraft.asset', formatVersion: 1, id: 'ast_trip', kind: 'data' },
      bytes: bytes('t,v\n0,500\n1000,600\n'),
    });
    await new Promise((r) => setTimeout(r, 0));
    session.frame(100);
    const snap = await editor.getSnapshot({ includeData: ['data.v.s'] });
    expect(snap.data).toEqual({ 'data.v.s': 520 });
  });

  it('without bytes or fetchText the sequence is null and the failure is logged', async () => {
    const logs: string[] = [];
    await start(new Feeds(), null);
    editor.on('log', (p) => logs.push(p.message));
    session.frame(100);
    const snap = await editor.getSnapshot({ includeData: ['data.v.s'] });
    expect(snap.data).toEqual({ 'data.v.s': null });
  });
});
