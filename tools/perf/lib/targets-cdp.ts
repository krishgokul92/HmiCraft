/**
 * Attaches to every target of a browser (pages, iframes, workers; flattened sessions) so the
 * measurement hooks (`instrument.ts`) are in every frame before its scripts run, and finds the
 * execution context of a frame by URL (the sandboxed Play iframe may be out-of-process or not).
 * Also: input events (mouse, wheel, keys, text) through the DevTools Input domain.
 */
import { withTimeout, type Cdp } from '../../golden/lib/browser.ts';

import { INSTRUMENT_SOURCE } from './instrument.ts';

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface TargetSession {
  id: string;
  targetId: string;
  type: string;
  url: string;
}

interface ContextInfo {
  sessionId: string;
  id: number;
  frameId: string;
  isDefault: boolean;
  origin: string;
}

/** Where to evaluate: a session, and a context in it (none = the session's main frame). */
export interface EvalTarget {
  sessionId: string;
  contextId?: number;
}

export class Targets {
  readonly sessions = new Map<string, TargetSession>();
  readonly contexts = new Map<string, ContextInfo>();
  readonly errors: { where: string; text: string }[] = [];
  private readonly cdp: Cdp;

  constructor(cdp: Cdp) {
    this.cdp = cdp;
    cdp.on('Target.attachedToTarget', (p) => void this.onAttached(p));
    cdp.on('Target.detachedFromTarget', (p) => {
      this.sessions.delete(String(p['sessionId']));
    });
    cdp.on('Target.targetInfoChanged', (p) => {
      const info = p['targetInfo'] as { targetId: string; url: string };
      for (const s of this.sessions.values()) if (s.targetId === info.targetId) s.url = info.url;
    });
    cdp.on('Runtime.executionContextCreated', (p, sid) => {
      if (sid === undefined) return;
      const c = p['context'] as {
        id: number;
        origin: string;
        auxData?: { frameId?: string; isDefault?: boolean };
      };
      this.contexts.set(`${sid}:${c.id}`, {
        sessionId: sid,
        id: c.id,
        frameId: c.auxData?.frameId ?? '',
        isDefault: c.auxData?.isDefault ?? false,
        origin: c.origin,
      });
    });
    cdp.on('Runtime.executionContextDestroyed', (p, sid) => {
      this.contexts.delete(`${sid}:${String(p['executionContextId'])}`);
    });
    cdp.on('Runtime.executionContextsCleared', (_p, sid) => {
      for (const [k, c] of this.contexts) if (c.sessionId === sid) this.contexts.delete(k);
    });
    cdp.on('Runtime.exceptionThrown', (p, sid) => {
      const d = p['exceptionDetails'] as { text?: string; exception?: { description?: string } };
      this.errors.push({
        where: this.describe(sid),
        text: `exception: ${d.exception?.description ?? d.text ?? ''}`.slice(0, 500),
      });
    });
    cdp.on('Runtime.consoleAPICalled', (p, sid) => {
      if (p['type'] !== 'error') return;
      const args = (p['args'] as { value?: unknown; description?: string }[] | undefined) ?? [];
      this.errors.push({
        where: this.describe(sid),
        text: args
          .map((a) => String(a.value ?? a.description ?? ''))
          .join(' ')
          .slice(0, 500),
      });
    });
  }

  describe(sid: string | undefined): string {
    const s = sid === undefined ? undefined : this.sessions.get(sid);
    return s === undefined ? 'browser' : `${s.type} ${s.url}`;
  }

  /**
   * Auto-attaches to all targets (existing and new ones, paused until hooked). For a browser
   * that is already running (the desktop app), also attaches to its existing pages.
   */
  async attachAll(): Promise<void> {
    await this.cdp.send('Target.setDiscoverTargets', { discover: true }).catch(() => undefined);
    await this.cdp.send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
    });
    const { targetInfos } = await this.cdp.send<{
      targetInfos: { targetId: string; type: string; attached: boolean }[];
    }>('Target.getTargets');
    for (const t of targetInfos) {
      if (t.type !== 'page' || [...this.sessions.values()].some((s) => s.targetId === t.targetId))
        continue;
      await this.cdp
        .send('Target.attachToTarget', { targetId: t.targetId, flatten: true })
        .catch(() => undefined);
    }
  }

  private async onAttached(p: Record<string, unknown>): Promise<void> {
    const sessionId = String(p['sessionId']);
    const info = p['targetInfo'] as { targetId: string; type: string; url: string };
    if (this.sessions.has(sessionId)) return;
    this.sessions.set(sessionId, {
      id: sessionId,
      targetId: info.targetId,
      type: info.type,
      url: info.url,
    });
    const send = (method: string, params: Record<string, unknown> = {}) =>
      this.cdp.send(method, params, sessionId).catch(() => undefined);
    if (info.type === 'page' || info.type === 'iframe') {
      await send('Page.enable');
      await send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT_SOURCE });
      // A page that was already running (attached late) gets the hooks now as well.
      if (p['waitingForDebugger'] !== true)
        await send('Runtime.evaluate', { expression: INSTRUMENT_SOURCE });
    }
    await send('Runtime.enable');
    await send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
    });
    await send('Runtime.runIfWaitingForDebugger');
  }

  /** The first page session whose URL matches. */
  page(match: (url: string) => boolean = () => true): TargetSession | undefined {
    return [...this.sessions.values()].find((s) => s.type === 'page' && match(s.url));
  }

  async evaluate<T>(where: EvalTarget, expression: string, timeoutMs = 60_000): Promise<T> {
    const params: Record<string, unknown> = { expression, awaitPromise: true, returnByValue: true };
    if (where.contextId !== undefined) params['contextId'] = where.contextId;
    const r = await withTimeout(
      this.cdp.send<{
        result: { value?: unknown };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>('Runtime.evaluate', params, where.sessionId),
      timeoutMs,
      `Runtime.evaluate ${expression.slice(0, 60)}`,
    );
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(d.exception?.description ?? d.text ?? 'Evaluation failed');
    }
    return r.result.value as T;
  }

  /**
   * The main-world context of the frame whose URL contains `part` (an out-of-process iframe is
   * its own session; an in-process one is a child frame of `pageSession`), or null.
   */
  async frameContext(pageSession: string, part: string): Promise<EvalTarget | null> {
    // Newest first: a frame that was just replaced may not have detached yet.
    for (const s of [...this.sessions.values()].reverse()) {
      if (s.type !== 'iframe') continue;
      const href = await this.evaluate<string>({ sessionId: s.id }, 'location.href', 5000).catch(
        () => '',
      );
      if (href.includes(part)) return { sessionId: s.id };
    }
    type Tree = { frame: { id: string; url: string }; childFrames?: Tree[] };
    const r = await this.cdp
      .send<{ frameTree: Tree }>('Page.getFrameTree', {}, pageSession)
      .catch(() => null);
    if (!r) return null;
    const find = (t: Tree): Tree | undefined =>
      t.frame.url.includes(part) ? t : (t.childFrames ?? []).map(find).find(Boolean);
    const frame = find(r.frameTree);
    if (!frame) return null;
    const ctx = [...this.contexts.values()].find(
      (c) => c.sessionId === pageSession && c.frameId === frame.frame.id && c.isDefault,
    );
    return ctx ? { sessionId: pageSession, contextId: ctx.id } : null;
  }
}

// ------------------------------------------------------------------------------------ input

const MOD = { alt: 1, ctrl: 2, meta: 4, shift: 8 } as const;
export type Modifiers = Partial<Record<keyof typeof MOD, boolean>>;

const modifierBits = (m: Modifiers = {}): number =>
  (m.alt ? MOD.alt : 0) |
  (m.ctrl ? MOD.ctrl : 0) |
  (m.meta ? MOD.meta : 0) |
  (m.shift ? MOD.shift : 0);

const SPECIAL: Record<string, { code: string; vk: number }> = {
  Enter: { code: 'Enter', vk: 13 },
  Escape: { code: 'Escape', vk: 27 },
  Tab: { code: 'Tab', vk: 9 },
  Backspace: { code: 'Backspace', vk: 8 },
  Delete: { code: 'Delete', vk: 46 },
  ArrowLeft: { code: 'ArrowLeft', vk: 37 },
  ArrowUp: { code: 'ArrowUp', vk: 38 },
  ArrowRight: { code: 'ArrowRight', vk: 39 },
  ArrowDown: { code: 'ArrowDown', vk: 40 },
  F5: { code: 'F5', vk: 116 },
  Home: { code: 'Home', vk: 36 },
  End: { code: 'End', vk: 35 },
  '=': { code: 'Equal', vk: 187 },
  '-': { code: 'Minus', vk: 189 },
};

function keyInfo(key: string): { code: string; vk: number; text: string } {
  const special = SPECIAL[key];
  if (special) return { ...special, text: key === 'Enter' ? '\r' : '' };
  if (/^[a-zA-Z]$/.test(key))
    return { code: `Key${key.toUpperCase()}`, vk: key.toUpperCase().charCodeAt(0), text: key };
  if (/^[0-9]$/.test(key)) return { code: `Digit${key}`, vk: key.charCodeAt(0), text: key };
  return { code: '', vk: 0, text: key };
}

/** Input through `Input.dispatch*Event` on a page session (also reaches its iframes). */
export class Input {
  private readonly cdp: Cdp;
  private readonly sessionId: string;

  constructor(cdp: Cdp, sessionId: string) {
    this.cdp = cdp;
    this.sessionId = sessionId;
  }

  private send(method: string, params: Record<string, unknown>): Promise<unknown> {
    return withTimeout(this.cdp.send(method, params, this.sessionId), 30_000, method);
  }

  async move(x: number, y: number, buttons = 0, modifiers: Modifiers = {}): Promise<void> {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x,
      y,
      buttons,
      button: buttons ? 'left' : 'none',
      modifiers: modifierBits(modifiers),
    });
  }

  async down(x: number, y: number, modifiers: Modifiers = {}, clickCount = 1): Promise<void> {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x,
      y,
      button: 'left',
      buttons: 1,
      clickCount,
      modifiers: modifierBits(modifiers),
    });
  }

  async up(x: number, y: number, modifiers: Modifiers = {}, clickCount = 1): Promise<void> {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      buttons: 0,
      clickCount,
      modifiers: modifierBits(modifiers),
    });
  }

  async click(x: number, y: number, modifiers: Modifiers = {}): Promise<void> {
    await this.move(x, y, 0, modifiers);
    await this.down(x, y, modifiers);
    await this.up(x, y, modifiers);
  }

  async drag(from: [number, number], to: [number, number], steps = 8): Promise<void> {
    await this.move(from[0], from[1]);
    await this.down(from[0], from[1]);
    for (let i = 1; i <= steps; i++) {
      const x = from[0] + ((to[0] - from[0]) * i) / steps;
      const y = from[1] + ((to[1] - from[1]) * i) / steps;
      await this.move(x, y, 1);
      await sleep(16);
    }
    await this.up(to[0], to[1]);
  }

  async wheel(
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
    modifiers: Modifiers = {},
  ): Promise<void> {
    await this.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      x,
      y,
      deltaX,
      deltaY,
      modifiers: modifierBits(modifiers),
    });
  }

  async keyDown(key: string, modifiers: Modifiers = {}): Promise<void> {
    const k = keyInfo(key);
    const bits = modifierBits(modifiers);
    const printable = k.text !== '' && !(modifiers.ctrl || modifiers.alt || modifiers.meta);
    await this.send('Input.dispatchKeyEvent', {
      type: printable ? 'keyDown' : 'rawKeyDown',
      key,
      code: k.code,
      windowsVirtualKeyCode: k.vk,
      nativeVirtualKeyCode: k.vk,
      modifiers: bits,
      ...(printable ? { text: k.text, unmodifiedText: k.text } : {}),
    });
  }

  async keyUp(key: string, modifiers: Modifiers = {}): Promise<void> {
    const k = keyInfo(key);
    await this.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code: k.code,
      windowsVirtualKeyCode: k.vk,
      nativeVirtualKeyCode: k.vk,
      modifiers: modifierBits(modifiers),
    });
  }

  /** A key press (down and up), e.g. `press('s', { ctrl: true })`. */
  async press(key: string, modifiers: Modifiers = {}): Promise<void> {
    await this.keyDown(key, modifiers);
    await this.keyUp(key, modifiers);
  }

  async insertText(text: string): Promise<void> {
    await this.send('Input.insertText', { text });
  }
}
