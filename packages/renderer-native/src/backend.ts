/**
 * The `RenderBackend` (09 § 9.4) on the native engine: the logic of `runtime-core` stays, the
 * drawing is the C++ code that also draws on the target, compiled to WebAssembly
 * (Docs/plans/native-engine.md, stage 4). The same options and editor features as `PixiBackend`.
 */
import type {
  AssetInfo,
  Bounds3D,
  BundleAsset,
  Hit3D,
  Ray3D,
  RenderBackend,
  RenderFrame,
  RenderId,
  RenderNodeType,
  RenderNodeUpdate,
  RenderStats,
  TextMetrics,
  TextStyle,
} from '@hmicraft/runtime-core';

import { AssetLoader } from './assets';
import { ABSENT, ChangeWriter } from './changes';
import { Engine, type LightLayer } from './engine';
import { pathProps } from './path';

export interface NativeBackendOptions {
  /** Canvas to draw into. Omitted: the backend creates one (see `canvas`). */
  canvas?: HTMLCanvasElement;
  /** Size in CSS px. */
  width: number;
  height: number;
  /** Device pixel ratio. Default `window.devicePixelRatio` (or 1). */
  resolution?: number;
  /** Clear color, `#RRGGBB` or `#RRGGBBAA`. Default transparent. */
  background?: string;
  /** Kept for the options of `PixiBackend`: 2D edges are always smooth, 3D views decide. */
  antialias?: boolean;
  /** Set the canvas CSS size. Default: true if the backend created the canvas. */
  autoDensity?: boolean;
  /** Missing or broken image assets: magenta checkerboard (design mode, 05 § 5.14) or nothing. */
  missingImage?: 'checkerboard' | 'transparent';
  /** Font used when a family is missing (05 § 5.14). Default `Inter`, which is built in. */
  defaultFontFamily?: string;
  /** Receives warnings (context loss, failed assets). Default `console`. */
  logger?: { warn(message: string): void };
  /**
   * URLs of the engine's module and built-in font: `NATIVE_ENGINE_FILES` from
   * `@hmicraft/renderer-native/files`, or object URLs where the page cannot fetch files (the
   * sandboxed Play page gets them as bytes from the editor).
   */
  files: { wasm: string; font: string };
}

/** Editor zoom and pan: screen (canvas CSS px) = design · scale + (x, y). */
export interface ViewTransform {
  scale: number;
  x: number;
  y: number;
}

export interface PasteboardOptions {
  color: string;
  frame: { width: number; height: number; color: string } | null;
}

/** Counters of the last `render()` (08 § 8.3 `perf`), as `PixiBackend.frameStats` gives them. */
export interface NativeFrameStats {
  nodes: number;
  drawCalls: number;
  triangles: number;
  textureMB: number;
  viewports3d: number;
  effects: number;
}

function defaultResolution(): number {
  return typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
}

function opaque(color: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(color) || /^#[0-9a-fA-F]{6}[fF]{2}$/.test(color);
}

/**
 * Gives the canvas's WebGL context back at once. A page has room for 16 (Chromium), a canvas that
 * is only dropped keeps its place until the garbage collector finds it, and for the next one the
 * browser takes the oldest context away: a canvas on screen turns white.
 */
export function releaseContext(canvas: Pick<HTMLCanvasElement, 'getContext'>): void {
  canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
}

export class NativeBackend implements RenderBackend {
  private readonly changes = new ChangeWriter();
  private readonly types = new Map<RenderId, RenderNodeType>();
  /** Path props as the logic sent them (`d`, `viewBox`), to prepare them again when one changes. */
  private readonly paths = new Map<RenderId, { d: unknown; viewBox: unknown }>();
  /** Image nodes: what they show and how large, for the size vector pictures are drawn at. */
  private readonly images = new Map<RenderId, { source: string; width: number; height: number }>();
  private readonly assets: AssetLoader;
  private readonly ownCanvas: boolean;
  private updates = 0;
  private width: number;
  private height: number;
  private resolution: number;
  private view: ViewTransform = { scale: 1, x: 0, y: 0 };
  private stats: NativeFrameStats = {
    nodes: 0,
    drawCalls: 0,
    triangles: 0,
    textureMB: 0,
    viewports3d: 0,
    effects: 0,
  };
  private lost = false;
  /** Vector pictures being drawn again larger (`settled`). */
  private readonly vectorWork = new Set<Promise<unknown>>();
  private disposed = false;
  private readonly warnings = new Set<string>();
  private readonly onLost = (e: Event): void => {
    // Without this the context never comes back.
    e.preventDefault();
    this.lost = true;
    this.engine.lose();
    this.warn('The graphics context was lost; drawing resumes when it is restored');
  };
  private readonly onRestored = (): void => {
    const problem = this.engine.restore();
    this.lost = problem !== null;
    if (problem !== null) this.warn(`The graphics context could not be restored: ${problem}`);
  };

  private constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly engine: Engine,
    private readonly options: NativeBackendOptions,
  ) {
    this.ownCanvas = options.canvas === undefined;
    this.width = options.width;
    this.height = options.height;
    this.resolution = options.resolution ?? defaultResolution();
    this.assets = new AssetLoader(
      engine,
      (m) => this.warn(m),
      (id, w, h) => this.neededScale(id, w, h),
    );
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    engine.missingImages(options.missingImage !== 'transparent');
    engine.pasteboard(options.background ?? '#00000000', null);
    this.resize(this.width, this.height, this.resolution);
  }

  /** Creates the backend: loads the engine and the built-in font. */
  static async create(options: NativeBackendOptions): Promise<NativeBackend> {
    const canvas = options.canvas ?? document.createElement('canvas');
    let backend: NativeBackend | null = null;
    try {
      const engine = await Engine.create(
        canvas,
        !opaque(options.background ?? '#00000000'),
        options.files.wasm,
      );
      backend = new NativeBackend(canvas, engine, options);
      await backend.assets.defaultFont(options.files.font, options.defaultFontFamily ?? 'Inter');
      return backend;
    } catch (e) {
      if (backend !== null) backend.dispose();
      else if (options.canvas === undefined) releaseContext(canvas);
      throw e;
    }
  }

  /** Px per px of a vector picture that the largest image showing it needs, at this zoom. */
  private neededScale(source: string, width: number, height: number): number {
    let needed = 1;
    for (const image of this.images.values()) {
      if (image.source !== source) continue;
      needed = Math.max(needed, image.width / width, image.height / height);
    }
    return needed * this.resolution * this.view.scale;
  }

  private warn(message: string): void {
    (this.options.logger ?? console).warn(message);
  }

  /** A problem that would repeat every frame is said once. */
  private warnOnce(message: string): void {
    if (this.warnings.has(message)) return;
    this.warnings.add(message);
    this.warn(message);
  }

  // ------------------------------------------------------------------ RenderBackend

  createNode(id: RenderId, type: RenderNodeType): void {
    this.types.set(id, type);
    this.changes.create(id, type);
  }

  updateNode(id: RenderId, update: RenderNodeUpdate): void {
    this.updates++;
    if (this.types.get(id) === 'image') {
      const image = this.images.get(id) ?? { source: '', width: 0, height: 0 };
      if (update.props !== undefined && 'source' in update.props) {
        const source = update.props['source'];
        image.source = typeof source === 'string' ? source : '';
      }
      if (update.size !== undefined) {
        image.width = update.size.width;
        image.height = update.size.height;
      }
      this.images.set(id, image);
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(update)) {
      if (value !== undefined && key !== 'props') out[key] = value;
    }
    if (update.props !== undefined) {
      const props: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(update.props)) {
        props[key] = value === undefined ? ABSENT : value;
      }
      if (this.types.get(id) === 'path' && ('d' in props || 'viewBox' in props)) {
        const kept = this.paths.get(id) ?? { d: undefined, viewBox: undefined };
        if ('d' in props) kept.d = update.props['d'];
        if ('viewBox' in props) kept.viewBox = update.props['viewBox'];
        this.paths.set(id, kept);
        delete props['d'];
        Object.assign(props, pathProps(kept.d, kept.viewBox));
      }
      out['props'] = props;
    }
    this.changes.update(id, out);
  }

  setChildren(id: RenderId, children: readonly RenderId[]): void {
    this.changes.children(id, children);
  }

  removeNode(id: RenderId): void {
    this.types.delete(id);
    this.paths.delete(id);
    this.images.delete(id);
    this.changes.remove(id);
  }

  setRoot(id: RenderId | null): void {
    this.changes.root(id);
  }

  measureText(style: TextStyle, text: string, maxWidth: number | null): TextMetrics {
    const m = this.engine.measure(
      {
        family: style.fontFamily,
        size: style.fontSize,
        weight: style.fontWeight,
        italic: style.fontStyle === 'italic',
        letterSpacing: style.letterSpacing,
        tabular: style.tabularNumbers,
        fallback: style.fallbackFamilies ?? [],
        lineHeight: style.lineHeight,
      },
      text,
      maxWidth,
    );
    const lineCount = Math.max(1, m.lines.length);
    return {
      lineCount,
      lineWidths: m.lines.length > 0 ? m.lines : [0],
      width: m.width,
      height: lineCount * style.fontSize * style.lineHeight,
    };
  }

  loadAsset(asset: BundleAsset): Promise<AssetInfo> {
    if (this.disposed) return Promise.resolve({ id: asset.id, ok: false, error: 'disposed' });
    return this.assets.load(asset);
  }

  /** Sends what changed since the last call. */
  private flush(): void {
    if (this.changes.size === 0 || this.disposed) return;
    if (!this.engine.apply(this.changes.take())) this.warnOnce('The drawing refused a change');
  }

  render(frame?: RenderFrame): RenderStats {
    const updates = this.updates;
    this.updates = 0;
    if (this.disposed) return { nodes: 0, updates };
    this.flush();
    for (const work of this.assets.refreshVectors()) this.vectorWork.add(work);
    if (!this.lost) {
      const s = this.engine.draw(
        this.canvas.width,
        this.canvas.height,
        this.resolution,
        frame?.redraw3d ?? [],
      );
      this.stats = { ...s };
    }
    return {
      nodes: this.stats.nodes,
      updates,
      drawCalls: this.stats.drawCalls,
      triangles: this.stats.triangles,
      textureMB: this.stats.textureMB,
      viewports3d: this.stats.viewports3d,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.assets.dispose();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.engine.stop();
    // The page may use a canvas of its own again, with the same context.
    if (!this.ownCanvas) return;
    this.canvas.remove();
    releaseContext(this.canvas);
  }

  raycast3d(viewport: RenderId, ray: Ray3D): readonly Hit3D[] {
    if (this.disposed) return [];
    this.flush();
    return this.engine.raycast(viewport, ray.origin, ray.direction);
  }

  bounds3d(node: RenderId, part: string | null): Bounds3D | null {
    if (this.disposed) return null;
    this.flush();
    return this.engine.bounds(node, part);
  }

  // ------------------------------------------------------------------ stored light

  /**
   * Light calculated ahead, for models that carry no lamps (the editor's in-vehicle view):
   * `width` × `height` px of 4 bytes, sRGB. Gone when the graphics context is lost.
   */
  addLight(
    id: string,
    width: number,
    height: number,
    rgba: Uint8Array | Uint8ClampedArray,
  ): boolean {
    return !this.disposed && !this.lost && this.engine.addLight(id, width, height, rgba);
  }

  removeLight(id: string): void {
    if (!this.disposed && !this.lost) this.engine.removeLight(id);
  }

  /** Adds layers up to a light map, which models take with `material.<name>.emissiveMap`. */
  mixLight(id: string, width: number, height: number, layers: readonly LightLayer[]): boolean {
    return !this.disposed && !this.lost && this.engine.mixLight(id, width, height, layers);
  }

  // ------------------------------------------------------------------ editor features

  resize(width: number, height: number, resolution: number): void {
    this.width = width;
    this.height = height;
    this.resolution = resolution > 0 ? resolution : 1;
    this.canvas.width = Math.max(1, Math.round(width * this.resolution));
    this.canvas.height = Math.max(1, Math.round(height * this.resolution));
    if (this.options.autoDensity ?? this.ownCanvas) {
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
    }
  }

  setView(view: ViewTransform): void {
    this.view = { ...view };
    this.engine.view(view.scale, view.x, view.y);
  }

  getView(): ViewTransform {
    return { ...this.view };
  }

  setPasteboard(p: PasteboardOptions): void {
    this.engine.pasteboard(p.color, p.frame);
  }

  screenToDesign(x: number, y: number): [number, number] {
    const { scale, x: tx, y: ty } = this.view;
    return [(x - tx) / scale, (y - ty) / scale];
  }

  designToScreen(x: number, y: number): [number, number] {
    const { scale, x: tx, y: ty } = this.view;
    return [x * scale + tx, y * scale + ty];
  }

  /** Resolves when no vector picture is being drawn again (after a zoom or resize). */
  async settled(): Promise<void> {
    while (this.vectorWork.size > 0) {
      const work = [...this.vectorWork];
      await Promise.allSettled(work);
      for (const w of work) this.vectorWork.delete(w);
    }
  }

  frameStats(): NativeFrameStats {
    return { ...this.stats };
  }

  /** The size the canvas has in CSS px. */
  get size(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  /** For tests (09 § 9.4): loses and restores the context. */
  simulateContextLoss(): void {
    const gl = this.canvas.getContext('webgl2');
    const lose = gl?.getExtension('WEBGL_lose_context');
    if (lose === null || lose === undefined) return;
    lose.loseContext();
    setTimeout(() => lose.restoreContext(), 50);
  }
}

/** Creates the backend on the engine (Docs/plans/native-engine.md, stage 4). */
export function createNativeBackend(options: NativeBackendOptions): Promise<NativeBackend> {
  return NativeBackend.create(options);
}
