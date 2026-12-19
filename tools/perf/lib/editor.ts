/**
 * Drives the editor through its UI over the DevTools Protocol (clicks, keys, text), the same way
 * in the browser build and in the desktop app's WebView2: no test hooks in the app. Timing comes
 * from the measurement hooks (`instrument.ts`): input timestamps and DOM conditions in the
 * editor page, protocol messages and animation frames in the Play iframe.
 */
import type { Cdp } from '../../golden/lib/browser.ts';

import type { HudSample, InputRecord, MessageRecord } from './instrument.ts';
import { Input, sleep, type EvalTarget, type Targets } from './targets-cdp.ts';

export interface WatchResult {
  t?: number;
  frame?: number;
  error?: string;
}

let watchSeq = 0;

export class Editor {
  readonly cdp: Cdp;
  readonly targets: Targets;
  readonly sessionId: string;
  readonly input: Input;

  private promptAnswer: string | null = null;

  constructor(cdp: Cdp, targets: Targets, sessionId: string) {
    this.cdp = cdp;
    this.targets = targets;
    this.sessionId = sessionId;
    this.input = new Input(cdp, sessionId);
    // `window.prompt` (e.g. "Screen name") and confirm dialogs: answered at once.
    cdp.on('Page.javascriptDialogOpening', (p, sid) => {
      if (sid !== this.sessionId) return;
      const params: Record<string, unknown> = { accept: true };
      if (p['type'] === 'prompt')
        params['promptText'] = this.promptAnswer ?? String(p['defaultPrompt'] ?? '');
      void cdp.send('Page.handleJavaScriptDialog', params, sid).catch(() => undefined);
    });
  }

  /** The text the next `window.prompt` dialogs get. */
  answerPrompts(text: string): void {
    this.promptAnswer = text;
  }

  ev<T>(expression: string, timeoutMs = 60_000): Promise<T> {
    return this.targets.evaluate<T>({ sessionId: this.sessionId }, expression, timeoutMs);
  }

  /** Polls `expression` (truthy result) every 100 ms. */
  async waitFor<T>(label: string, expression: string, timeoutMs = 60_000): Promise<T> {
    const end = Date.now() + timeoutMs;
    let last: unknown = null;
    while (Date.now() < end) {
      try {
        const v = await this.ev<T>(expression, 15_000);
        if (v) return v;
      } catch (e) {
        last = e;
      }
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${label}${last ? `: ${String(last)}` : ''}`);
  }

  /** Arms an in-page watch: `predicate` is a JS function expression. Returns its name. */
  async watch(predicate: string, timeoutMs = 60_000): Promise<string> {
    const name = `w${++watchSeq}`;
    await this.ev(`__hmcPerf.watch(${JSON.stringify(name)}, ${predicate}, ${timeoutMs})`);
    return name;
  }

  async result(name: string, timeoutMs = 90_000): Promise<WatchResult> {
    return this.ev<WatchResult>(`__hmcPerf.result(${JSON.stringify(name)})`, timeoutMs);
  }

  /** `performance.timeOrigin` of the editor page. */
  origin(): Promise<number> {
    return this.ev<number>('performance.timeOrigin');
  }

  now(): Promise<number> {
    return this.ev<number>('performance.now()');
  }

  /** Input records since index `from` (`inputCount()` before the action). */
  async inputsSince(from: number): Promise<InputRecord[]> {
    return this.ev<InputRecord[]>(`__hmcPerf.inputs.slice(${from})`);
  }

  inputCount(): Promise<number> {
    return this.ev<number>('__hmcPerf.inputs.length');
  }

  /** Center of the first element matching `selector` (and `text` regexp source, if given). */
  async center(selector: string, text?: string): Promise<[number, number]> {
    const filter =
      text === undefined
        ? ''
        : `.filter((e) => [(e.textContent || '').trim(), e.getAttribute('aria-label') || '', e.title || ''].some((s) => new RegExp(${JSON.stringify(text)}).test(s)))`;
    const r = await this.ev<[number, number] | null>(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})]${filter}
        .find((e) => e.getBoundingClientRect().width > 0);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    })()`);
    if (!r) throw new Error(`No visible element ${selector}${text ? ` /${text}/` : ''}`);
    return r;
  }

  async clickOn(selector: string, text?: string): Promise<void> {
    const [x, y] = await this.center(selector, text);
    await this.input.click(x, y);
  }

  async exists(selector: string): Promise<boolean> {
    return this.ev<boolean>(`!!document.querySelector(${JSON.stringify(selector)})`);
  }

  // ------------------------------------------------------------------------- editor UI

  /** The start page is shown. */
  waitStartPage(timeoutMs = 60_000): Promise<boolean> {
    return this.waitFor(
      'the start page',
      `!!document.querySelector('.start-page button')`,
      timeoutMs,
    );
  }

  /** Predicate: a project is open and its canvas has a WebGL canvas. */
  static readonly WORKBENCH_READY = `() => !!document.querySelector('.play-btn') && !!document.querySelector('.canvas-layer canvas')`;

  async waitWorkbench(timeoutMs = 120_000): Promise<void> {
    await this.waitFor('the workbench', `(${Editor.WORKBENCH_READY})()`, timeoutMs);
  }

  /** True if the project has unsaved changes (the toolbar shows "● name"). */
  dirty(): Promise<boolean> {
    return this.ev<boolean>(
      `(document.querySelector('.project-name')?.textContent || '').trim().startsWith('●')`,
    );
  }

  /** Runs a command of the command palette (Ctrl+Shift+P) by its title. */
  async command(title: string): Promise<void> {
    await this.input.press('P', { ctrl: true, shift: true });
    await this.waitFor('the command palette', `!!document.querySelector('.palette input')`, 10_000);
    await this.input.insertText(title);
    await sleep(150);
    await this.input.press('Enter');
    await sleep(150);
  }

  /** Opens a document with quick open (Ctrl+P) by its name. */
  async quickOpen(name: string): Promise<void> {
    await this.input.press('p', { ctrl: true });
    await this.waitFor('quick open', `!!document.querySelector('.palette input')`, 10_000);
    await this.input.insertText(name);
    await sleep(150);
    await this.input.press('Enter');
    await sleep(300);
  }

  /** The document shown by the active canvas tab, or null. */
  activeCanvasDoc(): Promise<string | null> {
    return this.ev<string | null>(`(() => {
      const hosts = [...document.querySelectorAll('.canvas-host')].filter((h) => h.getBoundingClientRect().width > 0);
      return hosts.length ? hosts[0].dataset.doc || null : null;
    })()`);
  }

  /** Bounding box of the visible design canvas area (CSS px). */
  canvasArea(): Promise<{ x: number; y: number; width: number; height: number }> {
    return this.waitFor(
      'the canvas area',
      `(() => {
        const a = [...document.querySelectorAll('.canvas-area')].find((e) => e.getBoundingClientRect().width > 0);
        if (!a) return null;
        const r = a.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })()`,
      30_000,
    );
  }

  /** Screen-space polygons of the selection outline. */
  selectionPolygons(): Promise<string[]> {
    return this.ev<string[]>(
      `[...document.querySelectorAll('.overlay polygon.selection')].map((p) => p.getAttribute('points') || '')`,
    );
  }

  /** The node count the Layers panel footer shows ("2,049 nodes"), or null. */
  layerNodeCount(): Promise<number | null> {
    return this.ev<number | null>(`(() => {
      const m = /([\\d,]+) nodes?/.exec(document.body.innerText);
      return m ? Number(m[1].replace(/,/g, '')) : null;
    })()`);
  }

  // ------------------------------------------------------------------------- Play

  playStatus(): Promise<string> {
    return this.ev<string>(
      `(document.querySelector('.play-status')?.className || '').replace('play-status', '').trim() || 'stopped'`,
    );
  }

  /** Context of the Play iframe's main world (null before the iframe exists). */
  playContext(): Promise<EvalTarget | null> {
    return this.targets.frameContext(this.sessionId, 'play.html');
  }

  async inPlay<T>(expression: string, timeoutMs = 60_000): Promise<T> {
    const ctx = await this.playContext();
    if (!ctx) throw new Error('No Play iframe');
    return this.targets.evaluate<T>(ctx, expression, timeoutMs);
  }

  /** Clicks a Play toolbar switch ("Perf", "Inspect"…) until it is `on`. */
  async setPlaySwitch(label: string, on: boolean): Promise<void> {
    const state = await this.ev<boolean | null>(`(() => {
      const l = [...document.querySelectorAll('.play-toolbar label')].find((l) => l.textContent.trim() === ${JSON.stringify(label)});
      const i = l && l.querySelector('input[type=checkbox]');
      return i ? i.checked : null;
    })()`);
    if (state === null) throw new Error(`No Play switch ${label}`);
    if (state !== on) {
      const [x, y] = await this.ev<[number, number]>(`(() => {
        const l = [...document.querySelectorAll('.play-toolbar label')].find((l) => l.textContent.trim() === ${JSON.stringify(label)});
        const r = l.querySelector('input').getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      })()`);
      await this.input.click(x, y);
    }
  }

  async stopPlay(): Promise<void> {
    if ((await this.playStatus()) === 'stopped' && !(await this.exists('.play-btn.stop'))) return;
    await this.clickOn('.play-btn.stop');
    await this.waitFor('Play to stop', `!document.querySelector('.play-btn.stop')`, 30_000);
    await sleep(300);
  }

  /** Bounding box of the Play iframe and of the device screen (canvas) inside it, page CSS px. */
  async playGeometry(): Promise<{
    frame: { x: number; y: number; width: number; height: number };
    canvas: {
      x: number;
      y: number;
      width: number;
      height: number;
      pxWidth: number;
      pxHeight: number;
    } | null;
  }> {
    const frame = await this.ev<{ x: number; y: number; width: number; height: number }>(`(() => {
      const f = [...document.querySelectorAll('iframe')].find((f) => /play\\.html/.test(f.src) && f.getBoundingClientRect().width > 0);
      const r = f.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })()`);
    const canvas = await this.inPlay<{
      x: number;
      y: number;
      width: number;
      height: number;
      pxWidth: number;
      pxHeight: number;
    } | null>(
      `(() => {
      const c = [...document.querySelectorAll('canvas')].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, pxWidth: c.width, pxHeight: c.height };
    })()`,
    ).catch(() => null);
    return {
      frame,
      canvas: canvas ? { ...canvas, x: canvas.x + frame.x, y: canvas.y + frame.y } : null,
    };
  }

  /** Records of protocol messages the player received (see `instrument.ts`). */
  playMessages(): Promise<MessageRecord[]> {
    return this.inPlay<MessageRecord[]>('__hmcPerf.msgs');
  }

  /** `performance.timeOrigin` of the Play page. */
  playOrigin(): Promise<number> {
    return this.inPlay<number>('performance.timeOrigin');
  }

  /** The Play HUD's readings over `ms` (the Perf switch must be on). */
  playHud(ms: number): Promise<HudSample[]> {
    return this.inPlay<HudSample[]>(`__hmcPerf.hud(${ms})`, ms + 30_000);
  }

  /** Animation-frame timestamps of the Play page over `ms`. */
  playFrames(ms: number): Promise<number[]> {
    return this.inPlay<number[]>(`__hmcPerf.frames(${ms})`, ms + 30_000);
  }

  /** Animation-frame timestamps of the editor page over `ms`. */
  frames(ms: number): Promise<number[]> {
    return this.ev<number[]>(`__hmcPerf.frames(${ms})`, ms + 30_000);
  }

  /** JS heap of the editor page and its frames (`Performance.getMetrics`), bytes. */
  async heapUsed(sessionId = this.sessionId): Promise<number | null> {
    await this.cdp.send('Performance.enable', {}, sessionId).catch(() => undefined);
    const r = await this.cdp
      .send<{ metrics: { name: string; value: number }[] }>('Performance.getMetrics', {}, sessionId)
      .catch(() => null);
    return r?.metrics.find((m) => m.name === 'JSHeapUsedSize')?.value ?? null;
  }
}
