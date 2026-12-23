/**
 * Pictures and Play runs for the agent (11 § 11.5). Each call loads the current project into a
 * player of its own on an offscreen canvas, so the user's canvas, Play tab, selection and pinned
 * states are never touched. Virtual time only moves through `player.step`: no
 * `requestAnimationFrame`, which stops while the window is minimized.
 */
import {
  findNode,
  isJsonObject,
  walkNodes,
  type Doc,
  type JsonObject,
  type JsonValue,
  type ProjectStore,
} from '@hmicraft/model';
import type { Player, PlayerSnapshot } from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';

import { designTime, type EngineDeps } from '../canvas/engine';

/** Longest side of a picture, in px: what Claude sees at full detail. */
export const MAX_IMAGE_SIDE = 1568;
/** Above this many bytes a picture is sent as JPEG instead of PNG. */
const MAX_PNG_BYTES = 1_500_000;
/** Longest virtual time of one Play run. */
export const MAX_PLAY_MS = 120_000;
const FRAME_MS = 1000 / 60;
const ASSET_TIMEOUT_MS = 30_000;
const BACKGROUND = '#1B1E24';

export interface AgentImage {
  mime: 'image/png' | 'image/jpeg';
  base64: string;
  width: number;
  height: number;
  caption?: string;
}

/** What the renderer needs from the editor. */
export interface RenderHost {
  store: ProjectStore;
  deps: EngineDeps;
  device(): DeviceProfile;
}

export interface ShotRequest {
  docId: string;
  device?: DeviceProfile;
  theme?: string;
  locale?: string;
  /** State group name → state to show. */
  states?: Readonly<Record<string, string>>;
  /** `data.…` path → design value for this picture. */
  data?: Readonly<Record<string, JsonValue>>;
  /** An animation shown at a point in time. */
  animation?: { name: string; atMs: number };
  /** Only this node (and what is behind and in front of it), enlarged. */
  nodeId?: string;
  /** Only this part, design px. */
  region?: { x: number; y: number; width: number; height: number };
  /** As on the canvas: this color around the screen, the screen's frame filled (the minimap). */
  pasteboard?: string;
}

export interface Shot {
  image: AgentImage;
  /** The area shown, in design px. */
  area: { x: number; y: number; width: number; height: number };
  warnings: string[];
}

export type PlayStep =
  | { do: 'wait'; ms: number }
  | { do: 'tap'; at: string | [number, number]; holdMs?: number }
  | { do: 'drag'; from: string | [number, number]; to: string | [number, number]; ms?: number }
  | { do: 'key'; key: string }
  | { do: 'set_data'; path: string; value: JsonValue }
  | { do: 'theme'; theme: string }
  | { do: 'locale'; locale: string }
  | { do: 'read'; nodes?: string[]; data?: string[] }
  | { do: 'screenshot'; caption?: string };

export const PLAY_STEPS = [
  'wait',
  'tap',
  'drag',
  'key',
  'set_data',
  'theme',
  'locale',
  'read',
  'screenshot',
] as const satisfies readonly PlayStep['do'][];

export interface PlayRequest {
  screenId?: string;
  device?: DeviceProfile;
  theme?: string;
  locale?: string;
  steps: readonly PlayStep[];
}

export interface PlayReport {
  /** Virtual time at the end, ms. */
  t: number;
  /** One line per step that has something to say. */
  notes: string[];
  /** The step that could not run; the ones after it did not run either. */
  failed?: { step: number; message: string };
  images: AgentImage[];
  snapshot: PlayerSnapshot;
  logs: string[];
}

/** Lets the browser handle other work. A message is not throttled in a hidden window. */
function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

type Backend = Awaited<ReturnType<EngineDeps['createBackend']>>;

/**
 * Pictures drawn at the same time. Each has an engine with a WebGL context of its own, and a page
 * has room for few (`canvas/live-tabs.ts`); Claude can ask for many pictures at once.
 */
const MAX_STAGES = 3;
let stages = 0;
const waiting: (() => void)[] = [];

/** Waits for a free place among them. The function it gives frees the place. */
async function stagePlace(): Promise<() => void> {
  if (stages < MAX_STAGES) stages++;
  else await new Promise<void>((resolve) => waiting.push(resolve));
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const next = waiting.shift();
    if (next !== undefined) next();
    else stages--;
  };
}

/** A player on an offscreen canvas. */
class Stage {
  private readonly pending = new Set<Promise<unknown>>();
  readonly warnings: string[] = [];
  readonly logs: string[] = [];
  /** Off while time passes between two pictures: drawing is most of the work of a frame. */
  private drawing = true;
  /** Virtual time since the start, ms: the clock of a Play run starts at the design time. */
  private elapsed = 0;
  /** 3D views that changed while nothing was drawn. */
  private readonly stale = new Set<number>();

  private constructor(
    readonly player: Player,
    readonly backend: Backend,
    readonly device: DeviceProfile,
    private readonly leave: () => void,
  ) {}

  static async open(
    host: RenderHost,
    options: {
      mode: 'design' | 'play';
      rootDocId?: string;
      device?: DeviceProfile;
      theme?: string;
      locale?: string;
      data?: Readonly<Record<string, JsonValue>>;
    },
  ): Promise<Stage> {
    const leave = await stagePlace();
    const device = options.device ?? host.device();
    const project = (host.store.listDocs('project')[0]?.data ?? {}) as JsonObject;
    let backend: Backend | null = null;
    let stage: Stage;
    try {
      backend = await host.deps.createBackend({
        width: device.width,
        height: device.height,
        resolution: 1,
      });
      stage = new Stage(host.deps.createPlayer(), backend, device, leave);
    } catch (e) {
      backend?.dispose();
      leave();
      throw e;
    }
    stage.skipFrames();
    try {
      const load = backend.loadAsset.bind(backend);
      backend.loadAsset = (asset) => {
        const p = load(asset);
        stage.pending.add(p);
        void p
          .then(
            (info) => {
              if (!info.ok)
                stage.warnings.push(`Asset ${asset.id}: ${info.error ?? 'failed to load'}`);
            },
            (e: unknown) => stage.warnings.push(`Asset ${asset.id}: ${String(e)}`),
          )
          .finally(() => stage.pending.delete(p));
        return p;
      };
      stage.player.onLog((e) => {
        const where = [e.docId, e.nodeId].filter((x) => x !== undefined).join(' ');
        stage.logs.push(
          `[${Math.round(e.t)} ms] ${e.level}: ${e.message}${where === '' ? '' : ` (${where})`}`,
        );
      });
      let bundle = host.deps.buildBundle(host.store);
      if (options.data !== undefined) bundle = withDesignValues(bundle, options.data);
      const settings = project['settings'];
      const seed = isJsonObject(settings) ? settings['randomSeed'] : undefined;
      stage.player.setClock(() => designTime() + stage.elapsed);
      stage.player.load(bundle, {
        mode: options.mode,
        deviceProfile: device,
        locale: options.locale ?? String(project['defaultLocale'] ?? 'en-US'),
        theme: options.theme ?? String(project['defaultTheme'] ?? 'day'),
        seed: typeof seed === 'number' ? seed : 0,
        backend,
        ...(options.rootDocId !== undefined ? { rootDocId: options.rootDocId } : {}),
        ...(host.deps.readDataAsset !== undefined
          ? { readDataAsset: host.deps.readDataAsset }
          : {}),
      });
      await stage.settle();
      return stage;
    } catch (e) {
      stage.dispose();
      throw e;
    }
  }

  private skipFrames(): void {
    const { backend, stale } = this;
    const draw = backend.render.bind(backend);
    backend.render = (frame) => {
      for (const id of frame?.redraw3d ?? []) stale.add(id);
      if (!this.drawing) return { nodes: 0, updates: 0, drawCalls: 0 };
      const redraw3d = [...stale];
      stale.clear();
      return draw({ redraw3d });
    };
  }

  /** Waits until no asset or font is loading (loads can start more loads). */
  async settle(): Promise<void> {
    const end = performance.now() + ASSET_TIMEOUT_MS;
    for (;;) {
      this.player.step(0);
      if (this.pending.size === 0) {
        await document.fonts?.ready;
        if (this.pending.size === 0) return;
      }
      const left = end - performance.now();
      if (left <= 0) {
        this.warnings.push(`${this.pending.size} assets were still loading after 30 s`);
        return;
      }
      await Promise.race([
        Promise.allSettled([...this.pending]),
        new Promise((r) => setTimeout(r, left)),
      ]);
    }
  }

  /** Moves virtual time, one 60 fps frame at a time, and draws the last one. */
  async advance(ms: number): Promise<void> {
    let left = ms;
    try {
      for (let i = 1; left > 0; i++) {
        const dt = Math.min(FRAME_MS, left);
        left -= dt;
        this.drawing = left <= 0;
        this.elapsed += dt;
        this.player.step(dt);
        if (i % 30 === 0) await yieldToBrowser();
      }
    } finally {
      this.drawing = true;
    }
  }

  /** A picture of `area` (design px), scaled to fit `MAX_IMAGE_SIDE` and at most doubled. */
  async capture(area: Shot['area'], caption?: string): Promise<AgentImage> {
    const side = Math.max(1, Math.ceil(area.width), Math.ceil(area.height));
    const image = await encodeCanvas(await this.draw(area, Math.min(2, MAX_IMAGE_SIDE / side)));
    return { ...image, ...(caption !== undefined ? { caption } : {}) };
  }

  /** Draws `area` (design px) on a canvas of its own with `resolution` px per design px. */
  async draw(area: Shot['area'], resolution: number): Promise<HTMLCanvasElement> {
    const width = Math.max(1, Math.ceil(area.width));
    const height = Math.max(1, Math.ceil(area.height));
    this.backend.setView({ scale: 1, x: -area.x, y: -area.y });
    this.backend.resize(width, height, resolution);
    // SVG images are drawn again for a new scale.
    await this.settle();
    if (this.backend.settled !== undefined) {
      // The new drawing notices the new scale when it draws.
      this.backend.render();
      await this.backend.settled();
    }
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(width * resolution));
    out.height = Math.max(1, Math.round(height * resolution));
    const g = out.getContext('2d');
    if (g === null) throw new Error('This browser cannot draw a 2D canvas');
    // Same task as the render: the WebGL canvas is empty once the browser has presented it.
    this.backend.render();
    g.fillStyle = BACKGROUND;
    g.fillRect(0, 0, out.width, out.height);
    g.drawImage(this.backend.canvas, 0, 0, out.width, out.height);
    return out;
  }

  dispose(): void {
    try {
      this.player.dispose();
    } finally {
      this.backend.dispose();
      this.leave();
    }
  }
}

/** PNG, or JPEG when that would be large. */
export async function encodeCanvas(canvas: HTMLCanvasElement): Promise<AgentImage> {
  let blob = await toBlob(canvas, 'image/png');
  if (blob.size > MAX_PNG_BYTES) blob = await toBlob(canvas, 'image/jpeg', 0.9);
  return {
    mime: blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
    base64: base64Of(new Uint8Array(await blob.arrayBuffer())),
    width: canvas.width,
    height: canvas.height,
  };
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b === null ? reject(new Error('The picture could not be encoded')) : resolve(b)),
      type,
      quality,
    ),
  );
}

export function base64Of(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * The bundle with other design values (02 § 2.13 `designValue`), so a picture can show the
 * design at 180 km/h without changing the project. Throws for a path that is not a data field.
 */
export function withDesignValues<T extends { documents: readonly unknown[] }>(
  bundle: T,
  values: Readonly<Record<string, JsonValue>>,
): T {
  const documents = bundle.documents.map((d) =>
    isJsonObject(d) && d['format'] === 'hmicraft.data' ? structuredClone(d) : d,
  );
  for (const [path, value] of Object.entries(values)) {
    const [head, source, ...fields] = path.split('.');
    const doc = documents.find(
      (d): d is JsonObject =>
        isJsonObject(d) && d['format'] === 'hmicraft.data' && d['name'] === source,
    );
    let field: unknown = doc;
    for (const name of fields)
      field =
        isJsonObject(field) && isJsonObject(field['fields']) && Object.hasOwn(field['fields'], name)
          ? field['fields'][name]
          : undefined;
    if (head !== 'data' || fields.length === 0 || !isJsonObject(field))
      throw new Error(`"${path}" is not a data field (use data.<source>.<field>)`);
    field['designValue'] = value;
  }
  return { ...bundle, documents };
}

function boundsOf(quad: readonly (readonly [number, number])[]): Shot['area'] {
  const xs = quad.map((p) => p[0]);
  const ys = quad.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** Draws a document in design mode. */
export async function takeShot(host: RenderHost, req: ShotRequest): Promise<Shot> {
  return withShot(host, req, async (stage, area) => ({
    image: await stage.capture(area),
    area,
    warnings: [...stage.warnings, ...stage.logs],
  }));
}

/** A part of a screen (design px) on a canvas, one canvas px per design px. */
export async function drawRegion(
  host: RenderHost,
  req: ShotRequest,
  region: Shot['area'],
): Promise<{ canvas: HTMLCanvasElement; warnings: string[] }> {
  return withShot(host, req, async (stage) => ({
    canvas: await stage.draw(region, 1),
    warnings: [...stage.warnings, ...stage.logs],
  }));
}

/** A small picture of a document, at most `maxSide` px long: drawn larger, then scaled down. */
export async function drawThumbnail(
  host: RenderHost,
  req: ShotRequest,
  maxSide: number,
): Promise<HTMLCanvasElement> {
  return withShot(host, req, async (stage, area) => {
    const side = Math.max(1, area.width, area.height);
    const large = await stage.draw(area, Math.min(1, (2 * maxSide) / side));
    const scale = Math.min(1, maxSide / Math.max(large.width, large.height));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(large.width * scale));
    out.height = Math.max(1, Math.round(large.height * scale));
    const g = out.getContext('2d');
    if (g === null) throw new Error('This browser cannot draw a 2D canvas');
    g.imageSmoothingQuality = 'high';
    g.drawImage(large, 0, 0, out.width, out.height);
    return out;
  });
}

/** Shows a document as the request says and hands the stage over for a picture. */
async function withShot<T>(
  host: RenderHost,
  req: ShotRequest,
  picture: (stage: Stage, area: Shot['area']) => Promise<T>,
): Promise<T> {
  const doc = host.store.getDoc(req.docId);
  if (doc === undefined) throw new Error(`No document "${req.docId}"`);
  if (doc.kind !== 'screen' && doc.kind !== 'component' && doc.kind !== 'scene3d')
    throw new Error(`A ${doc.kind} document has no picture; give a screen, component or 3D scene`);
  const stage = await Stage.open(host, {
    mode: 'design',
    rootDocId: doc.id,
    ...(req.device !== undefined ? { device: req.device } : {}),
    ...(req.theme !== undefined ? { theme: req.theme } : {}),
    ...(req.locale !== undefined ? { locale: req.locale } : {}),
    ...(req.data !== undefined ? { data: req.data } : {}),
  });
  try {
    const { player, device } = stage;
    const root = player.rootInstancePath();
    if (root === null) throw new Error(`${docLabel(doc)} could not be shown`);
    if (req.pasteboard !== undefined)
      stage.backend.setPasteboard({
        color: req.pasteboard,
        frame:
          doc.kind === 'screen'
            ? { width: device.width, height: device.height, color: '#FFFFFF' }
            : null,
      });
    const groups = (doc.data as JsonObject)['stateGroups'];
    for (const [group, state] of Object.entries(req.states ?? {})) {
      const def = (Array.isArray(groups) ? groups : [])
        .filter(isJsonObject)
        .find((g) => g['name'] === group);
      const names = (Array.isArray(def?.['states']) ? def['states'] : [])
        .filter(isJsonObject)
        .map((s) => String(s['name']));
      if (def === undefined) throw new Error(`No state group "${group}" in ${docLabel(doc)}`);
      if (!names.includes(state))
        throw new Error(`"${group}" has no state "${state}" (it has ${names.join(', ')})`);
      player.pinState(root, group, state);
    }
    if (req.animation !== undefined)
      player.scrubAnimation(root, req.animation.name, req.animation.atMs);
    player.step(0);
    let area: Shot['area'] = { x: 0, y: 0, width: device.width, height: device.height };
    const rootNode = (doc.data as JsonObject)['root'];
    if (doc.kind === 'component' && isJsonObject(rootNode)) {
      const box = player.getLayoutBox(`${root}/${String(rootNode['id'])}`);
      if (box !== null) area = { x: 0, y: 0, width: box.width, height: box.height };
    }
    if (req.nodeId !== undefined) {
      const quad = player.getWorldBox(`${root}/${req.nodeId}`);
      if (quad === null) throw new Error(`Node ${req.nodeId} is not visible in this picture`);
      const b = boundsOf(quad);
      const margin = 16;
      area = {
        x: b.x - margin,
        y: b.y - margin,
        width: b.width + 2 * margin,
        height: b.height + 2 * margin,
      };
    }
    return await picture(stage, req.region ?? area);
  } finally {
    stage.dispose();
  }
}

const round = (n: number): number => Math.round(n * 10) / 10;

function docLabel(doc: Doc): string {
  return typeof doc.data['name'] === 'string' ? `${doc.data['name']} (${doc.id})` : doc.id;
}

const SEGMENT = /^([^[\]]+)(?:\[([^\]]*)\])?$/;

/**
 * The global path (05 § 5.17) of a node on screen. `ref` is a full path, or a node id or name
 * looked up in the open overlays and current screens, optionally followed by `/` and nodes inside
 * that instance (`volume/knob`), with `[key]` for a repeater item (`list[3]/title`).
 */
export function livePath(
  store: ProjectStore,
  player: Player,
  ref: string,
  hiddenToo = false,
): string {
  if (ref.startsWith('root/') || ref.startsWith('overlay:')) {
    if (player.getWorldBox(ref) === null) throw new Error(`"${ref}" is not on screen`);
    return ref;
  }
  const snapshot = player.snapshot();
  const hosts: { path: string; docId: string }[] = [
    ...[...snapshot.overlays].reverse().map((o) => ({ path: o.path, docId: o.component })),
    ...snapshot.navigators.flatMap((n) => {
      const path = n.stack[n.stack.length - 1];
      const segment = path?.slice(path.lastIndexOf('/') + 1);
      return path === undefined || segment === undefined
        ? []
        : [{ path, docId: segment.slice(0, segment.lastIndexOf('@')) }];
    }),
  ];
  const known: string[] = [];
  let hidden = false;
  for (const host of hosts) {
    let path = host.path;
    let doc = store.getDoc(host.docId);
    let found = true;
    let item = false;
    for (const part of ref.split('/')) {
      const m = SEGMENT.exec(part);
      let node: JsonObject | undefined;
      if (doc !== undefined && m !== null) {
        node = findNode(doc.data as JsonObject, m[1]!)?.node;
        if (node === undefined)
          walkNodes(doc.data as JsonObject, (n) => {
            if (n['name'] === m[1]) node ??= n;
          });
      }
      if (node === undefined || m === null) {
        found = false;
        break;
      }
      path += `/${String(node['id'])}${m[2] === undefined ? '' : `[${m[2]}]`}`;
      const inner = node['component'] ?? node['template'] ?? node['scene'];
      doc = typeof inner === 'string' ? store.getDoc(inner) : undefined;
      item = m[2] !== undefined;
    }
    if (found) {
      if (player.getWorldBox(path) !== null) return path;
      // An item of a repeater has no box of its own; its template's root has.
      const root = item && doc !== undefined ? (doc.data as JsonObject)['root'] : undefined;
      const inside = isJsonObject(root) ? `${path}/${String(root['id'])}` : null;
      if (inside !== null && player.getWorldBox(inside) !== null) return inside;
      if (hiddenToo) return path;
      hidden = true;
    }
    const top = store.getDoc(host.docId);
    if (top !== undefined)
      walkNodes(top.data as JsonObject, (n) => {
        if (known.length < 40 && typeof n['name'] === 'string') known.push(n['name']);
      });
  }
  throw new Error(
    hidden
      ? `"${ref}" exists but is not visible now`
      : `No node "${ref}" on the current screens. Nodes there: ${known.join(', ')}`,
  );
}

const stateText = (groups: Readonly<Record<string, string>>): string =>
  Object.entries(groups)
    .map(([group, state]) => `${group} = ${state}`)
    .join(', ');

/** The node names of a path, from the screen or overlay it is on. */
function namePath(store: ProjectStore, snapshot: PlayerSnapshot, path: string): string {
  const segments = path.split('/');
  const isScreen = (s: string): boolean => /@\d+$/.test(s);
  const overlayAt = (n: number): PlayerSnapshot['overlays'][number] | undefined => {
    const head = segments.slice(0, n).join('/');
    return snapshot.overlays.find((o) => o.path === head);
  };
  let top = segments.length - 1;
  while (top > 0 && !isScreen(segments[top]!) && overlayAt(top + 1) === undefined) top--;
  let doc = store.getDoc(
    overlayAt(top + 1)?.component ?? segments[top]!.slice(0, segments[top]!.lastIndexOf('@')),
  );
  return segments
    .slice(top + 1)
    .map((segment) => {
      const m = SEGMENT.exec(segment);
      const node =
        doc === undefined || m === null ? undefined : findNode(doc.data as JsonObject, m[1]!)?.node;
      const inner = node?.['component'] ?? node?.['template'] ?? node?.['scene'];
      doc = typeof inner === 'string' ? store.getDoc(inner) : undefined;
      const name = node?.['name'];
      return typeof name !== 'string' ? segment : segment.replace(m![1]!, name);
    })
    .join('/');
}

/** Triggers that run by themselves, not because of a press. */
const BY_ITSELF = new Set(['timer', 'dataChanged', 'created', 'themeChanged', 'localeChanged']);

/** Component instances whose states a Play report lists. */
const MAX_INSTANCE_STATES = 12;

/**
 * The states at the end of a Play run: every screen and overlay, then the component instances by
 * node name, outermost first. A large screen has dozens of instances, so that list is cut.
 */
export function describeStates(store: ProjectStore, snapshot: PlayerSnapshot): string[] {
  const overlays = new Set(snapshot.overlays.map((o) => o.path));
  const lines: string[] = [];
  const instances: { depth: number; text: string }[] = [];
  for (const [path, groups] of Object.entries(snapshot.states)) {
    const segments = path.split('/');
    const isScreen = (s: string): boolean => /@\d+$/.test(s);
    if (overlays.has(path) || isScreen(segments[segments.length - 1]!)) {
      lines.push(`States of ${path}: ${stateText(groups)}`);
      continue;
    }
    const names = namePath(store, snapshot, path);
    instances.push({ depth: segments.length, text: `${names}: ${stateText(groups)}` });
  }
  if (instances.length > 0) {
    instances.sort((a, b) => a.depth - b.depth);
    const more = instances.length - MAX_INSTANCE_STATES;
    lines.push(
      `States of component instances: ${instances
        .slice(0, MAX_INSTANCE_STATES)
        .map((i) => i.text)
        .join('; ')}${more > 0 ? `; and ${more} more ("read" one by its node name)` : ''}`,
    );
  }
  return lines;
}

/** Runs the prototype from a screen and follows the steps. */
export async function runPlay(host: RenderHost, req: PlayRequest): Promise<PlayReport> {
  const total = req.steps.reduce(
    (n, s) =>
      n + (s.do === 'wait' ? s.ms : s.do === 'drag' ? (s.ms ?? 300) : s.do === 'tap' ? 100 : 0),
    0,
  );
  if (total > MAX_PLAY_MS)
    throw new Error(`The steps take ${total} ms; one run can take ${MAX_PLAY_MS} ms`);
  const stage = await Stage.open(host, {
    mode: 'play',
    ...(req.screenId !== undefined ? { rootDocId: req.screenId } : {}),
    ...(req.device !== undefined ? { device: req.device } : {}),
    ...(req.theme !== undefined ? { theme: req.theme } : {}),
    ...(req.locale !== undefined ? { locale: req.locale } : {}),
  });
  const { player, device } = stage;
  const notes: string[] = [];
  const images: AgentImage[] = [];
  const screen = { x: 0, y: 0, width: device.width, height: device.height };
  let t = 0;
  const advance = async (ms: number): Promise<void> => {
    await stage.advance(ms);
    t += ms;
  };
  const point = (at: string | readonly [number, number]): [number, number] => {
    if (typeof at !== 'string') return [at[0], at[1]];
    const b = boundsOf(player.getWorldBox(livePath(host.store, player, at))!);
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  /** Triggers that ran, as `"click" of saveButton`. */
  const ran: string[] = [];
  const off = player.onTrace((e) => {
    if (e.kind !== 'trigger' || e.path === undefined) return;
    const { name } = e.detail as { name: string };
    if (!BY_ITSELF.has(name))
      ran.push(`"${name}" of ${namePath(host.store, player.snapshot(), e.path) || 'the screen'}`);
  });
  try {
    // The first frame: `created` triggers, autoplay animations, simulated data.
    await advance(FRAME_MS);
    let failed: PlayReport['failed'];
    for (const [i, s] of req.steps.entries()) {
      try {
        switch (s.do) {
          case 'wait':
            await advance(s.ms);
            break;
          case 'tap': {
            const [x, y] = point(s.at);
            const at = `tap at ${round(x)}, ${round(y)}`;
            const hit = player.pick(x, y)[0];
            const on = hit === undefined ? null : namePath(host.store, player.snapshot(), hit);
            ran.length = 0;
            player.dispatch({ type: 'pointerDown', x, y, t });
            await advance(s.holdMs ?? 50);
            player.dispatch({ type: 'pointerUp', x, y, t });
            await advance(50);
            notes.push(
              on === null
                ? `${at}: nothing is there`
                : `${at}: on ${on === '' ? 'the background' : on}; ${
                    ran.length === 0
                      ? 'no trigger ran'
                      : `ran ${[...new Set(ran)].slice(0, 6).join(', ')}`
                  }`,
            );
            break;
          }
          case 'drag': {
            const [x0, y0] = point(s.from);
            const [x1, y1] = point(s.to);
            const ms = s.ms ?? 300;
            const n = Math.max(2, Math.round(ms / FRAME_MS));
            player.dispatch({ type: 'pointerDown', x: x0, y: y0, t });
            for (let k = 1; k <= n; k++) {
              await advance(ms / n);
              const f = k / n;
              player.dispatch({
                type: 'pointerMove',
                x: x0 + (x1 - x0) * f,
                y: y0 + (y1 - y0) * f,
                t,
              });
            }
            await advance(FRAME_MS);
            player.dispatch({ type: 'pointerUp', x: x1, y: y1, t });
            await advance(FRAME_MS);
            break;
          }
          case 'key':
            player.dispatch({ type: 'keyDown', key: s.key, t });
            await advance(50);
            player.dispatch({ type: 'keyUp', key: s.key, t });
            await advance(FRAME_MS);
            break;
          case 'set_data':
            player.setDataOverride(s.path, s.value);
            await advance(FRAME_MS);
            break;
          case 'theme':
            player.setTheme(s.theme);
            await advance(FRAME_MS);
            break;
          case 'locale':
            player.setLocale(s.locale);
            await advance(FRAME_MS);
            break;
          case 'read': {
            for (const ref of s.nodes ?? []) {
              const dot = ref.lastIndexOf('.');
              if (dot <= 0) {
                const path = livePath(host.store, player, ref);
                const b = boundsOf(player.getWorldBox(path)!);
                const states = player.snapshot().states[path];
                notes.push(
                  `${ref}: x ${round(b.x)}, y ${round(b.y)}, width ${round(b.width)}, height ${round(b.height)} on screen${
                    states === undefined ? '' : `; states: ${stateText(states)}`
                  }`,
                );
                continue;
              }
              const path = livePath(host.store, player, ref.slice(0, dot), true);
              const v = player.getDisplayedValue(path, ref.slice(dot + 1));
              notes.push(`${ref} = ${v === undefined ? 'no such prop' : JSON.stringify(v.value)}`);
            }
            for (const path of s.data ?? [])
              notes.push(`${path} = ${JSON.stringify(player.getData(path)) ?? 'no such path'}`);
            break;
          }
          case 'screenshot':
            images.push(await stage.capture(screen, s.caption ?? `t = ${Math.round(t)} ms`));
            break;
        }
      } catch (e) {
        // What was seen up to here is worth keeping.
        failed = { step: i, message: e instanceof Error ? e.message : String(e) };
        break;
      }
    }
    return {
      t: Math.round(t),
      ...(failed !== undefined ? { failed } : {}),
      notes,
      images,
      snapshot: player.snapshot(),
      logs: [...stage.warnings, ...stage.logs],
    };
  } finally {
    off();
    stage.dispose();
  }
}
