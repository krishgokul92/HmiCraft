/**
 * The DOM shell of the player page: fits the device screen into the viewport (letterboxed,
 * DPR-aware), maps pointer, wheel and key events to runtime input in root design px, drives the
 * frame loop with `requestAnimationFrame`, and draws the shell's own overlays (performance HUD,
 * touch indicators, layout bounds, highlight and Inspect hover outlines). The prototype itself
 * is drawn by renderer-web on a WebGL2 canvas.
 *
 * Only CSSOM styles are used (no <style> elements or inline handlers), so the page works under a
 * strict Content Security Policy.
 */
import { loadNativeLogic, type NativeLogic } from '@hmicraft/logic-native';
import { createNativeBackend } from '@hmicraft/renderer-native';
import {
  ERROR_CODES,
  PlayerEndpoint,
  type Codec,
  type Logger,
  type PerfPayload,
  type PlayOptions,
  type PortLike,
} from '@hmicraft/protocol';
import type { InputEvent, Quad } from '@hmicraft/runtime-core';
import type { DeviceProfile } from '@hmicraft/schema';

import { browserObjectUrls } from './assets';
import { detectCapabilities } from './capabilities';
import { browserFeeds } from './feeds';
import { HOST_KEY_MESSAGE, HOST_KEYS } from './connect';
import { clampDt, fitDevice, insideFit, viewToDesign, wheelPixels, type Fit } from './fit';
import { fitScaled, visiblePart, type Rect, type ScaleMode } from './scale';
import { PLAYER_VERSION } from './version';
import {
  PlayerSession,
  type OverlayState,
  type RedrawFlash,
  type SessionView,
  type ShellBackend,
} from './session';

/** URLs of the engine's files (`@hmicraft/renderer-native/files`, `@hmicraft/logic-native/files`). */
export interface EngineFiles {
  wasm: string;
  font: string;
  logic: string;
}

export interface StartPlayerOptions {
  /** Transport to the editor (a wrapped MessagePort, WebSocket or in-memory port). */
  port: PortLike;
  /** Element the player fills, e.g. `document.body`. */
  root: HTMLElement;
  /** Default: structured clone (MessageChannel). */
  codec?: Codec;
  logger?: Logger;
  /**
   * Device preview (08 § 8.4): keep running when the transport closes (default false: the shell
   * disposes with it). `PlayerShell.reconnect` continues on a new transport.
   */
  keepAlive?: boolean;
  /**
   * URLs of the engine's files for pages that serve them (device preview, web export): its
   * drawing's module and font, and its logic's module. `init.engine` from the editor wins.
   */
  engine?: EngineFiles;
  /** Default `fit` (letterboxed). */
  scaleMode?: ScaleMode;
}

export interface PlayerShell {
  /** The current endpoint (a new one after `reconnect`). */
  readonly endpoint: PlayerEndpoint;
  /** Null when the device has no WebGL2. */
  readonly session: PlayerSession | null;
  /** Continues on a new transport after the old one closed (with `keepAlive`). */
  reconnect(port: PortLike): void;
  /** Fit, fill or 1:1 (08 § 8.4 device menu). */
  setScaleMode(mode: ScaleMode): void;
  dispose(): void;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const LETTERBOX = '#000000';
/** How long a 3D redraw flash (07 § 7.15) takes to fade out, ms. */
const FLASH_MS = 400;
/** Keys whose browser default (focus traversal, scrolling) the prototype's focus replaces (P1). */
const FOCUS_KEYS: ReadonlySet<string> = new Set([
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  ' ',
]);

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  style: Partial<CSSStyleDeclaration>,
): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  Object.assign(e.style, style);
  return e;
}

/** Fills `root` with a full-page message (no WebGL2, fatal errors). */
export function showMessagePage(root: HTMLElement, title: string, detail: string): HTMLElement {
  const doc = root.ownerDocument;
  const page = el(doc, 'div', {
    position: 'absolute',
    inset: '0',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '8px',
    padding: '24px',
    background: '#111317',
    color: '#E6E8EB',
    font: '14px/1.4 system-ui, sans-serif',
    textAlign: 'center',
    zIndex: '10',
  });
  const h = el(doc, 'div', { fontSize: '18px', fontWeight: '600' });
  h.textContent = title;
  const p = el(doc, 'div', { maxWidth: '520px', opacity: '0.8' });
  p.textContent = detail;
  page.append(h, p);
  root.append(page);
  return page;
}

function prepareRoot(root: HTMLElement): void {
  const doc = root.ownerDocument;
  if (root === doc.body) {
    Object.assign(doc.documentElement.style, { height: '100%', margin: '0' });
    Object.assign(root.style, { height: '100%', margin: '0' });
  }
  Object.assign(root.style, {
    position: root === doc.body ? 'relative' : root.style.position || 'relative',
    overflow: 'hidden',
    background: LETTERBOX,
    touchAction: 'none',
    userSelect: 'none',
    webkitUserSelect: 'none',
    overscrollBehavior: 'none',
  });
}

function formatCount(n: number): string {
  return n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n);
}

function quadPath(q: Quad): string {
  const [a, b, c, d] = q;
  return `M${a[0]} ${a[1]}L${b[0]} ${b[1]}L${c[0]} ${c[1]}L${d[0]} ${d[1]}Z`;
}

/** Overlays, HUD and touch indicators drawn by the shell above the prototype's canvas. */
class ShellView implements SessionView {
  readonly screen: HTMLDivElement;
  private readonly svg: SVGSVGElement;
  private readonly boundsPath: SVGPathElement;
  private readonly hoverPath: SVGPathElement;
  private readonly highlightPath: SVGPathElement;
  private readonly hud: HTMLDivElement;
  private readonly touches = new Map<number, HTMLDivElement>();
  /** 3D redraw flashes by viewport path: the outline and when it last flashed. */
  private readonly flashes = new Map<string, { path: SVGPathElement; at: number; d: string }>();
  private errorPage: HTMLElement | null = null;
  private drawn = { bounds: '', hover: '', highlight: '' };
  options: Readonly<PlayOptions> | null = null;

  constructor(private readonly root: HTMLElement) {
    const doc = root.ownerDocument;
    this.screen = el(doc, 'div', { position: 'absolute', left: '0', top: '0', overflow: 'hidden' });
    this.svg = doc.createElementNS(SVG_NS, 'svg');
    this.svg.setAttribute('preserveAspectRatio', 'none');
    Object.assign(this.svg.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      overflow: 'visible',
    });
    const path = (stroke: string, fill: string, width: number, dash?: string): SVGPathElement => {
      const p = doc.createElementNS(SVG_NS, 'path');
      p.setAttribute('fill', fill);
      p.setAttribute('stroke', stroke);
      p.setAttribute('stroke-width', String(width));
      p.setAttribute('vector-effect', 'non-scaling-stroke');
      if (dash) p.setAttribute('stroke-dasharray', dash);
      this.svg.append(p);
      return p;
    };
    this.boundsPath = path('rgba(255, 64, 200, 0.7)', 'none', 1);
    this.hoverPath = path('#FFB020', 'rgba(255, 176, 32, 0.10)', 1.5, '4 3');
    this.highlightPath = path('#4C9AFF', 'rgba(76, 154, 255, 0.14)', 2);
    this.hud = el(doc, 'div', {
      position: 'absolute',
      left: '8px',
      top: '8px',
      padding: '6px 8px',
      background: 'rgba(0, 0, 0, 0.72)',
      color: '#D7F5D0',
      font: '11px/1.45 ui-monospace, SFMono-Regular, Consolas, monospace',
      whiteSpace: 'pre',
      borderRadius: '4px',
      pointerEvents: 'none',
      display: 'none',
      zIndex: '5',
    });
    root.append(this.screen, this.hud);
    this.screen.append(this.svg);
  }

  /**
   * Places the device screen and sets the overlay coordinate system (design px). `shown` is the
   * part of the screen inside the viewport, where the canvas goes (the whole screen in `fit`).
   */
  layout(fit: Fit, device: DeviceProfile, shown?: Rect): void {
    Object.assign(this.screen.style, {
      left: `${fit.x}px`,
      top: `${fit.y}px`,
      width: `${fit.width}px`,
      height: `${fit.height}px`,
    });
    this.svg.setAttribute('viewBox', `0 0 ${device.width} ${device.height}`);
    if (this.canvas) {
      this.canvas.style.left = `${(shown?.x ?? fit.x) - fit.x}px`;
      this.canvas.style.top = `${(shown?.y ?? fit.y) - fit.y}px`;
    }
  }

  private canvas: HTMLCanvasElement | null = null;

  /** Puts the backend's canvas under the overlays. */
  mountCanvas(canvas: HTMLCanvasElement): void {
    canvas.style.display = 'block';
    canvas.style.position = 'absolute';
    canvas.style.left = '0';
    canvas.style.top = '0';
    this.canvas = canvas;
    this.screen.insertBefore(canvas, this.svg);
  }

  setOptions(options: Readonly<PlayOptions>): void {
    this.options = options;
    if (!options.showTouches) this.clearTouches();
    this.screen.style.cursor = options.inspect ? 'crosshair' : '';
  }

  setOverlays(o: OverlayState): void {
    const bounds = o.bounds.map(quadPath).join('');
    const hover = o.hover ? quadPath(o.hover) : '';
    const highlight = o.highlight ? quadPath(o.highlight) : '';
    if (bounds !== this.drawn.bounds) this.boundsPath.setAttribute('d', bounds);
    if (hover !== this.drawn.hover) this.hoverPath.setAttribute('d', hover);
    if (highlight !== this.drawn.highlight) this.highlightPath.setAttribute('d', highlight);
    this.drawn = { bounds, hover, highlight };
  }

  setPerf(p: PerfPayload | null): void {
    if (p === null) {
      this.hud.style.display = 'none';
      return;
    }
    this.hud.style.display = 'block';
    this.hud.textContent =
      `${p.fps.toFixed(1)} fps   p50 ${p.frameP50.toFixed(2)} ms   p95 ${p.frameP95.toFixed(2)} ms\n` +
      `draws ${p.drawCalls}   tris ${formatCount(p.triangles)}   tex ${p.textureMB.toFixed(1)} MB\n` +
      `bindings ${p.bindings}${p.nodes !== undefined ? `   nodes ${p.nodes}` : ''}`;
  }

  showError(title: string, message: string): void {
    this.errorPage?.remove();
    this.errorPage = showMessagePage(this.root, title, message);
  }

  clearError(): void {
    this.errorPage?.remove();
    this.errorPage = null;
  }

  /**
   * 07 § 7.15 "3D redraw flashes": outlines each viewport that drew its scene again, fading out
   * over `FLASH_MS` (a `continuous` viewport, drawn every frame, stays outlined).
   */
  redrawFlashes(flashes: readonly RedrawFlash[] | null): void {
    const doc = this.root.ownerDocument;
    const now = doc.defaultView?.performance.now() ?? Date.now();
    if (flashes === null) {
      for (const f of this.flashes.values()) f.path.remove();
      this.flashes.clear();
      return;
    }
    for (const { path, quad } of flashes) {
      let f = this.flashes.get(path);
      if (f === undefined) {
        const el = doc.createElementNS(SVG_NS, 'path');
        el.setAttribute('fill', 'rgba(0, 229, 255, 0.10)');
        el.setAttribute('stroke', '#00E5FF');
        el.setAttribute('stroke-width', '3');
        el.setAttribute('vector-effect', 'non-scaling-stroke');
        this.svg.append(el);
        f = { path: el, at: now, d: '' };
        this.flashes.set(path, f);
      }
      const d = quadPath(quad);
      if (d !== f.d) {
        f.path.setAttribute('d', d);
        f.d = d;
      }
      f.at = now;
    }
    for (const [key, f] of this.flashes) {
      const left = 1 - (now - f.at) / FLASH_MS;
      if (left <= 0) {
        f.path.remove();
        this.flashes.delete(key);
      } else {
        f.path.style.opacity = left.toFixed(3);
      }
    }
  }

  /** Shows (or moves) the indicator of a pointer, in viewport px. */
  touch(pointerId: number, x: number, y: number): void {
    if (!this.options?.showTouches) return;
    let dot = this.touches.get(pointerId);
    if (!dot) {
      dot = el(this.root.ownerDocument, 'div', {
        position: 'absolute',
        left: '0',
        top: '0',
        width: '36px',
        height: '36px',
        marginLeft: '-18px',
        marginTop: '-18px',
        borderRadius: '50%',
        border: '2px solid rgba(255, 255, 255, 0.9)',
        background: 'rgba(255, 255, 255, 0.28)',
        boxShadow: '0 0 0 1px rgba(0, 0, 0, 0.35)',
        boxSizing: 'border-box',
        pointerEvents: 'none',
        zIndex: '6',
      });
      this.root.append(dot);
      this.touches.set(pointerId, dot);
    }
    dot.style.transform = `translate(${x}px, ${y}px)`;
  }

  untouch(pointerId: number): void {
    this.touches.get(pointerId)?.remove();
    this.touches.delete(pointerId);
  }

  clearTouches(): void {
    for (const dot of this.touches.values()) dot.remove();
    this.touches.clear();
  }

  dispose(): void {
    this.clearTouches();
    this.redrawFlashes(null);
    this.screen.remove();
    this.hud.remove();
    this.errorPage?.remove();
  }
}

/**
 * Starts the player in `root` on a connected transport: checks WebGL2, says `hello`, and runs a
 * `PlayerSession` with the PixiJS backend once the editor sends `init`.
 */
export function startPlayer(options: StartPlayerOptions): PlayerShell {
  const { root } = options;
  const doc = root.ownerDocument;
  const win = doc.defaultView ?? window;
  const newEndpoint = (port: PortLike): PlayerEndpoint =>
    new PlayerEndpoint(port, {
      ...(options.codec ? { codec: options.codec } : {}),
      ...(options.logger ? { logger: options.logger } : {}),
    });
  let endpoint = newEndpoint(options.port);
  /** The engine's logic of the latest run (by the module's size, or its URL). */
  let nativeLogic: { key: string; logic: Promise<NativeLogic> } | null = null;
  prepareRoot(root);
  const capabilities = detectCapabilities(win);

  if (!capabilities.webgl2) {
    // 08 § 8.2: a clear page, and the editor learns why through hello + error.
    const page = showMessagePage(
      root,
      'This device does not support WebGL2',
      'HmiCraft prototypes need WebGL2. Use a current Chrome, Edge, Firefox or Safari 17+, and make sure hardware acceleration is on.',
    );
    const refuse = (): void => {
      endpoint.hello({ player: PLAYER_VERSION, capabilities });
      endpoint.error(ERROR_CODES.noWebgl2, 'This device does not support WebGL2');
    };
    refuse();
    return {
      get endpoint() {
        return endpoint;
      },
      session: null,
      reconnect: (port) => {
        endpoint.close();
        endpoint = newEndpoint(port);
        refuse();
      },
      setScaleMode: () => {},
      dispose: () => {
        page.remove();
        endpoint.close();
      },
    };
  }

  const view = new ShellView(root);
  /** What the shell needs of either drawing. */
  type PlayBackend = ShellBackend & {
    readonly canvas: HTMLCanvasElement;
    resize(width: number, height: number, resolution: number): void;
    setView(view: { scale: number; x: number; y: number }): void;
  };
  let backend: PlayBackend | null = null;
  let device: DeviceProfile | null = null;
  let fit: Fit = fitDevice(1, 1, 1, 1);
  let stageRect = root.getBoundingClientRect();
  let dpr = capabilities.dpr;
  let scaleMode: ScaleMode = options.scaleMode ?? 'fit';
  const place = (d: DeviceProfile): Rect => {
    fit = fitScaled(scaleMode, root.clientWidth, root.clientHeight, d.width, d.height);
    return visiblePart(fit, root.clientWidth, root.clientHeight);
  };

  const refit = (): void => {
    stageRect = root.getBoundingClientRect();
    dpr = win.devicePixelRatio > 0 ? win.devicePixelRatio : 1;
    if (!device) return;
    const shown = place(device);
    view.layout(fit, device, shown);
    if (backend) {
      // The canvas covers the visible part of the screen; the view offset shifts the design.
      backend.resize(shown.width, shown.height, dpr);
      backend.setView({ scale: fit.scale, x: fit.x - shown.x, y: fit.y - shown.y });
    }
  };

  const session = new PlayerSession(endpoint, {
    createBackend: async (d, extras): Promise<ShellBackend> => {
      device = d;
      const shown = place(d);
      const files = extras.engineFiles ?? options.engine;
      if (files === undefined) throw new Error('This page has no engine files');
      const common = {
        width: shown.width,
        height: shown.height,
        resolution: dpr,
        background: '#000000',
        missingImage: 'transparent' as const,
        logger: { warn: (message: string) => endpoint.log({ level: 'warn', message, t: 0 }) },
      };
      const b: PlayBackend = await createNativeBackend({
        ...common,
        files: { wasm: files.wasm, font: files.font },
      });
      backend = b;
      view.mountCanvas(b.canvas);
      refit();
      const dispose = b.dispose.bind(b);
      b.dispose = () => {
        if (backend === b) backend = null;
        dispose();
      };
      return b;
    },
    // The engine's logic, from the module the editor sent or the page's own; kept for the next
    // run of the same module.
    createPlayer: async (wasm, bundle) => {
      const key = wasm !== null ? `bytes:${wasm.byteLength}` : (options.engine?.logic ?? '');
      if (wasm === null && options.engine === undefined) {
        throw new Error('This page has no engine files');
      }
      if (nativeLogic === null || nativeLogic.key !== key) {
        const logic = loadNativeLogic(
          wasm !== null ? new Uint8Array(wasm) : (options.engine?.logic ?? ''),
        );
        nativeLogic = { key, logic };
        logic.catch(() => {
          if (nativeLogic?.logic === logic) nativeLogic = null;
        });
      }
      const logic = await nativeLogic.logic;
      // The project is packed while the drawing still gets ready.
      logic.prepare(bundle);
      return logic.createPlayer();
    },
    now: () => win.performance.now(),
    objectUrls: browserObjectUrls,
    fetchJson: async (url) => {
      const response = await win.fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return (await response.json()) as unknown;
    },
    // P1: CSVs that came without bytes, and external data feeds (08 § 8.5).
    fetchText: async (url) => {
      const response = await win.fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
      return response.text();
    },
    feeds: browserFeeds(win),
    view,
    survivesDisconnect: options.keepAlive === true,
  });

  // ---- input (05 § 5.7): viewport px → root design px, with pointer capture.
  const active = new Set<number>();
  const toDesign = (e: { clientX: number; clientY: number }): [number, number] => {
    const vx = e.clientX - stageRect.left;
    const vy = e.clientY - stageRect.top;
    return viewToDesign(fit, vx, vy);
  };
  const pointer = (
    type: 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel',
    e: PointerEvent,
  ): void => {
    const [x, y] = toDesign(e);
    const ev: InputEvent = { type, x, y, t: e.timeStamp, pointerId: e.pointerId };
    // P1: hover needs the pointer type (mouse and pen hover); mouse pan the button and modifiers.
    const pt = e.pointerType;
    if (pt === 'mouse' || pt === 'pen' || pt === 'touch') ev.pointerType = pt;
    if (type === 'pointerDown') {
      if (e.button > 0) ev.button = e.button;
      if (e.shiftKey) ev.shiftKey = true;
      if (e.ctrlKey) ev.ctrlKey = true;
      if (e.altKey) ev.altKey = true;
      if (e.metaKey) ev.metaKey = true;
    }
    session.input(ev);
  };
  const onPointerDown = (e: PointerEvent): void => {
    // Primary, middle and secondary buttons (P1 mouse pan); the runtime presses only with the
    // primary one. Back/forward mouse buttons are left to the browser.
    if (!device || e.button > 2) return;
    const vx = e.clientX - stageRect.left;
    const vy = e.clientY - stageRect.top;
    if (!insideFit(fit, vx, vy)) return;
    e.preventDefault();
    win.focus();
    try {
      root.setPointerCapture(e.pointerId);
    } catch {
      // Capture can fail for synthetic events; input still works inside the iframe.
    }
    active.add(e.pointerId);
    view.touch(e.pointerId, vx, vy);
    pointer('pointerDown', e);
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (!device) return;
    const vx = e.clientX - stageRect.left;
    const vy = e.clientY - stageRect.top;
    if (!active.has(e.pointerId) && !insideFit(fit, vx, vy)) {
      // P1 hover: a mouse moving onto the letterbox leaves the prototype.
      if (e.pointerType !== 'touch' && active.size === 0) {
        session.input({ type: 'pointerLeave', t: e.timeStamp, pointerId: e.pointerId });
      }
      return;
    }
    if (active.has(e.pointerId)) view.touch(e.pointerId, vx, vy);
    // Coalesced events would give more samples, but one per event keeps input order simple.
    pointer('pointerMove', e);
  };
  const end =
    (type: 'pointerUp' | 'pointerCancel') =>
    (e: PointerEvent): void => {
      if (!active.delete(e.pointerId)) return;
      view.untouch(e.pointerId);
      pointer(type, e);
    };
  const onPointerUp = end('pointerUp');
  const onPointerCancel = end('pointerCancel');
  // P1 hover: the mouse left the stage (not while a button is down: the gesture keeps it).
  const onPointerLeave = (e: PointerEvent): void => {
    if (!device || e.pointerType === 'touch' || active.size > 0) return;
    session.input({ type: 'pointerLeave', t: e.timeStamp, pointerId: e.pointerId });
  };
  const onWheel = (e: WheelEvent): void => {
    if (!device) return;
    const vx = e.clientX - stageRect.left;
    const vy = e.clientY - stageRect.top;
    if (!insideFit(fit, vx, vy)) return;
    e.preventDefault();
    const [x, y] = viewToDesign(fit, vx, vy);
    const [dx, dy] = wheelPixels(e.deltaMode, e.deltaX, e.deltaY, fit.width, fit.height);
    // CSS px → design px.
    session.input({ type: 'wheel', x, y, dx: dx / fit.scale, dy: dy / fit.scale, t: e.timeStamp });
  };
  const key =
    (type: 'keyDown' | 'keyUp') =>
    (e: KeyboardEvent): void => {
      // F5 stops Play in the editor (07 § 7.15); it must not reload the page either.
      if (HOST_KEYS.has(e.key) && win.parent !== win) {
        e.preventDefault();
        if (type === 'keyDown' && !e.repeat)
          win.parent.postMessage({ type: HOST_KEY_MESSAGE, key: e.key, shiftKey: e.shiftKey }, '*');
        return;
      }
      if (!device) return;
      // P1 focus: Tab and the arrows move the prototype's focus, not the page's focus or scroll.
      if (FOCUS_KEYS.has(e.key)) e.preventDefault();
      const ev: InputEvent = { type, key: e.key, t: e.timeStamp };
      if (e.shiftKey) ev.shiftKey = true;
      if (e.ctrlKey) ev.ctrlKey = true;
      if (e.altKey) ev.altKey = true;
      if (e.metaKey) ev.metaKey = true;
      if (type === 'keyDown' && e.repeat) ev.repeat = true;
      session.input(ev);
    };
  const onKeyDown = key('keyDown');
  const onKeyUp = key('keyUp');
  const onContextMenu = (e: Event): void => e.preventDefault();
  const onError = (e: ErrorEvent): void => {
    endpoint.log({ level: 'error', message: `Player: ${e.message || 'script error'}`, t: 0 });
  };
  const onRejection = (e: PromiseRejectionEvent): void => {
    const reason: unknown = e.reason;
    const message = reason instanceof Error ? reason.message : String(reason);
    endpoint.log({ level: 'error', message: `Player: ${message}`, t: 0 });
  };

  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerup', onPointerUp);
  root.addEventListener('pointercancel', onPointerCancel);
  root.addEventListener('wheel', onWheel, { passive: false });
  root.addEventListener('pointerleave', onPointerLeave);
  root.addEventListener('contextmenu', onContextMenu);
  win.addEventListener('keydown', onKeyDown);
  win.addEventListener('keyup', onKeyUp);
  win.addEventListener('error', onError);
  win.addEventListener('unhandledrejection', onRejection);
  win.addEventListener('resize', refit);
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(refit) : null;
  observer?.observe(root);

  // ---- frame loop (05 § 5.3): one step per display frame, dt clamped to [0, 100] ms.
  let raf = 0;
  let last: number | null = null;
  let disposed = false;
  const loop = (t: number): void => {
    if (disposed) return;
    const dt = last === null ? 0 : clampDt(t - last);
    last = t;
    if (win.devicePixelRatio > 0 && win.devicePixelRatio !== dpr) refit();
    session.frame(dt);
    raf = win.requestAnimationFrame(loop);
  };
  raf = win.requestAnimationFrame(loop);

  session.start(capabilities);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    win.cancelAnimationFrame(raf);
    observer?.disconnect();
    root.removeEventListener('pointerdown', onPointerDown);
    root.removeEventListener('pointermove', onPointerMove);
    root.removeEventListener('pointerup', onPointerUp);
    root.removeEventListener('pointercancel', onPointerCancel);
    root.removeEventListener('wheel', onWheel);
    root.removeEventListener('pointerleave', onPointerLeave);
    root.removeEventListener('contextmenu', onContextMenu);
    win.removeEventListener('keydown', onKeyDown);
    win.removeEventListener('keyup', onKeyUp);
    win.removeEventListener('error', onError);
    win.removeEventListener('unhandledrejection', onRejection);
    win.removeEventListener('resize', refit);
    session.dispose();
    view.dispose();
  };
  if (!options.keepAlive) endpoint.onClose(dispose);
  return {
    get endpoint() {
      return endpoint;
    },
    session,
    reconnect: (port) => {
      if (disposed) return;
      endpoint = newEndpoint(port);
      session.reconnect(endpoint);
    },
    setScaleMode: (mode) => {
      if (mode === scaleMode) return;
      scaleMode = mode;
      refit();
    },
    dispose,
  };
}
