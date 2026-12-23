/**
 * 3D authoring (02 § 2.12, 2.14, 07 § 7.11, 7.14):
 *
 * - `createScene3d`: a new `scene3d` document whose root holds a camera, a directional light and
 *   an ambient light;
 * - `add3dNode`: a `model`, `camera`, `light` or `group3d` node with sensible defaults;
 * - `createSceneFromModel`: *Create 3D scene with this model*: a new scene with the model, a
 *   camera framing it (from the meta's `stats.bounds`) and lights, plus a `viewport3d` showing it
 *   on a screen, in one undo entry;
 * - `createAssetMeta` / `updateAssetMeta`: the meta document of an imported asset (stats, scale,
 *   mapping…) and later changes to it (re-import, settings);
 * - `modelAssetInfo` / `modelInfoAt`: the glTF material, part and clip names of a model asset or
 *   model node, from the asset meta `stats`, for Inspector pickers;
 * - `frameBounds`: a camera position that frames a bounding box.
 *
 * Every command is undoable and reports what it created in `result` once the store has run it.
 */
import {
  at,
  baseData,
  draftData,
  ensureChildren,
  locate,
  type CommandWithResult,
  type Position,
} from './commands';
import { ID_PREFIX, generateUniqueId, isIdentifier, isValidId, uniqueName, type Rng } from './ids';
import { cloneJson, deepEqual, isJsonObject } from './json';
import { assetFilePath, classifyDocument, kebabCase, normalizeRelPath } from './paths';
import { typeInfo } from './props-info';
import { roundNumber } from './serialize';
import { pathTaken } from './snapshot';
import { collectNodeIds, collectNodeNames, findNode } from './tree';
import type { Command, DocId, DraftProject, JsonObject, JsonValue, ProjectSnapshot } from './types';

export type Vec3 = [number, number, number];

/** An axis-aligned box in model units (e.g. the glTF import's `bounds`). */
export interface Bounds3 {
  min: Vec3;
  max: Vec3;
}

export type LightKind = 'directional' | 'point' | 'spot' | 'ambient';

/** What `add3dNode` creates. Each type gets default props (see `NODE_3D_DEFAULTS`). */
export type Node3dInit =
  | { type: 'group3d' }
  | { type: 'model'; asset: string | null }
  | { type: 'camera' }
  | { type: 'light'; kind?: LightKind };

/**
 * Props a new 3D node starts with: values chosen to look right at once, not the type defaults
 * (02 § 2.14.2), which apply to anything not listed. A camera looks at a target in front of the
 * origin; the directional light comes from above, front right (like the 02 § 2.14.1 example);
 * the ambient light is dim, so the directional light still shapes the model.
 */
export const NODE_3D_DEFAULTS: Readonly<{
  camera: JsonObject;
  light: Readonly<Record<LightKind, JsonObject>>;
}> = {
  camera: { position: [0, 1.5, 6], target: [0, 0.5, 0] },
  light: {
    directional: { rotation: [-50, 30, 0], intensity: 2 },
    ambient: { kind: 'ambient', intensity: 0.4 },
    point: { position: [0, 2, 0], kind: 'point' },
    spot: { position: [0, 3, 0], rotation: [-90, 0, 0], kind: 'spot' },
  },
};

const LIGHT_NAMES: Readonly<Record<LightKind, string>> = {
  directional: 'sun',
  ambient: 'ambient',
  point: 'pointLight',
  spot: 'spotLight',
};

const CONTAINERS_3D = new Set(['scene', 'group3d']);

/** An identifier (02 § 2.5) made from free text: `"Sports car.glb"` → `Sports_car_glb`. */
export function identifierFrom(text: string, fallback: string): string {
  const id = text.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (id === '') return fallback;
  return /^[0-9]/.test(id) ? `${fallback}_${id}` : id;
}

/** File name of an asset without folders and extension: `assets/models/car.glb.meta.json` → `car`. */
function assetStem(metaPath: string): string {
  const file = assetFilePath(metaPath);
  const base = file.slice(file.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

/** `car-model_v2` → `Car model v2`, for document names. */
function displayName(stem: string): string {
  const words = stem.replace(/[-_\s]+/g, ' ').trim();
  return words === '' ? 'Scene' : words.charAt(0).toUpperCase() + words.slice(1);
}

/** A path in `scenes/` that no document has yet. */
export function freeScenePath(project: DraftProject, name: string): string {
  const stem = `scenes/${kebabCase(name)}`;
  let path = `${stem}.scene3d.json`;
  for (let n = 2; pathTaken(project.base, path); n++) path = `${stem}-${n}.scene3d.json`;
  return path;
}

/** A new node object with a fresh id. `ids` and `names` are updated. */
function newNode(
  type: string,
  name: string,
  props: JsonObject,
  ids: Set<string>,
  names: Set<string>,
  rng: Rng | undefined,
): JsonObject {
  const id = generateUniqueId(ID_PREFIX.node, (x) => ids.has(x), rng);
  ids.add(id);
  const unique = uniqueName(name, (x) => names.has(x));
  names.add(unique);
  const node: JsonObject = { id, type, name: unique };
  if (Object.keys(props).length > 0) node['props'] = cloneJson(props);
  return node;
}

function nodeFor(
  init: Node3dInit,
  name: string | undefined,
  extra: JsonObject | undefined,
  ids: Set<string>,
  names: Set<string>,
  rng: Rng | undefined,
): JsonObject {
  let props: JsonObject;
  let base: string;
  switch (init.type) {
    case 'group3d':
      props = {};
      base = 'group';
      break;
    case 'model':
      props = init.asset === null ? {} : { asset: init.asset };
      base = 'model';
      break;
    case 'camera':
      props = { ...NODE_3D_DEFAULTS.camera };
      base = 'camera';
      break;
    case 'light': {
      const kind = init.kind ?? 'directional';
      props = { ...NODE_3D_DEFAULTS.light[kind] };
      base = LIGHT_NAMES[kind];
      break;
    }
  }
  if (name !== undefined && !isIdentifier(name))
    throw new Error(`"${name}" is not a valid node name (letters, digits, _; no leading digit)`);
  return newNode(init.type, name ?? base, { ...props, ...extra }, ids, names, rng);
}

// ---- scenes ------------------------------------------------------------------------------------

/** Options of `createScene3d`. */
export interface CreateSceneOptions {
  /** Document name (also gives the file name). */
  name: string;
  /** File path; default `scenes/<kebab-name>.scene3d.json`, suffixed when taken. */
  path?: string;
  /** Scene id; generated (`s3d_…`) when omitted. */
  id?: string;
  /** Environment asset for the root's `envMap`. */
  envMap?: string | null;
  /** Add the default camera, directional and ambient lights (default true). */
  defaults?: boolean;
  rng?: Rng;
}

/** What `createScene3d` created. */
export interface SceneCreated {
  docId: DocId;
  path: string;
  rootId: string;
  /** The camera, or '' without defaults. */
  cameraId: string;
  /** The directional and ambient lights ([] without defaults). */
  lightIds: string[];
}

/** The data of a new scene document, and the ids of its default nodes. */
function sceneData(
  id: DocId,
  name: string,
  opts: { envMap?: string | null; defaults?: boolean; rng?: Rng | undefined; camera?: JsonObject },
  extraChildren: (ids: Set<string>, names: Set<string>) => JsonObject[] = () => [],
): { data: JsonObject; created: Omit<SceneCreated, 'docId' | 'path'> } {
  const ids = new Set<string>(['n_scene']);
  const names = new Set<string>(['scene']);
  const root: JsonObject = { id: 'n_scene', type: 'scene', name: 'scene' };
  if (opts.envMap !== undefined && opts.envMap !== null) root['props'] = { envMap: opts.envMap };
  const children = extraChildren(ids, names);
  let cameraId = '';
  const lightIds: string[] = [];
  if (opts.defaults !== false) {
    const camera = newNode(
      'camera',
      'camera',
      opts.camera ?? NODE_3D_DEFAULTS.camera,
      ids,
      names,
      opts.rng,
    );
    const sun = newNode('light', 'sun', NODE_3D_DEFAULTS.light.directional, ids, names, opts.rng);
    const ambient = newNode(
      'light',
      'ambient',
      NODE_3D_DEFAULTS.light.ambient,
      ids,
      names,
      opts.rng,
    );
    children.push(camera, sun, ambient);
    cameraId = String(camera['id']);
    lightIds.push(String(sun['id']), String(ambient['id']));
  }
  if (children.length > 0) root['children'] = children;
  return {
    data: { format: 'hmicraft.scene3d', formatVersion: 2, id, name, root },
    created: { rootId: 'n_scene', cameraId, lightIds },
  };
}

function newSceneId(draft: DraftProject, id: string | undefined, rng: Rng | undefined): DocId {
  if (id !== undefined) {
    if (!isValidId(id, ID_PREFIX.scene3d)) throw new Error(`"${id}" is not a 3D scene id (s3d_…)`);
    if (draft.base.getDoc(id) !== undefined) throw new Error(`Document id "${id}" is already used`);
    return id;
  }
  return generateUniqueId(ID_PREFIX.scene3d, (x) => draft.base.getDoc(x) !== undefined, rng);
}

function scenePath(draft: DraftProject, name: string, path: string | undefined): string {
  if (path === undefined) return freeScenePath(draft, name);
  const p = normalizeRelPath(path);
  if (classifyDocument(p) !== 'scene3d') throw new Error(`"${p}" is not a 3D scene path`);
  return p;
}

/**
 * Creates a 3D scene document (02 § 2.14.1): root `n_scene` with a camera (`camera`), a
 * directional light (`sun`) and an ambient light (`ambient`), unless `defaults: false`.
 */
export function createScene3d(opts: CreateSceneOptions): CommandWithResult<SceneCreated> {
  const result: SceneCreated = { docId: '', path: '', rootId: '', cameraId: '', lightIds: [] };
  return {
    label: `New 3D scene ${opts.name}`,
    result,
    run(draft) {
      const id = newSceneId(draft, opts.id, opts.rng);
      const path = scenePath(draft, opts.name, opts.path);
      const { data, created } = sceneData(id, opts.name, {
        envMap: opts.envMap ?? null,
        defaults: opts.defaults ?? true,
        rng: opts.rng,
      });
      draft.addDoc({ id, kind: 'scene3d', path, data });
      Object.assign(result, { docId: id, path, ...created });
    },
  };
}

// ---- nodes -------------------------------------------------------------------------------------

/** Options of `add3dNode`. */
export interface Add3dNodeOptions {
  /** A `scene` or `group3d` node; default the scene root. */
  parentId?: string;
  /** Position among the parent's children; default last. */
  index?: number;
  /** Node name; default by type (`model`: from the asset file, `camera`, `sun`, `group`…). */
  name?: string;
  /** Props set on top of the defaults (e.g. `position`). */
  props?: JsonObject;
  rng?: Rng;
}

/**
 * Adds a model, camera, light or group3d node to a 3D scene. A model is named after its asset's
 * file (`car.glb` → `car`). Names are made unique (02 § 2.5).
 */
export function add3dNode(
  docId: DocId,
  init: Node3dInit,
  opts: Add3dNodeOptions = {},
): CommandWithResult<{ nodeId: string }> {
  const result = { nodeId: '' };
  return {
    label: `Add ${init.type === 'group3d' ? 'group' : init.type === 'light' ? `${init.kind ?? 'directional'} light` : init.type}`,
    result,
    run(draft) {
      const doc = draft.base.getDoc(docId);
      if (doc === undefined) throw new Error(`No document "${docId}"`);
      if (doc.kind !== 'scene3d') throw new Error(`"${docId}" is not a 3D scene`);
      const base = doc.data;
      const parentLoc =
        opts.parentId === undefined
          ? findNode(base, String((base['root'] as JsonObject | undefined)?.['id'] ?? ''))
          : locate(base, opts.parentId);
      if (parentLoc === undefined) throw new Error('The scene has no root');
      if (!CONTAINERS_3D.has(String(parentLoc.node['type'])))
        throw new Error(`"${String(parentLoc.node['id'])}" cannot have children`);
      let name = opts.name;
      if (name === undefined && init.type === 'model' && init.asset !== null) {
        const asset = draft.base.getDoc(init.asset);
        if (asset !== undefined) name = identifierFrom(assetStem(asset.path), 'model');
      }
      const node = nodeFor(
        init,
        name,
        opts.props,
        collectNodeIds(base),
        collectNodeNames(base),
        opts.rng,
      );
      const children = ensureChildren(at(draftData(draft, docId), parentLoc.path));
      const i =
        opts.index === undefined
          ? children.length
          : Math.max(0, Math.min(opts.index, children.length));
      children.splice(i, 0, node);
      result.nodeId = String(node['id']);
    },
  };
}

// ---- framing -----------------------------------------------------------------------------------

/** Where `frameBounds` places a camera. */
export interface Framing {
  position: Vec3;
  target: Vec3;
  /** Only when the default (0.1) would clip the model. */
  near?: number;
  /** Only when the default (1000) would clip the model. */
  far?: number;
}

/** Bounds assumed when a model's are unknown: 2 m wide and deep, 1.5 m high, on the ground. */
export const DEFAULT_MODEL_BOUNDS: Bounds3 = { min: [-1, 0, -1], max: [1, 1.5, 1] };

const VIEW_AZIMUTH = (35 * Math.PI) / 180;
const VIEW_ELEVATION = (20 * Math.PI) / 180;

/**
 * A perspective camera position that shows the whole box: from the front right, 20° above the
 * box center, at the distance where the box's bounding sphere fits the narrower of the vertical
 * `fov` (default 45°) and the horizontal field of view for `aspect` (width / height, default
 * 16:9), plus 10 %. `scale` multiplies the box (the model meta `scale`).
 */
export function frameBounds(
  bounds: Bounds3,
  opts: { fov?: number; aspect?: number; scale?: number } = {},
): Framing {
  const s = opts.scale ?? 1;
  const center = [0, 1, 2].map(
    (i) => (((bounds.min[i] ?? 0) + (bounds.max[i] ?? 0)) / 2) * s,
  ) as Vec3;
  const radius =
    (Math.hypot(...[0, 1, 2].map((i) => (bounds.max[i] ?? 0) - (bounds.min[i] ?? 0))) / 2) * s ||
    0.5;
  const vfov = ((opts.fov ?? 45) * Math.PI) / 180;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * (opts.aspect ?? 16 / 9));
  const distance = (radius / Math.sin(Math.min(vfov, hfov) / 2)) * 1.1;
  const dir = [
    Math.sin(VIEW_AZIMUTH) * Math.cos(VIEW_ELEVATION),
    Math.sin(VIEW_ELEVATION),
    Math.cos(VIEW_AZIMUTH) * Math.cos(VIEW_ELEVATION),
  ];
  const out: Framing = {
    position: center.map((c, i) => roundNumber(c + (dir[i] ?? 0) * distance, 2) + 0) as Vec3,
    target: center.map((c) => roundNumber(c, 4) + 0) as Vec3,
  };
  const near = (distance - radius) / 10;
  if (near < 0.1) out.near = Math.max(0.001, roundNumber(near, 4));
  const far = (distance + radius) * 2;
  if (far > 1000) out.far = Math.ceil(far);
  return out;
}

// ---- Create 3D scene with this model -----------------------------------------------------------

/** Options of `createSceneFromModel`. */
export interface SceneFromModelOptions {
  /** The screen (or component) that gets the viewport3d. */
  screenId: DocId;
  /** A `model` asset. */
  modelAssetId: string;
  /** Top-left of the viewport in the parent's coordinate space. */
  at: Position;
  /** A container node of `screenId`; default its root. */
  parentId?: string;
  /** Viewport size; default the viewport3d default (640 × 360). */
  size?: { width: number; height: number };
  /** Scene name; default from the asset file (`car.glb` → `Car`). */
  name?: string;
  /** Scene file path; default `scenes/<kebab-name>.scene3d.json`. */
  path?: string;
  /**
   * The model's bounds in glTF units, before the meta `scale`. Default (also for null): the meta's
   * `stats.bounds`, else `DEFAULT_MODEL_BOUNDS`.
   */
  bounds?: Bounds3 | null;
  rng?: Rng;
}

/** What `createSceneFromModel` created. */
export interface SceneFromModelResult {
  sceneId: DocId;
  scenePath: string;
  modelNodeId: string;
  cameraId: string;
  lightIds: string[];
  viewportId: string;
}

const VIEWPORT_DEFAULT_SIZE = { width: 640, height: 360 };

/**
 * *Create 3D scene with this model* (07 § 7.11): a new scene holding the model at the origin, a
 * camera framing it (`frameBounds` of `opts.bounds`, else the meta's `stats.bounds`, so the .glb
 * need not be read again; with the meta `scale` and the viewport's aspect ratio), a directional
 * and an ambient light; and a `viewport3d` named `viewport` showing the scene in `screenId` at
 * `at`. One undo entry.
 */
export function createSceneFromModel(
  opts: SceneFromModelOptions,
): CommandWithResult<SceneFromModelResult> {
  const result: SceneFromModelResult = {
    sceneId: '',
    scenePath: '',
    modelNodeId: '',
    cameraId: '',
    lightIds: [],
    viewportId: '',
  };
  return {
    label: 'Create 3D scene from model',
    result,
    run(draft) {
      const asset = draft.base.getDoc(opts.modelAssetId);
      if (asset === undefined || asset.kind !== 'asset' || asset.data['kind'] !== 'model')
        throw new Error(`"${opts.modelAssetId}" is not a model asset`);
      const host = draft.base.getDoc(opts.screenId);
      if (host === undefined || (host.kind !== 'screen' && host.kind !== 'component'))
        throw new Error(`"${opts.screenId}" is not a screen or component`);
      const hostData = baseData(draft, opts.screenId);
      const parent =
        opts.parentId === undefined
          ? findNode(hostData, String((hostData['root'] as JsonObject | undefined)?.['id'] ?? ''))
          : locate(hostData, opts.parentId);
      if (parent === undefined) throw new Error('The screen has no root');
      const parentType = String(parent.node['type']);
      if (!isContainer2d(parentType))
        throw new Error(`"${String(parent.node['id'])}" cannot hold a viewport`);

      const stem = assetStem(asset.path);
      const name = opts.name ?? displayName(stem);
      const scale = typeof asset.data['scale'] === 'number' ? asset.data['scale'] : 1;
      const size = opts.size ?? VIEWPORT_DEFAULT_SIZE;
      const stats = asset.data['stats'];
      const stored = isJsonObject(stats) ? boundsOf(stats['bounds']) : undefined;
      const framing = frameBounds(opts.bounds ?? stored ?? DEFAULT_MODEL_BOUNDS, {
        scale,
        aspect: size.height > 0 ? size.width / size.height : 16 / 9,
      });
      const camera: JsonObject = { position: framing.position, target: framing.target };
      if (framing.near !== undefined) camera['near'] = framing.near;
      if (framing.far !== undefined) camera['far'] = framing.far;

      const sceneId = newSceneId(draft, undefined, opts.rng);
      const path = scenePath(draft, name, opts.path);
      let modelNodeId = '';
      const { data, created } = sceneData(
        sceneId,
        name,
        { defaults: true, rng: opts.rng, camera },
        (ids, names) => {
          const model = newNode(
            'model',
            identifierFrom(stem, 'model'),
            { asset: opts.modelAssetId },
            ids,
            names,
            opts.rng,
          );
          modelNodeId = String(model['id']);
          return [model];
        },
      );
      draft.addDoc({ id: sceneId, kind: 'scene3d', path, data });

      const ids = collectNodeIds(hostData);
      const viewportId = generateUniqueId(ID_PREFIX.node, (x) => ids.has(x), opts.rng);
      const names = collectNodeNames(hostData);
      const props: JsonObject = { x: opts.at.x, y: opts.at.y };
      if (size.width !== VIEWPORT_DEFAULT_SIZE.width) props['width'] = size.width;
      if (size.height !== VIEWPORT_DEFAULT_SIZE.height) props['height'] = size.height;
      const viewport: JsonObject = {
        id: viewportId,
        type: 'viewport3d',
        name: uniqueName('viewport', (x) => names.has(x)),
        scene: sceneId,
        props,
      };
      ensureChildren(at(draftData(draft, opts.screenId), parent.path)).push(viewport);
      Object.assign(result, {
        sceneId,
        scenePath: path,
        modelNodeId,
        cameraId: created.cameraId,
        lightIds: created.lightIds,
        viewportId,
      });
    },
  };
}

function isContainer2d(type: string): boolean {
  const info = typeInfo(type);
  return info.container && info.dimension === '2d';
}

// ---- asset metas -------------------------------------------------------------------------------

/** Model meta `stats` (02 § 2.12); every field optional, as in the schema. */
export interface ModelStatsInit {
  triangles?: number;
  materials?: readonly string[];
  nodes?: readonly string[];
  clips?: readonly string[];
  textureMB?: number;
  /** Largest texture width or height in px (0 without textures), for the texture-size rule. */
  maxTextureSize?: number;
  /** Bounds of the default scene in glTF units, before `scale`; null = unknown (not stored). */
  bounds?: Bounds3 | null;
}

/**
 * Environment meta `stats` (02 § 2.12): size in px (per face for cubemaps), `faces` (1, or 6 for
 * a cubemap) and the mip `levels` the file stores. Other fields (e.g. the importer's
 * `estimatedBytes`) are not stored.
 */
export interface EnvironmentStatsInit {
  width: number;
  height: number;
  faces?: number;
  levels?: number;
}

/** Meta fields of an imported asset, per kind (02 § 2.12). Defaults are omitted when written. */
export type AssetMetaInit =
  | {
      kind: 'image';
      stats?: { width: number; height: number } | null;
      mipmaps?: boolean;
      maxSize?: number | null;
      premultiplied?: boolean;
    }
  | {
      kind: 'font';
      family?: string;
      weight?: number | readonly [number, number];
      style?: 'normal' | 'italic';
    }
  | { kind: 'model'; scale?: number; stats?: ModelStatsInit | null }
  | {
      kind: 'environment';
      mapping?: 'equirect' | 'cube' | null;
      stats?: EnvironmentStatsInit | null;
    }
  | {
      kind: 'data';
      columns?: readonly string[];
      /** CSV stats (02 § 2.12); `badRows` is stored only when > 0. */
      stats?: {
        rows: number;
        numeric: readonly string[];
        ascending: readonly string[];
        badRows?: number;
      } | null;
    };

const META_DEFAULTS: Readonly<Record<string, JsonValue>> = {
  mipmaps: false,
  maxSize: null,
  premultiplied: true,
  scale: 1,
  mapping: null,
};

function isVec3(v: unknown): v is Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x));
}

/** A box from the meta (`stats.bounds`), or undefined when it is absent or malformed. */
function boundsOf(v: unknown): Bounds3 | undefined {
  if (!isJsonObject(v) || !isVec3(v['min']) || !isVec3(v['max'])) return undefined;
  return { min: v['min'], max: v['max'] };
}

/** Bounds to 4 decimals (0.1 mm), without negative zeros. */
function normalizeBounds(b: Bounds3): JsonObject {
  const round = (v: Vec3): number[] => v.map((x) => roundNumber(x, 4) + 0);
  return { min: round(b.min), max: round(b.max) };
}

/**
 * Model stats in schema shape: integer triangles and maxTextureSize, string lists, textureMB to
 * 2 decimals, bounds to 4 (null bounds are left out). Unknown fields are dropped.
 */
function normalizeModelStats(stats: ModelStatsInit): JsonObject {
  const out: JsonObject = {};
  if (stats.triangles !== undefined) out['triangles'] = Math.max(0, Math.round(stats.triangles));
  if (stats.materials !== undefined) out['materials'] = [...stats.materials];
  if (stats.nodes !== undefined) out['nodes'] = [...stats.nodes];
  if (stats.clips !== undefined) out['clips'] = [...stats.clips];
  if (stats.textureMB !== undefined)
    out['textureMB'] = Math.max(0, roundNumber(stats.textureMB, 2));
  if (stats.maxTextureSize !== undefined)
    out['maxTextureSize'] = Math.max(0, Math.round(stats.maxTextureSize));
  if (stats.bounds !== undefined && stats.bounds !== null) {
    const b = boundsOf(stats.bounds);
    // A malformed box is kept as given, so validation reports it.
    out['bounds'] =
      b === undefined ? cloneJson(stats.bounds as unknown as JsonValue) : normalizeBounds(b);
  }
  return out;
}

/**
 * Environment stats in schema shape: integer sizes; `faces` and `levels` only when not 1 (their
 * default). Unknown fields (the importer's `estimatedBytes`) are dropped.
 */
function normalizeEnvironmentStats(stats: EnvironmentStatsInit): JsonObject {
  const out: JsonObject = { width: Math.round(stats.width), height: Math.round(stats.height) };
  if (stats.faces !== undefined && stats.faces !== 1) out['faces'] = Math.round(stats.faces);
  if (stats.levels !== undefined) {
    const levels = Math.max(1, Math.round(stats.levels));
    if (levels !== 1) out['levels'] = levels;
  }
  return out;
}

/** The meta fields of an init, defaults left out. */
function metaFields(init: AssetMetaInit): JsonObject {
  const out: JsonObject = {};
  const put = (key: string, value: JsonValue | undefined): void => {
    if (value === undefined || deepEqual(value, META_DEFAULTS[key])) return;
    out[key] = value;
  };
  switch (init.kind) {
    case 'image':
      put('mipmaps', init.mipmaps);
      put('maxSize', init.maxSize);
      put('premultiplied', init.premultiplied);
      if (init.stats !== undefined && init.stats !== null)
        out['stats'] = { width: init.stats.width, height: init.stats.height };
      break;
    case 'font':
      put('family', init.family);
      put(
        'weight',
        init.weight === undefined || typeof init.weight === 'number'
          ? init.weight
          : [...init.weight],
      );
      put('style', init.style);
      break;
    case 'model':
      put('scale', init.scale);
      if (init.stats !== undefined && init.stats !== null)
        out['stats'] = normalizeModelStats(init.stats);
      break;
    case 'environment':
      put('mapping', init.mapping);
      if (init.stats !== undefined && init.stats !== null)
        out['stats'] = normalizeEnvironmentStats(init.stats);
      break;
    case 'data':
      if (init.columns !== undefined) out['columns'] = [...init.columns];
      if (init.stats !== undefined && init.stats !== null) {
        const s: JsonObject = {
          rows: Math.max(0, Math.round(init.stats.rows)),
          numeric: [...init.stats.numeric],
          ascending: [...init.stats.ascending],
        };
        const bad = Math.round(init.stats.badRows ?? 0);
        if (bad > 0) s['badRows'] = bad;
        out['stats'] = s;
      }
      break;
  }
  return out;
}

/**
 * Creates the meta document of an imported asset file (02 § 2.12, 04 § 4.3.3):
 * `<filePath>.meta.json` with a new `ast_…` id, the kind and the given fields (defaults left
 * out). `filePath` is the asset file's project-relative path under `assets/`.
 */
export function createAssetMeta(
  filePath: string,
  init: AssetMetaInit,
  opts: { id?: string; rng?: Rng } = {},
): CommandWithResult<{ assetId: string; path: string }> {
  const file = normalizeRelPath(filePath);
  const path = `${file}.meta.json`;
  if (classifyDocument(path) !== 'asset' || file.endsWith('.meta.json'))
    throw new Error(`"${file}" is not an asset file path under assets/`);
  const result = { assetId: '', path };
  return {
    label: `Import ${file.slice(file.lastIndexOf('/') + 1)}`,
    result,
    run(draft) {
      let id = opts.id;
      if (id !== undefined) {
        if (!isValidId(id, ID_PREFIX.asset)) throw new Error(`"${id}" is not an asset id (ast_…)`);
        if (draft.base.getDoc(id) !== undefined)
          throw new Error(`Document id "${id}" is already used`);
      } else
        id = generateUniqueId(ID_PREFIX.asset, (x) => draft.base.getDoc(x) !== undefined, opts.rng);
      const data: JsonObject = {
        format: 'hmicraft.asset',
        formatVersion: 1,
        id,
        kind: init.kind,
        ...metaFields(init),
      };
      draft.addDoc({ id, kind: 'asset', path, data });
      result.assetId = id;
    },
  };
}

/**
 * Sets fields of an asset meta, e.g. after a re-import (`stats`, recomputed whenever the asset
 * file changes, 04 § 4.3.3) or in the asset inspector (`scale`, `mapping`, `mipmaps`…). `undefined`
 * or the field's default removes it. Model and environment `stats` are normalized like
 * `createAssetMeta`'s.
 */
export function updateAssetMeta(
  assetId: string,
  fields: Readonly<Record<string, JsonValue | undefined>>,
  opts: { label?: string } = {},
): Command {
  return {
    label:
      opts.label ??
      (Object.keys(fields).length === 1 && 'stats' in fields
        ? 'Update asset stats'
        : 'Change asset settings'),
    run(draft) {
      const doc = draft.base.getDoc(assetId);
      if (doc === undefined || doc.kind !== 'asset') throw new Error(`No asset "${assetId}"`);
      const data = draftData(draft, assetId);
      for (const [key, value] of Object.entries(fields)) {
        if (key === 'format' || key === 'formatVersion' || key === 'id' || key === 'kind')
          throw new Error(`"${key}" of an asset meta cannot be changed`);
        let v = value;
        if (key === 'stats' && doc.data['kind'] === 'model' && isJsonObject(v))
          v = normalizeModelStats(v as ModelStatsInit);
        if (
          key === 'stats' &&
          doc.data['kind'] === 'environment' &&
          isJsonObject(v) &&
          typeof v['width'] === 'number' &&
          typeof v['height'] === 'number'
        )
          v = normalizeEnvironmentStats(v as unknown as EnvironmentStatsInit);
        if (
          v === undefined ||
          (Object.hasOwn(META_DEFAULTS, key) && deepEqual(v, META_DEFAULTS[key]))
        ) {
          if (Object.hasOwn(data, key)) delete data[key];
        } else if (!Object.hasOwn(data, key) || !deepEqual(data[key], v)) data[key] = cloneJson(v);
      }
    },
  };
}

// ---- glTF names of a model ---------------------------------------------------------------------

/** What the asset meta says about a model (02 § 2.12), for Inspector pickers. */
export interface ModelInfo {
  assetId: string;
  /** False when the meta has no `stats`: names are unknown and validation skips them. */
  hasStats: boolean;
  /** glTF material names (`material.<name>.<param>` overrides). */
  materials: readonly string[];
  /** glTF node names (`part.<name>.<prop>` overrides, `event.part`). */
  parts: readonly string[];
  /** Animation clip names (`playClip`/`stopClip`). */
  clips: readonly string[];
  triangles: number | null;
  textureMB: number | null;
  /** Largest texture width or height in px (`stats.maxTextureSize`), null when unknown. */
  maxTextureSize: number | null;
  /** Bounds of the default scene in glTF units, before `scale` (`stats.bounds`), null when unknown. */
  bounds: Bounds3 | null;
  /** Meta `scale` (default 1). */
  scale: number;
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** Material, part and clip names of a model asset; undefined if it is not a model asset. */
export function modelAssetInfo(snapshot: ProjectSnapshot, assetId: string): ModelInfo | undefined {
  const doc = snapshot.getDoc(assetId);
  if (doc === undefined || doc.kind !== 'asset' || doc.data['kind'] !== 'model') return undefined;
  const stats = doc.data['stats'];
  const s = isJsonObject(stats) ? stats : undefined;
  const scale = doc.data['scale'];
  return {
    assetId,
    hasStats: s !== undefined,
    materials: strings(s?.['materials']),
    parts: strings(s?.['nodes']),
    clips: strings(s?.['clips']),
    triangles: typeof s?.['triangles'] === 'number' ? s['triangles'] : null,
    textureMB: typeof s?.['textureMB'] === 'number' ? s['textureMB'] : null,
    maxTextureSize: typeof s?.['maxTextureSize'] === 'number' ? s['maxTextureSize'] : null,
    bounds: boundsOf(s?.['bounds']) ?? null,
    scale: typeof scale === 'number' ? scale : 1,
  };
}

/**
 * The model info of a model node addressed by a node path from a document (03 § 3.3: `n_car`, or
 * `n_viewport/n_car` through instance and viewport3d nodes). Undefined when the path does not
 * reach a model node with a literal model asset.
 */
export function modelInfoAt(
  snapshot: ProjectSnapshot,
  docId: DocId,
  nodePath: string,
): ModelInfo | undefined {
  let data: JsonObject | undefined = snapshot.getDoc(docId)?.data;
  let node: JsonObject | undefined;
  for (const seg of nodePath.split('/')) {
    if (data === undefined) return undefined;
    node = findNode(data, seg)?.node;
    if (node === undefined) return undefined;
    const placed =
      node['type'] === 'instance'
        ? node['component']
        : node['type'] === 'viewport3d'
          ? node['scene']
          : undefined;
    data = typeof placed === 'string' ? snapshot.getDoc(placed)?.data : undefined;
  }
  if (node?.['type'] !== 'model') return undefined;
  const props = node['props'];
  const asset = isJsonObject(props) ? props['asset'] : undefined;
  return typeof asset === 'string' ? modelAssetInfo(snapshot, asset) : undefined;
}

/** Keyed override props of a model (02 § 2.14.2). */
export type OverrideKind = 'material' | 'part';

/** The prop key of a material or part override: `material.Paint.baseColor`. */
export function overrideKey(kind: OverrideKind, name: string, param: string): string {
  return `${kind}.${name}.${param}`;
}

/**
 * Splits an override prop key; the glTF name may contain dots (`material.Car.Paint.opacity` →
 * name `Car.Paint`). Null for other props.
 */
export function parseOverrideKey(
  prop: string,
): { kind: OverrideKind; name: string; param: string } | null {
  const kind = prop.startsWith('material.') ? 'material' : prop.startsWith('part.') ? 'part' : null;
  if (kind === null) return null;
  const rest = prop.slice(kind.length + 1);
  const dot = rest.lastIndexOf('.');
  if (dot <= 0 || dot === rest.length - 1) return null;
  return { kind, name: rest.slice(0, dot), param: rest.slice(dot + 1) };
}
