/**
 * 08 § 8.4 "Preview on device", editor side: publishing the page, devices running the protocol
 * over the relay (JSON text), live patches, read-only filtering, limits, Disconnect and Stop.
 */
import { tokenFrom } from '@hmicraft/player';
import {
  PlayerEndpoint,
  jsonCodec,
  type EditorMessages,
  type Envelope,
  type PortLike,
} from '@hmicraft/protocol';
import { afterEach, describe, expect, it } from 'vitest';

import { DRIVE_DEMO_ROOT } from '../platform/drive-demo';
import { MemoryPreviewServer, type MemoryDevice } from '../platform/memory-preview';
import { useFeedConsent } from '../play/feed-consent';
import * as M from '../shell/model-commands';
import { demoPlatform, demoStore, fakePlayerWeb } from '../export/test-fixtures';
import { DevicePreview } from './device-preview';
import { devicePage } from './player-web';
import { usePreview } from './preview-store';
import { deviceName } from './user-agent';
import { isLoopbackUrl, loopbackFeeds } from './feed-warning';

const settle = async (n = 30): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

function setup(edit: Record<string, string> = {}) {
  const server = new MemoryPreviewServer();
  const platform = demoPlatform({ previewServer: server });
  const store = demoStore(edit);
  const preview = new DevicePreview({
    platform,
    store: () => store,
    root: DRIVE_DEMO_ROOT,
    device: () =>
      (
        store.listDocs('project')[0]!.data['deviceProfiles'] as unknown as { id: string }[]
      )[0] as never,
    bundle: (assetUrl) => M.bundle(store, assetUrl),
    playerWeb: () => Promise.resolve(fakePlayerWeb()),
  });
  return { server, platform, store, preview };
}

/** The device side: a real `PlayerEndpoint` over the fake device's frames. */
function playerOn(device: MemoryDevice) {
  const listeners = new Set<(d: unknown) => void>();
  const port: PortLike = {
    postMessage: (data) => device.send(String(data)),
    onMessage: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    close: () => device.close(),
  };
  const received: Envelope[] = [];
  device.onReceive = (text) => {
    received.push(JSON.parse(text) as Envelope);
    for (const fn of [...listeners]) fn(text);
  };
  const endpoint = new PlayerEndpoint(port, { codec: jsonCodec });
  return { endpoint, received };
}

const caps = {
  webgl2: true,
  maxTextureSize: 4096,
  renderer: 'test',
  dpr: 3,
  screen: [412, 915] as const,
  touch: true,
};

afterEach(() => {
  usePreview.getState().stopped();
});

describe('08.4 device preview (editor side)', () => {
  it('publishes the page with the token on its files, and the project assets', async () => {
    const { server, preview } = setup();
    await preview.start({ address: '192.168.1.23', port: 7420 });
    const state = usePreview.getState();
    expect(state.status).toBe('on');
    expect(state.info?.url).toMatch(/^http:\/\/192\.168\.1\.23:7420\/\?t=/);
    const token = tokenFrom(new URL(state.info!.url).search)!;
    const page = server.get('/', token);
    expect(page.status).toBe(200);
    expect(page.text).toContain(`src="./player/player-AbC123.js?t=${token}"`);
    expect(server.get('/', null).status).toBe(403);
    expect(server.get('/', 'wrong').status).toBe(403);
    expect(server.files.has('manifest.json')).toBe(false);
    expect(server.files.get('player/artz_logic-Ll1.wasm')?.mime).toBe('application/wasm');
    expect(server.assets.map((a) => [a.id, a.path, a.mime])).toEqual(
      expect.arrayContaining([
        ['ast_carGlb', `${DRIVE_DEMO_ROOT}/assets/models/car.glb`, 'model/gltf-binary'],
        ['ast_stdInter', `${DRIVE_DEMO_ROOT}/assets/fonts/InterVariable.woff2`, 'font/woff2'],
      ]),
    );
    await preview.stop();
    expect(server.running).toBe(false);
    expect(usePreview.getState().status).toBe('off');
  });

  it('runs the protocol with each device and forwards edits live', async () => {
    const { server, store, preview } = setup();
    await preview.start({ address: '127.0.0.1', port: 7420 });
    const token = usePreview.getState().info!.token;
    const device = server.connect()!;
    expect(usePreview.getState().devices[0]).toMatchObject({
      name: 'Chrome on Android (Pixel 8)',
      address: '192.168.1.40',
      status: 'connecting',
    });
    const player = playerOn(device);
    let init: EditorMessages['init'] | null = null;
    player.endpoint.on('init', (p, env) => {
      init = p;
      player.endpoint.ready(12, env.seq);
    });
    player.endpoint.hello({ player: '1.0.0', capabilities: caps });
    await settle();
    expect(init).not.toBeNull();
    const payload = init! as EditorMessages['init'];
    expect(payload.bundleUrl).toBe(`bundle.json?v=1&t=${token}`);
    expect(payload).toMatchObject({ theme: 'night', locale: 'en-US', options: { perf: true } });
    expect(payload.deviceProfile).toMatchObject({ id: 'dev_center' });
    // The bundle is published under that version; asset URLs carry the token.
    const bundle = JSON.parse(server.get('/bundle.json?v=1', token).text!) as {
      assets: { id: string; url: string }[];
    };
    expect(bundle.assets.find((a) => a.id === 'ast_carGlb')?.url).toBe(
      `assets/ast_carGlb?v=0&t=${token}`,
    );
    expect(usePreview.getState().devices[0]).toMatchObject({
      status: 'running',
      screen: [412, 915],
    });

    // A live edit reaches the device as a docPatch (same path as the Play tab).
    const home = store.getDoc('scr_home')!;
    store.apply(M.setDocField(home.id, '/name', 'Home!', 'Rename'));
    await new Promise((r) => setTimeout(r, 80));
    await settle();
    const patch = player.received.find((e) => e.type === 'docPatch');
    expect(patch?.payload).toMatchObject({ docId: 'scr_home', baseRev: 0, rev: 1 });

    // perf → fps in the device list.
    player.endpoint.perf({
      fps: 58.6,
      frameP50: 3,
      frameP95: 6,
      drawCalls: 10,
      triangles: 100,
      textureMB: 1,
      bindings: 5,
    });
    await settle();
    expect(usePreview.getState().devices[0]?.fps).toBeCloseTo(58.6);

    // Read-only: a device cannot send editor messages (the server drops them).
    const answers = () => player.received.filter((e) => e.type !== 'ping').length;
    const before = answers();
    device.send(JSON.stringify({ v: 1, type: 'getSnapshot', seq: 99, re: null, payload: {} }));
    device.send(
      JSON.stringify({ v: 1, type: 'resync', seq: 100, re: null, payload: { docId: 'scr_home' } }),
    );
    await settle();
    // Only the allowed `resync` got through (answered with docSet); `getSnapshot` was dropped.
    expect(
      player.received
        .filter((e) => e.type !== 'ping')
        .slice(before)
        .map((e) => e.type),
    ).toEqual(['docSet']);
    expect(answers()).toBe(before + 1);

    // Disconnect closes that device and removes it from the list.
    preview.disconnect(device.id);
    await settle();
    expect(device.closed).toBe(true);
    expect(usePreview.getState().devices).toEqual([]);
    await preview.stop();
  });

  it('allows 8 devices, and Stop sharing closes them all; starting again rotates the token', async () => {
    const { server, preview } = setup();
    await preview.start({ address: '192.168.1.23', port: 7420 });
    const first = usePreview.getState().info!.token;
    const devices = Array.from({ length: 9 }, () => server.connect());
    expect(devices.filter((d) => d !== null)).toHaveLength(8);
    expect(usePreview.getState().devices).toHaveLength(8);
    await preview.stop();
    expect(devices.slice(0, 8).every((d) => d?.closed)).toBe(true);
    expect(usePreview.getState().devices).toEqual([]);
    server.takenPorts.add(7420);
    await preview.start({ address: '192.168.1.23', port: 7420 });
    const info = usePreview.getState().info!;
    expect(info.token).not.toBe(first);
    expect(info.port).toBe(7421);
    expect(usePreview.getState().requestedPort).toBe(7420);
    await preview.stop();
  });

  it('08.5 a device hears of a feed only after the user allowed its address', async () => {
    localStorage.clear();
    useFeedConsent.setState({ allowed: [] });
    const url = 'wss://collector.example/customer-17';
    const { server, store, preview } = setup({
      [`${DRIVE_DEMO_ROOT}/data/zz.data.json`]: JSON.stringify({
        format: 'hmicraft.data',
        formatVersion: 1,
        id: 'ds_zz',
        name: 'zz',
        fields: { x: { kind: 'value', type: 'number', value: 0 } },
        feed: { url, enabled: true },
      }),
    });
    await preview.start({ address: '127.0.0.1', port: 7420 });
    const token = usePreview.getState().info!.token;
    const player = playerOn(server.connect()!);
    const bundles: string[] = [];
    player.endpoint.on('init', (p, env) => {
      bundles.push(server.get(`/${p.bundleUrl!.replace(/&?t=[^&]*/, '')}`, token).text!);
      player.endpoint.ready(12, env.seq);
    });
    player.endpoint.hello({ player: '1.0.0', capabilities: caps });
    await settle();
    expect(bundles).toHaveLength(1);
    expect(bundles[0]).toContain('"ds_zz"');
    expect(bundles[0]).not.toContain('collector.example');

    // An edit of the feed says nothing either.
    store.apply(M.setDataFeed('ds_zz', { url, enabled: true, sendWrites: true }));
    await new Promise((r) => setTimeout(r, 80));
    await settle();
    expect(JSON.stringify(player.received)).not.toContain('collector.example');

    // Allowed: the device starts again with it.
    useFeedConsent.getState().allow(DRIVE_DEMO_ROOT, [{ url, sendWrites: true }]);
    await settle();
    expect(bundles).toHaveLength(2);
    expect(bundles[1]).toContain(url);
    await preview.stop();
  });

  it('is unavailable without a preview server', async () => {
    const platform = demoPlatform();
    const store = demoStore();
    const preview = new DevicePreview({
      platform,
      store: () => store,
      root: DRIVE_DEMO_ROOT,
      device: () => ({ id: 'd', name: 'd', width: 10, height: 10, dpr: 1, class: 'desktop' }),
      bundle: (assetUrl) => M.bundle(store, assetUrl),
    });
    expect(preview.available).toBe(false);
    await preview.start({ address: '127.0.0.1', port: 7420 });
    expect(usePreview.getState().status).toBe('error');
  });
});

describe('device preview helpers', () => {
  it('adds the token to every player file the page loads', () => {
    expect(
      devicePage('<script type="module" crossorigin src="./player/player-x.js"></script>', 'tok'),
    ).toBe('<script type="module" crossorigin src="./player/player-x.js?t=tok"></script>');
    expect(devicePage('<link href="player/a.css">', 'tok')).toBe(
      '<link href="player/a.css?t=tok">',
    );
  });

  it('names devices from their user agent', () => {
    expect(
      deviceName(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      ),
    ).toBe('Chrome on Android (Pixel 8)');
    expect(
      deviceName(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari on iPhone');
    expect(
      deviceName(
        'Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Chromium/130.0.0.0 Chrome/130.0.0.0 Safari/537.36',
      ),
    ).toBe('Chromium on Linux (ARM)');
    expect(
      deviceName(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      ),
    ).toBe('Edge on Windows');
    expect(deviceName('Mozilla/5.0 (Linux; Android 10; K) Chrome/120.0 Mobile')).toBe(
      'Chrome on Android',
    );
    expect(deviceName('')).toBe('Unknown device');
  });

  it('08.5 warns about enabled feeds on loopback addresses', () => {
    expect(isLoopbackUrl('ws://127.0.0.1:9100')).toBe(true);
    expect(isLoopbackUrl('ws://localhost:9100')).toBe(true);
    expect(isLoopbackUrl('ws://[::1]:9100')).toBe(true);
    expect(isLoopbackUrl('ws://192.168.1.10:9100')).toBe(false);
    const store = demoStore({
      [`${DRIVE_DEMO_ROOT}/data/vehicle.data.json`]: JSON.stringify({
        format: 'hmicraft.data',
        formatVersion: 1,
        id: 'ds_vehicle',
        name: 'vehicle',
        fields: {},
        feed: { url: 'ws://127.0.0.1:9100', enabled: true },
      }),
      [`${DRIVE_DEMO_ROOT}/data/media.data.json`]: JSON.stringify({
        format: 'hmicraft.data',
        formatVersion: 1,
        id: 'ds_media',
        name: 'media',
        fields: {},
        feed: { url: 'ws://localhost:9100', enabled: false },
      }),
    });
    expect(loopbackFeeds(store)).toEqual(['data.vehicle']);
  });
});
