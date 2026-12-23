/**
 * Scene engine: one design-mode Player showing a scene3d document as its root (07 § 7.14),
 * rendered full-frame into the tab. The tab's pixel size is the device profile size, so root
 * design px are tab px. Like the 2D canvas engine it forwards model changes to the player, runs
 * the frame loop, re-applies pinned states and timeline scrubs, and answers queries for overlays
 * and the Inspector (picking, bounds, view matrices, model info) through the 3D player methods.
 */
import type { DocPatch, ProjectStore, StoreChange } from '@hmicraft/model';
import type { DocChange, Player, PlayerOptions } from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';

import { onAssetFileChanged } from '../assets/asset-files';
import { pasteboardColor, useAppTheme } from '../state/app-theme';
import type { CanvasBackend, EngineDeps } from '../canvas/engine';
import {
  as3d,
  deviceProfileSetter,
  readRenderStats,
  statsFromRender,
  type Bounds3D,
  type EditorCamera3D,
  type ModelInfo,
  type Player3D,
  type RenderStats3D,
  type View3D,
} from './player3d';
import { editorLookSetter, viewportLook, type ViewportLook } from './viewport-look';

/** The parts of the engine that panels and tests use. */
export interface SceneEngineApi {
  readonly docId: string;
  has3d(): boolean;
  nodePath(nodeId: string): string | null;
  displayed(nodeId: string, prop: string): unknown;
  modelInfo(nodeId: string): ModelInfo | null;
  previewClip(nodeId: string, clip: string | null): void;
  bounds(nodeId: string, part?: string | null): Bounds3D | null;
}

export interface PickTarget {
  nodeId: string;
  /** glTF node name when the pick hit a part of a model. */
  part: string | null;
}

type Backend = PlayerOptions['backend'] & CanvasBackend;

export class SceneEngine implements SceneEngineApi {
  private player: Player | null = null;
  private p3: Player3D | null = null;
  private backend: Backend | null = null;
  private raf = 0;
  private last = 0;
  private disposed = false;
  private unsubscribe: (() => void) | null = null;
  private readonly frameListeners = new Set<() => void>();
  private readonly pins = new Map<string, string>();
  private scrubbing: { name: string; t: number } | null = null;
  private camera: EditorCamera3D | null = null;
  private aids: { grid: boolean; axes: boolean } = { grid: true, axes: true };
  /** 07 § 7.14: preview the look (tone mapping, exposure, bloom) of a viewport showing the scene. */
  private lookOn = true;
  /** Clip previews by node id, re-applied after reloads. */
  private readonly clips = new Map<string, string>();
  private size = { width: 1, height: 1, dpr: 1 };
  /** The backend as the player sees it: `render()` results are recorded for the stats bar. */
  private playerBackend: Backend | null = null;
  /** Counters of the last frame that drew the scene, and of the last frame. */
  private stats3d: RenderStats3D | null = null;
  private statsAny: RenderStats3D | null = null;
  /** Device size of the last load. */
  private loaded = { width: 0, height: 0 };

  constructor(
    private readonly store: ProjectStore,
    readonly docId: string,
    private readonly deps: EngineDeps,
    private readonly device: () => DeviceProfile,
    private readonly preview: () => { theme: string | null; locale: string | null } = () => ({
      theme: null,
      locale: null,
    }),
  ) {}

  async init(container: HTMLElement, width: number, height: number, dpr: number): Promise<void> {
    this.size = { width, height, dpr };
    const backend = await this.deps.createBackend({ width, height, resolution: dpr });
    if (this.disposed) {
      backend.dispose();
      return;
    }
    this.backend = backend;
    this.playerBackend = this.recording(backend);
    // As on the 2D canvas: the tab may have got its size while the backend was made.
    const now = this.size;
    if (now.width !== width || now.height !== height || now.dpr !== dpr)
      backend.resize(now.width, now.height, now.dpr);
    container.appendChild(backend.canvas);
    backend.setView({ scale: 1, x: 0, y: 0 });
    this.updatePasteboard();
    this.reload();
    const offStore = this.store.subscribe((c) => this.onChange(c));
    // 07 § 7.11 hot reload: a changed model or environment file (its URL has a new version).
    const offAssets = onAssetFileChanged(() => this.reload());
    const offTheme = useAppTheme.subscribe(() => {
      this.updatePasteboard();
      this.frame(0);
    });
    this.unsubscribe = () => {
      offTheme();
      offStore();
      offAssets();
    };
    const loop = (t: number) => {
      if (this.disposed) return;
      this.frame(this.last === 0 ? 16 : t - this.last);
      this.last = t;
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** The device profile the scene is loaded with: the active one, sized to the tab. */
  profile(): DeviceProfile {
    return {
      ...this.device(),
      width: Math.max(1, Math.round(this.size.width)),
      height: Math.max(1, Math.round(this.size.height)),
    };
  }

  /** (Re)loads the project into a fresh player with this scene as the root. */
  reload(): void {
    if (!this.backend) return;
    this.player?.dispose();
    const player = this.deps.createPlayer();
    const project = this.store.listDocs('project')[0];
    const data = project?.data ?? {};
    const pv = this.preview();
    const locale =
      pv.locale ?? (typeof data.defaultLocale === 'string' ? data.defaultLocale : 'en-US');
    const theme = pv.theme ?? (typeof data.defaultTheme === 'string' ? data.defaultTheme : 'day');
    const seed = (data.settings as { randomSeed?: unknown } | undefined)?.randomSeed;
    const deviceProfile = this.profile();
    this.loaded = { width: deviceProfile.width, height: deviceProfile.height };
    player.load(this.deps.buildBundle(this.store), {
      mode: 'design',
      deviceProfile,
      locale,
      theme,
      seed: typeof seed === 'number' ? seed : 0,
      backend: this.playerBackend ?? this.backend,
      rootDocId: this.docId,
    });
    this.player = player;
    this.p3 = as3d(player);
    this.applyRuntimeState();
    this.frame(0);
  }

  /** True when the player has the 3D design-mode methods. */
  has3d(): boolean {
    return this.p3 !== null;
  }

  private updatePasteboard(): void {
    this.backend?.setPasteboard({ color: pasteboardColor(), frame: null });
  }

  private applyRuntimeState(): void {
    const root = this.player?.rootInstancePath();
    if (this.player && root) {
      for (const [group, state] of this.pins) this.player.pinState(root, group, state);
      if (this.scrubbing) this.player.scrubAnimation(root, this.scrubbing.name, this.scrubbing.t);
    }
    this.applyLook();
    if (this.p3) {
      this.p3.setEditorAids(this.aids);
      this.p3.setEditorCamera(this.camera);
      for (const [nodeId, clip] of this.clips) {
        const path = this.nodePath(nodeId);
        if (path) this.p3.previewClip(path, clip);
      }
    }
  }

  private onChange(change: StoreChange): void {
    if (!this.player) return;
    const kinds = new Set(change.docIds.map((id) => this.store.getDoc(id)?.kind));
    if (
      kinds.has('project') ||
      kinds.has('asset') ||
      kinds.has('tokens') ||
      kinds.has('strings') ||
      kinds.has(undefined)
    ) {
      this.reload();
      return;
    }
    const byDoc = new Map<string, DocPatch[]>();
    for (const p of change.patches) {
      const list = byDoc.get(p.docId) ?? [];
      list.push(p);
      byDoc.set(p.docId, list);
    }
    for (const [docId, patches] of byDoc) {
      let result;
      if (patches.some((p) => p.path === '')) {
        const doc = this.store.getDoc(docId);
        const c: DocChange = doc ? { type: 'docSet', doc: doc.data } : { type: 'docRemove', docId };
        result = this.player.applyDocChange(c);
      } else {
        result = this.player.applyDocChange({
          type: 'docPatch',
          docId,
          ops: patches.map(({ op, path, value }) =>
            value === undefined ? { op, path } : { op, path, value },
          ),
        });
      }
      if (!result.ok) {
        this.reload();
        return;
      }
    }
    // A viewport showing this scene may have changed its look.
    this.applyLook();
    this.frame(0);
  }

  /** The viewport whose look the scene previews, or null (off, or no viewport shows it). */
  lookSource(): ViewportLook | null {
    return this.lookOn ? viewportLook(this.store, this.docId) : null;
  }

  /** Previews the look of the first viewport showing the scene (true) or the defaults (false). */
  setLook(on: boolean): void {
    this.lookOn = on;
    this.applyLook();
    this.frame(0);
    this.emitFrame();
  }

  private applyLook(): void {
    editorLookSetter(this.player)?.(this.lookSource()?.look ?? null);
  }

  private frame(dt: number): void {
    if (!this.player) return;
    const stats = this.player.step(Math.min(100, Math.max(0, dt)));
    if (stats.layoutNodes > 0 || stats.renderUpdates > 0) this.emitFrame();
  }

  private emitFrame(): void {
    for (const fn of this.frameListeners) fn();
  }

  /** Called after frames that changed something, so overlays and panels can refresh. */
  onFrame(fn: () => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  /**
   * Resizes the canvas and lays the scene out at the new size in the same frame
   * (`Player.setDeviceProfile`), so the view never shows a stale or stretched frame. A player
   * without that method keeps its size until `syncSize` reloads it (the view debounces that).
   */
  resize(width: number, height: number, dpr: number): void {
    this.size = { width, height, dpr };
    this.backend?.resize(width, height, dpr);
    if (this.relayout()) this.frame(0);
  }

  viewportSize(): { width: number; height: number } {
    return { width: this.size.width, height: this.size.height };
  }

  /** True when the player was given the current size without a reload (or already had it). */
  private relayout(): boolean {
    const set = deviceProfileSetter(this.player);
    if (!set) return false;
    const p = this.profile();
    if (this.loaded.width === p.width && this.loaded.height === p.height) return true;
    set(p);
    this.loaded = { width: p.width, height: p.height };
    return true;
  }

  /**
   * Brings the player to the tab's size if it changed since the last load (the scene is laid out
   * at tab size): through `setDeviceProfile`, else by reloading.
   */
  syncSize(): void {
    const p = this.profile();
    if (this.loaded.width === p.width && this.loaded.height === p.height) return;
    if (this.relayout()) this.frame(0);
    else this.reload();
  }

  // ---- states and timeline (07 § 7.14: they work as for 2D documents) ------------------------

  pinState(group: string, state: string | null): void {
    if (state === null) this.pins.delete(group);
    else this.pins.set(group, state);
    const root = this.player?.rootInstancePath();
    if (this.player && root) this.player.pinState(root, group, state);
    this.frame(0);
  }

  /** The group whose state change is being previewed (07 § 7.5), if any. */
  private previewGroup: string | null = null;

  /** 07 § 7.5: animates a group to `to` with its transition; the pins are unchanged. */
  previewTransition(group: string, to: string): number {
    this.endPreview();
    const root = this.player?.rootInstancePath();
    if (!this.player || !root) return 0;
    this.previewGroup = group;
    const ms = this.player.previewStateTransition(root, group, to);
    this.frame(0);
    return ms;
  }

  /** Ends a transition preview: the pinned (or current) state shows again at once. */
  endPreview(): void {
    const group = this.previewGroup;
    if (group === null) return;
    this.previewGroup = null;
    const root = this.player?.rootInstancePath();
    if (this.player && root) this.player.pinState(root, group, this.pins.get(group) ?? null);
    this.frame(0);
  }

  scrub(name: string | null, tMs = 0): void {
    const prev = this.scrubbing;
    this.scrubbing = name === null ? null : { name, t: Math.max(0, tMs) };
    const root = this.player?.rootInstancePath();
    if (this.player && root) {
      if (prev && prev.name !== name) this.player.scrubAnimation(root, prev.name, null);
      if (this.scrubbing) this.player.scrubAnimation(root, this.scrubbing.name, this.scrubbing.t);
    }
    this.frame(0);
  }

  // ---- editor camera and aids ----------------------------------------------------------------

  /** Views through `camera`, or the scene's own camera with null. */
  setCamera(camera: EditorCamera3D | null): void {
    this.camera = camera;
    this.p3?.setEditorCamera(camera);
    this.frame(0);
    this.emitFrame();
  }

  setAids(aids: { grid: boolean; axes: boolean }): void {
    this.aids = { ...aids };
    this.p3?.setEditorAids(this.aids);
    this.frame(0);
  }

  // ---- queries --------------------------------------------------------------------------------

  rootInstancePath(): string | null {
    return this.player?.rootInstancePath() ?? null;
  }

  nodePath(nodeId: string): string | null {
    const inst = this.player?.rootInstancePath();
    return inst ? `${inst}/${nodeId}` : null;
  }

  /**
   * The scene node (and glTF part) a picked path belongs to: the first segment after the root
   * instance path; `n_car#Wheel_FL` is a part of `n_car`.
   */
  static targetOf(path: string, rootInstancePath: string): PickTarget | null {
    const prefix = `${rootInstancePath}/`;
    if (!path.startsWith(prefix)) return null;
    const segment = path.slice(prefix.length).split('/')[0] ?? '';
    const hash = segment.indexOf('#');
    const nodeId = hash >= 0 ? segment.slice(0, hash) : segment;
    if (nodeId === '') return null;
    const part = hash >= 0 ? segment.slice(hash + 1) : '';
    return { nodeId, part: part === '' ? null : part };
  }

  /** Scene nodes under a point (tab px), nearest first; a node appears once. */
  pick(x: number, y: number): PickTarget[] {
    const root = this.rootInstancePath();
    if (!this.p3 || !root) return [];
    const out: PickTarget[] = [];
    for (const path of this.p3.pick3d(x, y)) {
      const t = SceneEngine.targetOf(path, root);
      if (t && !out.some((o) => o.nodeId === t.nodeId)) out.push(t);
    }
    return out;
  }

  bounds(nodeId: string, part: string | null = null): Bounds3D | null {
    const path = this.nodePath(nodeId);
    if (!this.p3 || !path) return null;
    return this.p3.getBounds3d(part === null ? path : `${path}#${part}`);
  }

  view(): View3D | null {
    return this.p3?.getView3d() ?? null;
  }

  modelInfo(nodeId: string): ModelInfo | null {
    const path = this.nodePath(nodeId);
    return this.p3 && path ? this.p3.getModelInfo(path) : null;
  }

  previewClip(nodeId: string, clip: string | null): void {
    if (clip === null) this.clips.delete(nodeId);
    else this.clips.set(nodeId, clip);
    const path = this.nodePath(nodeId);
    if (this.p3 && path) this.p3.previewClip(path, clip);
  }

  displayed(nodeId: string, prop: string): unknown {
    const path = this.nodePath(nodeId);
    return path && this.player ? this.player.getDisplayedValue(path, prop)?.value : undefined;
  }

  /** Wraps the backend so the counters `render()` returns (inside `player.step`) are kept. */
  private recording(backend: Backend): Backend {
    return new Proxy(backend, {
      get: (target, key) => {
        if (key === 'render')
          return (...args: unknown[]) => {
            const result = (target.render as (...a: unknown[]) => unknown).apply(target, args);
            const s = statsFromRender(result);
            if (s) {
              this.statsAny = s;
              if (s.viewports3d > 0) this.stats3d = s;
            }
            return result;
          };
        const v: unknown = Reflect.get(target, key, target);
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
  }

  /**
   * Triangles and draw calls of the last frame that drew the scene (`onDemand` frames that
   * reuse the last image draw nothing), texture memory now. Falls back to the backend's own
   * `frameStats()`.
   */
  renderStats(): RenderStats3D | null {
    const drawn = this.stats3d ?? this.statsAny;
    if (drawn)
      return {
        triangles: drawn.triangles,
        drawCalls: drawn.drawCalls,
        textureMB: this.statsAny?.textureMB ?? drawn.textureMB,
      };
    return readRenderStats(this.backend);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.unsubscribe?.();
    this.player?.dispose();
    this.backend?.canvas.remove();
    this.backend?.dispose();
    this.frameListeners.clear();
  }
}
