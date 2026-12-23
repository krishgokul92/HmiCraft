/**
 * Canvas engine: one design-mode Player (runtime-core) rendering one document through the
 * PixiJS backend (renderer-web). The canvas and Play use the same engine (09 § 9.2), so the
 * canvas is WYSIWYG by construction.
 *
 * The engine forwards model changes to the player as incremental document changes, runs the
 * frame loop, and answers geometry queries (world boxes, picking) for overlays and tools.
 */
import type { DocPatch, ProjectStore, StoreChange } from '@hmicraft/model';
import type {
  Bundle,
  DocChange,
  GridTracks,
  GuideView,
  LayoutBox,
  Player,
  PlayerOptions,
} from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';

import { onAssetFileChanged } from '../assets/asset-files';
import { pasteboardColor, useAppTheme } from '../state/app-theme';
import { matrixFromQuad, type Mat, type Quad, type Rect } from './geometry';
import type { ViewState } from './viewport';

/** The renderer-web backend features the canvas uses (beyond RenderBackend). */
export interface CanvasBackend {
  readonly canvas: HTMLCanvasElement;
  resize(width: number, height: number, resolution: number): void;
  setView(view: ViewState): void;
  setPasteboard(p: {
    color: string;
    frame: { width: number; height: number; color: string } | null;
  }): void;
  /** Resolves when pictures that are drawn again for a new scale are ready (new drawing). */
  settled?(): Promise<void>;
}

/**
 * `time.now` where no time passes, on the canvas and in pictures: 10:24 today, so that clocks look
 * like clocks and a picture does not change from one minute to the next.
 */
export function designTime(): number {
  return new Date().setHours(10, 24, 0, 0);
}

export interface EngineDeps {
  createPlayer(): Player;
  /** Creates a backend with its own canvas (never shared, so engines cannot interfere). */
  createBackend(opts: {
    width: number;
    height: number;
    resolution: number;
  }): Promise<PlayerOptions['backend'] & CanvasBackend>;
  buildBundle(store: ProjectStore): Bundle;
  /** P1 sequences: reads a CSV data asset (their design value is the first sample, 02 § 2.13). */
  readDataAsset?: PlayerOptions['readDataAsset'];
}

const FRAME_FALLBACK = '#FFFFFF';

export class CanvasEngine {
  private player: Player | null = null;
  private backend: (PlayerOptions['backend'] & CanvasBackend) | null = null;
  private raf = 0;
  private last = 0;
  private disposed = false;
  private unsubscribe: (() => void) | null = null;
  private readonly frameListeners = new Set<() => void>();
  /** Pinned states (07 § 7.5) by group name, re-applied after every reload. */
  private readonly pins = new Map<string, string>();
  /** Timeline scrubbing (07 § 7.8), re-applied after every reload. */
  private scrubbing: { name: string; t: number } | null = null;
  private view: ViewState = { scale: 1, x: 0, y: 0 };
  private size = { width: 1, height: 1, dpr: 1 };

  constructor(
    private readonly store: ProjectStore,
    readonly docId: string,
    private readonly deps: EngineDeps,
    private readonly device: () => DeviceProfile,
    /** Theme and locale to preview; null = the project's defaults. */
    private readonly preview: () => { theme: string | null; locale: string | null } = () => ({
      theme: null,
      locale: null,
    }),
  ) {}

  /** Creates the backend and attaches its canvas to `container`. */
  async init(container: HTMLElement, width: number, height: number, dpr: number): Promise<void> {
    this.size = { width, height, dpr };
    const backend = await this.deps.createBackend({ width, height, resolution: dpr });
    if (this.disposed) {
      backend.dispose();
      return;
    }
    this.backend = backend;
    // The tab may have been laid out while the backend was made: a tab that starts behind another
    // one has no size until it comes to the front.
    const now = this.size;
    if (now.width !== width || now.height !== height || now.dpr !== dpr)
      backend.resize(now.width, now.height, now.dpr);
    container.appendChild(backend.canvas);
    this.reload();
    const offStore = this.store.subscribe((c) => this.onChange(c));
    // 07 § 7.11 hot reload: a changed asset file (its URL carries a new version).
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

  /** (Re)loads the whole project into a fresh player. */
  reload(): void {
    if (!this.backend) return;
    this.player?.dispose();
    const player = this.deps.createPlayer();
    player.setClock(designTime);
    const project = this.store.listDocs('project')[0];
    const data = project?.data ?? {};
    const pv = this.preview();
    const locale =
      pv.locale ?? (typeof data.defaultLocale === 'string' ? data.defaultLocale : 'en-US');
    const theme = pv.theme ?? (typeof data.defaultTheme === 'string' ? data.defaultTheme : 'day');
    player.load(this.deps.buildBundle(this.store), {
      mode: 'design',
      deviceProfile: this.device(),
      locale,
      theme,
      seed: (() => {
        const s = (data.settings as { randomSeed?: unknown } | undefined)?.randomSeed;
        return typeof s === 'number' ? s : 0;
      })(),
      backend: this.backend,
      rootDocId: this.docId,
      ...(this.deps.readDataAsset !== undefined ? { readDataAsset: this.deps.readDataAsset } : {}),
    });
    this.player = player;
    this.applyPins();
    this.frame(0);
    this.updatePasteboard();
  }

  /** Pins a state of the root document's group (null unpins); the canvas shows its overrides. */
  pinState(group: string, state: string | null): void {
    if (state === null) this.pins.delete(group);
    else this.pins.set(group, state);
    const root = this.player?.rootInstancePath();
    if (this.player && root) this.player.pinState(root, group, state);
    this.frame(0);
  }

  /** The group whose state change is being previewed (07 § 7.5), if any. */
  private previewGroup: string | null = null;

  /**
   * 07 § 7.5 "Previewing transitions": animates the root document's group from the state shown
   * (pinned or current) to `to` with its transition, as frames run; the pins are unchanged.
   * Returns the transition's length in ms (0: nothing to animate).
   */
  previewTransition(group: string, to: string): number {
    this.endPreview();
    const root = this.player?.rootInstancePath();
    if (!this.player || !root) return 0;
    this.previewGroup = group;
    const ms = this.player.previewStateTransition(root, group, to);
    this.frame(0);
    return ms;
  }

  /** Ends a transition preview: the group shows its pinned (or current) state again at once. */
  endPreview(): void {
    const group = this.previewGroup;
    if (group === null) return;
    this.previewGroup = null;
    const root = this.player?.rootInstancePath();
    if (this.player && root) this.player.pinState(root, group, this.pins.get(group) ?? null);
    this.frame(0);
  }

  /**
   * Shows the root document's animation `name` at `tMs` (the Timeline playhead, 07 § 7.8), or
   * the document at rest with null. Kept across reloads like pins.
   */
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

  private applyPins(): void {
    const root = this.player?.rootInstancePath();
    if (!this.player || !root) return;
    for (const [group, state] of this.pins) this.player.pinState(root, group, state);
    if (this.scrubbing) this.player.scrubAnimation(root, this.scrubbing.name, this.scrubbing.t);
  }

  private onChange(change: StoreChange): void {
    if (!this.player) return;
    const kinds = new Set(change.docIds.map((id) => this.store.getDoc(id)?.kind));
    // Project settings, assets, tokens and strings affect the whole bundle: reload.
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
    this.frame(0);
    this.updatePasteboard();
  }

  private frame(dt: number): void {
    if (!this.player) return;
    const stats = this.player.step(Math.min(100, Math.max(0, dt)));
    if (stats.layoutNodes > 0 || stats.renderUpdates > 0)
      for (const fn of this.frameListeners) fn();
  }

  /** Called after frames that changed layout or rendering, so overlays can refresh. */
  onFrame(fn: () => void): () => void {
    this.frameListeners.add(fn);
    return () => this.frameListeners.delete(fn);
  }

  resize(width: number, height: number, dpr: number): void {
    this.size = { width, height, dpr };
    this.backend?.resize(width, height, dpr);
  }

  setView(view: ViewState): void {
    this.view = view;
    this.backend?.setView(view);
  }

  getView(): ViewState {
    return this.view;
  }

  viewportSize(): { width: number; height: number } {
    return { width: this.size.width, height: this.size.height };
  }

  private updatePasteboard(): void {
    const frame = this.frameRect();
    this.backend?.setPasteboard({
      color: pasteboardColor(),
      frame: frame ? { width: frame.width, height: frame.height, color: FRAME_FALLBACK } : null,
    });
  }

  /** The device frame (screens) or the component's root box, in root design px. */
  frameRect(): Rect | null {
    const doc = this.store.getDoc(this.docId);
    if (!doc) return null;
    if (doc.kind === 'screen') {
      const d = this.device();
      return { x: 0, y: 0, width: d.width, height: d.height };
    }
    const root = this.rootNodeId();
    const box = root ? this.layoutBox(root) : null;
    return box ? { x: 0, y: 0, width: box.width, height: box.height } : null;
  }

  rootNodeId(): string | null {
    const root = (this.store.getDoc(this.docId)?.data as { root?: { id?: unknown } } | undefined)
      ?.root;
    return typeof root?.id === 'string' ? root.id : null;
  }

  /** Global node path (05 § 5.17) of a node in this document. */
  nodePath(nodeId: string): string | null {
    const inst = this.player?.rootInstancePath();
    return inst ? `${inst}/${nodeId}` : null;
  }

  /**
   * Id of the node in this document that a picked path belongs to: the first segment after the
   * root instance path (05 § 5.17). Deeper segments are inside instances, repeater items or page
   * hosts, which the editor selects as a whole. `n_list[3]` becomes `n_list`.
   */
  static nodeIdOf(path: string, rootInstancePath: string): string | null {
    const prefix = `${rootInstancePath}/`;
    if (!path.startsWith(prefix)) return null;
    const segment = path.slice(prefix.length).split('/')[0] ?? '';
    const bracket = segment.indexOf('[');
    const id = bracket >= 0 ? segment.slice(0, bracket) : segment;
    return id === '' ? null : id;
  }

  worldQuad(nodeId: string): Quad | null {
    const path = this.nodePath(nodeId);
    return path && this.player ? (this.player.getWorldBox(path) as Quad | null) : null;
  }

  layoutBox(nodeId: string): LayoutBox | null {
    const path = this.nodePath(nodeId);
    return path && this.player ? this.player.getLayoutBox(path) : null;
  }

  /** P1: the tracks of a grid container (05 § 5.4.3) in its box space, for the grid lines. */
  gridTracks(nodeId: string): GridTracks | null {
    const path = this.nodePath(nodeId);
    return path && this.player ? this.player.getGridTracks(path) : null;
  }

  /** P1: the motion guide a node follows (05 § 5.4.6), in root design px. */
  guideOf(nodeId: string): GuideView | null {
    const path = this.nodePath(nodeId);
    return path && this.player ? this.player.getGuide(path) : null;
  }

  /** Matrix from a node's box space to root design px, or null. */
  worldMatrix(nodeId: string): Mat | null {
    const quad = this.worldQuad(nodeId);
    const box = this.layoutBox(nodeId);
    if (!quad || !box) return null;
    return matrixFromQuad(quad, box.width, box.height);
  }

  displayed(nodeId: string, prop: string): unknown {
    const path = this.nodePath(nodeId);
    return path && this.player ? this.player.getDisplayedValue(path, prop)?.value : undefined;
  }

  /**
   * Node ids drawn at a root-design-px point, top-most first: by their shape, not their box, so
   * that the corners of a circle, the hole of a ring or the empty area of a group do not take a
   * click from what lies below (`Player.pickDrawn`).
   */
  pick(x: number, y: number): string[] {
    const root = this.player?.rootInstancePath();
    if (!this.player || !root) return [];
    const out: string[] = [];
    for (const path of this.player.pickDrawn(x, y)) {
      const id = CanvasEngine.nodeIdOf(path, root);
      if (id !== null && !out.includes(id)) out.push(id);
    }
    return out;
  }

  /** Node ids whose box holds a point, drawn or not (05 § 5.7.1), top-most first. */
  pickBoxes(x: number, y: number): string[] {
    const root = this.player?.rootInstancePath();
    if (!this.player || !root) return [];
    const out: string[] = [];
    for (const path of this.player.pick(x, y)) {
      const id = CanvasEngine.nodeIdOf(path, root);
      if (id !== null && !out.includes(id)) out.push(id);
    }
    return out;
  }

  /** Picked paths as returned by the player (deep paths inside instances), top-most first. */
  pickPaths(x: number, y: number): readonly string[] {
    return this.player ? this.player.pickDrawn(x, y) : [];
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
