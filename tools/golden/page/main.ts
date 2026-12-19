/**
 * The golden page: loads one fixture project (`?fixture=<name>`) from the runner's server, builds
 * its bundle with `@hmicraft/model`, plays it with the engine (its logic, `@hmicraft/logic-native`,
 * and its drawing, `@hmicraft/renderer-native`) at the device size and DPR 1, steps virtual time
 * as the fixture says, waits for every asset and font, draws one frame and resolves
 * `window.__goldenDone`.
 *
 * Determinism: no requestAnimationFrame loop (time only moves through `player.step`), a fixed
 * wall clock for `time.now`, UTC for `formatTime`, a fixed seed.
 */
import { loadNativeLogic } from '@hmicraft/logic-native';
import { NATIVE_LOGIC_FILES } from '@hmicraft/logic-native/files';
import { buildBundle, loadProject } from '@hmicraft/model';
import { createNativeBackend } from '@hmicraft/renderer-native';
import { NATIVE_ENGINE_FILES } from '@hmicraft/renderer-native/files';
import type { AssetInfo, ControlCommand, InputEvent, Player } from '@hmicraft/runtime-core';
import { createValidator, type DeviceProfile } from '@hmicraft/schema';

/** `fixture.json` fields the page uses (the runner documents all of them). */
interface FixtureSettings {
  mode?: 'design' | 'play';
  deviceProfile?: string | DeviceProfile;
  locale?: string;
  theme?: string;
  rootDocId?: string;
  seed?: number;
  /** `dt` of each `step` after loading, ms. */
  steps?: number[];
  /** Host calls before a step (1-based), as in conformance `script.json`. */
  calls?: { beforeStep: number; call: string; args: unknown[] }[];
  /** Input events before a step (1-based). */
  inputs?: { beforeStep: number; event: InputEvent }[];
  /** Canvas clear color. Default black, like the player. */
  background?: string;
  antialias?: boolean;
  /** Canvas px per design px. Default 1. Other values show enlarged, pixel by pixel. */
  resolution?: number;
  /** Expected asset failures etc.: do not fail the fixture on errors. */
  allowErrors?: boolean;
}

interface Manifest {
  name: string;
  fixture: FixtureSettings;
  documents: { path: string; text: string }[];
}

export interface GoldenResult {
  ok: boolean;
  width: number;
  height: number;
  errors: string[];
  logs: string[];
  /** Milliseconds: load (bundle + player), assets (until settled), total. */
  timings: { load: number; assets: number; total: number };
}

declare global {
  interface Window {
    __goldenDone?: Promise<GoldenResult>;
  }
}

/** `time.now` in every fixture: 2026-01-15 09:41:00 UTC. */
const FIXED_EPOCH = Date.UTC(2026, 0, 15, 9, 41, 0);

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

function hostCall(player: Player, call: string, args: unknown[]): void {
  switch (call) {
    case 'setDataOverride':
      player.setDataOverride(String(args[0]), args[1] ?? null);
      return;
    case 'setTheme':
      player.setTheme(String(args[0]));
      return;
    case 'setLocale':
      player.setLocale(String(args[0]));
      return;
    case 'control':
      player.control(args[0] as ControlCommand);
      return;
    case 'pinState':
      player.pinState(String(args[0]), String(args[1]), (args[2] as string | null) ?? null);
      return;
    case 'resetRoot':
      player.resetRoot(String(args[0]));
      return;
    case 'scrubAnimation':
      player.scrubAnimation(String(args[0]), String(args[1]), (args[2] as number | null) ?? null);
      return;
    default:
      throw new Error(`Unknown host call ${call}`);
  }
}

async function run(): Promise<GoldenResult> {
  const t0 = performance.now();
  const errors: string[] = [];
  const logs: string[] = [];
  const query = new URLSearchParams(location.search);
  const name = query.get('fixture') ?? '';
  const base = `/fixtures/${encodeURIComponent(name)}/`;
  const response = await fetch(`${base}__manifest`);
  if (!response.ok) throw new Error(`No fixture ${name} (HTTP ${response.status})`);
  const manifest = (await response.json()) as Manifest;
  const fx = manifest.fixture;

  // ---- project: load, validate (layers 1–2), bundle
  const loaded = loadProject(manifest.documents);
  for (const p of loaded.problems) {
    if (p.severity === 'error') errors.push(`load ${p.file ?? ''}: ${p.code} ${p.message}`);
  }
  const validator = createValidator();
  for (const doc of loaded.store.listDocs()) {
    for (const p of validator.validate(doc.data)) {
      if (p.severity === 'error')
        errors.push(`schema ${doc.path}${p.path}: ${p.code} ${p.message}`);
    }
  }
  const project = loaded.store.listDocs('project')[0]?.data as Record<string, unknown> | undefined;
  if (project === undefined) throw new Error('The fixture has no project.hmc.json');
  const profiles = (project['deviceProfiles'] as DeviceProfile[] | undefined) ?? [];
  const profile: DeviceProfile | undefined =
    typeof fx.deviceProfile === 'object'
      ? fx.deviceProfile
      : (profiles.find((p) => p.id === fx.deviceProfile) ?? profiles[0]);
  if (profile === undefined) throw new Error('The fixture has no device profile');
  // `?size=<w>x<h>`: another screen size.
  const size = /^(\d+)x(\d+)$/.exec(query.get('size') ?? '');
  const device: DeviceProfile =
    size === null ? profile : { ...profile, width: Number(size[1]), height: Number(size[2]) };
  // `?root=<doc id>`: another document than the fixture's, as the canvas shows it.
  const rootDocId = query.get('root') ?? fx.rootDocId;
  const bundle = buildBundle(loaded.store, {
    assetUrl: (doc) => base + doc.path.replace(/\.meta\.json$/, ''),
  });

  // ---- drawing at the device size, DPR 1
  const width = device.width;
  const height = device.height;
  const canvas = document.createElement('canvas');
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  if (fx.resolution !== undefined) canvas.style.imageRendering = 'pixelated';
  document.body.append(canvas);
  const options = {
    canvas,
    width,
    height,
    resolution: fx.resolution ?? 1,
    background: fx.background ?? '#000000',
    antialias: fx.antialias ?? true,
    autoDensity: false,
    missingImage: 'checkerboard' as const,
    logger: { warn: (message: string) => logs.push(`backend warn: ${message}`) },
  };
  const backend = await createNativeBackend({ ...options, files: NATIVE_ENGINE_FILES });
  const pending = new Set<Promise<AssetInfo>>();
  const loadAsset = backend.loadAsset.bind(backend);
  backend.loadAsset = (asset) => {
    const p = loadAsset(asset);
    pending.add(p);
    void p
      .then(
        (info) => {
          if (!info.ok) errors.push(`asset ${asset.id}: ${info.error ?? 'failed'}`);
        },
        (e: unknown) => errors.push(`asset ${asset.id}: ${String(e)}`),
      )
      .finally(() => pending.delete(p));
    return p;
  };

  // ---- player
  const player = (await loadNativeLogic(NATIVE_LOGIC_FILES.wasm)).createPlayer();
  const step = (dt: number): void => {
    player.step(dt);
  };
  player.onLog((e) => {
    logs.push(`${e.level}: ${e.message}`);
    if (e.level === 'error') errors.push(`runtime: ${e.message}`);
  });
  player.setClock(() => FIXED_EPOCH);
  player.load(bundle, {
    mode: fx.mode ?? 'design',
    deviceProfile: device,
    locale: fx.locale ?? String(project['defaultLocale'] ?? 'en-US'),
    theme: fx.theme ?? String(project['defaultTheme'] ?? 'day'),
    seed: fx.seed ?? 0,
    backend,
    ...(rootDocId !== undefined ? { rootDocId } : {}),
    utcOffsetMinutes: () => 0,
  });
  const tLoad = performance.now();

  /** Steps with dt 0 until no asset load is pending (loads may start more loads). */
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 100; round++) {
      step(0);
      if (pending.size === 0) {
        await document.fonts.ready;
        if (pending.size === 0) return;
      }
      await Promise.allSettled([...pending]);
    }
    throw new Error('Asset loads did not settle');
  };
  await settle();
  const tAssets = performance.now();

  const steps = fx.steps ?? [];
  for (let i = 0; i < steps.length; i++) {
    for (const c of fx.calls ?? []) if (c.beforeStep === i + 1) hostCall(player, c.call, c.args);
    for (const input of fx.inputs ?? [])
      if (input.beforeStep === i + 1) player.dispatch(input.event);
    step(steps[i] ?? 0);
  }
  await settle();
  // Pictures that replace those of a 3D model load on their own.
  if (query.has('record')) await new Promise((resolve) => setTimeout(resolve, 250));
  // Present the final frame: draw it, then let the compositor pick it up.
  step(0);
  await nextFrame();
  await nextFrame();

  return {
    ok: errors.length === 0 || fx.allowErrors === true,
    width,
    height,
    errors,
    logs,
    timings: {
      load: Math.round(tLoad - t0),
      assets: Math.round(tAssets - tLoad),
      total: Math.round(performance.now() - t0),
    },
  };
}

window.__goldenDone = run().catch((e: unknown) => ({
  ok: false,
  width: 0,
  height: 0,
  errors: [`page: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`],
  logs: [],
  timings: { load: 0, assets: 0, total: 0 },
}));
