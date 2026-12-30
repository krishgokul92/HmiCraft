/**
 * 07 § 7.15, 08 § 8.3 the in-vehicle view: a run with a further display (`init.companions`). Both show
 * the same project, in the same frame, with the same data, theme and controls.
 */
import {
  EditorEndpoint,
  PlayerEndpoint,
  createMemoryPair,
  type DisplayLightPayload,
  type InitPayload,
  type LookPayload,
  type VehiclePayload,
} from '@hmicraft/protocol';
import { createPlayer } from '@hmicraft/logic-native/node';
import { NullRenderBackend, type Player } from '@hmicraft/runtime-core';
import { bundle, node, project, screen } from '@hmicraft/runtime-core/test-utils';
import type { DeviceProfile } from '@hmicraft/schema';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PlayerSession, type OverlayState, type SessionView } from './session';

const CAPS = {
  webgl2: true,
  maxTextureSize: 8192,
  renderer: 'null',
  dpr: 1,
  screen: [1280, 720] as const,
  touch: false,
};

const device = (name: string, width: number, height: number): DeviceProfile => ({
  id: `dev_${name}`,
  name,
  width,
  height,
  class: 'embedded',
});

const dataDoc = (id: string, name: string, fields: object) => ({
  format: 'hmicraft.data',
  formatVersion: 1,
  id,
  name,
  fields,
});
const field = (value: string): object => ({ kind: 'value', type: 'string', value });
const mode = (id: string): Record<string, unknown> =>
  node(id, 'text', { x: 10, y: 10, width: 200, height: 40, text: { $bind: 'data.car.mode' } });
const button = (id: string, x: number, actions: unknown[]): Record<string, unknown> => ({
  ...node(id, 'rect', { x, y: 100, width: 80, height: 40 }),
  triggers: [{ on: 'click', do: actions }],
});

const CENTER_SCREEN = screen(
  'scr_center',
  node('n_center', 'group', {}, [
    mode('n_centerMode'),
    button('n_sport', 100, [{ action: 'setData', path: 'data.car.mode', value: 'sport' }]),
    button('n_day', 300, [{ action: 'setTheme', theme: 'night' }]),
  ]),
);
const projectWith = (fields: object = {}) =>
  bundle(
    [
      dataDoc('ds_car', 'car', { mode: field('normal'), ...fields }),
      screen('scr_cluster', node('n_cluster', 'group', {}, [mode('n_clusterMode')])),
      CENTER_SCREEN,
    ],
    { project: project({ startScreen: 'scr_cluster' }) },
  );

class View implements SessionView {
  overlays: OverlayState[] = [];
  setOptions(): void {}
  setOverlays(o: OverlayState): void {
    this.overlays.push(o);
  }
  setPerf(): void {}
  showError(): void {}
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setup(companions: InitPayload['companions'], fields?: object) {
  const [editorPort, playerPort] = createMemoryPair();
  const editor = new EditorEndpoint(editorPort, { getDoc: () => undefined, helloTimeoutMs: 0 });
  const endpoint = new PlayerEndpoint(playerPort);
  const views = [new View(), new View()];
  const backends: { display: number; device: DeviceProfile; backend: NullRenderBackend }[] = [];
  const vehicle: VehiclePayload[] = [];
  const players: Player[] = [];
  let clock = 0;
  const session = new PlayerSession(endpoint, {
    createBackend: (d, _extras, display) => {
      const backend = new NullRenderBackend();
      backends.push({ display, device: d, backend });
      return Promise.resolve(backend);
    },
    createPlayer: () => {
      const player = createPlayer();
      players.push(player);
      return Promise.resolve(player);
    },
    now: () => clock,
    wallClock: () => 1_700_000_000_000,
    objectUrls: { create: () => 'blob:x', revoke: () => undefined },
    fetchJson: () => Promise.reject(new Error('no network in tests')),
    view: views[0]!,
    companionView: (display) => views[display]!,
    vehicle: (p) => vehicle.push(p),
    picture: (display, width, height) =>
      display < backends.length
        ? { width, height, pixels: new Uint8Array(width * height * 4).fill(display + 1).buffer }
        : null,
  });
  const init: InitPayload = {
    bundle: projectWith(fields) as unknown as NonNullable<InitPayload['bundle']>,
    deviceProfile: device('cluster', 1920, 720),
    startScreen: 'scr_cluster',
    locale: 'en-US',
    theme: 'day',
    seed: 1,
    ...(companions ? { companions } : {}),
  };
  return {
    editor,
    endpoint,
    session,
    views,
    backends,
    vehicle,
    players,
    start: async () => {
      session.start(CAPS);
      await editor.init(init);
    },
    frame: async (n = 1) => {
      for (let i = 0; i < n; i++) {
        clock += 16;
        session.frame(clock);
        await settle();
      }
    },
  };
}

const CENTER = [{ deviceProfile: device('center', 1920, 1200), startScreen: 'scr_center' }];

describe('07.15 a run with two displays', () => {
  let s: ReturnType<typeof setup>;
  afterEach(() => {
    s.session.dispose();
    s.editor.close();
  });

  const texts = async (): Promise<unknown[]> => {
    const snap = await s.editor.getSnapshot({
      includeValues: ['root/scr_cluster@0/n_clusterMode', 'root/scr_center@0/n_centerMode'],
      includeData: ['data.car.mode'],
    });
    return [
      snap.data?.['data.car.mode'],
      ...Object.values(snap.values).map((v) => (v['text'] as { value: unknown }).value),
    ];
  };
  const click = (x: number, y: number, display: number): void => {
    const at = { pointerId: 1, pointerType: 'mouse' as const, x, y, t: 0 };
    s.session.input({ type: 'pointerDown', button: 0, ...at }, display);
    s.session.input({ type: 'pointerUp', button: 0, ...at }, display);
  };

  it('says which texts each display shows', async () => {
    s = setup(CENTER);
    await s.start();
    await s.frame(2);
    const { displays } = await s.editor.getTexts();
    expect(displays.map((d) => d.map((t) => [t.path, t.text, t.size, t.family]))).toEqual([
      [['root/scr_cluster@0/n_clusterMode', 'normal', 16, 'Inter']],
      [['root/scr_center@0/n_centerMode', 'normal', 16, 'Inter']],
    ]);
  });

  it('each display has a backend and a screen of its own', async () => {
    s = setup(CENTER);
    await s.start();
    expect(s.backends.map((b) => [b.display, b.device.height]).sort()).toEqual([
      [0, 720],
      [1, 1200],
    ]);
    expect(s.session.companionDevices.map((d) => d.name)).toEqual(['center']);
    await s.frame();
    expect(await texts()).toEqual(['normal', 'normal', 'normal']);
  });

  it('a touch goes to its display, and what it changes is seen on both', async () => {
    s = setup(CENTER);
    await s.start();
    await s.frame();
    click(140, 120, 0);
    await s.frame(2);
    expect(await texts()).toEqual(['normal', 'normal', 'normal']);
    click(140, 120, 1);
    await s.frame(2);
    expect(await texts()).toEqual(['sport', 'sport', 'sport']);
    // A display that is not there.
    expect(() => click(140, 120, 7)).not.toThrow();
  });

  it('a theme that one display chooses is the theme of both', async () => {
    s = setup(CENTER);
    await s.start();
    await s.frame();
    const themes = (): (string | undefined)[] => s.players.map((p) => p.snapshot().theme);
    expect(themes()).toEqual(['day', 'day']);
    click(340, 120, 1);
    await s.frame(2);
    expect(themes()).toEqual(['night', 'night']);
    s.editor.setOptions({ theme: 'day' });
    await s.frame();
    expect(themes()).toEqual(['day', 'day']);
  });

  it('the editor tells where the displays are, and gets their pictures', async () => {
    s = setup(CENTER);
    const seen = { displays: [null, null], light: true };
    const loading = s.start();
    s.editor.vehicle(seen);
    await Promise.resolve();
    // At once, not when the prototype has loaded: it starts in its place.
    expect(s.vehicle).toEqual([seen]);
    expect(s.session.status).not.toBe('running');
    await loading;
    s.editor.vehicle(null);
    await settle();
    expect(s.vehicle).toEqual([seen, null]);
    const picture = await s.editor.getPicture({ display: 1, width: 4, height: 2 });
    expect([picture.width, picture.height]).toEqual([4, 2]);
    expect([...new Uint8Array(picture.pixels)]).toEqual(Array(32).fill(2));
    const none = await s.editor.getPicture({ display: 5, width: 4, height: 2 });
    expect(none.width).toBe(0);
  });

  it('light and looking around go to the editor', async () => {
    s = setup(CENTER);
    await s.start();
    const light: DisplayLightPayload[] = [];
    const looks: LookPayload[] = [];
    s.editor.on('displayLight', (p) => light.push(p));
    s.editor.on('look', (p) => looks.push(p));
    s.endpoint.displayLight({ colors: [[0.1, 0.2, 0.3]] });
    s.endpoint.look({ kind: 'drag', dx: 4, dy: -2 });
    await settle();
    expect(light).toEqual([{ colors: [[0.1, 0.2, 0.3]] }]);
    expect(looks).toEqual([{ kind: 'drag', dx: 4, dy: -2 }]);
  });

  it('leaves out further displays that make no sense', async () => {
    s = setup([
      { deviceProfile: device('none', 0, 0), startScreen: 'scr_center' },
      null as never,
      ...CENTER,
    ]);
    await s.start();
    expect(s.session.companionDevices.map((d) => d.name)).toEqual(['center']);
  });

  describe('that runs another project', () => {
    const wave = { kind: 'signal', type: 'number', wave: 'saw', min: 0, max: 100, periodMs: 1000 };
    const other = () => [
      {
        ...CENTER[0]!,
        bundle: bundle(
          [
            dataDoc('ds_car', 'car', { mode: field('eco'), speed: { ...wave, max: 9000 } }),
            dataDoc('ds_radio', 'radio', { station: field('one') }),
            CENTER_SCREEN,
          ],
          { project: project({ startScreen: 'scr_center', themes: ['night'] }) },
        ) as never,
      },
    ];

    it('both show the same values of the data they share', async () => {
      s = setup(other(), { speed: wave });
      await s.start();
      await s.frame(5);
      const [first, second] = s.players;
      expect(second!.getData('data.car.mode')).toBe('normal');
      const [a, b] = [first!, second!].map((p) => p.getData('data.car.speed') as number);
      expect(a).toBeGreaterThan(0);
      // One frame behind.
      expect(Math.abs(a! - b!)).toBeLessThan(5);
      click(140, 120, 1);
      await s.frame(3);
      expect(first!.getData('data.car.mode')).toBe('sport');
      expect(second!.getData('data.car.mode')).toBe('sport');
      expect(first!.getData('data.radio.station')).toBeUndefined();
    });

    it('it has its own themes, and hears of no change in the first project', async () => {
      s = setup(other());
      await s.start();
      const themes = (): (string | undefined)[] => s.players.map((p) => p.snapshot().theme);
      expect(themes()).toEqual(['day', 'night']);
      s.editor.setOptions({ theme: 'night' });
      await s.frame();
      expect(themes()).toEqual(['night', 'night']);
      s.editor.setOptions({ theme: 'day' });
      await s.frame();
      expect(themes()).toEqual(['day', 'night']);
      const changes = vi.spyOn(s.players[1]!, 'applyDocChange');
      s.editor.queuePatches([{ docId: 'scr_center', path: '/name', op: 'replace', value: 'X' }]);
      await new Promise((done) => setTimeout(done, 60));
      expect(changes).not.toHaveBeenCalled();
    });

    it('its texts can be measured, but its nodes are not picked', async () => {
      s = setup(other());
      await s.start();
      await s.frame(2);
      const { displays } = await s.editor.getTexts();
      expect(displays[1]!.map((t) => t.text)).toEqual(['normal']);
      const picked: unknown[] = [];
      s.editor.on('picked', (p) => picked.push(p));
      s.editor.setOptions({ inspect: true });
      await settle();
      click(140, 120, 1);
      await settle();
      expect(picked).toEqual([]);
      click(140, 120, 0);
      await settle();
      expect(picked).toHaveLength(1);
      const snap = await s.editor.getSnapshot({
        includeValues: ['root/scr_center@0/n_centerMode'],
      });
      expect(snap.values).toEqual({});
    });
  });

  it('without further displays it is one display, as ever', async () => {
    s = setup(undefined);
    await s.start();
    await s.frame();
    expect(s.backends).toHaveLength(1);
    expect(s.session.companionDevices).toEqual([]);
  });
});
