/**
 * Acceptance checks of a real editor session in a headless browser (10 § 10.3):
 *
 * 1. **No network traffic in a default session** (09 § 9.7 "Privacy"): every request made by the
 *    editor page, the sandboxed Play iframe and their workers is recorded over the DevTools
 *    Network domain while the session opens the golden demo and plays it (2D Home and the 3D
 *    Vehicle page). Requests may only go to the app's own origin, `blob:` or `data:` URLs.
 * 2. **Context loss in Play mode recovers automatically** (09 § 9.4): on the Play canvas,
 *    `WEBGL_lose_context.loseContext()` then `restoreContext()`; rendering must stop, then resume
 *    (draw calls from the player's perf reports, and screenshots of the Play view), with no
 *    errors and without restarting Play. Run once on Home (2D) and once on Vehicle (3D).
 *
 * Run against the dev server (or any served build of the editor):
 *
 *   corepack pnpm --filter @hmicraft/editor run dev          # http://localhost:1420
 *   node --experimental-strip-types tools/acceptance/editor-session.ts [--url <editor url>]
 *
 * The browser is the golden-image browser (`tools/golden/lib/browser.ts`): headless, InPrivate,
 * sync off, software GL, a scratch profile under `GOLDEN_PROFILE_ROOT` that is deleted afterwards.
 * The report goes to `tools/acceptance/dist/editor-session.json`; the exit code is non-zero when a
 * check fails.
 *
 * This is the browser build. A packet capture of the desktop app (10 § 10.3 "verified with a
 * packet capture") is still a manual release step.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchBrowser, withTimeout, type Cdp } from '../golden/lib/browser.ts';
import { decodePng, type Rgba } from '../golden/lib/images.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'dist', 'editor-session.json');
const WIDTH = 1600;
const HEIGHT = 1000;

const args = process.argv.slice(2);
const urlArg = args.indexOf('--url');
const EDITOR_URL = urlArg >= 0 ? (args[urlArg + 1] ?? '') : 'http://localhost:1420/';
const APP_ORIGIN = new URL(EDITOR_URL).origin;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface Request {
  url: string;
  type: string;
  target: string;
}

interface Session {
  id: string;
  type: string;
  url: string;
}

interface Problem {
  where: string;
  text: string;
}

interface Perf {
  status: string;
  drawCalls: number | null;
  fps: number | null;
  errors: string[];
}

interface ContextLossResult {
  page: string;
  before: { drawCalls: number | null; richness: number };
  lost: { drawCalls: number | null; richness: number; isContextLost: boolean };
  restored: { drawCalls: number | null; richness: number; isContextLost: boolean; status: string };
  /** Share of pixels that differ between before and after (pixelmatch-free: exact RGB distance). */
  changedAfterRestore: number;
  ok: boolean;
  notes: string[];
}

/** Records every target's requests, console errors and exceptions (auto-attach, flattened). */
class Recorder {
  readonly requests: Request[] = [];
  readonly problems: Problem[] = [];
  readonly warnings: string[] = [];
  readonly sessions = new Map<string, Session>();
  private readonly cdp: Cdp;

  constructor(cdp: Cdp) {
    this.cdp = cdp;
    cdp.on('Target.attachedToTarget', (p) => void this.onAttached(p));
    cdp.on('Network.requestWillBeSent', (p, sid) => {
      const req = p['request'] as { url: string };
      this.requests.push({
        url: req.url,
        type: String(p['type'] ?? ''),
        target: this.describe(sid),
      });
    });
    cdp.on('Network.webSocketCreated', (p, sid) => {
      this.requests.push({ url: String(p['url']), type: 'WebSocket', target: this.describe(sid) });
    });
    cdp.on('Runtime.exceptionThrown', (p, sid) => {
      const d = p['exceptionDetails'] as { text?: string; exception?: { description?: string } };
      this.problems.push({
        where: this.describe(sid),
        text: `exception: ${d.exception?.description ?? d.text ?? ''}`,
      });
    });
    cdp.on('Runtime.consoleAPICalled', (p, sid) => {
      const argsOf = (p['args'] as { value?: unknown; description?: string }[] | undefined) ?? [];
      const text = argsOf.map((a) => String(a.value ?? a.description ?? '')).join(' ');
      if (p['type'] === 'error') this.problems.push({ where: this.describe(sid), text });
      else if (p['type'] === 'warning') this.warnings.push(`${this.describe(sid)}: ${text}`);
    });
    cdp.on('Log.entryAdded', (p, sid) => {
      const e = p['entry'] as { level: string; text: string; url?: string };
      if (e.level === 'error')
        this.problems.push({ where: this.describe(sid), text: `${e.text} ${e.url ?? ''}`.trim() });
    });
  }

  private describe(sid: string | undefined): string {
    const s = sid === undefined ? undefined : this.sessions.get(sid);
    return s === undefined ? 'browser' : `${s.type} ${s.url}`;
  }

  private async onAttached(p: Record<string, unknown>): Promise<void> {
    const sessionId = String(p['sessionId']);
    const info = p['targetInfo'] as { type: string; url: string };
    this.sessions.set(sessionId, { id: sessionId, type: info.type, url: info.url });
    const send = (method: string, params: Record<string, unknown> = {}) =>
      this.cdp.send(method, params, sessionId).catch(() => undefined);
    // Enable recording before the target runs any script (it waits for the debugger).
    await send('Network.enable');
    await send('Runtime.enable');
    await send('Log.enable');
    if (info.type === 'page' || info.type === 'iframe') await send('Page.enable');
    await send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
    });
    await send('Runtime.runIfWaitingForDebugger');
  }

  /** The first attached session of a type whose URL contains `part`. */
  find(type: string, part: string): Session | undefined {
    return [...this.sessions.values()].find((s) => s.type === type && s.url.includes(part));
  }
}

async function evaluate<T>(
  cdp: Cdp,
  sessionId: string,
  expression: string,
  contextId?: number,
): Promise<T> {
  const params: Record<string, unknown> = { expression, awaitPromise: true, returnByValue: true };
  if (contextId !== undefined) params['contextId'] = contextId;
  const r = await withTimeout(
    cdp.send<{
      result: { value?: unknown };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>('Runtime.evaluate', params, sessionId),
    60_000,
    'Runtime.evaluate',
  );
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(d.exception?.description ?? d.text ?? 'Evaluation failed');
  }
  return r.result.value as T;
}

async function waitFor<T>(
  label: string,
  timeoutMs: number,
  probe: () => Promise<T | null | undefined | false>,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last: unknown = null;
  while (Date.now() < end) {
    try {
      const v = await probe();
      if (v !== null && v !== undefined && v !== false) return v;
    } catch (e) {
      last = e;
    }
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${label}${last ? `: ${String(last)}` : ''}`);
}

/**
 * Distinct-content measure of an image region: the share of pixels that differ clearly from the
 * region's most common color. A blank (lost) canvas is close to 0.
 */
function richness(img: Rgba): number {
  const counts = new Map<number, number>();
  const n = img.width * img.height;
  for (let i = 0; i < img.data.length; i += 4) {
    const key =
      ((img.data[i] as number) >> 3) * 1024 +
      ((img.data[i + 1] as number) >> 3) * 32 +
      ((img.data[i + 2] as number) >> 3);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let top = 0;
  for (const c of counts.values()) top = Math.max(top, c);
  return n === 0 ? 0 : 1 - top / n;
}

function changedShare(a: Rgba, b: Rgba): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let changed = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d =
      Math.abs((a.data[i] as number) - (b.data[i] as number)) +
      Math.abs((a.data[i + 1] as number) - (b.data[i + 1] as number)) +
      Math.abs((a.data[i + 2] as number) - (b.data[i + 2] as number));
    if (d > 48) changed++;
  }
  return changed / (a.width * a.height);
}

async function main(): Promise<number> {
  const browser = await launchBrowser(WIDTH, HEIGHT);
  const cdp = browser.cdp;
  const rec = new Recorder(cdp);
  const report: Record<string, unknown> = {
    browser: browser.version,
    editorUrl: EDITOR_URL,
    startedAt: new Date().toISOString(),
  };
  let failures: string[] = [];
  try {
    await cdp.send('Target.setAutoAttach', {
      autoAttach: true,
      waitForDebuggerOnStart: true,
      flatten: true,
    });
    const { targetId } = await cdp.send<{ targetId: string }>('Target.createTarget', {
      url: 'about:blank',
    });
    const page = await waitFor('the page session', 10_000, async () =>
      [...rec.sessions.values()].find((s) => s.type === 'page'),
    );
    const sid = page.id;
    await cdp.send(
      'Emulation.setDeviceMetricsOverride',
      { width: WIDTH, height: HEIGHT, deviceScaleFactor: 1, mobile: false },
      sid,
    );
    // A headless page that is not in front draws only when asked for a picture: Play would never
    // report a frame.
    await cdp.send('Page.bringToFront', {}, sid);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sid);
    await cdp.send('Page.navigate', { url: EDITOR_URL }, sid);
    const ev = <T>(expr: string): Promise<T> => evaluate<T>(cdp, sid, expr);

    // Start page → Open sample (the golden demo, bundled with the browser build).
    const startPage = () =>
      waitFor('the start page', 60_000, () =>
        ev<boolean>(
          `[...document.querySelectorAll('.home-side button')].some((b) => b.textContent === 'Samples')`,
        ),
      );
    await startPage();
    await ev(
      `[...document.querySelectorAll('.home-side button')].find((b) => b.textContent === 'Samples').click()`,
    );
    await waitFor('the sample', 10_000, () =>
      ev<boolean>(`(() => {
        const b = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Open sample');
        b?.click();
        return !!b;
      })()`),
    );
    await waitFor('the workbench', 60_000, () =>
      ev<boolean>(`!!document.querySelector('.play-btn')`),
    );

    // The editor's Play store (the module URL as loaded, see dev-environment notes).
    const storeUrl = await waitFor('the Play store module', 30_000, () =>
      ev<string | null>(
        `performance.getEntriesByType('resource').map((e) => e.name).find((n) => /\\/src\\/state\\/play-store\\.ts/.test(n)) ?? null`,
      ),
    );
    const play = (code: string): Promise<unknown> =>
      ev(
        `import(${JSON.stringify(storeUrl)}).then((m) => { const p = m.usePlay.getState(); ${code} })`,
      );
    const perf = (): Promise<Perf> =>
      ev<Perf>(
        `import(${JSON.stringify(storeUrl)}).then((m) => { const s = m.usePlay.getState(); return {
          status: s.status, drawCalls: s.perf ? s.perf.drawCalls : null, fps: s.perf ? s.perf.fps : null,
          errors: s.entries.filter((e) => e.kind === 'error' || e.level === 'error').map((e) => String(e.message ?? e.text ?? '')) }; })`,
      );

    const playRect = async (): Promise<{ x: number; y: number; width: number; height: number }> =>
      ev(`(() => { const f = document.querySelector('iframe'); const r = f.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }; })()`);
    const shot = async (): Promise<Rgba> => {
      const r = await playRect();
      const { data } = await cdp.send<{ data: string }>(
        'Page.captureScreenshot',
        { format: 'png', clip: { ...r, scale: 1 }, fromSurface: true },
        sid,
      );
      return decodePng(Buffer.from(data, 'base64'));
    };

    /** An execution context in the Play iframe, wherever the browser put it (OOPIF or not). */
    const playContext = async (): Promise<{ sessionId: string; contextId?: number }> => {
      // An out-of-process iframe is its own target; its URL is read live (it was attached before
      // it navigated).
      let oopif: Session | undefined;
      for (const s of rec.sessions.values()) {
        if (s.type !== 'iframe') continue;
        const href = await evaluate<string>(cdp, s.id, 'location.href').catch(() => '');
        if (href.includes('play.html')) oopif = s;
      }
      if (oopif) {
        const { executionContextId } = await cdp.send<{ executionContextId: number }>(
          'Page.createIsolatedWorld',
          {
            frameId: (
              await cdp.send<{ frameTree: { frame: { id: string } } }>(
                'Page.getFrameTree',
                {},
                oopif.id,
              )
            ).frameTree.frame.id,
            worldName: 'acceptance',
          },
          oopif.id,
        );
        return { sessionId: oopif.id, contextId: executionContextId };
      }
      type Tree = { frame: { id: string; url: string }; childFrames?: Tree[] };
      const { frameTree } = await cdp.send<{ frameTree: Tree }>('Page.getFrameTree', {}, sid);
      const find = (t: Tree): Tree | undefined =>
        t.frame.url.includes('play.html') ? t : (t.childFrames ?? []).map(find).find(Boolean);
      const frame = find(frameTree);
      if (!frame) throw new Error('No Play iframe');
      const { executionContextId } = await cdp.send<{ executionContextId: number }>(
        'Page.createIsolatedWorld',
        { frameId: frame.frame.id, worldName: 'acceptance' },
        sid,
      );
      return { sessionId: sid, contextId: executionContextId };
    };

    const GL = `(() => {
      for (const c of document.querySelectorAll('canvas')) {
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        if (gl) return gl;
      }
      return null;
    })()`;

    const startPlay = async (screen: string | null): Promise<void> => {
      await play(`p.setOption('perfHud', true); if (p.status !== 'stopped') p.stop();`);
      await sleep(500);
      await play(`p.start(${JSON.stringify(screen)});`);
      let last: Perf | null = null;
      await waitFor('Play running with draw calls', 90_000, async () => {
        const p = await perf();
        last = p;
        return p.status === 'running' && (p.drawCalls ?? 0) > 0 ? p : null;
      }).catch((e: unknown) => {
        throw new Error(`${String(e)}; last: ${JSON.stringify(last)}`);
      });
      await sleep(screen === 'scr_vehicle' ? 6000 : 2000); // let the model and environment load
    };

    const contextLoss = async (label: string): Promise<ContextLossResult> => {
      const notes: string[] = [];
      const before = await perf();
      const imgBefore = await shot();
      const ctx = await playContext();
      const inPlay = <T>(expr: string): Promise<T> =>
        evaluate<T>(cdp, ctx.sessionId, expr, ctx.contextId);
      const lostOk = await inPlay<boolean>(`(() => { const gl = ${GL}; if (!gl) return false;
        window.__acceptanceLose = gl.getExtension('WEBGL_lose_context');
        window.__acceptanceGl = gl; window.__acceptanceLose.loseContext(); return true; })()`);
      if (!lostOk) notes.push('no WebGL canvas found in the Play iframe');
      await sleep(2000);
      const lost = await perf();
      const imgLost = await shot();
      const isLost = await inPlay<boolean>(`window.__acceptanceGl.isContextLost()`);
      await inPlay(`window.__acceptanceLose.restoreContext()`);
      // Rendering resumes by itself: wait for draw calls again.
      let restored: Perf;
      try {
        restored = await waitFor('draw calls after restore', 30_000, async () => {
          const p = await perf();
          return (p.drawCalls ?? 0) > 0 ? p : null;
        });
      } catch (e) {
        notes.push(String(e));
        restored = await perf();
      }
      await sleep(label.includes('3D') ? 4000 : 1500);
      const imgAfter = await shot();
      const stillLost = await inPlay<boolean>(`window.__acceptanceGl.isContextLost()`);
      const result: ContextLossResult = {
        page: label,
        before: { drawCalls: before.drawCalls, richness: richness(imgBefore) },
        lost: { drawCalls: lost.drawCalls, richness: richness(imgLost), isContextLost: isLost },
        restored: {
          drawCalls: restored.drawCalls,
          richness: richness(imgAfter),
          isContextLost: stillLost,
          status: restored.status,
        },
        changedAfterRestore: changedShare(imgBefore, imgAfter),
        ok: false,
        notes,
      };
      const checks: [boolean, string][] = [
        [lostOk && isLost, 'the context was lost'],
        [(before.drawCalls ?? 0) > 0, 'it drew before the loss'],
        [!stillLost, 'the context is back'],
        [(restored.drawCalls ?? 0) > 0, 'it draws again after the restore'],
        [restored.status === 'running', 'Play kept running (no restart)'],
        [
          result.restored.richness >= result.before.richness * 0.5,
          'the Play view shows content again after the restore',
        ],
        [
          restored.errors.length === 0,
          `no errors in the Play Console (${restored.errors.join('; ')})`,
        ],
      ];
      for (const [ok, what] of checks) if (!ok) notes.push(`FAILED: ${what}`);
      result.ok = checks.every(([ok]) => ok);
      return result;
    };

    // 2D: Home (start screen of the shell).
    await startPlay(null);
    const home = await contextLoss('Home (2D)');
    // 3D: the Vehicle page (Play from here).
    await startPlay('scr_vehicle');
    const vehicle = await contextLoss('Vehicle (3D)');
    await play(`p.stop();`);
    await sleep(500);
    report['contextLoss'] = [home, vehicle];

    // Network: only the app's own origin, blob: and data: URLs. The browser's own component
    // extensions (Edge's `chrome-extension://` background pages) are not the app: their requests
    // are reported apart, and they load only their own packaged files.
    const browserOwn = (r: Request): boolean => r.target.includes('chrome-extension://');
    const appRequests = rec.requests.filter((r) => !browserOwn(r));
    const external = appRequests.filter((r) => {
      if (r.url.startsWith('blob:') || r.url.startsWith('data:') || r.url.startsWith('about:'))
        return false;
      try {
        const u = new URL(r.url);
        const origin =
          u.protocol === 'ws:' || u.protocol === 'wss:' ? `http://${u.host}` : u.origin;
        return origin !== APP_ORIGIN;
      } catch {
        return true;
      }
    });
    const origins = [
      ...new Set(appRequests.map((r) => r.url.split(/[/?#]/).slice(0, 3).join('/'))),
    ];
    const browserComponents = rec.requests.filter(browserOwn);
    report['network'] = {
      requests: appRequests.length,
      browserComponentRequests: {
        count: browserComponents.length,
        outsideTheirExtension: browserComponents.filter(
          (r) => !r.url.startsWith('chrome-extension://'),
        ),
      },
      byTarget: Object.fromEntries(
        [...new Set(rec.requests.map((r) => r.target.split(' ')[0]))].map((t) => [
          t,
          rec.requests.filter((r) => r.target.startsWith(`${t} `) || r.target === t).length,
        ]),
      ),
      origins,
      external,
    };
    // The C++ engine's logic is a WebAssembly module of its own, loaded only for it (by the
    // canvas, and as bytes for Play).
    const nativeLogic = rec.requests.some((r) => /artz_logic[^/?]*\.wasm$/.test(r.url));
    report['nativeLogic'] = nativeLogic;
    report['targets'] = [...rec.sessions.values()].map((s) => `${s.type} ${s.url}`);
    report['consoleErrors'] = rec.problems;
    report['warnings'] = rec.warnings.slice(0, 50);

    failures = [
      ...failures,
      ...(nativeLogic ? [] : ["the logic is not the engine's"]),
      ...(external.length > 0 ? [`${external.length} request(s) left the app origin`] : []),
      ...(home.ok ? [] : ['context loss on Home did not recover']),
      ...(vehicle.ok ? [] : ['context loss on Vehicle did not recover']),
      ...(rec.problems.length > 0 ? [`${rec.problems.length} console error(s)/exception(s)`] : []),
    ];
    report['failures'] = failures;
    await cdp.send('Target.closeTarget', { targetId }).catch(() => undefined);
  } catch (e) {
    failures.push(`run failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    report['failures'] = failures;
    report['consoleErrors'] = rec.problems;
  } finally {
    await browser.close();
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ failures, report: OUT }, null, 2));
  return failures.length === 0 ? 0 : 1;
}

process.exitCode = await main();
