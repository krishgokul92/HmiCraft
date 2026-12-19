/**
 * The same `PlayerSession` over the other two transports (08 § 8.1): device preview (JSON text
 * frames, as on the WebSocket, with reconnects) and web export (an in-page stand-in editor that
 * loads `bundle.json`). The golden demo plays on runtime-core's `NullRenderBackend`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildBundle, loadProject, type ProjectFile, type ProjectStore } from '@hmicraft/model';
import {
  EditorEndpoint,
  PlayerEndpoint,
  createMemoryPair,
  jsonCodec,
  type Envelope,
  type PortLike,
} from '@hmicraft/protocol';
import { NullRenderBackend } from '@hmicraft/runtime-core';
import { createPlayer } from '@hmicraft/logic-native/node';
import type { DeviceProfile } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import { PlayerSession, type SessionView } from './session';
import { startStaticHost } from './static-host';
import type { StaticConfig } from './web-config';

const DEMO = fileURLToPath(new URL('../../../samples/drive-demo/', import.meta.url));

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)],
  );
}

function loadDemo(): ProjectStore {
  const files: ProjectFile[] = listFiles(DEMO)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ path: relative(DEMO, f).replace(/\\/g, '/'), text: readFileSync(f, 'utf8') }));
  return loadProject(files).store;
}

const CAPS = {
  webgl2: true,
  maxTextureSize: 8192,
  renderer: 'null',
  dpr: 2,
  screen: [390, 844] as const,
  touch: true,
};

const settle = async (): Promise<void> => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};

const view = (errors: string[] = []): SessionView & { cleared: number } => {
  const v = {
    cleared: 0,
    setOptions: () => {},
    setOverlays: () => {},
    setPerf: () => {},
    showError: (title: string, message: string) => void errors.push(`${title}: ${message}`),
    clearError: () => void v.cleared++,
  };
  return v;
};

/** Wraps a port so everything crossing it is a JSON text frame, like the device WebSocket. */
function textFrames(port: PortLike, log: string[]): PortLike {
  return {
    postMessage: (data) => {
      if (typeof data !== 'string') throw new Error('expected a text frame');
      log.push(data);
      port.postMessage(data);
    },
    onMessage: (fn) =>
      port.onMessage((data) => {
        if (typeof data !== 'string') throw new Error('expected a text frame');
        fn(data);
      }),
    onClose: (fn) => port.onClose?.(fn) ?? (() => {}),
    close: () => port.close(),
  };
}

function device(store: ProjectStore): DeviceProfile {
  const project = store.listDocs('project')[0]!.data;
  return (project['deviceProfiles'] as unknown as DeviceProfile[])[0]!;
}

describe('08.4 device preview transport', () => {
  it('plays over JSON text frames, survives a dropped connection and reloads on reconnect', async () => {
    const store = loadDemo();
    const bundle = buildBundle(store, { assetUrl: (d) => `assets/${d.id}?t=tok` });
    const fetched: string[] = [];
    const backends: NullRenderBackend[] = [];
    const errors: string[] = [];
    const v = view(errors);

    const connect = () => {
      const [editorSide, playerSide] = createMemoryPair();
      const frames: string[] = [];
      const editor = new EditorEndpoint(textFrames(editorSide, frames), {
        codec: jsonCodec,
        getDoc: (id) => store.getDoc(id)?.data,
        includeDoc: (id) => store.getDoc(id)?.kind !== 'asset',
        helloTimeoutMs: 0,
      });
      const player = new PlayerEndpoint(textFrames(playerSide, frames), { codec: jsonCodec });
      return { editor, player, frames, editorSide };
    };

    const first = connect();
    const session = new PlayerSession(first.player, {
      createBackend: () => {
        const b = new NullRenderBackend();
        backends.push(b);
        return Promise.resolve(b);
      },
      createPlayer: () => Promise.resolve(createPlayer()),
      now: () => 0,
      objectUrls: { create: () => 'blob:x', revoke: () => {} },
      fetchJson: (url) => {
        fetched.push(url);
        return Promise.resolve(JSON.parse(JSON.stringify(bundle)) as unknown);
      },
      view: v,
      survivesDisconnect: true,
    });
    session.start(CAPS);
    const init = {
      bundleUrl: 'bundle.json?t=tok&v=1',
      deviceProfile: device(store),
      startScreen: null,
      locale: 'en-US',
      theme: 'night',
      seed: 0,
      options: { perf: true },
    };
    await first.editor.init(init);
    expect(session.status).toBe('running');
    expect(fetched).toEqual(['bundle.json?t=tok&v=1']);
    expect(first.editor.hello?.capabilities).toMatchObject({ touch: true, dpr: 2 });
    // Every frame is JSON text with the 08.3 envelope.
    const env = JSON.parse(first.frames[0]!) as Envelope;
    expect(env).toMatchObject({ v: 1, type: 'hello', seq: 1, re: null });

    // A live edit arrives as a docPatch.
    const project = store.listDocs('project')[0]!;
    first.editor.queuePatch('scr_home', [{ op: 'replace', path: '/name', value: 'Home 2' }]);
    first.editor.flushPatches();
    await settle();
    expect(first.frames.some((f) => f.includes('"docPatch"'))).toBe(true);
    expect(first.frames.some((f) => f.includes('"resync"'))).toBe(false);
    expect(project).toBeDefined();

    // The connection drops: the prototype keeps running.
    first.editorSide.close();
    await settle();
    expect(first.player.closed).toBe(true);
    expect(session.status).toBe('running');
    session.frame(16);
    expect(session.status).toBe('running');

    // A new socket: hello again, a fresh init, and the project loads again.
    const second = connect();
    session.reconnect(second.player);
    await settle();
    expect(second.editor.hello?.protocol).toBe(1);
    await second.editor.init({ ...init, bundleUrl: 'bundle.json?t=tok&v=2' });
    expect(session.status).toBe('running');
    expect(fetched).toEqual(['bundle.json?t=tok&v=1', 'bundle.json?t=tok&v=2']);
    expect(backends).toHaveLength(2);
    expect(errors).toEqual([]);
    session.dispose();
    second.editor.close();
  });

  it('a session that failed starts over after a reconnect', async () => {
    const store = loadDemo();
    const errors: string[] = [];
    const v = view(errors);
    let good = false;
    const bundle = buildBundle(store, { assetUrl: (d) => `assets/${d.id}` });
    const pair = () => {
      const [e, p] = createMemoryPair();
      return {
        editor: new EditorEndpoint(e, { getDoc: () => undefined, helloTimeoutMs: 0 }),
        player: new PlayerEndpoint(p),
      };
    };
    const a = pair();
    const session = new PlayerSession(a.player, {
      createBackend: () => Promise.resolve(new NullRenderBackend()),
      createPlayer: () => Promise.resolve(createPlayer()),
      now: () => 0,
      objectUrls: { create: () => 'blob:x', revoke: () => {} },
      fetchJson: () => (good ? Promise.resolve(bundle) : Promise.reject(new Error('HTTP 503'))),
      view: v,
      survivesDisconnect: true,
    });
    session.start(CAPS);
    const init = {
      bundleUrl: 'bundle.json',
      deviceProfile: device(store),
      locale: 'en-US',
      theme: 'night',
      seed: 0,
    };
    await expect(a.editor.init(init)).rejects.toThrow(/HTTP 503/);
    expect(session.status).toBe('failed');
    expect(errors).toHaveLength(1);

    good = true;
    const b = pair();
    session.reconnect(b.player);
    expect(v.cleared).toBe(1);
    await b.editor.init(init);
    expect(session.status).toBe('running');
    session.dispose();
  });
});

describe('08.6 web export: the in-page stand-in editor', () => {
  it('loads bundle.json with the exported options through the same session', async () => {
    const store = loadDemo();
    const bundle = buildBundle(store, { assetUrl: (d) => `assets/${d.id}.bin` });
    const [hostPort, playerPort] = createMemoryPair();
    const fetched: string[] = [];
    let loadedTheme = '';
    const session = new PlayerSession(new PlayerEndpoint(playerPort), {
      createBackend: () => Promise.resolve(new NullRenderBackend()),
      createPlayer: () => {
        const p = createPlayer();
        const load = p.load.bind(p);
        p.load = (b, o) => {
          loadedTheme = `${o.theme}/${o.locale}/${o.rootDocId ?? ''}/${o.seed}`;
          load(b, o);
        };
        return Promise.resolve(p);
      },
      now: () => 0,
      objectUrls: { create: () => 'blob:x', revoke: () => {} },
      fetchJson: (url) => {
        fetched.push(url);
        return Promise.resolve(bundle);
      },
      view: view(),
    });
    session.start(CAPS);
    const config: StaticConfig = {
      mode: 'static',
      bundleUrl: 'bundle.json',
      deviceProfile: device(store),
      startScreen: 'scr_settings',
      theme: 'day',
      locale: 'de-DE',
      seed: 3,
      badge: true,
      dataFeeds: false,
    };
    const logs: string[] = [];
    const host = startStaticHost(hostPort, config, { log: (l, m) => logs.push(`${l}: ${m}`) });
    await host.ready;
    expect(fetched).toEqual(['bundle.json']);
    expect(session.status).toBe('running');
    expect(loadedTheme).toBe('day/de-DE/scr_settings/3');
    host.close();
    await settle();
    expect(session.status).toBe('disposed');
  });
});
