/**
 * The chrome of the player web page (08 § 8.4, § 8.6), drawn above the prototype:
 *
 * - a small top-right menu: fullscreen, scale fit/fill/1:1 and (device preview) reconnect;
 * - a "Disconnected" badge while the connection to the editor is down (device preview);
 * - a hint to turn off sleep on the device: Screen Wake Lock needs HTTPS, which the preview
 *   server does not use (device preview);
 * - a "Prototype" badge (web export, optional).
 *
 * Pointer events on these elements stop here, so they never reach the prototype. Only CSSOM
 * styles are used, like the rest of the shell.
 */
import type { ConnectionState } from './device-connection';
import { SCALE_MODES, type ScaleMode } from './scale';

export interface WebUiOptions {
  root: HTMLElement;
  mode: 'device' | 'static';
  scaleMode: ScaleMode;
  onScale(mode: ScaleMode): void;
  /** Device preview: the menu's "Reconnect". */
  onReconnect?(): void;
  /** Show the "Prototype" badge. */
  badge?: boolean;
}

export const SLEEP_HINT =
  'Keep this screen on: turn off sleep or auto-lock in the device settings. ' +
  'The browser cannot keep the screen awake here, because Screen Wake Lock needs HTTPS.';

const SCALE_LABELS: Record<ScaleMode, string> = { fit: 'Fit', fill: 'Fill', '1:1': '1:1' };
const HINT_MS = 12000;

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  style: Partial<CSSStyleDeclaration>,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  Object.assign(e.style, style);
  if (text !== undefined) e.textContent = text;
  return e;
}

const FONT = '13px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

/** Keeps pointer, touch and wheel input on an element away from the prototype. */
function shield(e: HTMLElement): void {
  for (const type of [
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel',
    'wheel',
    'contextmenu',
  ]) {
    e.addEventListener(type, (ev) => ev.stopPropagation());
  }
}

interface FullscreenDoc {
  fullscreenElement?: Element | null;
  webkitFullscreenElement?: Element | null;
  exitFullscreen?: () => Promise<void>;
  webkitExitFullscreen?: () => void;
}
interface FullscreenEl {
  requestFullscreen?: () => Promise<void>;
  webkitRequestFullscreen?: () => void;
}

export class WebUi {
  readonly layer: HTMLDivElement;
  private readonly menuButton: HTMLButtonElement;
  private readonly menu: HTMLDivElement;
  private readonly status: HTMLDivElement;
  private readonly badge: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly scaleButtons = new Map<ScaleMode, HTMLButtonElement>();
  private hintTimer: ReturnType<typeof setTimeout> | null = null;
  private scaleMode: ScaleMode;
  private readonly offs: (() => void)[] = [];

  constructor(private readonly options: WebUiOptions) {
    const doc = options.root.ownerDocument;
    this.scaleMode = options.scaleMode;
    this.layer = el(doc, 'div', {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      zIndex: '20',
      font: FONT,
      color: '#E6E8EB',
    });

    // ---- menu
    this.menuButton = el(
      doc,
      'button',
      {
        position: 'absolute',
        top: 'max(8px, env(safe-area-inset-top))',
        right: 'max(8px, env(safe-area-inset-right))',
        width: '36px',
        height: '36px',
        borderRadius: '18px',
        border: '1px solid rgba(255, 255, 255, 0.25)',
        background: 'rgba(0, 0, 0, 0.45)',
        color: '#FFFFFF',
        font: '20px/1 system-ui, sans-serif',
        cursor: 'pointer',
        pointerEvents: 'auto',
        opacity: '0.55',
        padding: '0',
      },
      '⋮',
    );
    this.menuButton.type = 'button';
    this.menuButton.setAttribute('aria-label', 'Player menu');
    this.menuButton.setAttribute('aria-haspopup', 'menu');
    this.menuButton.setAttribute('aria-expanded', 'false');

    this.menu = el(doc, 'div', {
      position: 'absolute',
      top: 'calc(max(8px, env(safe-area-inset-top)) + 42px)',
      right: 'max(8px, env(safe-area-inset-right))',
      minWidth: '220px',
      maxWidth: 'min(320px, calc(100vw - 16px))',
      padding: '6px',
      borderRadius: '10px',
      background: 'rgba(24, 26, 31, 0.96)',
      border: '1px solid rgba(255, 255, 255, 0.15)',
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.5)',
      pointerEvents: 'auto',
      display: 'none',
    });
    this.menu.setAttribute('role', 'menu');

    const item = (label: string, onClick: () => void): HTMLButtonElement => {
      const b = el(
        doc,
        'button',
        {
          display: 'block',
          width: '100%',
          textAlign: 'left',
          padding: '8px 10px',
          border: '0',
          borderRadius: '6px',
          background: 'transparent',
          color: 'inherit',
          font: FONT,
          cursor: 'pointer',
        },
        label,
      );
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.addEventListener('click', onClick);
      return b;
    };

    if (this.canFullscreen()) {
      this.menu.append(
        item('Fullscreen', () => {
          this.toggleFullscreen();
          this.closeMenu();
        }),
      );
    }

    const scaleRow = el(doc, 'div', {
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
      padding: '6px 10px',
    });
    scaleRow.append(el(doc, 'span', { flex: '1', opacity: '0.8' }, 'Scale'));
    for (const mode of SCALE_MODES) {
      const b = el(
        doc,
        'button',
        {
          padding: '4px 9px',
          borderRadius: '6px',
          border: '1px solid rgba(255, 255, 255, 0.2)',
          background: 'transparent',
          color: 'inherit',
          font: FONT,
          cursor: 'pointer',
        },
        SCALE_LABELS[mode],
      );
      b.type = 'button';
      b.setAttribute('role', 'menuitemradio');
      b.addEventListener('click', () => this.setScale(mode));
      this.scaleButtons.set(mode, b);
      scaleRow.append(b);
    }
    this.menu.append(scaleRow);

    if (options.mode === 'device') {
      this.menu.append(
        item('Reconnect', () => {
          options.onReconnect?.();
          this.closeMenu();
        }),
      );
    }

    this.status = el(doc, 'div', { padding: '6px 10px 4px', fontSize: '12px', opacity: '0.7' });
    if (options.mode === 'device') {
      this.menu.append(
        this.status,
        el(doc, 'div', { padding: '4px 10px 6px', fontSize: '12px', opacity: '0.7' }, SLEEP_HINT),
      );
    } else {
      this.status.textContent = 'HmiCraft prototype';
      this.menu.append(this.status);
    }
    this.renderScale();

    // ---- badges
    this.badge = el(
      doc,
      'div',
      {
        position: 'absolute',
        top: 'max(10px, env(safe-area-inset-top))',
        left: '50%',
        transform: 'translateX(-50%)',
        padding: '5px 12px',
        borderRadius: '14px',
        background: 'rgba(200, 40, 40, 0.92)',
        color: '#FFFFFF',
        fontWeight: '600',
        display: 'none',
        whiteSpace: 'nowrap',
      },
      'Disconnected',
    );
    this.badge.setAttribute('role', 'status');

    this.hint = el(
      doc,
      'div',
      {
        position: 'absolute',
        left: '50%',
        bottom: 'max(16px, env(safe-area-inset-bottom))',
        transform: 'translateX(-50%)',
        width: 'min(560px, calc(100vw - 32px))',
        boxSizing: 'border-box',
        padding: '10px 14px',
        borderRadius: '10px',
        background: 'rgba(24, 26, 31, 0.92)',
        border: '1px solid rgba(255, 255, 255, 0.15)',
        pointerEvents: 'auto',
        display: 'none',
        cursor: 'pointer',
      },
      SLEEP_HINT,
    );
    this.hint.setAttribute('role', 'note');
    this.hint.addEventListener('click', () => this.hideHint());

    this.layer.append(this.menuButton, this.menu, this.badge, this.hint);
    if (options.badge) {
      const proto = el(
        doc,
        'div',
        {
          position: 'absolute',
          left: 'max(8px, env(safe-area-inset-left))',
          bottom: 'max(8px, env(safe-area-inset-bottom))',
          padding: '3px 8px',
          borderRadius: '4px',
          background: 'rgba(0, 0, 0, 0.5)',
          color: 'rgba(255, 255, 255, 0.85)',
          fontSize: '11px',
          fontWeight: '600',
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
        },
        'Prototype',
      );
      proto.dataset['hmicraft'] = 'prototype-badge';
      this.layer.append(proto);
    }
    for (const e of [this.menuButton, this.menu, this.hint]) shield(e);

    this.menuButton.addEventListener('click', () => {
      if (this.menu.style.display === 'none') this.openMenu();
      else this.closeMenu();
    });
    const onDocDown = (e: Event): void => {
      const t = e.target as Node | null;
      if (t && (this.menu.contains(t) || this.menuButton.contains(t))) return;
      this.closeMenu();
    };
    doc.addEventListener('pointerdown', onDocDown, true);
    this.offs.push(() => doc.removeEventListener('pointerdown', onDocDown, true));
    options.root.append(this.layer);
  }

  /** Shows the connection state (device preview). */
  setConnection(state: ConnectionState): void {
    if (state.status === 'connected') {
      this.badge.style.display = 'none';
      this.status.textContent = 'Connected to the editor';
    } else if (state.status === 'connecting') {
      this.status.textContent = 'Connecting to the editor…';
    } else {
      this.badge.style.display = 'block';
      const s = Math.max(1, Math.round(state.retryInMs / 1000));
      this.status.textContent = `Disconnected; retrying in ${s} s`;
    }
  }

  /** True while the "Disconnected" badge shows. */
  get disconnected(): boolean {
    return this.badge.style.display !== 'none';
  }

  /** Shows the "turn off sleep" hint for a while (device preview). */
  showSleepHint(): void {
    this.hint.style.display = 'block';
    if (this.hintTimer !== null) clearTimeout(this.hintTimer);
    this.hintTimer = setTimeout(() => this.hideHint(), HINT_MS);
  }

  hideHint(): void {
    this.hint.style.display = 'none';
    if (this.hintTimer !== null) clearTimeout(this.hintTimer);
    this.hintTimer = null;
  }

  setScale(mode: ScaleMode): void {
    this.scaleMode = mode;
    this.renderScale();
    this.options.onScale(mode);
  }

  openMenu(): void {
    this.menu.style.display = 'block';
    this.menuButton.style.opacity = '1';
    this.menuButton.setAttribute('aria-expanded', 'true');
  }

  closeMenu(): void {
    this.menu.style.display = 'none';
    this.menuButton.style.opacity = '0.55';
    this.menuButton.setAttribute('aria-expanded', 'false');
  }

  dispose(): void {
    this.hideHint();
    for (const off of this.offs) off();
    this.layer.remove();
  }

  private renderScale(): void {
    for (const [mode, b] of this.scaleButtons) {
      const on = mode === this.scaleMode;
      b.setAttribute('aria-checked', String(on));
      b.style.background = on ? 'rgba(76, 154, 255, 0.35)' : 'transparent';
    }
  }

  private canFullscreen(): boolean {
    const root = this.options.root.ownerDocument.documentElement as unknown as FullscreenEl;
    return (
      typeof root.requestFullscreen === 'function' ||
      typeof root.webkitRequestFullscreen === 'function'
    );
  }

  private toggleFullscreen(): void {
    const doc = this.options.root.ownerDocument as unknown as FullscreenDoc;
    const root = this.options.root.ownerDocument.documentElement as unknown as FullscreenEl;
    const current = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    try {
      if (current) {
        if (doc.exitFullscreen) void doc.exitFullscreen().catch(() => {});
        else doc.webkitExitFullscreen?.();
      } else if (root.requestFullscreen) {
        void root.requestFullscreen().catch(() => {});
      } else {
        root.webkitRequestFullscreen?.();
      }
    } catch {
      // Not allowed here (e.g. iOS Safari outside video); nothing to do.
    }
  }
}
