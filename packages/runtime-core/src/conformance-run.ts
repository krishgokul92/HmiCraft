/**
 * Conformance suite runner (09 § 9.5): runs one fixture under `conformance/` with a player, builds
 * its bundle (without `@hmicraft/model`), runs its script on `NullRenderBackend` and compares the
 * result with `expected.json`. The fixture format is documented in `conformance/README.md`. Today's
 * logic runs it in `conformance.test.ts`, the native logic in `@hmicraft/logic-native`.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { createValidator, type DeviceProfile } from '@hmicraft/schema';

import type { Bounds3D, BundleAsset, ModelInfo } from './backend';
import { checkBackendNodes, compare, projectLog, projectTrace } from './conformance-rules';
import type { FeedConnection, FeedEvents, FeedState, FeedTransport } from './feed';
import { NullRenderBackend, type NullNode } from './null-backend';
import type {
  CanFrameData,
  ControlCommand,
  DocChange,
  EditorCamera3D,
  EditorLook3D,
  FrameStats,
  InputEvent,
  LogEntry,
  Player,
  TraceEntry,
} from './player';
import { CONFORMANCE_DIR, SPEC_DIR, buildBundle, flushAsync, readJson } from './test-utils';

export interface FixtureMeta {
  sections: string[];
  description: string;
  mode: 'design' | 'play';
  /** Id of one of the project's device profiles, or an inline profile. */
  deviceProfile: string | DeviceProfile;
  locale?: string;
  theme?: string;
  rootDocId?: string;
  seed?: number;
  /** How the expected values were derived (not read by the runner). */
  notes?: string;
  /**
   * `NullRenderBackend` options (3D: what model assets contain; failing assets; part boxes for
   * picking).
   */
  backend?: {
    models?: Record<string, ModelInfo>;
    failAssets?: string[];
    partBoxes?: Record<string, Record<string, Bounds3D>>;
  };
}

interface Script {
  /** `dt` of each step, ms. */
  steps: number[];
  /** Timestamped input (M3). Dispatched before the step whose time range reaches `t`. */
  inputs: InputEvent[];
  /** Document changes applied before a step (1-based). */
  changes?: { beforeStep: number; change: DocChange }[];
  /**
   * Host calls made before a step (1-based), after that step's document changes and before its
   * input: `setDataOverride(path, value)`, `setTheme(name)`, `setLocale(name)`,
   * `control(command)`, `pinState(instancePath, group, state)`, `resetRoot(screenId)`,
   * `scrubAnimation(instancePath, name, tMs)`, the 3D design calls, `setDeviceProfile(profile)`,
   * `simulate(on)` and `reloadAsset(asset)` (the runner lets the reload settle before the step).
   */
  calls?: HostCall[];
}

type HostCall =
  | { beforeStep: number; call: 'setDataOverride'; args: [string, unknown] }
  | { beforeStep: number; call: 'setTheme' | 'setLocale'; args: [string] }
  | { beforeStep: number; call: 'control'; args: [ControlCommand] }
  | { beforeStep: number; call: 'pinState'; args: [string, string, string | null] }
  | { beforeStep: number; call: 'resetRoot'; args: [string] }
  | { beforeStep: number; call: 'scrubAnimation'; args: [string, string, number | null] }
  | { beforeStep: number; call: 'setEditorCamera'; args: [EditorCamera3D | null] }
  | { beforeStep: number; call: 'setEditorAids'; args: [{ grid?: boolean; axes?: boolean }] }
  | { beforeStep: number; call: 'setEditorLook'; args: [EditorLook3D | null] }
  | { beforeStep: number; call: 'previewClip'; args: [string, string | null] }
  | { beforeStep: number; call: 'setDeviceProfile'; args: [DeviceProfile] }
  | { beforeStep: number; call: 'reloadAsset'; args: [BundleAsset] }
  | { beforeStep: number; call: 'canFrame'; args: [CanFrameData] }
  | {
      beforeStep: number;
      call: 'canReplay';
      args: [(CanFrameData & { t: number })[] | null, number?, boolean?];
    }
  | { beforeStep: number; call: 'canSimulate'; args: [string, string, boolean] }
  | { beforeStep: number; call: 'simulate'; args: [boolean] }
  | { beforeStep: number; call: 'feedMessage'; args: [string, unknown] }
  | { beforeStep: number; call: 'feedState'; args: [string, FeedState, string?] };

/**
 * P1 feeds (08 § 8.5) in fixtures: a scripted transport. A connection opens at once; `feedMessage`
 * delivers a message (a string as is, anything else as JSON), `feedState` changes the state.
 */
class ScriptedFeeds implements FeedTransport {
  readonly connections = new Map<string, { events: FeedEvents; sent: string[]; closed: boolean }>();

  connect(url: string, events: FeedEvents): FeedConnection {
    const conn = { events, sent: [] as string[], closed: false };
    this.connections.set(url, conn);
    events.state('open');
    return {
      send: (text) => {
        if (!conn.closed) conn.sent.push(text);
      },
      close: () => {
        conn.closed = true;
      },
    };
  }

  call(c: HostCall, out: string[]): void {
    if (c.call !== 'feedMessage' && c.call !== 'feedState') return;
    const conn = this.connections.get(c.args[0]);
    if (conn === undefined || conn.closed) {
      out.push(`${c.call} before step ${c.beforeStep}: no open feed ${c.args[0]}`);
      return;
    }
    if (c.call === 'feedMessage') {
      const msg = c.args[1];
      conn.events.message(typeof msg === 'string' ? msg : JSON.stringify(msg));
    } else {
      conn.events.state(c.args[1], c.args[2]);
    }
  }
}

interface Checkpoint {
  /** Number of steps run; 0 = right after load. */
  afterStep: number;
  rootInstancePath?: string | null;
  layout?: Record<string, unknown>;
  values?: Record<string, Record<string, unknown>>;
  worldBoxes?: Record<string, unknown>;
  pick?: { at: [number, number]; paths: string[] }[];
  /** P1: `snapshot().feeds` (the whole list; `null` = absent). */
  feeds?: unknown[] | null;
  /** P1: messages the player sent to each feed URL so far, parsed (`sendWrites`). */
  feedWrites?: Record<string, unknown[]>;
  /** `getData(path)` by data path. */
  data?: Record<string, unknown>;
  /**
   * P1 (05 § 5.9.1): the CAN bus log so far, `{t, dir, id, data}` each (log numbers and the
   * extended flag left out), and the messages' `simulated` and `silent` flags by `source.name`.
   */
  can?: {
    frames?: { t: number; dir: string; id: number; data: string }[];
    simulated?: Record<string, boolean>;
    silent?: Record<string, boolean>;
  };
  /** `snapshot().states` entries: instance path → group → state. */
  states?: Record<string, Record<string, string>>;
  /** `snapshot().navigators` (the whole list). */
  navigators?: unknown[];
  /** `snapshot().overlays` (the whole list). */
  overlays?: unknown[];
  /** 3D (M5): `FrameStats.redraw3d` of the step (`[]` = none redrew). */
  redraw3d?: string[];
  /** `snapshot().clips[path]` by model path (`null` = no clips). */
  clips?: Record<string, unknown>;
  /** `getBounds3d(path)`. */
  bounds3d?: Record<string, unknown>;
  /** `pick3d(x, y)`. */
  pick3d?: { at: [number, number]; paths: string[] }[];
  /** `getView3d(path)`; the key `""` = the root scene view (no argument). */
  view3d?: Record<string, unknown>;
  /** `getModelInfo(path)`. */
  modelInfo?: Record<string, unknown>;
  /**
   * The backend's mirror (`NullRenderBackend`): for a render node type, the live nodes of that
   * type in creation order, each compared on the fields listed (`props` only on the listed prop
   * names; `{"$absent": true}` = not sent; an object field with `"$partial": true` only on the
   * keys listed).
   */
  backend?: Record<string, Record<string, unknown>[]>;
}

interface Expected {
  checkpoints: Checkpoint[];
  /**
   * The trace, projected to `{ t, kind, path?, code?, prop?, name?, group?, state?, value?,
   * key? }`. Absent = empty. With `traceKinds`, only entries of those kinds.
   */
  trace?: unknown[];
  /** Trace kinds compared (default: all). */
  traceKinds?: string[];
  /**
   * The whole Console (`onLog`), projected to `{ t, level, message, docId?, nodeId? }`. Absent =
   * not compared. An expected entry without `message` does not compare the message.
   */
  logs?: Record<string, unknown>[];
}

/** Spec sections the conformance suite must cover (M1, M2, M3 Play mode, then M4 animations). */
export const REQUIRED_SECTIONS = [
  '03.5',
  '05.6',
  '05.8',
  '03.6',
  '03.7',
  '05.2',
  '05.4.1',
  '05.4.4',
  '02.10',
  '02.11',
  '05.4.2',
  '05.1',
  '02.6.11',
  '05.3',
  '05.5',
  '05.7.1',
  '05.7.2',
  '05.7.3',
  '05.7.4',
  '05.9',
  '05.10',
  '05.13',
  '05.16',
  '03.2',
  '03.3',
  '03.4',
  '02.8.2',
  // M5 (3D)
  '05.12',
  '02.14.1',
  '02.14.2',
  '02.6.13',
];

/**
 * Per-test timeout. The first fixture also pays for compiling the JSON Schemas, which takes
 * seconds on a busy machine.
 */
export const FIXTURE_TIMEOUT_MS = 60_000;

/** Directories of `conformance/` that are not fixtures (`golden`: golden images, 09 § 9.5). */
const NOT_FIXTURES = new Set(['tools', 'golden']);

export const fixtureNames = existsSync(CONFORMANCE_DIR)
  ? readdirSync(CONFORMANCE_DIR)
      .filter(
        (name) => !NOT_FIXTURES.has(name) && statSync(join(CONFORMANCE_DIR, name)).isDirectory(),
      )
      .sort()
  : [];

export function readFixtureJson<T>(dir: string, file: string): T {
  return readJson(join(dir, file)) as T;
}

/** Spec section numbers that exist as headings, e.g. `05.4.1` for "### 5.4.1 …" in 05-*.md. */
export function specSections(): Set<string> {
  const out = new Set<string>();
  for (const file of readdirSync(SPEC_DIR)) {
    const m = /^(\d\d)-.*\.md$/.exec(file);
    if (m === null) continue;
    const text = readFileSync(join(SPEC_DIR, file), 'utf8');
    for (const line of text.split('\n')) {
      const h = /^#{2,4} (\d+(?:\.\d+)+) /.exec(line);
      if (h === null) continue;
      const parts = (h[1] as string).split('.');
      out.add([String(Number(parts[0])).padStart(2, '0'), ...parts.slice(1)].join('.'));
    }
  }
  return out;
}

/** Compares the listed fields of backend mirror nodes (`backend` checkpoints). */
function checkBackend(
  backend: NullRenderBackend,
  want: Record<string, Record<string, unknown>[]>,
  at: string,
  out: string[],
): void {
  const live = (type: string): NullNode[] =>
    backend
      .callsOf('createNode')
      .filter((c) => c.type === type)
      .map((c) => backend.getNode(c.id))
      .filter((n): n is NullNode => n !== undefined && n.type === type)
      .filter((n, i, list) => list.indexOf(n) === i);
  checkBackendNodes(live, want, at, out);
}

function checkCheckpoint(
  player: Player,
  cp: Checkpoint,
  out: string[],
  backend: NullRenderBackend,
  frame: FrameStats | null,
  feeds: ScriptedFeeds | null = null,
): void {
  const at = `afterStep ${cp.afterStep}`;
  if (cp.rootInstancePath !== undefined) {
    compare(player.rootInstancePath(), cp.rootInstancePath, `${at} rootInstancePath`, out);
  }
  for (const [path, box] of Object.entries(cp.layout ?? {})) {
    compare(player.getLayoutBox(path), box, `${at} layout ${path}`, out);
  }
  for (const [path, props] of Object.entries(cp.values ?? {})) {
    for (const [prop, value] of Object.entries(props)) {
      compare(player.getDisplayedValue(path, prop), value, `${at} value ${path} ${prop}`, out);
    }
  }
  for (const [path, quad] of Object.entries(cp.worldBoxes ?? {})) {
    compare(player.getWorldBox(path), quad, `${at} worldBox ${path}`, out);
  }
  for (const p of cp.pick ?? []) {
    compare(player.pick(p.at[0], p.at[1]), p.paths, `${at} pick ${p.at.join(',')}`, out);
  }
  for (const [path, value] of Object.entries(cp.data ?? {})) {
    compare(player.getData(path), value, `${at} data ${path}`, out);
  }
  if (cp.feeds !== undefined) {
    compare(player.snapshot().feeds ?? null, cp.feeds, `${at} feeds`, out);
  }
  if (cp.can !== undefined) {
    const can = player.snapshot({ includeCan: 0 }).can;
    if (cp.can.frames !== undefined) {
      compare(
        (can?.frames ?? []).map((f) => ({ t: f.t, dir: f.dir, id: f.id, data: f.data })),
        cp.can.frames,
        `${at} can frames`,
        out,
      );
    }
    for (const flag of ['simulated', 'silent'] as const) {
      if (cp.can[flag] === undefined) continue;
      compare(
        Object.fromEntries((can?.messages ?? []).map((m) => [`${m.source}.${m.name}`, m[flag]])),
        cp.can[flag],
        `${at} can ${flag}`,
        out,
      );
    }
  }
  for (const [url, messages] of Object.entries(cp.feedWrites ?? {})) {
    const sent = feeds?.connections.get(url)?.sent ?? [];
    compare(
      sent.map((s) => JSON.parse(s) as unknown),
      messages,
      `${at} feedWrites ${url}`,
      out,
    );
  }
  if (cp.navigators !== undefined) {
    compare(player.snapshot().navigators, cp.navigators, `${at} navigators`, out);
  }
  if (cp.overlays !== undefined) {
    compare(player.snapshot().overlays, cp.overlays, `${at} overlays`, out);
  }
  if (cp.states !== undefined) {
    const states = player.snapshot().states;
    for (const [path, groups] of Object.entries(cp.states)) {
      compare(states[path], groups, `${at} states ${path}`, out);
    }
  }
  if (cp.redraw3d !== undefined) {
    compare(frame?.redraw3d ?? [], cp.redraw3d, `${at} redraw3d`, out);
  }
  if (cp.clips !== undefined) {
    const clips = player.snapshot().clips ?? {};
    for (const [path, list] of Object.entries(cp.clips)) {
      compare(clips[path] ?? null, list, `${at} clips ${path}`, out);
    }
  }
  for (const [path, box] of Object.entries(cp.bounds3d ?? {})) {
    compare(player.getBounds3d(path), box, `${at} bounds3d ${path}`, out);
  }
  for (const p of cp.pick3d ?? []) {
    compare(player.pick3d(p.at[0], p.at[1]), p.paths, `${at} pick3d ${p.at.join(',')}`, out);
  }
  for (const [path, view] of Object.entries(cp.view3d ?? {})) {
    compare(player.getView3d(path === '' ? undefined : path), view, `${at} view3d ${path}`, out);
  }
  for (const [path, info] of Object.entries(cp.modelInfo ?? {})) {
    compare(player.getModelInfo(path), info, `${at} modelInfo ${path}`, out);
  }
  if (cp.backend !== undefined) checkBackend(backend, cp.backend, at, out);
}

function callHost(player: Player, c: HostCall): void {
  switch (c.call) {
    case 'setDataOverride':
      player.setDataOverride(c.args[0], c.args[1]);
      return;
    case 'setTheme':
      player.setTheme(c.args[0]);
      return;
    case 'setLocale':
      player.setLocale(c.args[0]);
      return;
    case 'control':
      player.control(c.args[0]);
      return;
    case 'pinState':
      player.pinState(c.args[0], c.args[1], c.args[2]);
      return;
    case 'resetRoot':
      player.resetRoot(c.args[0]);
      return;
    case 'scrubAnimation':
      player.scrubAnimation(c.args[0], c.args[1], c.args[2]);
      return;
    case 'setEditorCamera':
      player.setEditorCamera(c.args[0]);
      return;
    case 'setEditorAids':
      player.setEditorAids(c.args[0]);
      return;
    case 'setEditorLook':
      player.setEditorLook(c.args[0]);
      return;
    case 'previewClip':
      player.previewClip(c.args[0], c.args[1]);
      return;
    case 'setDeviceProfile':
      player.setDeviceProfile(c.args[0]);
      return;
    case 'reloadAsset':
      player.reloadAsset(c.args[0]);
      return;
    case 'canFrame':
      player.canFrame(c.args[0]);
      return;
    case 'canReplay':
      player.canReplay(c.args[0], { speed: c.args[1] ?? 1, loop: c.args[2] === true });
      return;
    case 'canSimulate':
      player.canSimulate(c.args[0], c.args[1], c.args[2]);
      return;
    case 'simulate':
      player.simulate(c.args[0]);
      return;
    case 'feedMessage':
    case 'feedState':
      // Delivered by `ScriptedFeeds.call`.
      return;
  }
}

const validator = createValidator();

/**
 * Loads fixture `name` into a player from `create`, as `runFixture` does, and lets its assets
 * settle; null if its documents are invalid or it has no device profile.
 */
export async function loadFixture(
  name: string,
  create: () => Player,
): Promise<{ player: Player; meta: FixtureMeta } | null> {
  const dir = join(CONFORMANCE_DIR, name);
  const meta = readFixtureJson<FixtureMeta>(dir, 'fixture.json');
  const { bundle } = buildBundle(dir);
  const project = bundle.project;
  const profile =
    typeof meta.deviceProfile === 'string'
      ? project.deviceProfiles.find((d) => d.id === meta.deviceProfile)
      : meta.deviceProfile;
  if (profile === undefined) return null;
  const backend = new NullRenderBackend({
    ...(meta.backend?.models === undefined ? {} : { models: meta.backend.models }),
    ...(meta.backend?.failAssets === undefined ? {} : { failAssets: meta.backend.failAssets }),
    ...(meta.backend?.partBoxes === undefined ? {} : { partBoxes: meta.backend.partBoxes }),
  });
  const player = create();
  player.load(bundle, {
    mode: meta.mode,
    deviceProfile: profile as DeviceProfile,
    locale: meta.locale ?? project.defaultLocale,
    theme: meta.theme ?? project.defaultTheme,
    seed: meta.seed ?? 0,
    backend,
    utcOffsetMinutes: () => 0,
    ...(meta.rootDocId === undefined ? {} : { rootDocId: meta.rootDocId }),
    readDataAsset: (asset) => readFileSync(join(dir, asset.url), 'utf8'),
    feeds: new ScriptedFeeds(),
  });
  await flushAsync();
  return { player, meta };
}

/** Runs fixture `name` with players from `create`; returns what differs from `expected.json`. */
export async function runFixture(name: string, create: () => Player): Promise<string[]> {
  const dir = join(CONFORMANCE_DIR, name);
  const meta = readFixtureJson<FixtureMeta>(dir, 'fixture.json');
  const script = readFixtureJson<Script>(dir, 'script.json');
  const expected = readFixtureJson<Expected>(dir, 'expected.json');
  const { bundle, files } = buildBundle(dir);

  const schemaErrors = files.flatMap(({ path, doc }) =>
    validator
      .validate(doc)
      .filter((p) => p.severity === 'error')
      .map((p) => `${path} ${p.path}: ${p.code} ${p.message}`),
  );
  if (schemaErrors.length > 0) return schemaErrors;

  const project = bundle.project;
  const profile =
    typeof meta.deviceProfile === 'string'
      ? project.deviceProfiles.find((d) => d.id === meta.deviceProfile)
      : meta.deviceProfile;
  if (profile === undefined) return [`no device profile ${JSON.stringify(meta.deviceProfile)}`];

  const backend = new NullRenderBackend({
    ...(meta.backend?.models === undefined ? {} : { models: meta.backend.models }),
    ...(meta.backend?.failAssets === undefined ? {} : { failAssets: meta.backend.failAssets }),
    ...(meta.backend?.partBoxes === undefined ? {} : { partBoxes: meta.backend.partBoxes }),
  });
  const player = create();
  const trace: TraceEntry[] = [];
  player.onTrace((e) => trace.push(e));
  const logs: LogEntry[] = [];
  player.onLog((e) => logs.push(e));
  const feeds = new ScriptedFeeds();
  player.load(bundle, {
    mode: meta.mode,
    deviceProfile: profile as DeviceProfile,
    locale: meta.locale ?? project.defaultLocale,
    theme: meta.theme ?? project.defaultTheme,
    seed: meta.seed ?? 0,
    backend,
    // formatTime must not depend on the machine's time zone (05 § 5.15).
    utcOffsetMinutes: () => 0,
    ...(meta.rootDocId === undefined ? {} : { rootDocId: meta.rootDocId }),
    // P1 sequences: CSV files next to their metas, read at once (05 § 5.15).
    readDataAsset: (asset) => readFileSync(join(dir, asset.url), 'utf8'),
    feeds,
  });
  await flushAsync();

  const mismatches: string[] = [];
  let frame: FrameStats | null = null;
  const checkpointsAt = (step: number): void => {
    for (const cp of expected.checkpoints) {
      if (cp.afterStep === step) checkCheckpoint(player, cp, mismatches, backend, frame, feeds);
    }
  };
  checkpointsAt(0);
  let t = 0;
  for (let i = 0; i < script.steps.length; i++) {
    for (const c of script.changes ?? []) {
      if (c.beforeStep !== i + 1) continue;
      const result = player.applyDocChange(c.change);
      if (!result.ok) mismatches.push(`change before step ${i + 1}: ${result.error ?? ''}`);
    }
    const calls = (script.calls ?? []).filter((c) => c.beforeStep === i + 1);
    for (const c of calls) {
      callHost(player, c);
      feeds.call(c, mismatches);
    }
    // An asset reload settles before the step, like the asset loads after `load`.
    if (calls.some((c) => c.call === 'reloadAsset')) await flushAsync();
    const dt = script.steps[i] as number;
    for (const input of script.inputs) {
      if ((i === 0 || input.t > t) && input.t <= t + dt) player.dispatch(input);
    }
    t += dt;
    frame = player.step(dt);
    // The views a step redraws are the ones its render call lists (05 § 5.12).
    const listed = backend.redrawHistory().at(-1) ?? [];
    if (listed.length !== (frame.redraw3d?.length ?? 0)) {
      mismatches.push(
        `step ${i + 1}: redraw3d ${JSON.stringify(frame.redraw3d)} vs render ${JSON.stringify(listed)}`,
      );
    }
    checkpointsAt(i + 1);
  }
  const kinds = expected.traceKinds;
  const traced = kinds === undefined ? trace : trace.filter((e) => kinds.includes(e.kind));
  compare(traced.map(projectTrace), expected.trace ?? [], 'trace', mismatches);
  if (expected.logs !== undefined) {
    const want = expected.logs;
    compare(
      logs.map((l, i) => projectLog(l, want[i])),
      want,
      'logs',
      mismatches,
    );
  }
  player.dispose();
  return [...mismatches, ...backend.violations.map((v) => `backend: ${v}`)];
}
