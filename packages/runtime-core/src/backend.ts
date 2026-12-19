/**
 * The render backend contract (09 § 9.3, 09 § 9.4). `runtime-core` drives rendering only
 * through this interface. `renderer-web` implements it on PixiJS and three.js;
 * `NullRenderBackend` implements it headlessly for tests and conformance fixtures.
 *
 * **Retained mode.** One tree of render nodes: the 2D nodes of every shown document, and below
 * each `viewport3d` node the 3D nodes of its scene instance (02 § 2.14). A `viewport3d` node's
 * only child is the root (`scene`) node of its scene instance; 3D nodes only have 3D children.
 * `runtime-core` sends only what changed (`updateNode`), and says which viewports must draw their
 * scene again (`render(frame)`, 05 § 5.12 `onDemand`).
 */

/** Backend-side handle of a render node. Assigned by `runtime-core`, unique per player. */
export type RenderId = number;

/**
 * 2D render node types (02 § 2.6). `viewport3d` shows the scene below it (02 § 2.6.13); `path`
 * (P1) draws SVG path data (02 § 2.6.7).
 */
export type RenderNodeType2D =
  'group' | 'rect' | 'ellipse' | 'arc' | 'path' | 'image' | 'text' | 'placeholder' | 'viewport3d';

/** 3D render node types (02 § 2.14.2). `scene` is the root of a scene instance. */
export type RenderNodeType3D = 'scene' | 'group3d' | 'model' | 'camera' | 'light';

export type RenderNodeType = RenderNodeType2D | RenderNodeType3D;

/** The 3D render node types, for backends that dispatch on dimension. */
export const RENDER_NODE_TYPES_3D: ReadonlySet<RenderNodeType> = new Set<RenderNodeType>([
  'scene',
  'group3d',
  'model',
  'camera',
  'light',
]);

/** True for a 3D render node type. */
export function isRenderType3D(type: RenderNodeType): type is RenderNodeType3D {
  return RENDER_NODE_TYPES_3D.has(type);
}

/** Affine 2D matrix `[a, b, c, d, tx, ty]`: x' = a·x + c·y + tx, y' = b·x + d·y + ty. */
export type Matrix2D = readonly [number, number, number, number, number, number];

/** A 3D vector (02 § 2.2 `vec3`). 3D space: right-handed, +Y up, −Z forward, meters (02 § 2.4). */
export type Vec3 = readonly [number, number, number];

/**
 * Local transform of a 3D node in its parent's space (02 § 2.14.2): the matrix is
 * T(position) · R(rotation) · S(scale), `rotation` being Euler angles in degrees applied in XYZ
 * order (three.js `Euler(…, 'XYZ')`). The scene root has none.
 */
export interface Transform3D {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

/** Tone mapping of a viewport's output (02 § 2.6.13). */
export type ToneMapping = 'none' | 'aces' | 'agx' | 'neutral';

/** The editor's free camera in a scene view (07 § 7.14), in world space (meters, degrees). */
export interface EditorCamera3D {
  position: Vec3;
  /** The point the camera looks at (up is +Y). */
  target: Vec3;
  /** Vertical field of view, degrees. Ignored when `orthoHeight` is set. */
  fov: number;
  /** Default 0.1. */
  near?: number;
  /** Default 1000. */
  far?: number;
  /**
   * When set (> 0), the camera is orthographic and shows this many meters vertically (the width
   * follows the view's aspect ratio), like a `camera` node with `projection: orthographic`
   * (02 § 2.14.2 `orthoHeight`). The editor uses it to view through orthographic scene cameras.
   */
  orthoHeight?: number;
}

/**
 * How a `viewport3d` node draws its scene (02 § 2.6.13, 05 § 5.12). Sent whole whenever any
 * field changes.
 */
export interface ViewportOptions {
  /**
   * The camera node to view through, resolved by `runtime-core` from the viewport's `camera` prop
   * (a name; `""` = the first camera in tree order). Null: no camera in the scene; the backend
   * uses `DEFAULT_CAMERA_3D`.
   */
  camera: RenderId | null;
  /** The scene background is ignored; 2D content behind the viewport shows through. */
  transparent: boolean;
  /** Internal resolution multiplier, clamped to [0.25, 2]. Render target = box × this × dpr. */
  renderScale: number;
  /** MSAA when available. */
  antialias: boolean;
  toneMapping: ToneMapping;
  exposure: number;
  /**
   * `onDemand`: the viewport draws again only when `render(frame)` lists it (or the backend has a
   * reason of its own: render target resized, asset decoded, context restored). `continuous`:
   * `runtime-core` lists it in every frame.
   */
  renderMode: 'onDemand' | 'continuous';
  /**
   * Bloom (02 § 2.6.13, P1), with the props.json defaults filled in; absent = no bloom. It is
   * computed from the linear HDR scene after `exposure` and added before tone mapping; where the
   * scene is transparent the glow is added over what lies behind (the background color, or the
   * 2D content of a `transparent` viewport).
   */
  bloom?: BloomOptions;
  /**
   * Design mode, the scene root view only (07 § 7.14): the editor's camera (null = the scene's
   * camera) and the editor aids (ground grid, axis lines). Absent elsewhere.
   */
  editor?: { camera: EditorCamera3D | null; grid: boolean; axes: boolean };
}

/** A viewport's bloom (02 § 2.6.13 `bloom`, P1). */
export interface BloomOptions {
  /** Glow intensity, ≥ 0 (props.json default 1). */
  strength: number;
  /** 0 = a tight glow … 1 = a wide one (three.js `UnrealBloomPass` radius; default 0.5). */
  radius: number;
  /**
   * Linear luminance after `exposure`, before tone mapping, above which pixels glow (default 1:
   * what tone mapping shows near white).
   */
  threshold: number;
}

/**
 * The look of the root scene view in design mode (07 § 7.14: the scene tab can preview how a
 * viewport shows the scene). Unset fields use the `viewport3d` defaults.
 */
export interface EditorLook3D {
  toneMapping?: ToneMapping;
  exposure?: number;
  bloom?: BloomOptions | null;
}

/**
 * The pose of one glTF animation clip on a `model` node (05 § 5.12): the clip time and blend
 * weight to show. Clip playback (`playClip`/`stopClip`: loop, speed, direction, fades,
 * `clampWhenFinished`) runs in `runtime-core` in virtual time; the backend's mixer only shows the
 * poses it is sent (three.js: `action.time`, effective weight, `mixer.update(0)`).
 */
export interface ClipPose {
  /** glTF animation name. */
  clip: string;
  /** Position in the clip, ms, in [0, duration]. */
  timeMs: number;
  /** Blend weight in [0, 1] (crossfades). */
  weight: number;
}

/**
 * A change to one render node. Every field is optional: `runtime-core` sends only what changed
 * since the last update of that node (retained mode, 09 § 9.4).
 */
export interface RenderNodeUpdate {
  /**
   * Resolved props that changed, by name (02 § 2.6, 02 § 2.14.2). Values are literals: tokens,
   * translations and bindings are already resolved. Layout-only props (`x`, `y`, `width`,
   * `constraint*`, …) and transform props are not sent; `size`, `transform` and `transform3d`
   * carry their result. `viewport3d` props travel in `viewport`.
   *
   * `model` nodes also get their override keys: `material.<glTF material>.<param>` (02 § 2.14.2;
   * `null` = the glTF value) and `part.<glTF node>.<prop>` (`visible`; `position`, `rotation`,
   * `scale` relative to the glTF node's own transform; `null` = no override). Keys whose names the
   * loaded model does not contain are not sent (02 § 2.14.2: reported and ignored).
   *
   * `text` nodes also get `fontFallback`: the per-locale fallback families of the active locale
   * (02 § 2.11, P1; `string[]`, `[]` for none), the same list `TextStyle.fallbackFamilies`
   * carries when the node is measured.
   */
  props?: Readonly<Record<string, unknown>>;
  /** 2D: size of the node's untransformed box. The node draws from (0, 0) to (width, height). */
  size?: { width: number; height: number };
  /**
   * 2D: local transform: maps the node's box space to its parent's box space. Includes the layout
   * position, rotation and scale around the pivot.
   */
  transform?: Matrix2D;
  /** 3D nodes (not the scene root): local transform in the parent's space. */
  transform3d?: Transform3D;
  /** False hides the node and its subtree (also used for design-time "hide in editor"). */
  visible?: boolean;
  /** Text shown by a `placeholder` node (e.g. the id of a missing component, 05 § 5.14). */
  label?: string;
  /** `viewport3d` nodes: how the scene is drawn. */
  viewport?: ViewportOptions;
  /** `model` nodes: the clip poses to show, oldest first; `[]` = the rest pose. */
  clips?: readonly ClipPose[];
}

export interface TextStyle {
  /** Resolved family name (never null: `runtime-core` resolves the default). */
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  /** Multiplier of `fontSize` (05 § 5.4.4 line box). */
  lineHeight: number;
  letterSpacing: number;
  tabularNumbers: boolean;
  /**
   * Per-locale font fallback (02 § 2.11, P1): families of the active locale's
   * `project.settings.fontFallback` entry, tried in order after `fontFamily` for the characters
   * it lacks, before the bundled default font. Absent or empty: none.
   */
  fallbackFamilies?: readonly string[];
}

/** Result of measuring text (05 § 5.4.4). */
export interface TextMetrics {
  lineCount: number;
  /** Width of each line, in order. */
  lineWidths: readonly number[];
  /** Widest line. */
  width: number;
  /** lineCount × fontSize × lineHeight. */
  height: number;
}

/** An asset entry of the bundle (04 § 4.8). */
export interface BundleAsset {
  id: string;
  kind: 'image' | 'font' | 'model' | 'environment' | 'data';
  url: string;
  meta: Readonly<Record<string, unknown>>;
}

export type AlphaMode = 'opaque' | 'blend' | 'mask';

/** A glTF material's own values (02 § 2.14.2 material params), as the model defines them. */
export interface GltfMaterialInfo {
  name: string;
  /** sRGB `#RRGGBBAA` (alpha `FF`; the glTF alpha is `opacity`). */
  baseColor: string;
  metallic: number;
  roughness: number;
  /** sRGB `#RRGGBBAA`. */
  emissive: string;
  emissiveIntensity: number;
  opacity: number;
  alphaMode: AlphaMode;
}

/** What a loaded glTF model contains (02 § 2.12 model stats, with the material values). */
export interface ModelInfo {
  /** glTF materials, in file order. */
  materials: readonly GltfMaterialInfo[];
  /** glTF nodes (the names `part.<name>.*` overrides address), in file order. */
  nodes: readonly { name: string; parent: string | null }[];
  /** glTF animations (`playClip` names) and their durations. */
  clips: readonly { name: string; durationMs: number }[];
  /** Triangles drawn by one instance. */
  triangles: number;
}

export interface AssetInfo {
  id: string;
  ok: boolean;
  error?: string;
  /** Images: pixel size. */
  width?: number;
  height?: number;
  /** Fonts: the family name that text styles can use. */
  family?: string;
  /** Models: what the glTF contains. */
  model?: ModelInfo;
}

/** What one `render` call draws besides the 2D tree (05 § 5.3 phase 9). */
export interface RenderFrame {
  /**
   * `viewport3d` nodes whose scene changed since they last drew (05 § 5.12 `onDemand`), and the
   * `continuous` ones. The others reuse their last frame.
   */
  redraw3d: readonly RenderId[];
}

export interface RenderStats {
  /** Nodes that exist in the backend. */
  nodes: number;
  /** `updateNode` calls since the previous `render`. */
  updates: number;
  drawCalls?: number;
  /** Triangles drawn by this frame (2D and 3D). */
  triangles?: number;
  /** Estimated GPU texture memory, MB. */
  textureMB?: number;
  /** Viewports whose scene was drawn by this frame. */
  viewports3d?: number;
}

/** A ray in a scene's world space (07 § 7.14 picking); `direction` has unit length. */
export interface Ray3D {
  origin: Vec3;
  direction: Vec3;
}

/** A ray hit on a model (`raycast3d`). */
export interface Hit3D {
  /** The `model` node hit. */
  node: RenderId;
  /** Name of the glTF node hit (02 § 2.14.2 parts), or null. */
  part: string | null;
  /** Distance from the ray origin, along the ray. */
  distance: number;
}

/** A world-space axis-aligned box. */
export interface Bounds3D {
  min: Vec3;
  max: Vec3;
}

/**
 * The camera a viewport without camera nodes views through (and the backend's fallback):
 * perspective, 45° vertical, looking at the origin from +Z and slightly above.
 */
export const DEFAULT_CAMERA_3D: Readonly<Required<Omit<EditorCamera3D, 'orthoHeight'>>> =
  Object.freeze({
    position: Object.freeze([0, 2, 8]) as unknown as Vec3,
    target: Object.freeze([0, 0, 0]) as unknown as Vec3,
    fov: 45,
    near: 0.1,
    far: 1000,
  });

export interface RenderBackend {
  createNode(id: RenderId, type: RenderNodeType): void;
  updateNode(id: RenderId, update: RenderNodeUpdate): void;
  /** Replaces the children of a node, in paint order (later draws on top). */
  setChildren(id: RenderId, children: readonly RenderId[]): void;
  /** Removes a node. Its children must have been removed or re-parented first. */
  removeNode(id: RenderId): void;
  /** Sets the node drawn at the root of the scene, or null for nothing. */
  setRoot(id: RenderId | null): void;
  /**
   * Measures text exactly as the backend will draw it (05 § 5.4.4). `maxWidth` null means a
   * single unwrapped line; a number wraps at word boundaries (and inside words that overflow).
   */
  measureText(style: TextStyle, text: string, maxWidth: number | null): TextMetrics;
  /**
   * Loads an image, font, model or environment asset. Never rejects: failures return
   * `{ ok: false }`. Models report their `ModelInfo`. Loads are asynchronous (05 § 5.12): a model
   * stays invisible until loaded. Called again for the same id with a new `url` (hot reload,
   * `Player.reloadAsset`), the backend replaces the asset: every node that uses it shows the new
   * file once it has loaded (placed models are attached again; one that fails shows nothing).
   */
  loadAsset(asset: BundleAsset): Promise<AssetInfo>;
  /** Draws a frame: the 2D tree, after drawing the scenes of `frame.redraw3d` again. */
  render(frame?: RenderFrame): RenderStats;
  /** Frees all backend resources. */
  dispose(): void;
  /**
   * The models a world-space ray hits in a viewport's scene, nearest first: design-mode picking
   * (07 § 7.14 `pick3d`) and Play-mode picking (05 § 5.7.1, P1: taps on models, `event.part`).
   * Invisible and not-yet-loaded models, and hidden parts, are not hit. Optional: without it,
   * `pick3d` finds nothing and taps on a viewport never hit a model.
   */
  raycast3d?(viewport: RenderId, ray: Ray3D): readonly Hit3D[];
  /**
   * Design mode: world-space bounds of a 3D node and its descendants (of one glTF node of a
   * model when `part` is given), or null if unknown. A node without geometry has a zero-size box
   * at its world position.
   */
  bounds3d?(node: RenderId, part: string | null): Bounds3D | null;
}
