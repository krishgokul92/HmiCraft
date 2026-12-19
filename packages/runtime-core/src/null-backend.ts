/**
 * A headless `RenderBackend` with deterministic synthetic font metrics (09 § 9.3). Used by unit
 * tests and the conformance suite (09 § 9.5). It keeps a mirror of the retained render tree and
 * records every call, so tests can assert what `runtime-core` sent.
 *
 * 3D (02 § 2.14, 05 § 5.12): models report a `ModelInfo` (from `options.models`, else synthesized
 * from the asset's `meta.stats`), and geometry is synthetic: every loaded, visible `model` is a
 * unit cube (−0.5…0.5 on each axis) under its world transform, or the union of its asset's
 * `partBoxes` (named parts, for Play-mode picking fixtures), which `raycast3d` and `bounds3d` use.
 */
import {
  isRenderType3D,
  type AssetInfo,
  type Bounds3D,
  type BundleAsset,
  type ClipPose,
  type Hit3D,
  type Matrix2D,
  type ModelInfo,
  type Ray3D,
  type RenderBackend,
  type RenderFrame,
  type RenderId,
  type RenderNodeType,
  type RenderNodeUpdate,
  type RenderStats,
  type TextMetrics,
  type TextStyle,
  type Transform3D,
  type ViewportOptions,
} from './backend';
import {
  IDENTITY4,
  composeTransform,
  multiply4,
  positionOf,
  rayBox,
  transformBox,
  unionBoxes,
  type Mat4,
} from './math3d';

/** Advance of one character in `fontSize` units, before `letterSpacing`. */
export const NULL_ADVANCE_FACTOR = 0.55;

/** Tolerance for "fits in maxWidth", so `n × advance` rounding never breaks a line early. */
const FIT_EPSILON = 1e-9;

/** A recorded backend call (`measureText` is only counted, in `measureCount`). */
export type NullBackendCall =
  | { method: 'createNode'; id: RenderId; type: RenderNodeType }
  | { method: 'updateNode'; id: RenderId; update: RenderNodeUpdate }
  | { method: 'setChildren'; id: RenderId; children: readonly RenderId[] }
  | { method: 'removeNode'; id: RenderId }
  | { method: 'setRoot'; id: RenderId | null }
  | { method: 'loadAsset'; asset: BundleAsset }
  | { method: 'render'; redraw3d?: readonly RenderId[] }
  | { method: 'dispose' };

/** The backend's view of one render node: the accumulated result of all updates. */
export interface NullNode {
  readonly id: RenderId;
  readonly type: RenderNodeType;
  props: Record<string, unknown>;
  size: { width: number; height: number } | null;
  transform: Matrix2D | null;
  visible: boolean;
  label: string | null;
  children: RenderId[];
  parent: RenderId | null;
  /** 3D nodes: the last local transform. */
  transform3d: Transform3D | null;
  /** `viewport3d` nodes: the last options. */
  viewport: ViewportOptions | null;
  /** `model` nodes: the last clip poses. */
  clips: readonly ClipPose[];
}

/** The synthetic clip duration of models without explicit info (`NullBackendOptions.models`). */
export const NULL_CLIP_DURATION_MS = 1000;

export interface NullBackendOptions {
  /**
   * Asset ids or URLs whose `loadAsset` fails (`ok: false`), to exercise 05 § 5.14. A URL fails
   * only that version of the asset (e.g. a hot reload, `Player.reloadAsset`).
   */
  failAssets?: readonly string[];
  /** Pixel sizes reported for image assets, by asset id. */
  imageSizes?: Readonly<Record<string, readonly [number, number]>>;
  /**
   * What model assets contain, by asset id. Models not listed get `modelInfoFromMeta`: their
   * `meta.stats` names with glTF default material values and clips of `NULL_CLIP_DURATION_MS`.
   */
  models?: Readonly<Record<string, ModelInfo>>;
  /**
   * Synthetic part geometry, by asset id, then glTF node name: boxes in the model's local space.
   * A model whose asset is listed is the union of these boxes instead of the unit cube; a ray
   * that hits one reports its name as the part, and hidden parts (`part.<name>.visible: false`)
   * are not hit. For picking fixtures (05 § 5.7.1 `event.part`).
   */
  partBoxes?: Readonly<Record<string, Readonly<Record<string, Bounds3D>>>>;
}

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function names(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * The synthetic `ModelInfo` of a model asset (02 § 2.12 `stats`): materials with the glTF default
 * values (white, metallic 1, roughness 1, black emissive, opacity 1, opaque), nodes without
 * parents, clips of `NULL_CLIP_DURATION_MS`.
 */
export function modelInfoFromMeta(meta: Readonly<Record<string, unknown>>): ModelInfo {
  const stats = isRecord(meta['stats']) ? meta['stats'] : {};
  const triangles = stats['triangles'];
  return {
    materials: names(stats['materials']).map((name) => ({
      name,
      baseColor: '#FFFFFFFF',
      metallic: 1,
      roughness: 1,
      emissive: '#000000FF',
      emissiveIntensity: 1,
      opacity: 1,
      alphaMode: 'opaque' as const,
    })),
    nodes: names(stats['nodes']).map((name) => ({ name, parent: null })),
    clips: names(stats['clips']).map((name) => ({ name, durationMs: NULL_CLIP_DURATION_MS })),
    triangles: typeof triangles === 'number' ? triangles : 0,
  };
}

/**
 * Measures text with synthetic metrics: every character advances
 * `0.55 × fontSize + letterSpacing`, a line is `characters × advance` wide, and the block is
 * `lines × fontSize × lineHeight` tall (05 § 5.4.4).
 *
 * - `\n` always starts a new line.
 * - `maxWidth` null: no wrapping.
 * - `maxWidth` number: greedy wrap at spaces. A word wider than `maxWidth` is broken between
 *   characters (at least one character per line). The space at a break is dropped.
 */
export function measureNullText(
  style: TextStyle,
  text: string,
  maxWidth: number | null,
): TextMetrics {
  const advance = NULL_ADVANCE_FACTOR * style.fontSize + style.letterSpacing;
  const limit = maxWidth === null || Number.isNaN(maxWidth) ? null : Math.max(0, maxWidth);
  const lines: number[] = [];
  for (const paragraph of text.split('\n')) {
    if (limit === null) lines.push(Array.from(paragraph).length);
    else wrapParagraph(paragraph, limit, advance, lines);
  }
  const lineWidths = lines.map((chars) => chars * advance);
  return {
    lineCount: lines.length,
    lineWidths,
    width: lineWidths.reduce((m, w) => Math.max(m, w), 0),
    height: lines.length * style.fontSize * style.lineHeight,
  };
}

/** Appends the character count of each wrapped line of `paragraph` to `out`. */
function wrapParagraph(paragraph: string, maxWidth: number, advance: number, out: number[]): void {
  const fits = (chars: number): boolean => chars * advance <= maxWidth + FIT_EPSILON;
  let line: number | null = null;
  for (const word of paragraph.split(' ')) {
    const len = Array.from(word).length;
    const candidate: number = line === null ? len : line + 1 + len;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line !== null) out.push(line);
    if (fits(len)) {
      line = len;
      continue;
    }
    // A single word overflows: break it between characters.
    const perLine = Math.max(1, Math.floor((maxWidth + FIT_EPSILON) / advance));
    let rest = len;
    while (rest > perLine) {
      out.push(perLine);
      rest -= perLine;
    }
    line = rest;
  }
  out.push(line ?? 0);
}

/** Headless render backend for tests and conformance fixtures. */
export class NullRenderBackend implements RenderBackend {
  /** Every call except `measureText`, in order. */
  readonly calls: NullBackendCall[] = [];
  /** Contract violations (unknown ids, removing a node that still has children…). */
  readonly violations: string[] = [];
  /** Number of `measureText` calls. */
  measureCount = 0;

  private readonly nodes = new Map<RenderId, NullNode>();
  private rootId: RenderId | null = null;
  private updatesSinceRender = 0;
  private readonly failAssets: ReadonlySet<string>;
  private readonly imageSizes: Readonly<Record<string, readonly [number, number]>>;
  private readonly models: Readonly<Record<string, ModelInfo>>;
  private readonly partBoxes: Readonly<Record<string, Readonly<Record<string, Bounds3D>>>>;
  /** Assets whose load succeeded. Membership only. */
  private readonly loaded = new Set<string>();

  /** Creates a backend; `options` simulate asset failures, image sizes and model contents. */
  constructor(options: NullBackendOptions = {}) {
    this.failAssets = new Set(options.failAssets ?? []);
    this.imageSizes = options.imageSizes ?? {};
    this.models = options.models ?? {};
    this.partBoxes = options.partBoxes ?? {};
  }

  /** The node drawn at the root, or null. */
  get root(): RenderId | null {
    return this.rootId;
  }

  /** Number of live render nodes. */
  get nodeCount(): number {
    return this.nodes.size;
  }

  /** The mirror of a render node, or undefined. */
  getNode(id: RenderId): NullNode | undefined {
    return this.nodes.get(id);
  }

  /** Recorded calls of one method. */
  callsOf<M extends NullBackendCall['method']>(
    method: M,
  ): Extract<NullBackendCall, { method: M }>[] {
    return this.calls.filter((c): c is Extract<NullBackendCall, { method: M }> => {
      return c.method === method;
    });
  }

  /** Forgets recorded calls and the measure count (the render tree is kept). */
  clearCalls(): void {
    this.calls.length = 0;
    this.measureCount = 0;
  }

  createNode(id: RenderId, type: RenderNodeType): void {
    this.calls.push({ method: 'createNode', id, type });
    if (this.nodes.has(id)) this.violations.push(`createNode: id ${id} already exists`);
    this.nodes.set(id, {
      id,
      type,
      props: {},
      size: null,
      transform: null,
      visible: true,
      label: null,
      children: [],
      parent: null,
      transform3d: null,
      viewport: null,
      clips: [],
    });
  }

  updateNode(id: RenderId, update: RenderNodeUpdate): void {
    this.calls.push({ method: 'updateNode', id, update });
    this.updatesSinceRender++;
    const node = this.nodes.get(id);
    if (node === undefined) {
      this.violations.push(`updateNode: unknown id ${id}`);
      return;
    }
    if (update.props !== undefined) Object.assign(node.props, update.props);
    if (update.size !== undefined) node.size = { ...update.size };
    if (update.transform !== undefined) node.transform = update.transform;
    if (update.visible !== undefined) node.visible = update.visible;
    if (update.label !== undefined) node.label = update.label;
    if (update.transform3d !== undefined) {
      if (!isRenderType3D(node.type) || node.type === 'scene') {
        this.violations.push(`updateNode: transform3d on a ${node.type} node ${id}`);
      }
      node.transform3d = update.transform3d;
    }
    if (update.viewport !== undefined) {
      if (node.type !== 'viewport3d') this.violations.push(`updateNode: viewport on ${node.type}`);
      node.viewport = update.viewport;
    }
    if (update.clips !== undefined) {
      if (node.type !== 'model') this.violations.push(`updateNode: clips on ${node.type}`);
      node.clips = update.clips;
    }
  }

  setChildren(id: RenderId, children: readonly RenderId[]): void {
    this.calls.push({ method: 'setChildren', id, children: [...children] });
    const node = this.nodes.get(id);
    if (node === undefined) {
      this.violations.push(`setChildren: unknown id ${id}`);
      return;
    }
    for (const old of node.children) {
      const child = this.nodes.get(old);
      if (child !== undefined && child.parent === id) child.parent = null;
    }
    for (const c of children) {
      const child = this.nodes.get(c);
      if (child === undefined) {
        this.violations.push(`setChildren: unknown child ${c} of ${id}`);
        continue;
      }
      // 3D nodes live under a viewport (its scene root) or under 3D containers only.
      const parent3d = isRenderType3D(node.type);
      const child3d = isRenderType3D(child.type);
      const ok =
        node.type === 'viewport3d'
          ? child.type === 'scene' && children.length === 1
          : parent3d
            ? child3d && child.type !== 'scene' && node.type !== 'model'
            : !child3d;
      if (!ok) this.violations.push(`setChildren: ${child.type} ${c} under ${node.type} ${id}`);
      if (child.parent !== null && child.parent !== id) {
        const previous = this.nodes.get(child.parent);
        if (previous !== undefined) previous.children = previous.children.filter((x) => x !== c);
      }
      child.parent = id;
    }
    node.children = [...children];
  }

  removeNode(id: RenderId): void {
    this.calls.push({ method: 'removeNode', id });
    const node = this.nodes.get(id);
    if (node === undefined) {
      this.violations.push(`removeNode: unknown id ${id}`);
      return;
    }
    const attached = node.children.filter((c) => this.nodes.get(c)?.parent === id);
    if (attached.length > 0) {
      this.violations.push(`removeNode: ${id} still has children ${attached.join(', ')}`);
    }
    if (node.parent !== null) {
      const parent = this.nodes.get(node.parent);
      if (parent !== undefined) parent.children = parent.children.filter((x) => x !== id);
    }
    if (this.rootId === id) this.rootId = null;
    this.nodes.delete(id);
  }

  setRoot(id: RenderId | null): void {
    this.calls.push({ method: 'setRoot', id });
    if (id !== null && !this.nodes.has(id)) this.violations.push(`setRoot: unknown id ${id}`);
    this.rootId = id;
  }

  measureText(style: TextStyle, text: string, maxWidth: number | null): TextMetrics {
    this.measureCount++;
    return measureNullText(style, text, maxWidth);
  }

  loadAsset(asset: BundleAsset): Promise<AssetInfo> {
    this.calls.push({ method: 'loadAsset', asset });
    if (this.failAssets.has(asset.id) || this.failAssets.has(asset.url)) {
      this.loaded.delete(asset.id);
      return Promise.resolve({ id: asset.id, ok: false, error: 'Load failed (NullRenderBackend)' });
    }
    this.loaded.add(asset.id);
    const info: AssetInfo = { id: asset.id, ok: true };
    if (asset.kind === 'model') {
      info.model = Object.hasOwn(this.models, asset.id)
        ? (this.models[asset.id] as ModelInfo)
        : modelInfoFromMeta(asset.meta);
    }
    if (asset.kind === 'image') {
      const size = Object.hasOwn(this.imageSizes, asset.id) ? this.imageSizes[asset.id] : undefined;
      if (size !== undefined) {
        info.width = size[0];
        info.height = size[1];
      }
    } else if (asset.kind === 'font' && typeof asset.meta['family'] === 'string') {
      info.family = asset.meta['family'];
    }
    return Promise.resolve(info);
  }

  render(frame?: RenderFrame): RenderStats {
    const redraw = frame?.redraw3d ?? [];
    this.calls.push(
      redraw.length > 0 ? { method: 'render', redraw3d: [...redraw] } : { method: 'render' },
    );
    for (const id of redraw) {
      if (this.nodes.get(id)?.type !== 'viewport3d') {
        this.violations.push(`render: redraw3d lists ${id}, which is not a viewport3d node`);
      }
    }
    const stats: RenderStats = { nodes: this.nodes.size, updates: this.updatesSinceRender };
    if (redraw.length > 0) stats.viewports3d = redraw.length;
    this.updatesSinceRender = 0;
    return stats;
  }

  /** The viewports listed by `render` calls so far, in order (one list per call). */
  redrawHistory(): RenderId[][] {
    return this.callsOf('render').map((c) => [...(c.redraw3d ?? [])]);
  }

  /** World matrix of a 3D node (identity at the scene root and above). */
  worldMatrix(id: RenderId): Mat4 {
    const node = this.nodes.get(id);
    if (node === undefined || !isRenderType3D(node.type)) return IDENTITY4;
    const local = node.transform3d === null ? IDENTITY4 : composeTransform(node.transform3d);
    return node.parent === null ? local : multiply4(this.worldMatrix(node.parent), local);
  }

  /** True if a node and its 3D ancestors are visible. */
  private shown(node: NullNode): boolean {
    for (let n: NullNode | undefined = node; n !== undefined;) {
      if (!n.visible) return false;
      if (n.parent === null || !isRenderType3D(n.type)) return true;
      n = this.nodes.get(n.parent);
    }
    return true;
  }

  /** The synthetic geometry of a model: a unit cube, if its asset loaded. */
  private modelBox(node: NullNode): Bounds3D | null {
    const asset = node.props['asset'];
    if (node.type !== 'model' || typeof asset !== 'string' || !this.loaded.has(asset)) return null;
    const parts = this.partsOf(node);
    if (parts !== null) return unionBoxes(parts.map((p) => p.box));
    return transformBox(this.worldMatrix(node.id), [-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]);
  }

  /**
   * World boxes of a loaded model's visible parts (`partBoxes` of its asset, in name order), or
   * null when its asset has no part geometry.
   */
  private partsOf(node: NullNode): { name: string; box: Bounds3D }[] | null {
    const asset = node.props['asset'];
    if (typeof asset !== 'string' || !Object.hasOwn(this.partBoxes, asset)) return null;
    const boxes = this.partBoxes[asset] as Readonly<Record<string, Bounds3D>>;
    const world = this.worldMatrix(node.id);
    return Object.keys(boxes)
      .sort()
      .filter((name) => node.props[`part.${name}.visible`] !== false)
      .map((name) => {
        const b = boxes[name] as Bounds3D;
        return { name, box: transformBox(world, b.min, b.max) };
      });
  }

  raycast3d(viewport: RenderId, ray: Ray3D): readonly Hit3D[] {
    const vp = this.nodes.get(viewport);
    if (vp === undefined || vp.type !== 'viewport3d') return [];
    const hits: Hit3D[] = [];
    const visit = (id: RenderId): void => {
      const node = this.nodes.get(id);
      if (node === undefined || !node.visible) return;
      const box = this.modelBox(node);
      if (box !== null) {
        const parts = this.partsOf(node);
        if (parts === null) {
          const d = rayBox(ray, box);
          if (d !== null) hits.push({ node: id, part: null, distance: d });
        } else {
          for (const p of parts) {
            const d = rayBox(ray, p.box);
            if (d !== null) hits.push({ node: id, part: p.name, distance: d });
          }
        }
      }
      for (const c of node.children) visit(c);
    };
    for (const c of vp.children) visit(c);
    const byName = (a: string | null, b: string | null): number =>
      (a ?? '') < (b ?? '') ? -1 : (a ?? '') > (b ?? '') ? 1 : 0;
    return hits.sort(
      (a, b) => a.distance - b.distance || a.node - b.node || byName(a.part, b.part),
    );
  }

  /**
   * Without `partBoxes` parts have no geometry of their own: a part's bounds are its model's.
   * With them, a part's bounds are its box (null if the model has no such part).
   */
  bounds3d(id: RenderId, part: string | null): Bounds3D | null {
    const node = this.nodes.get(id);
    if (node === undefined || !isRenderType3D(node.type)) return null;
    if (part !== null && node.type === 'model' && this.shown(node)) {
      const parts = this.partsOf(node);
      if (parts !== null && this.modelBox(node) !== null) {
        return parts.find((p) => p.name === part)?.box ?? null;
      }
    }
    const boxes: Bounds3D[] = [];
    const visit = (n: NullNode): void => {
      if (!this.shown(n)) return;
      const box = this.modelBox(n);
      if (box !== null) boxes.push(box);
      for (const c of n.children) {
        const child = this.nodes.get(c);
        if (child !== undefined) visit(child);
      }
    };
    visit(node);
    const union = unionBoxes(boxes);
    if (union !== null) return union;
    const p = positionOf(this.worldMatrix(id));
    return { min: p, max: p };
  }

  dispose(): void {
    this.calls.push({ method: 'dispose' });
    this.nodes.clear();
    this.rootId = null;
  }
}
