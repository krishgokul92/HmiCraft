/**
 * Today's `Player` interface on the native logic. The editor's bundle becomes a package of
 * documents only (`DocumentPacker` of `@hmicraft/deploy`); what lives in JavaScript (the drawing,
 * asset loads, the clock, data feeds) is reached through `host`.
 */
import type { DocumentBundle, DocumentPacker } from '@hmicraft/deploy/pack-documents';
import { PatchError, applyPatch, docIdOf } from '@hmicraft/runtime-core';
import type {
  ApplyResult,
  AssetInfo,
  Bounds3D,
  Bundle,
  BundleAsset,
  CanFrameData,
  ControlCommand,
  DocChange,
  DocPatchOp,
  EditorCamera3D,
  EditorLook3D,
  FeedConnection,
  FrameStats,
  GridTracks,
  GuideView,
  InputEvent,
  Layer,
  LayoutBox,
  LogEntry,
  ModelInfo,
  Player,
  PlayerOptions,
  PlayerSnapshot,
  PlayerStats,
  Quad,
  RenderBackend,
  TextStyle,
  TraceEntry,
  View3D,
} from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';

import type { LogicModule } from './module';

/** The calls of the module into JavaScript, by player (`logic.cpp`). */
export interface HostCalls {
  createNode(p: number, id: number, type: string): void;
  updateNode(p: number, id: number, json: string): void;
  setChildren(p: number, id: number, children: number[]): void;
  removeNode(p: number, id: number): void;
  setRoot(p: number, id: number): void;
  measureText(
    p: number,
    style: string,
    content: string,
    maxWidth: number | null,
  ): { lineCount: number; width: number; height: number; lineWidths: readonly number[] };
  render(p: number, ids: number[]): void;
  loadAsset(p: number, ticket: number, id: string, kind: string): void;
  raycast3d(p: number, viewport: number, ray: number[]): string | null;
  bounds3d(p: number, id: number, part: string | null): string | null;
  clock(p: number): number;
  utcOffset(p: number, epochMs: number): number;
  trace(p: number, json: string): void;
  log(p: number, json: string): void;
  write(p: number, json: string): void;
  feedConnect(p: number, connection: number, url: string): boolean;
  feedSend(p: number, connection: number, message: string): void;
  feedClose(p: number, connection: number): void;
}

type DropFirst<F> = F extends (p: number, ...rest: infer R) => infer T ? (...args: R) => T : never;
type PlayerHost = { [K in keyof HostCalls]: DropFirst<HostCalls[K]> };

/**
 * Values come from the module as JSON with `{"$$u":1}` for a missing value and `{"$$n":"NaN"}`
 * for numbers JSON cannot hold.
 */
export function revive(v: unknown): unknown {
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = revive(v[i]);
    return v;
  }
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 1) {
      if (keys[0] === '$$u') return undefined;
      if (keys[0] === '$$n') return Number(o['$$n']);
    }
    for (const k of keys) o[k] = revive(o[k]);
    return o;
  }
  return v;
}

/** The other way: what JSON cannot hold, marked. */
export function mark(v: unknown, depth = 0): unknown {
  if (v === undefined) return { $$u: 1 };
  if (typeof v === 'number' && !Number.isFinite(v)) return { $$n: String(v) };
  if (depth > 256 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => mark(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = mark(x, depth + 1);
  return out;
}

const parse = (json: string): unknown => revive(JSON.parse(json));

type DocData = Readonly<Record<string, unknown>>;

/** How a host names the project document in a change (create-player.ts). */
const PROJECT_DOC_ALIAS = 'project';

const isPlainObject = (v: unknown): v is DocData =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const failed = (error: string): ApplyResult => ({ ok: false, rebuilt: false, error });

/** Documents whose plain prop edits the logic takes without a package (`patchDoc`). */
const PATCH_FORMATS: ReadonlySet<unknown> = new Set(['hmicraft.screen', 'hmicraft.component']);
/** A path into a node's props: `/root`, any number of `/children/<n>`, then `/props…`. */
const PROP_PATH = /^\/root(?:\/children\/\d+)*\/props(?:\/|$)/;
/**
 * A path into a binding, a token or a translated text. When an expression changes, or a token
 * becomes a binding, the store's patch puts only the text of the new expression at `…/$bind`:
 * the packer makes a program of it.
 */
const VALUE_PATH = /\/\$(?:bind|token|t)(?:\/|$)/;

/** A value the packer writes as it is: no `$bind`, `$t` or `$token`, numbers JSON keeps. */
function plainValue(v: unknown, depth: number): boolean {
  if (depth > 64) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0);
  if (Array.isArray(v)) return v.every((item) => plainValue(item, depth + 1));
  if (!isPlainObject(v)) return false;
  for (const [key, item] of Object.entries(v)) {
    if (key === '$bind' || key === '$t' || key === '$token' || !plainValue(item, depth + 1)) {
      return false;
    }
  }
  return true;
}

/**
 * Whether a patch only puts plain values into node props (the most common edit, e.g. a text or
 * a color): then the logic changes its document itself, and only the changed nodes are looked
 * at, instead of reading the whole document again from a new package.
 */
function plainPropPatch(ops: readonly DocPatchOp[]): boolean {
  return (
    ops.length > 0 &&
    ops.every(
      (op) =>
        (op.op === 'add' || op.op === 'replace' || op.op === 'remove') &&
        typeof op.path === 'string' &&
        PROP_PATH.test(op.path) &&
        !VALUE_PATH.test(op.path) &&
        op.path.split('/').length < 120 &&
        (op.op === 'remove' || plainValue(op.value, 0)),
    )
  );
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** What the logic is told of a CSV that is not in the package (`logic.cpp` `tableNote`). */
interface TableNote {
  /** Being read: it comes later. */
  pending?: boolean;
  /** Not traced (no reader at all). */
  silent?: boolean;
  error?: string;
}

const ASSET_KINDS: ReadonlySet<string> = new Set(['image', 'font', 'model', 'environment', 'data']);

export class NativePlayer implements Player {
  private readonly id: number;
  private disposed = false;
  private backend: RenderBackend | null = null;
  private options: PlayerOptions | null = null;
  private assets = new Map<string, BundleAsset>();
  private clockFn: () => number = () => 0;
  private traceListeners: ((e: TraceEntry) => void)[] = [];
  private logListeners: ((e: LogEntry) => void)[] = [];
  private writeListeners: ((path: string, value: unknown) => void)[] = [];
  private readonly feeds = new Map<number, FeedConnection>();
  private t = 0;
  /** The documents as they are now, for the packages of later changes, and their packer. */
  private project: DocData | null = null;
  private docs = new Map<string, DocData>();
  private bundleAssets: DocumentBundle['assets'] = [];
  private packer: DocumentPacker | null = null;
  private csv: (id: string) => string | null = () => null;
  /** CSV texts as read, so later packages carry the same tables (null: unreadable). */
  private csvText = new Map<string, string | null>();
  /** Asset loads of earlier loads are answered no more. */
  private generation = 0;

  readonly host: PlayerHost;

  constructor(private readonly logic: LogicModule) {
    this.id = logic.m._artz_logic_create();
    logic.players.set(this.id, this);
    // The player never throws (05 § 5.14): a failing drawing is reported, not passed on.
    const guard = <T>(where: string, fn: () => T, otherwise: T): T => {
      try {
        return fn();
      } catch (e) {
        this.fail(where, e);
        return otherwise;
      }
    };
    this.host = {
      createNode: (id, type) =>
        guard('createNode', () => this.backend?.createNode(id, type as never), undefined),
      updateNode: (id, json) =>
        guard('updateNode', () => this.backend?.updateNode(id, parse(json) as never), undefined),
      setChildren: (id, children) =>
        guard('setChildren', () => this.backend?.setChildren(id, children), undefined),
      removeNode: (id) => guard('removeNode', () => this.backend?.removeNode(id), undefined),
      setRoot: (id) => guard('setRoot', () => this.backend?.setRoot(id < 0 ? null : id), undefined),
      measureText: (style, content, maxWidth) => {
        const none = { lineCount: 1, width: 0, height: 0, lineWidths: [0] };
        const m = guard(
          'measureText',
          () => this.backend?.measureText(parse(style) as TextStyle, content, maxWidth),
          none,
        );
        return m ?? none;
      },
      render: (ids) => {
        guard('render', () => this.backend?.render({ redraw3d: ids }), undefined);
      },
      loadAsset: (ticket, id, kind) => this.loadAsset(ticket, id, kind),
      raycast3d: (viewport, ray) => {
        const cast = this.backend?.raycast3d?.bind(this.backend);
        if (cast === undefined) return null;
        const [ox = 0, oy = 0, oz = 0, dx = 0, dy = 0, dz = 1] = ray;
        return JSON.stringify(cast(viewport, { origin: [ox, oy, oz], direction: [dx, dy, dz] }));
      },
      bounds3d: (id, part) => {
        const bounds = this.backend?.bounds3d?.(id, part) ?? null;
        return bounds === null ? null : JSON.stringify(bounds);
      },
      clock: () => this.clockFn(),
      // Default, as today's logic: the JS engine's local time zone (east positive).
      utcOffset: (epochMs) =>
        this.options?.utcOffsetMinutes?.(epochMs) ?? -new Date(epochMs).getTimezoneOffset(),
      trace: (json) => this.trace(parse(json) as TraceEntry),
      log: (json) => this.log(parse(json) as LogEntry),
      write: (json) => {
        const [path, value] = parse(json) as [string, unknown];
        for (const fn of this.writeListeners) fn(path, value);
      },
      feedConnect: (connection, url) => {
        const transport = this.options?.feeds;
        if (transport === undefined) return false;
        this.feeds.set(
          connection,
          transport.connect(url, {
            message: (text) => this.call(['feedMessage', connection, text]),
            state: (state, error) => this.call(['feedState', connection, state, error ?? null]),
          }),
        );
        return true;
      },
      feedSend: (connection, message) => this.feeds.get(connection)?.send(message),
      feedClose: (connection) => {
        this.feeds.get(connection)?.close();
        this.feeds.delete(connection);
      },
    };
  }

  /** To the listeners; one that throws does not stop the others or the player. */
  private trace(entry: TraceEntry): void {
    for (const fn of this.traceListeners) {
      try {
        fn(entry);
      } catch {
        // A listener's own failure.
      }
    }
  }

  private log(entry: LogEntry): void {
    for (const fn of this.logListeners) {
      try {
        fn(entry);
      } catch {
        // A listener's own failure.
      }
    }
  }

  /** A failure the logic could not handle itself, as today's logic reports one. */
  private fail(where: string, e: unknown): void {
    this.trace({
      t: this.t,
      kind: 'error',
      detail: { code: 'player.exception', message: `${where}: ${messageOf(e)}` },
    });
  }

  /**
   * Reads a CSV for the package: its text, or what the logic is told instead. A promise is
   * `pending`; `later` gets what it brings (if nothing was loaded since).
   */
  private readCsv(
    asset: BundleAsset,
    later: (text: string | null, note: TableNote | null) => void,
  ): { text: string | null; note: TableNote | null } {
    const read = this.options?.readDataAsset;
    if (read === undefined) {
      return { text: null, note: { silent: true, error: 'this player cannot read data assets' } };
    }
    let r: unknown;
    try {
      r = read(asset);
    } catch (e) {
      return { text: null, note: { error: messageOf(e) } };
    }
    if (typeof r === 'string') return { text: r, note: null };
    const notText: TableNote = { error: 'the CSV file is not text' };
    if (r instanceof Promise) {
      const generation = this.generation;
      const settle = (text: string | null, note: TableNote | null): void => {
        if (!this.disposed && generation === this.generation) later(text, note);
      };
      r.then(
        (t: unknown) => (typeof t === 'string' ? settle(t, null) : settle(null, notText)),
        (e: unknown) => settle(null, { error: messageOf(e) }),
      );
      return { text: null, note: { pending: true } };
    }
    return { text: null, note: notText };
  }

  /** A CSV that was being read has arrived (or failed). */
  private tableArrived(id: string, text: string | null, note: TableNote | null): void {
    this.csvText.set(id, text);
    this.change('asset', id, 'data', note);
  }

  /** Any call but `load` and `step`, as `logic.cpp` names them. */
  private call(args: readonly unknown[]): unknown {
    if (this.disposed) return undefined;
    const json = JSON.stringify(mark(args));
    return this.logic.withText(json, (at, size) =>
      parse(this.logic.text(this.logic.m._artz_logic_call(this.id, at, size))),
    );
  }

  private loadAsset(ticket: number, id: string, kind: string): void {
    const generation = this.generation;
    const asset = this.assets.get(id);
    const answer = (info: AssetInfo): void => {
      if (this.disposed || generation !== this.generation) return;
      this.call(['assetDone', ticket, info]);
    };
    const backend = this.backend;
    if (asset === undefined || backend === null) {
      answer({ id, ok: false, error: `no asset "${id}" (${kind})` });
      return;
    }
    backend
      .loadAsset(asset)
      .then(answer, (e: unknown) =>
        answer({ id, ok: false, error: e instanceof Error ? e.message : String(e) }),
      );
  }

  // ------------------------------------------------------------------ Player

  load(bundle: Bundle, options: PlayerOptions): void {
    if (this.disposed) return;
    this.generation++;
    this.backend = options.backend;
    this.options = options;
    for (const c of this.feeds.values()) c.close();
    this.feeds.clear();
    const raw: unknown = bundle;
    if (!isPlainObject(raw) || !isPlainObject(raw['project']) || !Array.isArray(raw['documents'])) {
      // What ran before goes; the player stays usable (05 § 5.14).
      this.call(['dispose']);
      this.project = null;
      this.packer = null;
      this.fail('load', new Error('The bundle is invalid'));
      return;
    }
    const assetList = Array.isArray(raw['assets']) ? (raw['assets'] as BundleAsset[]) : [];
    this.assets = new Map(assetList.map((a) => [a.id, a]));
    // The project's packer: what it made of unchanged documents and expressions is reused.
    const projectId = (bundle.project as { id?: unknown }).id;
    const packer = this.logic.packerFor(typeof projectId === 'string' ? projectId : '');
    this.packer = packer;
    this.project = bundle.project as unknown as DocData;
    this.bundleAssets = assetList as unknown as DocumentBundle['assets'];
    this.docs = new Map();
    for (const doc of (bundle as unknown as { documents: DocData[] }).documents) {
      const id = docIdOf(doc);
      if (id !== null) this.docs.set(id, doc);
    }
    // CSV files (05 § 5.9): read now, or later (a promise), or not at all.
    this.csvText = new Map();
    const notes = new Map<string, TableNote>();
    for (const asset of assetList) {
      if (asset.kind !== 'data') continue;
      const { text, note } = this.readCsv(asset, (t, n) => this.tableArrived(asset.id, t, n));
      this.csvText.set(asset.id, text);
      if (note !== null) notes.set(asset.id, note);
    }
    const csv = (id: string): string | null => this.csvText.get(id) ?? null;
    this.csv = csv;
    let bytes: Uint8Array;
    try {
      bytes = packer.pack({ ...bundle, assets: assetList } as never, csv);
    } catch (e) {
      this.call(['dispose']);
      this.project = null;
      this.fail('load', e);
      return;
    }
    for (const [id, text] of this.csvText) {
      const error = text === null ? undefined : packer.dataError(id);
      if (error !== undefined) notes.set(id, { error });
    }
    const settings = JSON.stringify(
      mark({
        play: options.mode === 'play',
        deviceProfile: options.deviceProfile,
        locale: options.locale,
        theme: options.theme,
        seed: options.seed,
        rootDocId: options.rootDocId ?? '',
        clock: true,
        utcOffset: true,
        feeds: options.feeds !== undefined,
        simulate: options.simulate !== false,
        tables: Object.fromEntries(notes),
      }),
    );
    const problem = this.logic.withBytes(bytes, (at, size) =>
      this.logic.withText(settings, (o, oSize) =>
        this.logic.text(this.logic.m._artz_logic_load(this.id, at, size, o, oSize)),
      ),
    );
    if (problem !== '') this.fail('load', new Error(`The project cannot be played: ${problem}`));
  }

  step(dtMs: number): FrameStats {
    if (this.disposed) return { t: this.t, layoutNodes: 0, renderUpdates: 0 };
    const stats = parse(
      this.logic.text(this.logic.m._artz_logic_step(this.id, Number.isFinite(dtMs) ? dtMs : 0)),
    ) as FrameStats & { redraw3d?: number[] };
    this.t = stats.t;
    // As today's logic: no list when no 3D view draws again.
    if (stats.redraw3d !== undefined && stats.redraw3d.length === 0) delete stats.redraw3d;
    return stats;
  }

  dispatch(input: InputEvent): void {
    this.call(['dispatch', input]);
  }

  applyDocChange(change: DocChange): ApplyResult {
    if (this.disposed || this.project === null) return failed('No bundle loaded');
    switch (change.type) {
      case 'docPatch': {
        const project = this.isProjectId(change.docId);
        const current = project ? this.project : this.docs.get(change.docId);
        if (current === undefined) return failed(`Unknown document "${change.docId}"`);
        let next: unknown;
        try {
          next = applyPatch(current, change.ops);
        } catch (e) {
          if (e instanceof PatchError) return failed(e.message);
          throw e;
        }
        const id = project ? this.projectId() : change.docId;
        if (next === undefined) return this.removeDoc(id);
        if (!isPlainObject(next)) return failed('A document must be a JSON object');
        if (
          !project &&
          PATCH_FORMATS.has(current['format']) &&
          next['format'] === current['format'] &&
          plainPropPatch(change.ops)
        ) {
          this.docs.set(id, next);
          const r = this.call(['patchDoc', id, change.ops]) as
            (ApplyResult & { fallback?: boolean }) | undefined;
          if (r !== undefined && r.fallback !== true) {
            return r.error === undefined
              ? { ok: r.ok, rebuilt: r.rebuilt }
              : { ok: r.ok, rebuilt: r.rebuilt, error: r.error };
          }
          // Not taken: the change comes as a package, as any other.
          return this.change('set', id, next['format']);
        }
        return this.setDoc(id, next);
      }
      case 'docSet': {
        const id = docIdOf(change.doc);
        if (id === null) return failed('Document has no known format or id');
        return this.setDoc(id, change.doc);
      }
      case 'docRemove':
        return this.removeDoc(change.docId);
      default:
        return failed('Unknown change type');
    }
  }

  private projectId(): string {
    const id = this.project?.['id'];
    return typeof id === 'string' ? id : PROJECT_DOC_ALIAS;
  }

  private isProjectId(id: string): boolean {
    return id === PROJECT_DOC_ALIAS || id === this.projectId();
  }

  private setDoc(id: string, next: DocData): ApplyResult {
    let format: unknown;
    if (next['format'] === 'hmicraft.project' || this.isProjectId(id)) {
      this.project = next;
      format = 'hmicraft.project';
      id = this.projectId();
    } else {
      format = next['format'] ?? this.docs.get(id)?.['format'];
      this.docs.set(id, next);
    }
    return this.change('set', id, format);
  }

  private removeDoc(id: string): ApplyResult {
    if (this.isProjectId(id)) return failed('The project document cannot be removed');
    const prev = this.docs.get(id);
    if (prev === undefined) return failed(`Unknown document "${id}"`);
    this.docs.delete(id);
    return this.change('remove', id, prev['format']);
  }

  /**
   * The documents and assets as they are now, as a package with the numbers of the earlier ones;
   * `op` "asset" reloads the asset `id` of kind `format`.
   */
  private change(
    op: 'set' | 'remove' | 'asset',
    id: string,
    format: unknown,
    table: TableNote | null = null,
  ): ApplyResult {
    const packer = this.packer;
    if (packer === null || this.project === null) return failed('No bundle loaded');
    let bytes: Uint8Array;
    try {
      bytes = packer.pack(
        { project: this.project, documents: [...this.docs.values()], assets: this.bundleAssets },
        this.csv,
      );
    } catch (e) {
      return failed(e instanceof Error ? e.message : String(e));
    }
    const f = typeof format === 'string' ? format : '';
    // A CSV not in the package: why (not read, still being read, or not a table).
    let note = table;
    if (op === 'asset' && f === 'data' && note === null && this.csvText.get(id) != null) {
      const error = packer.dataError(id);
      if (error !== undefined) note = { error };
    }
    const json = JSON.stringify(
      op === 'asset' ? { op, id, kind: f, table: note } : { op, id, format: f },
    );
    const answer = this.logic.withBytes(bytes, (at, size) =>
      this.logic.withText(json, (c, cSize) =>
        parse(this.logic.text(this.logic.m._artz_logic_change(this.id, at, size, c, cSize))),
      ),
    ) as ApplyResult | undefined;
    return answer ?? failed('The change could not be applied');
  }

  setDataOverride(path: string, value: unknown): void {
    this.call(['setDataOverride', path, value ?? null]);
  }

  canFrame(frame: CanFrameData): void {
    this.call(['canFrame', frame]);
  }

  canReplay(
    frames: readonly (CanFrameData & { t: number })[] | null,
    options?: { speed?: number; loop?: boolean },
  ): void {
    this.call(['canReplay', frames, options?.speed ?? 1, options?.loop === true]);
  }

  canSimulate(source: string, message: string, on: boolean): boolean {
    return this.call(['canSimulate', source, message, on]) === true;
  }

  simulate(on: boolean): void {
    this.call(['simulate', on]);
  }

  control(cmd: ControlCommand): void {
    this.call(['control', cmd]);
  }

  pinState(instancePath: string, group: string, state: string | null): void {
    this.call(['pinState', instancePath, group, state]);
  }

  previewStateTransition(instancePath: string, group: string, to: string): number {
    const ms = this.call(['previewStateTransition', instancePath, group, to]);
    return typeof ms === 'number' ? ms : 0;
  }

  scrubAnimation(instancePath: string, name: string, tMs: number | null): void {
    this.call(['scrubAnimation', instancePath, name, tMs]);
  }

  getDisplayedValue(nodePath: string, prop: string): { value: unknown; layer: Layer } | undefined {
    return this.call(['getDisplayedValue', nodePath, prop]) as
      { value: unknown; layer: Layer } | undefined;
  }

  getLayoutBox(nodePath: string): LayoutBox | null {
    return (this.call(['getLayoutBox', nodePath]) as LayoutBox | null | undefined) ?? null;
  }

  getGridTracks(nodePath: string): GridTracks | null {
    return (this.call(['getGridTracks', nodePath]) as GridTracks | null | undefined) ?? null;
  }

  getWorldBox(nodePath: string): Quad | null {
    return (this.call(['getWorldBox', nodePath]) as Quad | null | undefined) ?? null;
  }

  getGuide(nodePath: string): GuideView | null {
    const view = this.call(['getGuide', nodePath]) as Omit<GuideView, 'nearest'> | null | undefined;
    if (view === null || view === undefined) return null;
    return {
      ...view,
      nearest: (x, y) => {
        const at = this.call(['guideNearest', nodePath, x, y]);
        return typeof at === 'number' ? at : 0;
      },
    };
  }

  pick(x: number, y: number): readonly string[] {
    return (this.call(['pick', x, y]) as string[] | undefined) ?? [];
  }

  pickDrawn(x: number, y: number): readonly string[] {
    return (this.call(['pickDrawn', x, y]) as string[] | undefined) ?? [];
  }

  rootInstancePath(): string | null {
    return (this.call(['rootInstancePath']) as string | null | undefined) ?? null;
  }

  snapshot(options?: { includeValues?: readonly string[]; includeCan?: number }): PlayerSnapshot {
    const s = (this.call([
      'snapshot',
      options?.includeValues ?? null,
      options?.includeCan ?? null,
    ]) ?? {}) as Omit<PlayerSnapshot, 'screens'>;
    const root = s.navigators?.[0];
    return { ...s, t: typeof s.t === 'number' ? s.t : this.t, screens: root?.stack ?? [] };
  }

  onTrace(fn: (entry: TraceEntry) => void): () => void {
    this.traceListeners = [...this.traceListeners, fn];
    return () => {
      this.traceListeners = this.traceListeners.filter((l) => l !== fn);
    };
  }

  onLog(fn: (entry: LogEntry) => void): () => void {
    this.logListeners = [...this.logListeners, fn];
    return () => {
      this.logListeners = this.logListeners.filter((l) => l !== fn);
    };
  }

  onWrite(fn: (path: string, value: unknown) => void): () => void {
    this.writeListeners = [...this.writeListeners, fn];
    return () => {
      this.writeListeners = this.writeListeners.filter((l) => l !== fn);
    };
  }

  writeData(path: string, value: unknown): void {
    this.call(['writeData', path, value ?? null]);
  }

  setTheme(theme: string): void {
    this.call(['setTheme', theme]);
  }

  setLocale(locale: string): void {
    this.call(['setLocale', locale]);
  }

  getData(path: string): unknown {
    return this.call(['getData', path]);
  }

  resetRoot(screenId: string): void {
    this.call(['resetRoot', screenId]);
  }

  setDeviceProfile(profile: DeviceProfile): void {
    this.call(['setDeviceProfile', profile]);
  }

  reloadAsset(asset: BundleAsset): void {
    if (this.disposed || this.project === null) return;
    const raw: unknown = asset;
    const a = isPlainObject(raw) ? raw : {};
    const id = a['id'];
    const kind = a['kind'];
    const url = a['url'];
    if (
      typeof id !== 'string' ||
      typeof url !== 'string' ||
      typeof kind !== 'string' ||
      !ASSET_KINDS.has(kind)
    ) {
      // The logic answers with `asset.invalid`.
      this.change('asset', typeof id === 'string' ? id : '', '');
      return;
    }
    const meta = isPlainObject(a['meta']) ? a['meta'] : {};
    const next = { id, kind, url, meta } as BundleAsset;
    this.assets.set(id, next);
    this.bundleAssets = [...this.bundleAssets.filter((b) => b.id !== id), next as never];
    if (kind !== 'data') {
      this.change('asset', id, kind);
      return;
    }
    // A CSV is read again; a promise applies when it settles, the table before stays meanwhile.
    const { text, note } = this.readCsv(next, (t, n) => this.tableArrived(id, t, n));
    if (note?.pending === true) return;
    this.tableArrived(id, text, note);
  }

  stats(): PlayerStats {
    return (
      (this.call(['stats']) as PlayerStats | undefined) ?? { nodes: 0, bindings: 0, instances: 0 }
    );
  }

  setClock(nowMs: () => number): void {
    this.clockFn = nowMs;
  }

  dispose(): void {
    if (this.disposed) return;
    for (const c of this.feeds.values()) c.close();
    this.feeds.clear();
    // The tree leaves the drawing (05 § 5.14), then the player goes.
    this.call(['dispose']);
    this.disposed = true;
    this.generation++;
    this.logic.m._artz_logic_destroy(this.id);
    this.logic.players.delete(this.id);
  }

  setEditorCamera(camera: EditorCamera3D | null): void {
    this.call(['setEditorCamera', camera]);
  }

  setEditorAids(aids: { grid?: boolean; axes?: boolean }): void {
    this.call(['setEditorAids', aids]);
  }

  setEditorLook(look: EditorLook3D | null): void {
    this.call(['setEditorLook', look]);
  }

  pick3d(x: number, y: number): readonly string[] {
    return (this.call(['pick3d', x, y]) as string[] | undefined) ?? [];
  }

  getBounds3d(nodePath: string): Bounds3D | null {
    return (this.call(['getBounds3d', nodePath]) as Bounds3D | null | undefined) ?? null;
  }

  getView3d(viewportPath?: string): View3D | null {
    return (this.call(['getView3d', viewportPath ?? '']) as View3D | null | undefined) ?? null;
  }

  getModelInfo(nodePath: string): ModelInfo | null {
    return (this.call(['getModelInfo', nodePath]) as ModelInfo | null | undefined) ?? null;
  }

  previewClip(nodePath: string, clip: string | null): void {
    this.call(['previewClip', nodePath, clip]);
  }
}
