/**
 * Headless Chromium-family browser driven over the Chrome DevTools Protocol, with Node's built-in
 * WebSocket (no Playwright). Software GL (SwiftShader) and flags chosen for pixel-stable output.
 *
 * Safety: the browser always runs `--headless=new --inprivate --disable-sync --no-first-run` with
 * a fresh scratch `--user-data-dir`, which `close()` deletes. A normal (non-InPrivate) Edge
 * profile can sign itself into the Windows account and turn on sync; never use one.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** Candidate executables when `GOLDEN_BROWSER` is not set, in order. */
const CANDIDATES: Record<string, string[]> = {
  win32: [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  linux: [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/microsoft-edge',
  ],
};

/**
 * The Chrome for Testing build named by the reference `product` (e.g. `Chrome/159.0.8154.59`), if
 * `@puppeteer/browsers` installed it under `~/.cache/hmicraft-browsers` (README, "Reference
 * browser"), or null.
 */
export function pinnedBrowser(product: string | undefined): string | null {
  const version = product === undefined ? null : /^Chrome\/([\d.]+)$/.exec(product)?.[1];
  if (!version) return null;
  const root = join(homedir(), '.cache', 'hmicraft-browsers', 'chrome');
  const exe: Record<string, string> = {
    win32: join(root, `win64-${version}`, 'chrome-win64', 'chrome.exe'),
    linux: join(root, `linux64-${version}`, 'chrome-linux64', 'chrome'),
    darwin: join(
      root,
      `${process.arch === 'arm64' ? 'mac_arm' : 'mac'}-${version}`,
      `chrome-${process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64'}`,
      'Google Chrome for Testing.app',
      'Contents',
      'MacOS',
      'Google Chrome for Testing',
    ),
  };
  const path = exe[process.platform];
  return path !== undefined && existsSync(path) ? path : null;
}

/** The product recorded in `conformance/golden/reference-browser.json`, if any. */
function recordedProduct(): string | undefined {
  const file = new URL('../../../conformance/golden/reference-browser.json', import.meta.url);
  try {
    const { product } = JSON.parse(readFileSync(file, 'utf8')) as { product?: unknown };
    return typeof product === 'string' ? product : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `GOLDEN_BROWSER`, else the installed pinned build of the reference browser (`referenceProduct`,
 * by default the recorded one), else the first installed candidate. The pinned build comes first
 * for every tool because a self-updating browser can change under them: Edge 159 relaunches itself
 * as a detached process, which looks like an exit at startup.
 */
export function findBrowser(referenceProduct?: string): string {
  const fromEnv = process.env['GOLDEN_BROWSER'];
  if (fromEnv !== undefined && fromEnv !== '') {
    if (!existsSync(fromEnv)) throw new Error(`GOLDEN_BROWSER does not exist: ${fromEnv}`);
    return fromEnv;
  }
  const pinned = pinnedBrowser(referenceProduct ?? recordedProduct());
  if (pinned !== null) return pinned;
  for (const path of CANDIDATES[process.platform] ?? []) if (existsSync(path)) return path;
  throw new Error('No Chromium-family browser found; set GOLDEN_BROWSER to its executable');
}

/** How the browser renders WebGL (`launchBrowser` options). */
export interface LaunchOptions {
  /**
   * `swiftshader` (default): software GL, CPU raster and compositing, for pixel-stable output.
   * `hardware`: the system GPU (ANGLE's default backend), for performance runs (`tools/perf`).
   */
  gl?: 'swiftshader' | 'hardware';
  /**
   * `stable` (default): no hinting and whole-pixel glyph positions, for pixel-stable pictures.
   * `desktop`: the text settings a user's browser has.
   */
  text?: 'stable' | 'desktop';
}

/** Flags that make text pixel-stable (left out with `text: 'desktop'`). */
const STABLE_TEXT_ARGS = [
  '--disable-lcd-text',
  '--disable-font-subpixel-positioning',
  '--font-render-hinting=none',
];

/** Flags that force software GL, raster and compositing (left out with `gl: 'hardware'`). */
const SOFTWARE_GL_ARGS = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--disable-gpu-rasterization',
  '--disable-gpu-compositing',
];

/**
 * Flags for deterministic software rendering. Fixed: DPR 1, sRGB output, SwiftShader WebGL,
 * CPU raster, grayscale text antialiasing, no background throttling. With `gl: 'hardware'` the
 * browser uses the system GPU instead (everything else is the same).
 */
export function browserArgs(
  userDataDir: string,
  width: number,
  height: number,
  options: LaunchOptions = {},
): string[] {
  const leaveOut = [
    ...(options.gl === 'hardware' ? SOFTWARE_GL_ARGS : []),
    ...(options.text === 'desktop' ? STABLE_TEXT_ARGS : []),
  ];
  return browserArgsSoftware(userDataDir, width, height).filter((a) => !leaveOut.includes(a));
}

function browserArgsSoftware(userDataDir: string, width: number, height: number): string[] {
  return [
    // Isolation (required on every run; see the file comment).
    '--headless=new',
    '--inprivate',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    `--user-data-dir=${userDataDir}`,
    '--remote-debugging-port=0',
    // Software GL.
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--disable-gpu-rasterization',
    '--disable-gpu-compositing',
    // Pixel stability.
    '--force-device-scale-factor=1',
    '--force-color-profile=srgb',
    '--disable-lcd-text',
    '--disable-font-subpixel-positioning',
    '--font-render-hinting=none',
    '--hide-scrollbars',
    `--window-size=${width},${height}`,
    // Quiet: no background work, throttling, extensions or network chatter.
    '--disable-extensions',
    '--disable-component-update',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-default-apps',
    '--disable-domain-reliability',
    '--disable-breakpad',
    '--disable-crash-reporter',
    '--no-pings',
    '--mute-audio',
    '--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication,msEdgeShopping,EdgeCollections,msUndersideButton',
    'about:blank',
  ];
}

type Pending = { resolve(v: unknown): void; reject(e: Error): void; method: string };
type Listener = (params: Record<string, unknown>, sessionId: string | undefined) => void;

/** A minimal CDP client over one browser WebSocket (flattened sessions). */
export class Cdp {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, Set<Listener>>();
  private closed = false;
  private readonly ws: WebSocket;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev) => this.onMessage(String(ev.data)));
    ws.addEventListener('close', () => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error(`CDP closed during ${p.method}`));
      this.pending.clear();
    });
  }

  static connect(url: string): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener('open', () => resolve(new Cdp(ws)), { once: true });
      ws.addEventListener('error', () => reject(new Error(`Cannot connect to ${url}`)), {
        once: true,
      });
    });
  }

  private onMessage(text: string): void {
    const msg = JSON.parse(text) as {
      id?: number;
      result?: unknown;
      error?: { message: string };
      method?: string;
      params?: Record<string, unknown>;
      sessionId?: string;
    };
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method !== undefined) {
      for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params ?? {}, msg.sessionId);
    }
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> {
    if (this.closed) return Promise.reject(new Error(`CDP closed before ${method}`));
    const id = this.nextId++;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId !== undefined) payload['sessionId'] = sessionId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, method });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method: string, fn: Listener): () => void {
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(fn);
    return () => set.delete(fn);
  }

  close(): void {
    if (!this.closed) this.ws.close();
  }
}

export interface Browser {
  cdp: Cdp;
  executable: string;
  version: string;
  userDataDir: string;
  /** Process id of the browser's main process (its helpers are its children). */
  pid: number | undefined;
  close(): Promise<void>;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** `promise`, or a rejection after `ms`; the timer never outlives the promise. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}: timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Kills a process and its children (Edge/Chrome spawn helper processes). */
function killTree(proc: ChildProcess): void {
  if (proc.exitCode !== null || proc.pid === undefined) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    proc.kill('SIGKILL');
  }
}

function removeDir(dir: string): Promise<void> {
  // Windows keeps file locks for a while after the browser exits (helper processes shutting
  // down, the virus scanner), longer on a busy machine: retry for up to 30 s.
  return (async () => {
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        rmSync(dir, { recursive: true, force: true });
        if (!existsSync(dir)) return;
      } catch {
        // retry
      }
      await sleep(250);
    }
    throw new Error(`Could not delete the scratch profile ${dir}`);
  })();
}

/**
 * Launches the browser with a fresh scratch profile under `GOLDEN_PROFILE_ROOT` (default: the
 * OS temp folder) and connects to it.
 */
export async function launchBrowser(
  width: number,
  height: number,
  referenceProduct?: string,
  options: LaunchOptions = {},
): Promise<Browser> {
  const executable = findBrowser(referenceProduct);
  const root = process.env['GOLDEN_PROFILE_ROOT'] || tmpdir();
  const userDataDir = mkdtempSync(join(root, 'hmicraft-golden-profile-'));
  const proc = spawn(executable, browserArgs(userDataDir, width, height, options), {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  let wsUrl: string | null = null;
  proc.stderr?.setEncoding('utf8');
  proc.stderr?.on('data', (chunk: string) => {
    stderr += chunk;
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(stderr);
    if (m && wsUrl === null) wsUrl = m[1] ?? null;
  });
  let exited = false;
  proc.on('exit', () => {
    exited = true;
  });
  const cleanup = async (): Promise<void> => {
    killTree(proc);
    for (let i = 0; i < 40 && !exited; i++) await sleep(50);
    await removeDir(userDataDir);
  };
  try {
    const portFile = join(userDataDir, 'DevToolsActivePort');
    for (let i = 0; i < 400 && wsUrl === null; i++) {
      if (exited) throw new Error(`The browser exited at startup:\n${stderr.slice(0, 2000)}`);
      if (existsSync(portFile)) {
        const [port, path] = readFileSync(portFile, 'utf8').split('\n');
        if (port && path) wsUrl = `ws://127.0.0.1:${port.trim()}${path.trim()}`;
      }
      if (wsUrl === null) await sleep(50);
    }
    if (wsUrl === null) throw new Error('The browser did not open its DevTools port');
    const cdp = await Cdp.connect(wsUrl);
    const info = await cdp.send<{ product: string }>('Browser.getVersion');
    let closing: Promise<void> | null = null;
    return {
      cdp,
      executable,
      version: info.product,
      userDataDir,
      pid: proc.pid,
      close: () => {
        closing ??= (async () => {
          try {
            await withTimeout(cdp.send('Browser.close'), 3000, 'Browser.close');
          } catch {
            // already gone
          }
          cdp.close();
          for (let i = 0; i < 60 && !exited; i++) await sleep(50);
          await cleanup();
        })();
        return closing;
      },
    };
  } catch (e) {
    await cleanup();
    throw e;
  }
}

/** One page (tab) attached with a flattened session. */
export class Page {
  private readonly cdp: Cdp;
  readonly targetId: string;
  readonly sessionId: string;

  // No parameter properties: Node's type stripping runs this file without a TS compiler.
  private constructor(cdp: Cdp, targetId: string, sessionId: string) {
    this.cdp = cdp;
    this.targetId = targetId;
    this.sessionId = sessionId;
  }

  static async open(cdp: Cdp, width: number, height: number): Promise<Page> {
    // Size comes from the device-metrics override below: `width`/`height` here are window
    // bounds, which headless Edge intermittently rejects for tabs.
    const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', {
      url: 'about:blank',
    });
    const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', {
      targetId,
      flatten: true,
    });
    const page = new Page(cdp, targetId, sessionId);
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    return page;
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}) {
    return this.cdp.send<T>(method, params, this.sessionId);
  }

  /** Console messages and uncaught exceptions of this page. */
  onConsole(fn: (line: string) => void): () => void {
    const offs = [
      this.cdp.on('Runtime.consoleAPICalled', (p, sid) => {
        if (sid !== this.sessionId) return;
        const args = (p['args'] as { value?: unknown; description?: string }[] | undefined) ?? [];
        fn(`${String(p['type'])}: ${args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
      }),
      this.cdp.on('Runtime.exceptionThrown', (p, sid) => {
        if (sid !== this.sessionId) return;
        const d = p['exceptionDetails'] as { text?: string; exception?: { description?: string } };
        fn(`exception: ${d.exception?.description ?? d.text ?? ''}`);
      }),
    ];
    return () => offs.forEach((off) => off());
  }

  /** Navigates and waits for the load event (bounded: a crashed browser never sends it). */
  async navigate(url: string, timeoutMs = 60_000): Promise<void> {
    let resolveLoaded = (): void => {};
    const loaded = new Promise<void>((resolve) => {
      resolveLoaded = resolve;
    });
    const off = this.cdp.on('Page.loadEventFired', (_p, sid) => {
      if (sid === this.sessionId) resolveLoaded();
    });
    try {
      const r = await this.send<{ errorText?: string }>('Page.navigate', { url });
      if (r.errorText) throw new Error(`Navigation failed: ${r.errorText}`);
      await withTimeout(loaded, timeoutMs, `Loading ${url}`);
    } finally {
      off();
    }
  }

  /** Evaluates an expression (awaiting promises) and returns its JSON value. */
  async evaluate<T>(expression: string, timeoutMs = 60_000): Promise<T> {
    const r = await withTimeout(
      this.send<{
        result: { value?: unknown };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }),
      timeoutMs,
      'Runtime.evaluate',
    );
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(d.exception?.description ?? d.text ?? 'Evaluation failed');
    }
    return r.result.value as T;
  }

  async screenshot(width: number, height: number): Promise<Buffer> {
    const r = await this.send<{ data: string }>('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width, height, scale: 1 },
      fromSurface: true,
      captureBeyondViewport: false,
    });
    return Buffer.from(r.data, 'base64');
  }

  async close(): Promise<void> {
    try {
      await this.cdp.send('Target.closeTarget', { targetId: this.targetId });
    } catch {
      // already closed
    }
  }
}
