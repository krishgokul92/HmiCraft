/**
 * The golden demo (samples/drive-demo) end to end in Play mode through the Player API, on
 * `NullRenderBackend`: the Home intro animation, tab navigation in a navigator node, push/back with
 * params, Escape, settings (locale, slider, units), the reset dialog with `overlayClosed`, the
 * speed-warning toast with its pulsing status dot, and the Vehicle page's 3D car (camera presets,
 * paint swatches, the doors clip).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { DeviceProfile } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import type { ModelInfo } from '@hmicraft/runtime-core';
import { createPlayer } from '../node';
import {
  NullRenderBackend,
  modelInfoFromMeta,
  type NullBackendOptions,
} from '@hmicraft/runtime-core';
import type { LogEntry, Player, TraceEntry } from '@hmicraft/runtime-core';
import { REPO_ROOT, buildBundle, flushAsync } from './test-utils';

const DEMO = join(REPO_ROOT, 'samples/drive-demo');
const SHELL = 'root/scr_shell@0';
const HOST = `${SHELL}/n_host`;

interface Demo {
  player: Player;
  backend: NullRenderBackend;
  traces: TraceEntry[];
  logs: LogEntry[];
}

async function loadDemo(options: NullBackendOptions = {}): Promise<Demo> {
  const { bundle } = buildBundle(DEMO);
  const backend = new NullRenderBackend(options);
  const player = createPlayer();
  const traces: TraceEntry[] = [];
  const logs: LogEntry[] = [];
  player.onTrace((e) => traces.push(e));
  player.onLog((e) => logs.push(e));
  player.load(bundle, {
    mode: 'play',
    deviceProfile: bundle.project.deviceProfiles[0] as DeviceProfile,
    locale: 'en-US',
    theme: 'night',
    seed: 0,
    backend,
    utcOffsetMinutes: () => 0,
    // P1: the drive-cycle recording of the `vehicle` sequences.
    readDataAsset: (asset) => readFileSync(join(DEMO, asset.url), 'utf8'),
  });
  await flushAsync();
  player.step(16);
  return { player, backend, traces, logs };
}

/** Center of a node's world box (root design px). */
function center(d: Demo, path: string): [number, number] {
  const q = d.player.getWorldBox(path);
  if (q === null) throw new Error(`no world box for ${path}`);
  return [(q[0][0] + q[2][0]) / 2, (q[0][1] + q[2][1]) / 2];
}

let clock = 1000;

/** Taps the center of a node, then runs one frame. */
function tap(d: Demo, path: string): void {
  const [x, y] = center(d, path);
  d.player.dispatch({ type: 'pointerDown', x, y, t: clock });
  d.player.dispatch({ type: 'pointerUp', x, y, t: clock + 40 });
  clock += 100;
  d.player.step(16);
}

/** Runs frames for `ms` of virtual time. */
function run(d: Demo, ms: number): void {
  for (let left = ms; left > 0; left -= 50) d.player.step(Math.min(50, left));
}

const hostStack = (d: Demo): readonly string[] | undefined =>
  d.player.snapshot().navigators.find((n) => n.host === HOST)?.stack;

const text = (d: Demo, path: string): unknown => d.player.getDisplayedValue(path, 'text')?.value;

const layerOf = (d: Demo, path: string, prop: string): unknown =>
  d.player.getDisplayedValue(path, prop)?.layer;

describe.skipIf(!existsSync(DEMO))('golden demo in Play mode (05 § 5.8, 03 § 3.6–3.7)', () => {
  it('Home intro: played by created, staggered, released at its end with animationEnd', async () => {
    const d = await loadDemo();
    const home = `${HOST}/scr_home@0`;
    // `created` (phase 6 of the first step) plays `intro`: its τ = 0 values show in that frame.
    expect(d.player.getDisplayedValue(`${home}/n_gauge`, 'opacity')).toEqual({
      value: 0,
      layer: 'animation',
    });
    expect(d.player.getDisplayedValue(`${home}/n_gauge`, 'scaleX')?.value).toBe(0.85);
    // Listen for its end (a trigger added by hot reload, 08 § 8.3).
    const r = d.player.applyDocChange({
      type: 'docPatch',
      docId: 'scr_home',
      ops: [
        {
          op: 'add',
          path: '/triggers/-',
          value: {
            on: 'animationEnd',
            animation: 'intro',
            do: [
              {
                action: 'log',
                message: { $bind: "'intro ' + str(event.stopped) + ' ' + str(time.ms)" },
              },
            ],
          },
        },
      ],
    });
    expect(r.ok).toBe(true);
    run(d, 300);
    // Staggered: the gauge is fading in, the theme button (from t = 400) is still at 0.
    const gauge = d.player.getDisplayedValue(`${home}/n_gauge`, 'opacity')?.value as number;
    expect(gauge).toBeGreaterThan(0.5);
    expect(gauge).toBeLessThan(1);
    expect(d.player.getDisplayedValue(`${home}/n_themeButton`, 'opacity')?.value).toBe(0);
    run(d, 650);
    // 900 ms after the start it ended (fill release): every prop shows its authored value again.
    expect(layerOf(d, `${home}/n_gauge`, 'opacity')).not.toBe('animation');
    expect(d.player.getDisplayedValue(`${home}/n_gauge`, 'scaleX')?.value).toBe(1);
    expect(layerOf(d, `${home}/n_themeButton`, 'opacity')).not.toBe('animation');
    const ended = d.logs.filter((l) => l.message.startsWith('intro '));
    expect(ended).toHaveLength(1);
    // Started at t = 16, ended in phase 7 of the step that reached τ = 900; the event follows in
    // phase 3 of the next step.
    expect(ended[0]?.message).toMatch(/^intro false \d+$/);
    expect(Number(ended[0]?.message.split(' ')[2])).toBeGreaterThan(916);
    expect(d.logs.filter((l) => l.level === 'error')).toEqual([]);
    d.player.dispose();
  });

  it('tabs, library → now playing → back, Escape, settings, reset dialog and toast', async () => {
    const d = await loadDemo();
    expect(d.player.snapshot().navigators).toEqual([
      { host: 'root', stack: [SHELL] },
      { host: HOST, stack: [`${HOST}/scr_home@0`] },
    ]);

    // Tab bar `changed` → navigate n_host (reset, fade 200 ms) to the library.
    tap(d, `${SHELL}/n_tabs/n_tab2`);
    expect(hostStack(d)).toEqual([`${HOST}/scr_library@0`]);
    run(d, 250);
    const library = `${HOST}/scr_library@0`;
    expect(d.player.snapshot().navigators.map((n) => n.host)).toEqual(['root', HOST]);

    // A list row `activated` → setData currentIndex + navigate (push, 350 ms) with params.
    tap(d, `${library}/n_list[t03]/n_root`);
    expect(d.player.getData('data.media.currentIndex')).toBe(2);
    expect(hostStack(d)).toEqual([library, `${HOST}/scr_nowPlaying@1`]);
    run(d, 400);
    const now = `${HOST}/scr_nowPlaying@1`;
    expect(text(d, `${now}/n_trackTitle`)).toBe('Amber Engines');

    // Its back button → back on the current navigator (n_host).
    tap(d, `${now}/n_back/n_root`);
    run(d, 400);
    expect(hostStack(d)).toEqual([library]);

    // Escape → back on n_host: at depth 1 it warns; after a push it pops.
    d.player.dispatch({ type: 'keyDown', key: 'Escape', t: clock });
    d.player.step(16);
    expect(d.logs.some((l) => l.level === 'warn' && l.message.includes('depth 1'))).toBe(true);
    tap(d, `${library}/n_list[t01]/n_root`);
    run(d, 400);
    expect(hostStack(d)).toEqual([library, `${HOST}/scr_nowPlaying@1`]);
    expect(text(d, `${HOST}/scr_nowPlaying@1/n_trackTitle`)).toBe('Coastal Lights');
    d.player.dispatch({ type: 'keyDown', key: 'Escape', t: clock });
    d.player.step(16);
    run(d, 400);
    expect(hostStack(d)).toEqual([library]);

    // Settings: language → setLocale; slider → setData brightness; units → setData.
    tap(d, `${SHELL}/n_tabs/n_tab4`);
    run(d, 250);
    const settings = `${HOST}/scr_settings@0`;
    expect(hostStack(d)).toEqual([settings]);
    const titleEn = text(d, `${settings}/n_title`);
    tap(d, `${settings}/n_languageControl/n_segment2`);
    expect(text(d, `${settings}/n_title`)).not.toBe(titleEn);
    tap(d, `${settings}/n_unitsControl/n_segment2`);
    expect(d.player.getData('data.settings.units')).toBe('mph');
    const rail = `${settings}/n_brightnessControl/n_rail`;
    const q = d.player.getWorldBox(rail);
    if (q === null) throw new Error('no rail');
    const y = (q[0][1] + q[2][1]) / 2;
    const x0 = q[0][0];
    const width = q[1][0] - q[0][0];
    d.player.dispatch({ type: 'pointerDown', x: x0 + width * 0.5, y, t: clock });
    d.player.dispatch({ type: 'pointerMove', x: x0 + width * 0.25, y, t: clock + 20 });
    d.player.dispatch({ type: 'pointerUp', x: x0 + width * 0.25, y, t: clock + 40 });
    clock += 100;
    d.player.step(16);
    d.player.step(16);
    // 10 + 0.25 · (100 − 10) = 32.5 → step 1 → 33 (round half away from zero).
    expect(d.player.getData('data.settings.brightness')).toBe(33);

    // Reset → openOverlay Dialog `resetDialog`; confirm → overlayClosed → data reset.
    tap(d, `${settings}/n_reset/n_root`);
    expect(d.player.snapshot().overlays).toEqual([
      { id: 'resetDialog', component: 'cmp_stdDialog', path: 'overlay:resetDialog' },
    ]);
    run(d, 250);
    // The modal dialog blocks input below: a tap there hits the backdrop, which dismisses it
    // (result null: the settings trigger does not reset anything).
    tap(d, `${settings}/n_unitsControl/n_segment1`);
    run(d, 300);
    expect(d.player.snapshot().overlays).toEqual([]);
    expect(d.player.getData('data.settings.units')).toBe('mph');
    tap(d, `${settings}/n_reset/n_root`);
    run(d, 250);
    tap(d, 'overlay:resetDialog/n_confirm');
    run(d, 300);
    expect(d.player.snapshot().overlays).toEqual([]);
    expect(d.player.getData('data.settings.brightness')).toBe(80);
    expect(d.player.getData('data.settings.units')).toBe('kmh');

    // Home: the speed warning state opens a toast (top, non-modal, autoCloseMs 3000).
    tap(d, `${SHELL}/n_tabs/n_tab1`);
    run(d, 250);
    expect(hostStack(d)).toEqual([`${HOST}/scr_home@0`]);
    d.player.setDataOverride('data.vehicle.speed', 130);
    d.player.step(16);
    d.player.step(16);
    expect(d.player.snapshot().states[`${HOST}/scr_home@0`]?.['speedMode']).toBe('warning');
    expect(d.player.snapshot().overlays.map((o) => o.id)).toEqual(['speedToast']);
    // The toast's status dot pulses (autoplay, 03 § 3.5) while it is open.
    const dot = 'overlay:speedToast/n_status';
    expect(layerOf(d, dot, 'scaleX')).toBe('animation');
    run(d, 250);
    // position top: horizontally centered at the top edge (640 px wide on 1920).
    expect(d.player.getWorldBox('overlay:speedToast/n_root')?.[0]).toEqual([640, 0]);
    const pulse = d.player.getDisplayedValue(dot, 'scaleX');
    expect(pulse?.layer).toBe('animation');
    expect(pulse?.value as number).toBeGreaterThan(1.3);
    // Non-modal: the tab bar still takes input while the toast is open.
    tap(d, `${SHELL}/n_tabs/n_tab3`);
    run(d, 250);
    expect(hostStack(d)).toEqual([`${HOST}/scr_vehicle@0`]);
    run(d, 300);
    expect(layerOf(d, dot, 'opacity')).toBe('animation');
    run(d, 2700);
    expect(d.player.snapshot().overlays).toEqual([]);

    expect(d.traces.filter((e) => e.kind === 'nav').length).toBeGreaterThan(8);
    expect(d.logs.filter((l) => l.level === 'error').map((l) => l.message)).toEqual([]);
    expect(d.backend.violations).toEqual([]);
    d.player.dispose();
  });

  it('Shell: a vertical standard TabBar on the left, the navigator node beside it (10.2 Shell)', async () => {
    const d = await loadDemo();
    expect(d.player.snapshot().states[`${SHELL}/n_tabs`]).toMatchObject({
      orientation: 'vertical',
      selection: 'tab1',
    });
    const tabs = d.player.getWorldBox(`${SHELL}/n_tabs`);
    expect([tabs?.[0], tabs?.[2]]).toEqual([
      [0, 0],
      [224, 1080],
    ]);
    const host = d.player.getWorldBox(HOST);
    expect([host?.[0], host?.[2]]).toEqual([
      [224, 0],
      [1920, 1080],
    ]);
    // The tabs are stacked top to bottom.
    const ys = [1, 2, 3, 4].map((i) => center(d, `${SHELL}/n_tabs/n_tab${i}`));
    expect(new Set(ys.map(([x]) => x)).size).toBe(1);
    expect(ys.map(([, y]) => y)).toEqual([...ys.map(([, y]) => y)].sort((a, b) => a - b));
    expect(ys.every(([x]) => x < 224)).toBe(true);
    d.player.dispose();
  });

  it('Global: the speed-warning toast opens on every page, not only Home (10.2 Global)', async () => {
    const d = await loadDemo();
    for (const [tab, page] of [
      [2, 'scr_library'],
      [3, 'scr_vehicle'],
      [4, 'scr_settings'],
      [1, 'scr_home'],
    ] as const) {
      tap(d, `${SHELL}/n_tabs/n_tab${tab}`);
      run(d, 250);
      expect(hostStack(d)).toEqual([`${HOST}/${page}@0`]);
      d.player.setDataOverride('data.vehicle.speed', 130);
      d.player.step(16);
      d.player.step(16);
      expect(d.player.snapshot().states[SHELL]?.['speedMode']).toBe('warning');
      expect(
        d.player.snapshot().overlays.map((o) => o.id),
        page,
      ).toEqual(['speedToast']);
      // Back under the limit: the toast closes by itself (autoCloseMs 3000).
      d.player.setDataOverride('data.vehicle.speed', 60);
      run(d, 3300);
      expect(d.player.snapshot().states[SHELL]?.['speedMode']).toBe('normal');
      expect(d.player.snapshot().overlays).toEqual([]);
    }
    expect(d.player.snapshot().states[`${HOST}/scr_home@0`]?.['speedMode']).toBe('normal');
    expect(d.logs.filter((l) => l.level === 'error').map((l) => l.message)).toEqual([]);
    d.player.dispose();
  });

  it('Home: the gear indicator follows data.vehicle.gear, from the speed or the recorded lever', async () => {
    const d = await loadDemo();
    const home = `${HOST}/scr_home@0`;
    const gearState = (): unknown => d.player.snapshot().states[home]?.['gear'];
    // The sine speed starts at 0: the car stands in P.
    expect(d.player.getData('data.vehicle.gear')).toBe('P');
    expect(gearState()).toBe('P');
    run(d, 1000);
    // Moving: the shell's gear group switches to D and writes data.vehicle.gear.
    expect(d.player.snapshot().states[SHELL]?.['gear']).toBe('D');
    expect(d.player.getData('data.vehicle.gear')).toBe('D');
    expect(gearState()).toBe('D');
    run(d, 300);
    expect(layerOf(d, `${home}/n_gearD`, 'color')).toBe('state');
    expect(layerOf(d, `${home}/n_gearP`, 'color')).not.toBe('state');

    // The drive cycle's lever: P → R → N → D at the start of the next loop (t = 120 s + 2.5–3.5 s).
    d.player.setDataOverride('data.settings.speedSource', 'cycle');
    run(d, 120_000 - 1300);
    const seen: unknown[] = [];
    for (let i = 0; i < 50; i++) {
      d.player.step(100);
      const g = d.player.getData('data.vehicle.gear');
      if (seen.at(-1) !== g) seen.push(g);
    }
    expect(seen).toEqual(['P', 'R', 'N', 'D']);
    expect(gearState()).toBe('D');
    expect(d.logs.filter((l) => l.level === 'error').map((l) => l.message)).toEqual([]);
    d.player.dispose();
  });

  const CAR_GLB = join(DEMO, 'assets/models/car.glb');
  const CAR_SCENE = join(DEMO, 'scenes/car.scene3d.json');

  /**
   * The car's `ModelInfo` for the null backend: names from the asset meta, clip durations from
   * the glTF itself (the input accessors' max, in seconds).
   */
  function carInfo(): ModelInfo {
    const meta = JSON.parse(readFileSync(`${CAR_GLB}.meta.json`, 'utf8')) as Record<
      string,
      unknown
    >;
    const glb = readFileSync(CAR_GLB);
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')) as {
      animations?: { name?: string; samplers: { input: number }[] }[];
      accessors: { max?: number[] }[];
    };
    const clips = (json.animations ?? []).map((a, i) => ({
      name: a.name ?? `animation_${i}`,
      durationMs: Math.max(...a.samplers.map((x) => json.accessors[x.input]?.max?.[0] ?? 0)) * 1000,
    }));
    return { ...modelInfoFromMeta(meta), clips };
  }

  /** The value a state of the car scene overrides (the first override of that state). */
  function sceneState(group: string, state: string): unknown {
    const doc = JSON.parse(readFileSync(CAR_SCENE, 'utf8')) as {
      stateGroups: { name: string; states: { name: string; overrides: { value: unknown }[] }[] }[];
    };
    return doc.stateGroups.find((g) => g.name === group)?.states.find((st) => st.name === state)
      ?.overrides[0]?.value;
  }

  it.skipIf(!existsSync(CAR_GLB) || !existsSync(CAR_SCENE))(
    'Vehicle: camera presets, paint swatches and the doors clip drive the 3D car (05 § 5.12)',
    async () => {
      const info = carInfo();
      const front = sceneState('view', 'front') as number[];
      const side = sceneState('view', 'side') as number[];
      const red = sceneState('paint', 'red');
      const blue = sceneState('paint', 'blue');
      const door = info.clips.find((c) => c.name === 'DoorsOpen')?.durationMs ?? 0;
      expect(door).toBeGreaterThan(0);
      const d = await loadDemo({ models: { ast_carGlb: info } });
      tap(d, `${SHELL}/n_tabs/n_tab3`);
      run(d, 250);
      const vehicle = `${HOST}/scr_vehicle@0`;
      const vp = `${vehicle}/n_viewport`;
      const car = `${vp}/n_car`;
      const cam = `${vp}/n_cam`;
      expect(hostStack(d)).toEqual([vehicle]);
      expect(d.player.getDisplayedValue(car, 'asset')?.value).toBe('ast_carGlb');
      expect(d.player.getModelInfo(car)?.clips).toEqual(info.clips);
      expect(d.player.snapshot().states[vp]).toEqual({ view: 'front', paint: 'red' });
      const view = d.player.getView3d(vp);
      expect(view?.viewport.width).toBe(960);
      expect(view?.viewport.height).toBe(540);
      // Idle: the viewport (onDemand) does not draw again.
      expect(d.player.step(16).redraw3d).toBeUndefined();

      // Camera presets: segmented control `changed` → setState view (target n_viewport), 600 ms.
      tap(d, `${vehicle}/n_cameraPresets/n_segment2`);
      expect(d.player.snapshot().states[vp]?.['view']).toBe('side');
      const mid = d.player.step(16);
      expect(mid.redraw3d).toEqual([vp]);
      run(d, 250);
      const pos = d.player.getDisplayedValue(cam, 'position')?.value as number[];
      // On its way from the front preset to the side preset.
      expect(pos[2]).toBeLessThan(front[2] as number);
      expect(pos[2]).toBeGreaterThan(side[2] as number);
      run(d, 400);
      expect(d.player.getDisplayedValue(cam, 'position')).toEqual({
        value: side,
        layer: 'state',
      });
      expect(d.player.step(16).redraw3d).toBeUndefined();

      // Paint swatches: setState paint (target n_viewport) on material.Paint.baseColor, 400 ms.
      tap(d, `${vehicle}/n_swatch2`);
      run(d, 200);
      const paint = d.player.getDisplayedValue(car, 'material.Paint.baseColor');
      expect(paint?.layer).toBe('state');
      expect(paint?.value).not.toBe(red);
      expect(paint?.value).not.toBe(blue);
      run(d, 250);
      expect(d.player.getDisplayedValue(car, 'material.Paint.baseColor')).toEqual({
        value: blue,
        layer: 'state',
      });

      // Doors: the toggle plays DoorsOpen forward; tapped again it reverses from where it is.
      const clip = (): { timeMs: number | null; finished: boolean } | undefined =>
        d.player.snapshot().clips?.[car]?.[0];
      tap(d, `${vehicle}/n_doors/n_root`);
      run(d, door / 2);
      const half = clip()?.timeMs ?? 0;
      expect(half).toBeGreaterThan(door / 4);
      expect(half).toBeLessThan(door);
      tap(d, `${vehicle}/n_doors/n_root`);
      const after = clip()?.timeMs ?? 0;
      // No jump: it continues from about where it was, now going back.
      expect(Math.abs(after - half)).toBeLessThanOrEqual(50);
      run(d, door);
      expect(clip()).toEqual({ clip: 'DoorsOpen', timeMs: 0, weight: 1, finished: true });
      // Opened all the way and held there (clampWhenFinished).
      tap(d, `${vehicle}/n_doors/n_root`);
      run(d, door + 100);
      expect(clip()).toEqual({ clip: 'DoorsOpen', timeMs: door, weight: 1, finished: true });
      expect(d.player.step(16).redraw3d).toBeUndefined();

      expect(d.logs.filter((l) => l.level !== 'info')).toEqual([]);
      expect(d.backend.violations).toEqual([]);
      d.player.dispose();
    },
  );

  it.skipIf(!existsSync(CAR_GLB) || !existsSync(CAR_SCENE))(
    'Vehicle (P1): orbit the car, a preset brings it back; tapping a door toggles the doors and the toggle follows',
    async () => {
      const info = carInfo();
      const front = sceneState('view', 'front') as number[];
      const door = info.clips.find((c) => c.name === 'DoorsOpen')?.durationMs ?? 0;
      // Synthetic part geometry (the car faces +Z; DoorL is on +X, 02 § 2.14 demo car).
      const d = await loadDemo({
        models: { ast_carGlb: info },
        partBoxes: {
          ast_carGlb: {
            Body: { min: [-0.85, 0, -2.3], max: [0.85, 1.4, 2.3] },
            DoorL: { min: [0.85, 0.3, -0.6], max: [0.95, 1.2, 1.0] },
            DoorR: { min: [-0.95, 0.3, -0.6], max: [-0.85, 1.2, 1.0] },
          },
        },
      });
      tap(d, `${SHELL}/n_tabs/n_tab3`);
      run(d, 250);
      const vehicle = `${HOST}/scr_vehicle@0`;
      const vp = `${vehicle}/n_viewport`;
      const car = `${vp}/n_car`;
      const cam = `${vp}/n_cam`;
      const [cx, cy] = center(d, vp);

      // Orbit: a drag on the viewport turns the camera (runtime layer, above the view state).
      d.player.dispatch({ type: 'pointerDown', x: cx, y: cy, t: clock });
      d.player.dispatch({ type: 'pointerMove', x: cx + 120, y: cy, t: clock + 30 });
      d.player.dispatch({ type: 'pointerUp', x: cx + 120, y: cy, t: clock + 600 });
      clock += 1000;
      d.player.step(16);
      run(d, 2000);
      const orbited = d.player.getDisplayedValue(cam, 'position');
      expect(orbited?.layer).toBe('runtime');
      expect(orbited?.value).not.toEqual(front);
      // The same preset again: resetProperty lets the orbit go, back to the front view in 600 ms.
      tap(d, `${vehicle}/n_cameraPresets/n_segment1`);
      run(d, 700);
      expect(d.player.getDisplayedValue(cam, 'position')).toEqual({ value: front, layer: 'state' });

      // A tap on a door (found with pick3d) toggles data.vehicle.doorsOpen and the clip.
      let at: [number, number] | null = null;
      for (let y = cy - 200; y < cy + 200 && at === null; y += 8) {
        for (let x = cx - 400; x < cx + 400; x += 8) {
          if (d.player.pick3d(x, y)[0] === `${car}#DoorL`) {
            at = [x, y];
            break;
          }
        }
      }
      expect(at).not.toBeNull();
      const [x, y] = at as [number, number];
      d.player.dispatch({ type: 'pointerDown', x, y, t: clock });
      d.player.dispatch({ type: 'pointerUp', x, y, t: clock + 40 });
      clock += 100;
      d.player.step(16);
      expect(d.player.getData('data.vehicle.doorsOpen')).toBe(true);
      run(d, door + 100);
      expect(d.player.snapshot().clips?.[car]?.[0]).toEqual({
        clip: 'DoorsOpen',
        timeMs: door,
        weight: 1,
        finished: true,
      });
      // The toggle shows the data; tapping it closes the doors again.
      expect(d.player.snapshot().states[`${vehicle}/n_doors`]?.['value']).toBe('on');
      tap(d, `${vehicle}/n_doors/n_root`);
      expect(d.player.getData('data.vehicle.doorsOpen')).toBe(false);
      run(d, door + 100);
      expect(d.player.snapshot().clips?.[car]?.[0]?.timeMs).toBe(0);
      expect(d.player.snapshot().states[`${vehicle}/n_doors`]?.['value']).toBe('off');

      expect(d.logs.filter((l) => l.level !== 'info')).toEqual([]);
      expect(d.backend.violations).toEqual([]);
      d.player.dispose();
    },
  );
});
