/**
 * Message payloads of the editor↔player protocol (08 § 8.3).
 *
 * Fields marked **extension** are not (yet) in 08 § 8.3; they are optional, so a player or
 * editor that does not know them keeps working (unknown fields are ignored on both sides).
 */
import type { BundleDocument, DeviceProfile } from '@hmicraft/schema';

/** A JSON document as sent over the protocol (a project document's data). */
export type DocData = Readonly<Record<string, unknown>>;

/** RFC 6902 operation on one document (the subset the model produces). */
export interface JsonPatchOp {
  op: 'add' | 'remove' | 'replace';
  /** JSON Pointer into the document. */
  path: string;
  value?: unknown;
}

// ------------------------------------------------------------------------------- handshake

/** What the player's device can do (`hello.capabilities`). */
export interface Capabilities {
  webgl2: boolean;
  /** `MAX_TEXTURE_SIZE` of the WebGL2 context, 0 without WebGL2. */
  maxTextureSize: number;
  /** GPU renderer string (unmasked when the browser allows it), '' if unknown. */
  renderer: string;
  /** `window.devicePixelRatio`. */
  dpr: number;
  /** Size of the player's viewport in CSS px. */
  screen: readonly [number, number];
  /** True if the device has a touch screen. */
  touch: boolean;
}

export interface HelloPayload {
  /** Protocol version the player speaks (`PROTOCOL_VERSION`). */
  protocol: number;
  /** Player build version, e.g. `1.0.0`. */
  player: string;
  capabilities: Capabilities;
}

/** Overlay and inspection switches (`init.options`, `setOptions`). */
export interface PlayOptions {
  /** Show a circle at every active pointer. */
  showTouches: boolean;
  /** Outline the layout box of every node. */
  layoutBounds: boolean;
  /** Inspect mode: a tap picks a node (`picked`) instead of reaching the prototype. */
  inspect: boolean;
  /** Draw the performance HUD (and send `perf` once per second). */
  perfHud: boolean;
  /**
   * **Extension.** Send `perf` once per second without drawing the HUD (e.g. while the editor's
   * Play Inspector shows performance). `perf` is also sent while `perfHud` or `inspect` is on.
   */
  perf: boolean;
  /**
   * **Extension.** "3D redraw flashes" (07 § 7.15): briefly outline every `viewport3d` that drew
   * its scene again in a frame (05 § 5.12 `onDemand`; a `continuous` viewport stays outlined).
   */
  redrawFlashes: boolean;
}

/**
 * **Extension.** Bytes of an asset file, sent over the channel because the sandboxed Play iframe
 * cannot read the editor's `blob:` or asset-protocol URLs. The player turns them into object URLs
 * of its own. ArrayBuffers can be transferred (`transfer`) instead of copied.
 */
export interface AssetBytes {
  bytes: ArrayBuffer;
  /** MIME type, e.g. `image/png`, `font/woff2`. Optional: decoders sniff the bytes. */
  mime?: string;
}

interface InitCommon {
  deviceProfile: DeviceProfile;
  /** Screen the root navigator starts at; null/absent = `project.startScreen`. */
  startScreen?: string | null;
  locale: string;
  theme: string;
  seed: number;
  /** Missing switches are off. */
  options?: Partial<PlayOptions>;
  /** **Extension.** False: the prototype starts without simulation (`simulate`). */
  simulate?: boolean;
  /**
   * **Extension.** More displays of the same vehicle (the in-vehicle view of Play): each runs the
   * project on a device of its own, in the same frame and with the same data as the first one.
   */
  companions?: readonly CompanionInit[];
  /**
   * **Extension.** Asset bytes by asset id. For an asset listed here the player ignores the
   * bundle's `url` and uses an object URL of these bytes; other assets load from their `url`.
   */
  assets?: Readonly<Record<string, AssetBytes>>;
  /**
   * **Extension.** The engine's files (09 § 9.4): its drawing's WebAssembly module and built-in
   * font (`wasm`, `font`) and its logic's module (`logic`), for a page that cannot fetch them
   * (the sandboxed in-editor Play page). Absent: the page uses the files served next to it
   * (device preview, web export).
   */
  engine?: { wasm: ArrayBuffer; font: ArrayBuffer; logic: ArrayBuffer };
}

/** A further display (`init.companions`). */
export interface CompanionInit {
  deviceProfile: DeviceProfile;
  /** The screen it shows. */
  startScreen: string;
  /**
   * Another project that this display runs, with its asset bytes; absent: that of `init`. Data fields
   * with the same path and type have the same values in both. Changes (`docPatch`, `assetChanged`) are
   * for the project of `init` only.
   */
  bundle?: BundleDocument;
  assets?: Readonly<Record<string, AssetBytes>>;
}

/** `init`: the bundle inline (in-editor Play) or by URL (device preview). */
export type InitPayload = InitCommon &
  ({ bundle: BundleDocument; bundleUrl?: never } | { bundleUrl: string; bundle?: never });

export interface ReadyPayload {
  /** Time from receiving `init` to the first frame, ms. */
  loadMs: number;
}

// ------------------------------------------------------------------------------- editor → player

export interface DocPatchPayload {
  docId: string;
  /** The player's revision of the document that `ops` apply to. */
  baseRev: number;
  /** The document's revision after `ops`. */
  rev: number;
  ops: readonly JsonPatchOp[];
}

export interface DocSetPayload {
  doc: DocData;
  rev: number;
  /**
   * **Extension.** The document id (model `DocId`: the document's `id`, `tokens`, or
   * `strings:<locale>`). Optional: the player derives it from the document when absent.
   */
  docId?: string;
}

export interface DocRemovePayload {
  docId: string;
}

export type AssetKind = 'image' | 'font' | 'model' | 'environment' | 'data';

export interface AssetChangedPayload {
  assetId: string;
  /** New URL of the asset. Ignored when `bytes` is present (may then be ''). */
  url: string;
  /** `sha256:<hex>` of the file. */
  hash: string;
  /** The asset document (its `kind` says how to load it). */
  meta: DocData;
  /** **Extension.** Asset kind, when `meta.kind` is absent. */
  kind?: AssetKind;
  /** **Extension.** New file bytes (see `AssetBytes`). */
  bytes?: ArrayBuffer;
  /** **Extension.** MIME type of `bytes`. */
  mime?: string;
}

export type ControlCmd = 'pause' | 'resume' | 'step' | 'restart' | 'timeScale';

export interface ControlPayload {
  cmd: ControlCmd;
  /** `step`: virtual ms to advance (default one 60 Hz frame); `timeScale`: the scale (0.1–2). */
  value?: number;
}

export interface NavigatePayload {
  screen: string;
}

export interface DataOverridePayload {
  /** Data path, e.g. `data.vehicle.speed`. */
  path: string;
  /** New value; null clears the override. */
  value: unknown;
}

/**
 * **Extension.** Writes a data value as if the prototype had done it (03 § 3.3 `setData`), from the
 * panel of a client demo (07 § 7.25): the prototype can change it again afterwards, unlike an
 * override. Only plain, writable fields; anything else is ignored.
 */
export interface DataWritePayload {
  path: string;
  value: unknown;
}

/** **Extension (P1).** A CAN frame (05 § 5.9.1): `data` in hex, 2 digits a byte. */
export interface CanFramePayload {
  id: number;
  extended?: boolean;
  data: string;
}

/** **Extension (P1).** A recording to play (`null`: stop), `t` in ms from its start. */
export type CanReplayPayload = {
  frames: readonly (CanFramePayload & { t: number })[];
  speed?: number;
  loop?: boolean;
} | null;

/** **Extension (P1).** The simulated bus on or off for one message of data document `source`. */
export interface CanSimulatePayload {
  source: string;
  message: string;
  on: boolean;
}

/**
 * **Extension.** All simulation on or off (05 § 5.9): the waves and CSV files of the signals, and
 * the simulated bus. Off, the prototype shows what an exported app shows without a car.
 */
export interface SimulatePayload {
  on: boolean;
}

/** Where a display is seen in the vehicle (`vehicle`). */
export interface VehicleDisplay {
  /** From its picture (0 to 1 across and down) to CSS px of the page, by rows. */
  matrix: readonly number[];
  /** Size its picture is drawn at, CSS px. */
  width: number;
  height: number;
}

/**
 * **Extension.** The in-vehicle view: the displays (the first one, then `init.companions`) as they
 * are seen in a cabin that the editor draws over the page. Null for a display that cannot be seen.
 * `null` instead of the message's content: the flat view again.
 */
export type VehiclePayload = {
  displays: readonly (VehicleDisplay | null)[];
  /** Send `displayLight` while it changes. */
  light?: boolean;
  /** The key for a closer look is held in the editor: answer with `look` as if it were held here. */
  closer?: boolean;
} | null;

/** **Extension.** Asks for the picture of a display (`picture`), width × height px. */
export interface GetPicturePayload {
  display: number;
  width: number;
  height: number;
}

/** **Extension.** Asks for the texts that each display shows now (`texts`). */
export type GetTextsPayload = Readonly<Record<string, never>>;

export interface SetOptionsPayload extends Partial<PlayOptions> {
  theme?: string;
  locale?: string;
}

export interface HighlightPayload {
  /** Global node path (05 § 5.17), or null to remove the outline. */
  nodePath: string | null;
}

export interface GetSnapshotPayload {
  /** Node paths whose displayed values to include (`snapshot.values`). */
  includeValues?: readonly string[];
  /**
   * **Extension.** Data paths (`data.vehicle.speed`) whose current values to include
   * (`snapshot.data`), for the editor's Data panel during Play (07 § 7.10).
   */
  includeData?: readonly string[];
  /** **Extension (P1).** The CAN bus log after this log number (`snapshot.can`). */
  includeCan?: number;
}

/** `ping` and `pong` carry no data. */
export type EmptyPayload = Readonly<Record<string, never>>;

// ------------------------------------------------------------------------------- player → editor

export interface ResyncPayload {
  docId: string;
}

export interface LogPayload {
  level: 'info' | 'warn' | 'error';
  message: string;
  docId?: string;
  nodeId?: string;
  /** Virtual time, ms. */
  t: number;
}

/**
 * A trace entry. `kind` is one of `event`, `trigger`, `action`, `state`, `nav`, `data` (and
 * whatever newer runtimes add), or `dropped`: then `count` entries were dropped by the rate limit
 * in the last second and `t` is the virtual time of the last one.
 */
export interface TracePayload {
  t: number;
  kind: string;
  /** **Extension.** Instance or node path the entry is about (runtime-core `TraceEntry.path`). */
  path?: string;
  detail?: unknown;
  /** `dropped` only: number of entries dropped. */
  count?: number;
}

export interface PerfPayload {
  /** Frames per second over the last second. */
  fps: number;
  /** Median and 95th percentile of the frame's CPU time (step + render), ms. */
  frameP50: number;
  frameP95: number;
  drawCalls: number;
  triangles: number;
  /** Estimated GPU texture memory, MB. */
  textureMB: number;
  /** Live bindings. */
  bindings: number;
  /** **Extension.** Live nodes. */
  nodes?: number;
}

export interface PickedPayload {
  /**
   * Top-most node under the tap, or null if there is none. On a `viewport3d` (P1, 07 § 7.15) it
   * is the nearest model under the tap inside the viewport's scene, as `<model path>#<glTF node>`
   * when the tap hits a named part, else the model path.
   */
  nodePath: string | null;
  /**
   * **Extension.** Every node under the tap, top-most first: on a viewport3d the 3D paths
   * (`…#part`, then the model, nearest model first) before the 2D ones.
   */
  paths?: readonly string[];
}

export type ValueLayer = 'default' | 'authored' | 'runtime' | 'state' | 'animation';

export interface SnapshotPayload {
  /** Virtual time, ms. */
  t: number;
  navigators: readonly { host: string; stack: readonly string[] }[];
  states: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Displayed values of `getSnapshot.includeValues`: node path → prop → value and layer. */
  values: Readonly<Record<string, Readonly<Record<string, { value: unknown; layer: ValueLayer }>>>>;
  /** **Extension.** The theme and the language it shows now. */
  theme?: string;
  locale?: string;
  /** **Extension.** Values of `getSnapshot.includeData`; a path that does not exist is absent. */
  data?: Readonly<Record<string, unknown>>;
  /** **Extension.** Open overlays, bottom first. */
  overlays?: readonly { id: string; component: string; path: string }[];
  /** **Extension.** True while paused. */
  paused?: boolean;
  /** **Extension.** Current time scale. */
  timeScale?: number;
  /** False without simulation (`simulate`). */
  simulated?: boolean;
  /**
   * **Extension.** The external data feeds of the run (P1, 08 § 8.5: "The Data panel shows the
   * connection state"), by source name. Absent when no feed is enabled.
   */
  feeds?: readonly FeedStatusPayload[];
  /** **Extension (P1).** The CAN bus after `getSnapshot.includeCan` (05 § 5.9.1). */
  can?: CanSnapshotPayload;
}

/** **Extension (P1).** The CAN bus log and its messages. */
export interface CanSnapshotPayload {
  seq: number;
  frames: readonly (CanFramePayload & {
    seq: number;
    t: number;
    dir: 'sim' | 'in' | 'out';
    extended: boolean;
  })[];
  messages: readonly {
    source: string;
    name: string;
    id: number;
    simulated: boolean;
    /** It did not come within its time limit: fields of it have no value. */
    silent?: boolean;
    frames: number;
  }[];
}

/** **Extension.** Connection state of one external data feed (08 § 8.5), in `snapshot.feeds`. */
export interface FeedStatusPayload {
  /** Data source name: the feed writes under `data.<source>`. */
  source: string;
  url: string;
  /** `closed`: not connected; the player retries with backoff. */
  state: 'connecting' | 'open' | 'closed';
  /** Why the connection last closed or failed. */
  error?: string;
  /** Messages received. */
  received: number;
  /** Items rejected (outside the branch, unknown paths, type mismatches). */
  rejected: number;
  /** `write` messages sent (`sendWrites`). */
  sent: number;
}

/** **Extension.** The mean color of each display, linear red, green and blue, 0 to 1. */
export interface DisplayLightPayload {
  colors: readonly (readonly [number, number, number])[];
}

/** **Extension.** The answer to `getPicture`: 4 bytes per px, the first row at the top. */
export interface PicturePayload {
  width: number;
  height: number;
  pixels: ArrayBuffer;
}

/** A text on a display, in design px of its device. */
export interface ShownText {
  /** Global node path (05 § 5.17). */
  path: string;
  text: string;
  /** Font size as it is drawn: scaled, and smaller where the text shrinks to its box. */
  size: number;
  /** Font family, the project's default font included. */
  family: string;
  /** Corners around its lines: top left, top right, bottom right, bottom left. */
  quad: readonly (readonly [number, number])[];
}

/** **Extension.** The answer to `getTexts`: the visible texts of each display. */
export interface TextsPayload {
  displays: readonly (readonly ShownText[])[];
}

/**
 * **Extension.** Input beside the displays of the in-vehicle view: turning the head by dragging
 * (CSS px), a narrower view with the wheel, straight ahead again with a double click, and a closer
 * look at a display while a key is held (`close`: which one, null when it ends).
 */
export type LookPayload =
  | { kind: 'drag'; dx: number; dy: number }
  | { kind: 'zoom'; delta: number }
  | { kind: 'reset' }
  | { kind: 'close'; display: number | null };

export interface ErrorPayload {
  code: string;
  message: string;
}

// ------------------------------------------------------------------------------- message maps

/** Messages the editor sends, by type. */
export interface EditorMessages {
  init: InitPayload;
  docPatch: DocPatchPayload;
  docSet: DocSetPayload;
  docRemove: DocRemovePayload;
  assetChanged: AssetChangedPayload;
  control: ControlPayload;
  navigate: NavigatePayload;
  dataOverride: DataOverridePayload;
  dataWrite: DataWritePayload;
  canFrame: CanFramePayload;
  canReplay: CanReplayPayload;
  canSimulate: CanSimulatePayload;
  simulate: SimulatePayload;
  setOptions: SetOptionsPayload;
  highlight: HighlightPayload;
  getSnapshot: GetSnapshotPayload;
  vehicle: VehiclePayload;
  getPicture: GetPicturePayload;
  getTexts: GetTextsPayload;
  ping: EmptyPayload;
}

/**
 * Messages the player sends, by type. These are also the only types a device may send in
 * on-device preview (08 § 8.4): the editor ignores anything else.
 */
export interface PlayerMessages {
  hello: HelloPayload;
  ready: ReadyPayload;
  resync: ResyncPayload;
  log: LogPayload;
  trace: TracePayload;
  perf: PerfPayload;
  picked: PickedPayload;
  snapshot: SnapshotPayload;
  displayLight: DisplayLightPayload;
  picture: PicturePayload;
  texts: TextsPayload;
  look: LookPayload;
  error: ErrorPayload;
  pong: EmptyPayload;
}

export type EditorMessageType = keyof EditorMessages;
export type PlayerMessageType = keyof PlayerMessages;

export const EDITOR_MESSAGE_TYPES: readonly EditorMessageType[] = [
  'init',
  'docPatch',
  'docSet',
  'docRemove',
  'assetChanged',
  'control',
  'navigate',
  'dataOverride',
  'dataWrite',
  'canFrame',
  'canReplay',
  'canSimulate',
  'simulate',
  'setOptions',
  'highlight',
  'getSnapshot',
  'vehicle',
  'getPicture',
  'getTexts',
  'ping',
];

export const PLAYER_MESSAGE_TYPES: readonly PlayerMessageType[] = [
  'hello',
  'ready',
  'resync',
  'log',
  'trace',
  'perf',
  'picked',
  'snapshot',
  'displayLight',
  'picture',
  'texts',
  'look',
  'error',
  'pong',
];

/** All switches off. */
export const DEFAULT_PLAY_OPTIONS: Readonly<PlayOptions> = {
  showTouches: false,
  layoutBounds: false,
  inspect: false,
  perfHud: false,
  perf: false,
  redrawFlashes: false,
};

/** Error codes the endpoints and the player use (`error.code`, `ProtocolError.code`). */
export const ERROR_CODES = {
  /** The peer speaks a different protocol version (`v`). Fatal. */
  version: 'protocol.version',
  /** No `hello` arrived in time. Fatal. */
  helloTimeout: 'protocol.helloTimeout',
  /** The player reported a fatal error (`error` message). */
  player: 'player.error',
  /** The player has no WebGL2 (08 § 8.2). */
  noWebgl2: 'player.webgl2',
  /** The player could not load the bundle or start. */
  loadFailed: 'player.load',
  /** The frame loop failed repeatedly; the player stopped. */
  crashed: 'player.crashed',
} as const;
