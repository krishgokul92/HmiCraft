/**
 * The Player contract (09 § 9.3). Design mode (05 § 5.16) and Play mode (05 § 5.3–5.15) for the
 * 2D node types, with navigators, page transitions and overlays (03 § 3.6–3.7, 05 § 5.8),
 * keyframe animations (03 § 3.5, 05 § 5.6; scrubbed in design mode with `scrubAnimation`), and 3D
 * scenes in `viewport3d` nodes (02 § 2.14, 05 § 5.12) with the scene editor's design-mode queries
 * (07 § 7.14: `setEditorCamera`, `pick3d`, `getBounds3d`, `getView3d`, `getModelInfo`,
 * `previewClip`).
 */
import type { BundleDocument, DeviceProfile } from '@hmicraft/schema';

import type {
  AlphaMode,
  Bounds3D,
  BundleAsset,
  EditorCamera3D,
  EditorLook3D,
  GltfMaterialInfo,
  ModelInfo,
  RenderBackend,
  Vec3,
} from './backend';
import type { FeedStatus, FeedTransport } from './feed';

export type {
  AlphaMode,
  Bounds3D,
  EditorCamera3D,
  EditorLook3D,
  GltfMaterialInfo,
  ModelInfo,
  Vec3,
};

/**
 * The tracks a grid container was last laid out with (for the editor's grid lines, 07 § 7.3):
 * start offsets and sizes in the container's box space (padding included in the starts).
 */
export interface GridTracks {
  readonly columns: readonly { readonly start: number; readonly size: number }[];
  readonly rows: readonly { readonly start: number; readonly size: number }[];
}

/** The bundle a player loads (04 § 4.8). */
export type Bundle = BundleDocument;

export interface PlayerOptions {
  mode: 'design' | 'play';
  deviceProfile: DeviceProfile;
  locale: string;
  theme: string;
  seed: number;
  backend: RenderBackend;
  /**
   * Design mode: the host document shown at the root instead of `project.startScreen`. A screen
   * fills the device size; a component shows at its authored size (07 § 7.3); a 3D scene is
   * drawn full-frame at the device size (07 § 7.14: the editor passes the tab size as the device
   * profile), through its first camera or the editor camera (`setEditorCamera`).
   * Play mode: the screen the root navigator starts at instead of `project.startScreen`
   * (08 § 8.3 `init.startScreen`, "Play from here").
   */
  rootDocId?: string;
  /**
   * Offset of the host's time zone from UTC at `epochMs`, in minutes (east positive), for
   * `formatTime` (06 § 6.5). Inject it where results must not depend on the machine (tests,
   * conformance, 05 § 5.15). Default: the JS engine's local time zone.
   */
  utcOffsetMinutes?: (epochMs: number) => number;
  /**
   * P1 sequences (02 § 2.13, 05 § 5.9): reads a CSV data asset (a `sequence` field's `source`)
   * as text. A string applies at once; a promise when it settles, and until then the sequence is
   * null (Play mode updates it in phase 4). Without a reader, sequences are null with a
   * `data.sequenceUnavailable` warning. Never called for assets no sequence plays.
   */
  readDataAsset?: (asset: BundleAsset) => string | Promise<string>;
  /**
   * P1 external data feeds (08 § 8.5), Play mode only: the host's transport (apps/player: a
   * WebSocket client with auto-reconnect). Without it, feeds stay off.
   */
  feeds?: FeedTransport;
  /**
   * Play mode: false starts without simulation (05 § 5.9, `simulate`): only the car, the feeds
   * and the overrides give values, as in an exported app. Default: on.
   */
  simulate?: boolean;
}

/** A point in root design px (the device-sized screen space, before editor zoom/pan). */
export type Point = readonly [number, number];

/** A motion guide as the editor shows it (05 § 5.4.6), in root design px. */
export interface GuideView {
  /** Path of the guide node. */
  readonly path: string;
  readonly lines: readonly (readonly Point[])[];
  /** One closed line: progress wraps around. */
  readonly closed: boolean;
  /** Length of the line, px. */
  readonly length: number;
  /** The progress (0…1) of the place on the guide nearest to a point. */
  nearest(x: number, y: number): number;
}

/** A node's box corners in root design px: top-left, top-right, bottom-right, bottom-left. */
export type Quad = readonly [Point, Point, Point, Point];

/** Which layer supplies a displayed value (05 § 5.2). */
export type Layer = 'default' | 'authored' | 'runtime' | 'state' | 'animation';

export interface FrameStats {
  /** Virtual time after the step, ms. */
  t: number;
  /** Nodes whose layout was recomputed. */
  layoutNodes: number;
  /** `updateNode` calls made by this step. */
  renderUpdates: number;
  /**
   * Paths of the 3D views this step drew again (05 § 5.12): `viewport3d` node paths, or the root
   * scene's instance path in a scene view. Absent when none did (`onDemand` views whose scene did
   * not change reuse their last frame). Hosts use it for "3D redraw flashes" (07 § 7.15).
   */
  redraw3d?: readonly string[];
}

/**
 * Input events (05 § 5.7). Coordinates are root design px; `t` is the host's timestamp in ms
 * (only differences matter: velocities, long press). Input is queued and dispatched in phase 2
 * of the next `step`. Only the first active pointer is used (05 § 5.7.2); others are ignored.
 */
export type InputEvent =
  | {
      type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel';
      x: number;
      y: number;
      t: number;
      /** Pointer id from the host; defaults to 1. */
      pointerId?: number;
      /**
       * P1: DOM `PointerEvent.pointerType`. Only `mouse` and `pen` pointers hover (02 § 2.7
       * `hovered`, `hoverEnter`/`hoverLeave`); absent = a pointer that does not hover (touch).
       */
      pointerType?: 'mouse' | 'pen' | 'touch';
      /**
       * P1, `pointerDown`: DOM `PointerEvent.button`: 0 the primary button, touch or pen contact
       * (default), 1 middle, 2 secondary. Other buttons press nothing; with `enablePan` they pan
       * an orbiting camera (02 § 2.14.3).
       */
      button?: number;
      /** P1, `pointerDown`: modifier keys. Shift, Ctrl or Meta + primary drag pans an orbit. */
      shiftKey?: boolean;
      ctrlKey?: boolean;
      altKey?: boolean;
      metaKey?: boolean;
    }
  /** P1: the mouse left the screen (its hover ends). */
  | { type: 'pointerLeave'; t: number; pointerId?: number }
  | { type: 'wheel'; x: number; y: number; dx: number; dy: number; t: number }
  | {
      type: 'keyDown' | 'keyUp';
      /**
       * DOM `KeyboardEvent.key`. Hosts map rotary controllers to keys (05 § 5.7.5): clockwise
       * `ArrowDown`, counter-clockwise `ArrowUp`, push `Enter`, back `Escape`; the Android back
       * button is `GoBack` (hardware back, 03 § 3.6).
       */
      key: string;
      t: number;
      repeat?: boolean;
      /** P1: modifier keys (`Shift+Tab` moves focus back, 05 § 5.7.5). */
      shiftKey?: boolean;
      ctrlKey?: boolean;
      altKey?: boolean;
      metaKey?: boolean;
    };

export type ControlCommand =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'restart' }
  | { type: 'step'; dtMs: number }
  | { type: 'timeScale'; value: number };

/** RFC 6902 operation on one document (same shape as `@hmicraft/model`'s `JsonPatchOp`). */
export interface DocPatchOp {
  op: 'add' | 'remove' | 'replace';
  path: string;
  value?: unknown;
}

/** A document change pushed into a running player (08 § 8.3 hot reload). */
export type DocChange =
  | { type: 'docPatch'; docId: string; ops: readonly DocPatchOp[] }
  | { type: 'docSet'; doc: Readonly<Record<string, unknown>> }
  | { type: 'docRemove'; docId: string };

export interface ApplyResult {
  ok: boolean;
  /** True if the change could not be applied incrementally and the root was rebuilt. */
  rebuilt: boolean;
  error?: string;
}

export interface TraceEntry {
  /** Virtual time, ms. */
  t: number;
  kind: string;
  path?: string;
  detail?: unknown;
}

/** A Console entry (05 § 5.14, 08 § 8.3 `log`). The player never throws; failures land here. */
export interface LogEntry {
  level: 'info' | 'warn' | 'error';
  message: string;
  docId?: string;
  nodeId?: string;
  /** Virtual time, ms. */
  t: number;
}

/** One navigator (03 § 3.6): `root`, or the node path of a `navigator`. */
export interface NavigatorSnapshot {
  host: string;
  /** Instance paths of the screens on the stack, bottom first. */
  stack: readonly string[];
}

export interface PlayerSnapshot {
  t: number;
  /** Instance paths of the screens on the root navigator, bottom first. */
  screens: readonly string[];
  /** Every live navigator, root first, then navigator nodes in tree order (08 § 8.3 `snapshot`). */
  navigators: readonly NavigatorSnapshot[];
  /** Current state of every state group, by host instance path, then group name. */
  states: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** Open overlays, bottom first. */
  overlays: readonly { id: string; component: string; path: string }[];
  /** Displayed values of the requested node paths (`snapshot({ includeValues })`). */
  values?: Readonly<Record<string, Readonly<Record<string, { value: unknown; layer: Layer }>>>>;
  /** True while paused (`control pause`). */
  paused: boolean;
  timeScale: number;
  /** False without simulation (`simulate`): signals have no value until something gives them one. */
  simulated: boolean;
  /** Theme and language as they are now: the prototype can change them. */
  theme?: string;
  locale?: string;
  /**
   * Active glTF clips (05 § 5.12) by `model` node path, oldest first; only models that have
   * some. Absent when no model plays a clip.
   */
  clips?: Readonly<Record<string, readonly ClipSnapshot[]>>;
  /**
   * P1: the external data feeds of the session (08 § 8.5) by source name, with their connection
   * state for the Data panel (07 § 7.10). Absent when no feed is enabled.
   */
  feeds?: readonly FeedStatus[];
  /** P1: the CAN bus after `includeCan` (05 § 5.9.1); absent without a CAN catalog. */
  can?: CanSnapshot;
}

/** A CAN frame (05 § 5.9.1): `data` in hex, 2 digits a byte. */
export interface CanFrameData {
  id: number;
  extended?: boolean;
  data: string;
}

/** A frame of the bus log: `sim` simulated, `in` from elsewhere, `out` written by the project. */
export interface CanLogFrame extends CanFrameData {
  seq: number;
  t: number;
  dir: 'sim' | 'in' | 'out';
  extended: boolean;
}

export interface CanSnapshot {
  /** The newest log number: ask for frames after it next time. */
  seq: number;
  frames: readonly CanLogFrame[];
  messages: readonly {
    source: string;
    name: string;
    id: number;
    simulated: boolean;
    /** It did not come within its time limit (`timeoutMs`): fields of it have no value. */
    silent: boolean;
    frames: number;
  }[];
}

/** Counters for the performance HUD (08 § 8.3 `perf`); rendering numbers come from the backend. */
export interface PlayerStats {
  nodes: number;
  bindings: number;
  instances: number;
}

/** One clip of a model (05 § 5.12), as `snapshot().clips` reports it. */
export interface ClipSnapshot {
  clip: string;
  /** Position in the clip, ms; null until the model has loaded. */
  timeMs: number | null;
  weight: number;
  /** `loop: none` reached its end and holds its last pose (`clampWhenFinished`). */
  finished: boolean;
}

/**
 * Camera matrices of a drawn 3D view (07 § 7.14), for SVG gizmos: column-major 4×4 (three.js
 * `elements` order), WebGL clip space. `viewport` is where the view is drawn, in root design px.
 */
export interface View3D {
  view: readonly number[];
  projection: readonly number[];
  viewport: { x: number; y: number; width: number; height: number };
}

/** Layout result of a node in its parent's box space (untransformed). */
export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Player {
  load(bundle: Bundle, options: PlayerOptions): void;
  /** Advances virtual time by `dtMs` (clamped to [0, 100]) and runs one frame (05 § 5.3). */
  step(dtMs: number): FrameStats;
  dispatch(input: InputEvent): void;
  applyDocChange(change: DocChange): ApplyResult;
  setDataOverride(path: string, value: unknown): void;
  control(cmd: ControlCommand): void;
  pinState(instancePath: string, group: string, state: string | null): void;
  /**
   * Design mode (07 § 7.5 "Previewing transitions"): pins state `to` of `group` like
   * `pinState`, but its overrides move from the displayed values with the transition a Play-mode
   * change from the current state would use (05 § 5.5: the first matching `transitions[]` rule,
   * else the group's `transition`; easing, spring duration and delay included) as virtual time
   * advances with `step`. No events run; param overrides pass into instances at once. Returns
   * the transition's length (delay + duration) in ms, 0 if nothing changes (unknown group or
   * state, already in `to`, Play mode). Pinning another state of the group ends it at once.
   */
  previewStateTransition(instancePath: string, group: string, to: string): number;
  /**
   * Design mode (05 § 5.16): shows animation `name` of the document instance at `instancePath` at
   * local time `tMs` (clamped to [0, durationMs], no looping) as layer L4, at once and without
   * events; `null` clears it. A lead segment starts from the displayed value below L4. Like
   * `pinState`, scrubs are re-applied after document, state, theme and locale changes and
   * forgotten by `load`. Play mode ignores it.
   */
  scrubAnimation(instancePath: string, name: string, tMs: number | null): void;
  /**
   * Displayed value of a prop and the layer it comes from (`animation` while an animation drives
   * it, 05 § 5.2). Node paths: 05 § 5.17.
   */
  getDisplayedValue(nodePath: string, prop: string): { value: unknown; layer: Layer } | undefined;
  /** Layout box of a node in its parent's space, or null if it does not exist or is not laid out. */
  getLayoutBox(nodePath: string): LayoutBox | null;
  /**
   * P1 grid layout (05 § 5.4.3): the column and row tracks a grid container was laid out with
   * (start and size in its box space, padding included in the starts), for the editor's grid
   * lines (07 § 7.3). Null if the node is not a laid-out grid container.
   */
  getGridTracks(nodePath: string): GridTracks | null;
  /** The node's transformed box in root design px, for editor overlays. Null if not visible. */
  getWorldBox(nodePath: string): Quad | null;
  /**
   * P1: the motion guide a node follows (05 § 5.4.6), in root design px, for the editor. Null if
   * it has none, or the guide is missing, hidden or has no length.
   */
  getGuide(nodePath: string): GuideView | null;
  /**
   * Design-mode picking: node paths whose transformed box contains the point (root design px),
   * top-most first (reverse paint order). Invisible nodes are skipped.
   */
  pick(x: number, y: number): readonly string[];
  /**
   * As `pick`, but a node counts only where it draws (the editor's canvas, 07 § 7.3): ellipses,
   * arcs and paths by their shape, a line by its width, a shape without fill only on its line, a
   * group only where it fills, strokes or clips. Text, pictures and the rest by their box.
   */
  pickDrawn(x: number, y: number): readonly string[];
  /** Instance path of the root document instance, e.g. `root/scr_home@0`. */
  rootInstancePath(): string | null;
  snapshot(options?: {
    includeValues?: readonly string[];
    /** P1: the CAN bus log after this log number (0: all it keeps). */
    includeCan?: number;
  }): PlayerSnapshot;
  /** P1 (05 § 5.9.1): a CAN frame from elsewhere, decoded in phase 4 of the next step. */
  canFrame(frame: CanFrameData): void;
  /** P1: plays a recording in virtual time (`t` in ms from its start); null stops it. */
  canReplay(
    frames: readonly (CanFrameData & { t: number })[] | null,
    options?: { speed?: number; loop?: boolean },
  ): void;
  /** P1: turns the simulated bus on or off for one message; false when there is none. */
  canSimulate(source: string, message: string, on: boolean): boolean;
  /**
   * Play mode (05 § 5.9): turns all simulation on or off: the waves and CSV files of the signals,
   * and the simulated bus. Off, a signal has no value (null) until a frame, a feed or an override
   * gives it one, as in an exported app without a car.
   */
  simulate(on: boolean): void;
  onTrace(fn: (entry: TraceEntry) => void): () => void;
  /** Console entries: runtime errors and warnings, and the `log` action (05 § 5.14). */
  onLog(fn: (entry: LogEntry) => void): () => void;
  /** What the project writes to its data (`setData`): the path and the stored value. Play mode. */
  onWrite(fn: (path: string, value: unknown) => void): () => void;
  /**
   * What another player of the same project wrote (`onWrite`), e.g. that of the center screen next
   * to this cluster: written in the next step as if this project had done it, without telling this
   * player's own listeners, feeds and CAN bus again. Play mode.
   */
  writeData(path: string, value: unknown): void;
  /** `setTheme` / `setLocale` from the host (08 § 8.3 `setOptions`), same as the actions. */
  setTheme(theme: string): void;
  setLocale(locale: string): void;
  /**
   * Current value of the data tree at `path` (`data.vehicle.speed`), including simulation and
   * overrides, for the Data panel. Undefined if the path does not exist.
   */
  getData(path: string): unknown;
  /** Resets the root navigator to `screenId` (08 § 8.3 `navigate`, "Play from here"). */
  resetRoot(screenId: string): void;
  /**
   * Shows the loaded project on a device of another size without reloading (design and Play
   * mode): the root documents, overlays and the root scene view are laid out again at the new
   * size, and bindings that read `screen` or `device` (06 § 6.4) are re-evaluated. Everything else
   * is kept: states, data, animations and transitions, navigator stacks, overlays, clips, the
   * editor camera and aids, pins and scrubs. The scene editor calls it when its tab is resized
   * (07 § 7.14). A profile without a positive finite size is ignored with a warning.
   */
  setDeviceProfile(profile: DeviceProfile): void;
  /**
   * Hot reload of an asset (08 § 8.3 "Asset: reload. Nodes keep their state"): loads `asset`
   * through the backend again (normally a new `url`; an id the bundle lacks is added) and, once
   * loaded, updates everything that depends on it like a first load: models refresh their
   * `ModelInfo` (override L0 values and names, checked again; clip durations; clips the new
   * model lacks stop with `model.unknownClip`), hug images take the new natural size, fonts
   * re-measure text. Scene state, states and running clips are kept. Traces `asset.loaded` /
   * `asset.failed` like a first load; a failed reload leaves the asset failed. A reload that a
   * newer one of the same asset overtakes is ignored.
   */
  reloadAsset(asset: BundleAsset): void;
  stats(): PlayerStats;
  /** Source of `time.now` (wall clock). */
  setClock(nowMs: () => number): void;
  dispose(): void;

  // 3D scene editing (07 § 7.14), design mode --------------------------------------------------

  /**
   * A scene shown at the root in design mode views through this camera; null = the scene's own
   * camera (its first camera node, else `DEFAULT_CAMERA_3D`).
   */
  setEditorCamera(camera: EditorCamera3D | null): void;
  /** Ground grid and axis lines in the root scene view (design mode only). Omitted = unchanged. */
  setEditorAids(aids: { grid?: boolean; axes?: boolean }): void;
  /**
   * The look of the root scene view (design mode, 07 § 7.14): tone mapping, exposure and bloom,
   * so the scene tab can preview the scene as a viewport shows it; null = the `viewport3d`
   * defaults (ACES, exposure 1, no bloom).
   */
  setEditorLook(look: EditorLook3D | null): void;
  /**
   * Node paths of the models under a point (root design px), nearest first: for each model hit,
   * `<modelPath>#<glTF node name>` (when the backend knows the part), then `<modelPath>`. Looks
   * into the root scene view, or the top-most `viewport3d` under the point. Empty if nothing is
   * hit or the backend cannot raycast.
   */
  pick3d(x: number, y: number): readonly string[];
  /**
   * World-space bounds of a 3D node and its descendants (a glTF node: `<modelPath>#<name>`), for
   * framing (07 § 7.14 `F`). A node without geometry has a zero-size box at its position. Null if
   * the path is not a 3D node or the backend cannot tell.
   */
  getBounds3d(nodePath: string): Bounds3D | null;
  /**
   * The view and projection of the root scene view (no argument), or of a `viewport3d` node, as
   * drawn: the same camera, aspect ratio and formulas, so SVG overlays line up. Null if there is
   * no such view.
   */
  getView3d(viewportPath?: string): View3D | null;
  /** What the model asset of a `model` node contains, once it has loaded; else null. */
  getModelInfo(nodePath: string): ModelInfo | null;
  /**
   * Design mode: previews a glTF clip of a `model` node (Inspector play button): it plays from
   * its start, looping, until another preview or `null` stops it. Keep calling `step` while it
   * runs. Play mode ignores it.
   */
  previewClip(nodePath: string, clip: string | null): void;
}
