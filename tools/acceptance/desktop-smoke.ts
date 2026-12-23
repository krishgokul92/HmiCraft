/**
 * Desktop app smoke test (09 § 9.5 "App smoke": launch, open sample, play, save, preview server
 * on/off; 10 § 10.3 "smoke tests pass on each" platform).
 *
 * **Windows.** Launches the built app with WebView2's DevTools port open
 * (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>`) and a scratch WebView2
 * profile (`WEBVIEW2_USER_DATA_FOLDER`, so the recent-projects list and settings of a real
 * installation are untouched), and drives the editor page over the DevTools Protocol with the
 * golden-image client (`tools/golden/lib/browser.ts`). It checks, in order:
 *
 * 1. Launch: the start page appears; the app process listens on no TCP port (the preview server
 *    is off by default, 09 § 9.7).
 * 2. About HmiCraft shows this version and the license files installed with the app (09 § 9.8).
 * 3. Open sample copies the golden demo into its folder (`samples/DriveDemo`) and opens
 *    it: every asset arrives byte for byte, and no error is shown.
 * 4. Play runs the demo: the status says Running for 3 s and the Play view is not blank; Stop.
 * 5. Save: a layer nudged 1 px and saved changes exactly one document on disk; nudging back and
 *    saving restores it byte for byte (deterministic save, 04 § 4.4).
 * 6. Preview on/off: sharing on this computer only answers 403 without the token and the player
 *    page with it; Stop sharing closes the port (the app listens on nothing again).
 * 7. Claude link (11): Connect Claude → Start listens on loopback only; requests without the
 *    token, from web pages or for another host are refused; a client can initialize, list the
 *    tools, take a screenshot, edit (one Undo step) and undo; "Look only" refuses edits; Stop
 *    closes the port.
 * 8. Claude panel (11 § 11.7): ✳ Claude shows the panel; the page itself cannot reach the Claude
 *    API (its CSP), and the app still listens on nothing. Nothing is sent and no key is touched.
 * 9. HmiCraft Player (Docs/plans/native-engine.md, stage 6): Play › Play in a Windows program
 *    starts the program on the demo, and it keeps running; File › Deploy › Windows writes the
 *    program, the package, its settings and the licenses into a folder (debug builds take the
 *    folder from `HMICRAFT_TEST_DEPLOY_FOLDER`, as no test can use the folder dialog), and the
 *    program deployed there plays 60 pictures; File › Deploy › QNX (cluster) writes an
 *    integration kit (Docs/plans/deployment-and-can.md § 3) into `<folder>-kit`, with the
 *    engine in source, the template app, the brief and a reference frame per screen. A release
 *    build shows the dialog, so there the deploys are left out. Skipped where the app was built
 *    without the program (`native/tools/player-exe.mjs`).
 * 10. Recent projects: after File › Close project the start page has a card for the demo with its
 *    thumbnail.
 *
 * Usage (after `tauri build`, or `npx tauri build --debug --no-bundle` in apps/editor):
 *
 *   node --experimental-strip-types tools/acceptance/desktop-smoke.ts [--app <exe>] [--port <n>]
 *
 * `--app` defaults to the newer `hmicraft-editor.exe` of the release and debug target folders
 * (`CARGO_TARGET_DIR` or `apps/editor/src-tauri/target`). The app
 * keeps its files in a scratch folder (`HMICRAFT_HOME`), so nothing of the user's is read or
 * changed. The report goes to `tools/acceptance/dist/desktop-smoke.json` (with a
 * screenshot when a step fails); the exit code is non-zero when a check fails.
 *
 * **Other platforms** (not automated yet). macOS: WKWebView has no DevTools Protocol and no
 * WebDriver for apps, so this list is a manual release step there (09 § 9.5: "macOS CI where
 * available, otherwise manual per release"). Linux: the same steps through `tauri-driver` with
 * `WebKitWebDriver` (`webkit2gtk-driver`) under Xvfb: WebDriver `execute/sync` runs the same DOM
 * expressions as `ev()` below, and `listeningPorts` would use `ss -ltnp`. Both use the installers
 * that CI builds (.github/workflows/ci.yml, job `installers`).
 */
import { spawn, spawnSync, execFileSync, type ChildProcess } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Cdp, withTimeout } from '../golden/lib/browser.ts';
import { decodePng, type Rgba } from '../golden/lib/images.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const TAURI = join(REPO, 'apps', 'editor', 'src-tauri');
const OUT = join(HERE, 'dist');
const CONF = JSON.parse(readFileSync(join(TAURI, 'tauri.conf.json'), 'utf8')) as {
  identifier: string;
  version: string;
};

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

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

function check(ok: boolean, what: string): void {
  if (!ok) throw new Error(`Check failed: ${what}`);
}

/** The app built last: a release build may be older than the code under test. */
function defaultApp(): string {
  const exe = process.platform === 'win32' ? 'hmicraft-editor.exe' : 'hmicraft-editor';
  const target = process.env['CARGO_TARGET_DIR'] || join(TAURI, 'target');
  const built = ['release', 'debug']
    .map((profile) => join(target, profile, exe))
    .filter((path) => existsSync(path))
    .sort((x, y) => statSync(y).mtimeMs - statSync(x).mtimeMs);
  if (built[0] === undefined)
    throw new Error(`No built app in ${target}; build it first or pass --app <exe>`);
  return built[0];
}

/** Whether two paths name one folder (real paths: the app reports canonical ones). */
const samePath = (a: string, b: string): boolean => {
  const real = (p: string): string => {
    try {
      return realpathSync.native(p);
    } catch {
      return p;
    }
  };
  const norm = (p: string) => real(p).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32'
    ? norm(a).toLowerCase() === norm(b).toLowerCase()
    : norm(a) === norm(b);
};

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** TCP ports the process listens on (Windows `netstat`; the state column is localized). */
function listeningPorts(pid: number): number[] {
  const out = execFileSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8' });
  const ports = new Set<number>();
  for (const line of out.split(/\r?\n/)) {
    const [proto, local, foreign, , owner] = line.trim().split(/\s+/);
    // A listening socket has no remote end: `0.0.0.0:0` or `[::]:0`.
    if (proto !== 'TCP' || owner === undefined || !foreign?.endsWith(':0')) continue;
    if (Number(owner) !== pid) continue;
    ports.add(Number(local?.slice(local.lastIndexOf(':') + 1)));
  }
  return [...ports].sort((a, b) => a - b);
}

/** Ids of the processes named `name` that `parent` started. */
function childProcesses(parent: number, name: string): number[] {
  const out = execFileSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      `Get-CimInstance Win32_Process -Filter "ParentProcessId=${parent} AND Name='${name}'" | ForEach-Object { $_.ProcessId }`,
    ],
    { encoding: 'utf8' },
  );
  return out
    .split(/\r?\n/)
    .map((l) => Number(l.trim()))
    .filter((n) => n > 0);
}

/** Every file under `root` (forward-slash relative path → bytes), `.hmicraft/` left out. */
function snapshot(root: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name);
      const rel = relative(root, path).replace(/\\/g, '/');
      if (rel === '.hmicraft') continue;
      if (e.isDirectory()) walk(path);
      else if (e.isFile()) out.set(rel, readFileSync(path));
    }
  };
  walk(root);
  return out;
}

function changed(a: Map<string, Buffer>, b: Map<string, Buffer>): string[] {
  const keys = new Set([...a.keys(), ...b.keys()]);
  return [...keys].filter((k) => !(a.get(k)?.equals(b.get(k) ?? Buffer.alloc(0)) ?? false));
}

/** Share of pixels that differ clearly from the most common color (0 for a blank image). */
function richness(img: Rgba): number {
  const counts = new Map<number, number>();
  for (let i = 0; i < img.data.length; i += 4) {
    const key =
      ((img.data[i] as number) >> 3) * 1024 +
      ((img.data[i + 1] as number) >> 3) * 32 +
      ((img.data[i + 2] as number) >> 3);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const n = img.width * img.height;
  return n === 0 ? 0 : 1 - Math.max(0, ...counts.values()) / n;
}

function removeDir(dir: string): Promise<void> {
  // WebView2 keeps file locks for a while after the app exits.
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
    throw new Error(`Could not delete ${dir}`);
  })();
}

function stopApp(proc: ChildProcess): Promise<void> {
  return (async () => {
    if (proc.exitCode !== null || proc.pid === undefined) return;
    // A close request first (WM_CLOSE: everything is saved), then a forced stop of the tree.
    spawn('taskkill', ['/pid', String(proc.pid)], { stdio: 'ignore' });
    for (let i = 0; i < 100 && proc.exitCode === null; i++) await sleep(100);
    if (proc.exitCode === null) {
      spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
      for (let i = 0; i < 50 && proc.exitCode === null; i++) await sleep(100);
    }
  })();
}

interface Step {
  name: string;
  ok: boolean;
  ms: number;
  details?: unknown;
  error?: string;
}

async function main(): Promise<number> {
  if (process.platform !== 'win32') {
    console.error(
      'The desktop smoke test drives WebView2 and runs on Windows; see the file comment for macOS and Linux.',
    );
    return 1;
  }
  const app = option('--app') ?? defaultApp();
  const port = Number(option('--port') ?? (await freePort()));
  mkdirSync(OUT, { recursive: true });
  const profile = mkdtempSync(join(process.env['RUNNER_TEMP'] || tmpdir(), 'hmicraft-smoke-'));
  // Everything the app stores (recent projects, the sample's copy, the Claude link's token) goes
  // here, so the run never touches what belongs to the user.
  const home = join(profile, 'hmicraft-home');
  const deployed = join(profile, 'deploy');
  const sample = join(home, 'samples', 'DriveDemo');
  const steps: Step[] = [];
  const problems: string[] = [];
  const report: Record<string, unknown> = {
    app,
    version: CONF.version,
    startedAt: new Date().toISOString(),
    steps,
    problems,
  };

  const started = Date.now();
  const proc = spawn(app, [], {
    env: {
      ...process.env,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
      WEBVIEW2_USER_DATA_FOLDER: profile,
      HMICRAFT_HOME: home,
      HMICRAFT_TEST_DEPLOY_FOLDER: deployed,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let appLog = '';
  proc.stdout?.on('data', (c: Buffer) => (appLog += c.toString()));
  proc.stderr?.on('data', (c: Buffer) => (appLog += c.toString()));
  const pid = proc.pid ?? -1;

  let cdp: Cdp | null = null;
  let sid = '';
  const ev = async <T>(expression: string): Promise<T> => {
    if (cdp === null) throw new Error('Not connected');
    const r = await withTimeout(
      cdp.send<{
        result: { value?: unknown };
        exceptionDetails?: { text?: string; exception?: { description?: string } };
      }>('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sid),
      30_000,
      'Runtime.evaluate',
    );
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(d.exception?.description ?? d.text ?? 'Evaluation failed');
    }
    return r.result.value as T;
  };
  /** Clicks the enabled button named `name` (aria-label, else text) inside `within`. */
  const clickButton = (name: string, within = 'body'): Promise<boolean> =>
    ev<boolean>(`(() => {
      const root = document.querySelector(${JSON.stringify(within)});
      const b = [...(root?.querySelectorAll('button') ?? [])].find((b) =>
        (b.getAttribute('aria-label') ?? b.textContent ?? '').trim() === ${JSON.stringify(name)});
      if (!b || b.disabled) return false;
      b.click();
      return true;
    })()`);
  /** Types into a field and leaves it: a typed value counts from then on. */
  const fill = (selector: string, value: string): Promise<void> =>
    ev<void>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    })()`);
  const key = async (k: string, code: number): Promise<void> => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await cdp!.send(
        'Input.dispatchKeyEvent',
        { type, key: k, code: k, windowsVirtualKeyCode: code },
        sid,
      );
    }
  };
  const saveEnabled = (): Promise<boolean> =>
    ev<boolean>(`!document.querySelector('button[title^="Save"]').disabled`);
  const shot = async (selector: string): Promise<Rgba> => {
    const r = await ev<{ x: number; y: number; width: number; height: number }>(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
    })()`);
    const { data } = await cdp!.send<{ data: string }>(
      'Page.captureScreenshot',
      { format: 'png', clip: { ...r, scale: 1 }, fromSurface: true },
      sid,
    );
    return decodePng(Buffer.from(data, 'base64'));
  };

  const step = async (name: string, run: () => Promise<unknown>): Promise<void> => {
    const t = Date.now();
    try {
      const details = await run();
      steps.push({ name, ok: true, ms: Date.now() - t, ...(details ? { details } : {}) });
      console.log(`ok   ${name} (${Date.now() - t} ms)`);
    } catch (e) {
      steps.push({ name, ok: false, ms: Date.now() - t, error: String(e) });
      console.log(`FAIL ${name}: ${String(e)}`);
      throw e;
    }
  };

  let sampleRoot = sample;
  try {
    await step('launch', async () => {
      const version = await waitFor('the WebView2 DevTools port', 90_000, async () => {
        if (proc.exitCode !== null)
          throw new Error(`The app exited (${proc.exitCode}):\n${appLog}`);
        const r = await fetch(`http://127.0.0.1:${port}/json/version`);
        return r.ok
          ? ((await r.json()) as { webSocketDebuggerUrl: string; Browser: string })
          : null;
      });
      cdp = await Cdp.connect(version.webSocketDebuggerUrl);
      const page = await waitFor('the editor page', 60_000, async () => {
        const { targetInfos } = await cdp!.send<{
          targetInfos: { targetId: string; type: string; url: string }[];
        }>('Target.getTargets');
        return targetInfos.find(
          (t) =>
            t.type === 'page' && /^(https?:\/\/tauri\.localhost|tauri:\/\/localhost)/.test(t.url),
        );
      });
      ({ sessionId: sid } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', {
        targetId: page.targetId,
        flatten: true,
      }));
      cdp.on('Runtime.exceptionThrown', (p, s) => {
        if (s !== sid) return;
        const d = p['exceptionDetails'] as { text?: string; exception?: { description?: string } };
        problems.push(`exception: ${d.exception?.description ?? d.text ?? ''}`);
      });
      cdp.on('Runtime.consoleAPICalled', (p, s) => {
        if (s !== sid || p['type'] !== 'error') return;
        const a = (p['args'] as { value?: unknown; description?: string }[] | undefined) ?? [];
        problems.push(`console.error: ${a.map((x) => String(x.value ?? x.description)).join(' ')}`);
      });
      await cdp.send('Runtime.enable', {}, sid);
      await cdp.send('Page.enable', {}, sid);
      const startPage = () =>
        waitFor('the start page', 60_000, () =>
          ev<boolean>(
            `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Samples')`,
          ),
        );
      await startPage();
      const listening = listeningPorts(pid);
      check(
        listening.length === 0,
        `the app listens on no port at launch (got ${listening.join(', ')})`,
      );
      return { browser: version.Browser, startPageMs: Date.now() - started, pid };
    });

    await step('about and licenses', async () => {
      check(await clickButton('About', '.home-side'), 'the About button exists');
      check(await clickButton('Licenses', '[role=dialog]'), 'the Licenses tab');
      await waitFor('the license list', 15_000, () => clickButton('Full text', '[role=dialog]'));
      const text = await ev<string>(`document.querySelector('.license-text').textContent`);
      const dialog = await ev<string>(`document.querySelector('[role=dialog]').textContent`);
      check(dialog.includes(`Version ${CONF.version}`), `About shows version ${CONF.version}`);
      check(
        text === readFileSync(join(REPO, 'THIRD_PARTY_NOTICES.md'), 'utf8'),
        'the installed THIRD_PARTY_NOTICES.md is the repository one',
      );
      check(await clickButton('Inter font license', '[role=dialog]'), 'the Inter license');
      const ofl = await ev<string>(`document.querySelector('.license-text').textContent`);
      check(ofl.includes('SIL OPEN FONT LICENSE'), 'the Inter license text');
      check(await clickButton('HmiCraft license', '[role=dialog]'), "HmiCraft's own license");
      const own = await ev<string>(`document.querySelector('.license-text').textContent`);
      check(
        own === readFileSync(join(REPO, 'LICENSE'), 'utf8'),
        'the installed license is the repository LICENSE',
      );
      check(await clickButton('Close', '[role=dialog]'), 'closing About');
    });

    await step('open sample', async () => {
      const t = Date.now();
      check(await clickButton('Samples', '.home-side'), 'the Samples page');
      await waitFor('the Open sample button', 10_000, () => clickButton('Open sample'));
      await waitFor('the workbench', 120_000, async () => {
        const alert = await ev<string | null>(
          `document.querySelector('.start-page [role=alert]')?.textContent ?? null`,
        );
        if (alert) throw new Error(alert);
        return ev<boolean>(`!!document.querySelector('[role=toolbar][aria-label="Main toolbar"]')`);
      });
      const openMs = Date.now() - t;
      sampleRoot = await ev<string>(`document.querySelector('.title-bar-title').title`);
      const name = await ev<string>(`document.querySelector('.title-bar-title').textContent`);
      check(samePath(sampleRoot, sample), `the sample opens from ${sample} (got ${sampleRoot})`);
      check(name.includes('Drive Demo'), `the project is the Drive Demo (got ${name})`);
      const files = snapshot(sample);
      const source = join(REPO, 'samples', 'drive-demo');
      for (const rel of [
        'project.hmc.json',
        'screens/home.screen.json',
        'assets/models/car.glb',
        'assets/environments/studio.hdr',
        'assets/data/drive-cycle.csv',
        'assets/fonts/InterVariable.woff2',
      ]) {
        check(files.get(rel)?.equals(readFileSync(join(source, rel))) ?? false, `${rel} copied`);
      }
      // The canvas is drawn by the chosen engine: the native one asks WebGL for no depth, stencil
      // or multisampling of its own (it smooths edges itself).
      const canvas = await waitFor('the canvas', 30_000, () =>
        ev<{ antialias: boolean; stencil: boolean } | null>(`(() => {
          for (const c of document.querySelectorAll('canvas')) {
            const gl = c.getContext('webgl2');
            if (gl) { const a = gl.getContextAttributes(); return { antialias: a.antialias, stencil: a.stencil }; }
          }
          return null;
        })()`),
      );
      const native = !canvas.antialias && !canvas.stencil;
      check(native, 'the canvas is drawn by the engine');
      // The C++ engine's logic is a WebAssembly module of its own, loaded only for it.
      const logicLoaded = (): Promise<boolean> =>
        ev<boolean>(
          `performance.getEntriesByType('resource').some((e) => /artz_logic[^/]*\\.wasm/.test(e.name))`,
        );
      const logic = await waitFor('the logic module', 30_000, logicLoaded).catch(() => false);
      check(logic, "the logic is the engine's");
      return { openMs, files: files.size, nativeCanvas: native, nativeLogic: logic };
    });

    await step('play', async () => {
      check(
        await ev<boolean>(`(() => {
          const b = document.querySelector('button.play-btn:not(.stop):not(.secondary)');
          if (!b) return false;
          b.click();
          return true;
        })()`),
        'the Play button',
      );
      await waitFor('Play running', 90_000, async () => {
        const s = await ev<string>(`document.querySelector('.play-status')?.textContent ?? ''`);
        if (s.startsWith('Failed')) throw new Error(s);
        return s === 'Running';
      });
      await sleep(3000);
      const status = await ev<string>(`document.querySelector('.play-status')?.textContent ?? ''`);
      check(status === 'Running', `Play is still running after 3 s (${status})`);
      check(!(await ev<boolean>(`!!document.querySelector('.play-alert')`)), 'Play responds');
      const rich = richness(await shot('.play-stage'));
      check(rich > 0.01, `the Play view shows the prototype (richness ${rich.toFixed(3)})`);
      check(await clickButton('Stop', '.toolbar'), 'the Stop button');
      await waitFor('Play stopped', 30_000, () =>
        ev<boolean>(`!document.querySelector('button.play-btn.stop')`),
      );
      return { richness: rich };
    });

    await step('save', async () => {
      const before = snapshot(sample);
      check(!(await saveEnabled()), 'nothing to save after opening');
      // Select a layer and nudge it 1 px (07 § 7.3); some layers are placed by a stack, so try a few.
      const rows = await ev<number>(
        `document.querySelectorAll('[role=tree][aria-label=Layers] [role=treeitem]').length`,
      );
      let row = 1;
      for (; row < Math.min(rows, 12); row++) {
        await ev(
          `document.querySelectorAll('[role=tree][aria-label=Layers] [role=treeitem]')[${row}].click()`,
        );
        await key('ArrowRight', 39);
        if (await waitFor('a change', 2000, saveEnabled).catch(() => false)) break;
      }
      check(row < Math.min(rows, 12), 'a layer could be nudged');
      check(await clickButton('Save', '.toolbar'), 'the Save button');
      await waitFor('the save', 15_000, async () => !(await saveEnabled()));
      const saved = snapshot(sample);
      const diff = changed(before, saved);
      check(
        diff.length === 1 && diff[0]!.endsWith('.json'),
        `one document saved (${diff.join(', ')})`,
      );
      await key('ArrowLeft', 37);
      await waitFor('the change back', 5000, saveEnabled);
      check(await clickButton('Save', '.toolbar'), 'the Save button');
      await waitFor('the second save', 15_000, async () => !(await saveEnabled()));
      const restored = changed(before, snapshot(sample));
      check(
        restored.length === 0,
        `nudging back restores the file byte for byte (${restored.join(', ')})`,
      );
      return { document: diff[0], layerRow: row };
    });

    await step('preview on and off', async () => {
      check(await clickButton('Preview on device'), 'the Preview on device button');
      await waitFor('the interfaces', 15_000, () =>
        ev<boolean>(
          `[...(document.querySelector('select[aria-label="Network interface"]')?.options ?? [])].some((o) => o.value === '127.0.0.1')`,
        ),
      );
      const previewPort = await freePort();
      await ev(`(() => {
        const el = document.querySelector('select[aria-label="Network interface"]');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, '127.0.0.1');
        el.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      await fill('input[aria-label="Port"]', String(previewPort));
      check(await clickButton('Start sharing', '[role=dialog]'), 'the Start sharing button');
      const url = await waitFor('the preview link', 30_000, () =>
        ev<string | null>(`document.querySelector('code.preview-url')?.textContent ?? null`),
      );
      const link = new URL(url);
      check(
        link.hostname === '127.0.0.1' && Number(link.port) === previewPort,
        `bound as chosen (${url})`,
      );
      check(
        listeningPorts(pid).join() === String(previewPort),
        `the app listens on the preview port only (${listeningPorts(pid).join(', ')})`,
      );
      const noToken = await fetch(`${link.origin}/`);
      check(noToken.status === 403, `no token: 403 (got ${noToken.status})`);
      const page = await waitFor('the player page', 30_000, async () => {
        const r = await fetch(url);
        return r.status === 200 ? r : null;
      });
      check(/text\/html/.test(page.headers.get('content-type') ?? ''), 'the player page is HTML');
      check(await clickButton('Stop sharing', '[role=dialog]'), 'the Stop sharing button');
      await waitFor('sharing to stop', 15_000, async () => listeningPorts(pid).length === 0);
      const refused = await fetch(url).then(
        () => false,
        () => true,
      );
      check(refused, 'the stopped server refuses connections');
      check(await clickButton('Close', '[role=dialog]'), 'closing the dialog');
      return { url: url.replace(/t=[^&]+/, 't=…') };
    });

    await step('claude link', async () => {
      const before = snapshot(sample);
      check(await clickButton('Connect Claude'), 'the Connect Claude button');
      const agentPort = await freePort();
      await fill('.agent-dialog input[aria-label="Port"]', String(agentPort));
      check(await clickButton('Start', '[role=dialog]'), 'the Start button');
      await waitFor('the server', 15_000, async () => listeningPorts(pid).includes(agentPort));
      check(
        listeningPorts(pid).join() === String(agentPort),
        `the app listens on the link's port only (${listeningPorts(pid).join(', ')})`,
      );
      check(await clickButton('Set up this project folder', '[role=dialog]'), 'the setup button');
      const config = await waitFor('.mcp.json', 10_000, async () =>
        existsSync(join(sample, '.mcp.json'))
          ? readFileSync(join(sample, '.mcp.json'), 'utf8')
          : null,
      );
      const { url, headers } = (
        JSON.parse(config) as {
          mcpServers: { hmicraft: { url: string; headers: Record<string, string> } };
        }
      ).mcpServers.hmicraft;
      check(url === `http://127.0.0.1:${agentPort}/mcp`, `loopback address (${url})`);
      check(
        readFileSync(join(sample, '.gitignore'), 'utf8').split('\n').includes('.mcp.json'),
        '.mcp.json is ignored by Git',
      );
      // node:http, not fetch: it may set Host and Origin.
      const post = (
        body: unknown,
        extra: Record<string, string | null> = {},
      ): Promise<{ status: number; text: string }> =>
        new Promise((resolve, reject) => {
          const all = { ...headers, 'content-type': 'application/json', ...extra };
          const h = Object.fromEntries(
            Object.entries(all).filter((e): e is [string, string] => e[1] !== null),
          );
          const req = httpRequest(url, { method: 'POST', headers: h }, (res) => {
            const parts: Buffer[] = [];
            res.on('data', (c: Buffer) => parts.push(c));
            res.on('end', () =>
              resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }),
            );
          });
          req.on('error', reject);
          req.end(JSON.stringify(body));
        });
      const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
      for (const [what, extra, expected] of [
        ['no token', { Authorization: null }, 401],
        ['a wrong token', { Authorization: 'Bearer wrong' }, 401],
        ['a web page', { Origin: 'https://example.com' }, 403],
        ['another host', { Host: `evil.example:${agentPort}` }, 403],
        ['the right token', {}, 200],
      ] as const) {
        const { status } = await post(ping, extra);
        check(status === expected, `${what}: ${expected} (got ${status})`);
      }
      const rpc = async (method: string, params: object): Promise<Record<string, unknown>> => {
        const { text } = await post({ jsonrpc: '2.0', id: 1, method, params });
        return (JSON.parse(text) as { result: Record<string, unknown> }).result;
      };
      type Content = { type: string; text?: string; data?: string; mimeType?: string }[];
      const call = async (
        name: string,
        args: object = {},
      ): Promise<{ ok: boolean; text: string; image: Rgba | null }> => {
        const r = (await rpc('tools/call', { name, arguments: args })) as {
          content: Content;
          isError?: boolean;
        };
        const png = r.content.find((c) => c.mimeType === 'image/png')?.data;
        return {
          ok: r.isError !== true,
          text: r.content.map((c) => c.text ?? '').join('\n'),
          image: png === undefined ? null : decodePng(Buffer.from(png, 'base64')),
        };
      };
      const init = await rpc('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'desktop-smoke', version: '1' },
      });
      check(init['protocolVersion'] === '2025-11-25', 'the protocol revision');
      const { tools } = (await rpc('tools/list', {})) as unknown as { tools: { name: string }[] };
      check((await call('get_project')).text.includes('# Drive Demo'), 'get_project');
      const picture = await call('screenshot', { doc: 'Vehicle' });
      const rich = picture.image === null ? 0 : richness(picture.image);
      check(rich > 0.05, `the screenshot shows the screen (richness ${rich.toFixed(3)})`);
      const play = await call('play', { steps: [{ do: 'wait', ms: 1000 }] });
      check(play.ok && play.text.includes('scr_home@0'), `a Play run (${play.text})`);
      const edit = {
        label: 'Smoke test',
        operations: [{ op: 'set_props', doc: 'Home', node: 'gauge', props: { opacity: 0.5 } }],
      };
      const edited = await call('edit_project', edit);
      check(edited.ok, `an edit (${edited.text})`);
      await waitFor('the unsaved change', 5000, saveEnabled);
      check((await call('undo')).ok, 'undo');
      await ev(`document.querySelector('.agent-access input[type=radio]').click()`);
      const refused = await call('edit_project', edit);
      check(!refused.ok && refused.text.includes('look only'), 'Look only refuses edits');
      check(!(await saveEnabled()), 'nothing is left to save');
      check(await clickButton('Stop', '[role=dialog]'), 'the Stop button');
      await waitFor('the link to stop', 15_000, async () => listeningPorts(pid).length === 0);
      check(await clickButton('Close', '[role=dialog]'), 'closing the dialog');
      const files = changed(before, snapshot(sample));
      check(
        files.sort().join() === '.gitignore,.mcp.json',
        `only the setup files were written (${files.join(', ')})`,
      );
      return { tools: tools.length, richness: rich };
    });

    await step('claude panel', async () => {
      check(await clickButton('Claude'), 'the Claude button');
      // Without a key the panel asks for one; a key of this computer's user shows the chat.
      await waitFor('the panel', 15_000, () =>
        ev<boolean>(`!!document.querySelector('.chat-panel .chat-setup, .chat-panel .chat-log')`),
      );
      const blocked = await ev<string>(`new Promise((done) => {
        document.addEventListener('securitypolicyviolation', (e) => done(e.effectiveDirective), {
          once: true,
        });
        fetch('https://api.anthropic.com/v1/models').then(() => done('not blocked'), () => {});
        setTimeout(() => done('no violation'), 5000);
      })`);
      check(blocked === 'connect-src', `the page cannot reach the API itself (${blocked})`);
      check(listeningPorts(pid).length === 0, 'the app listens on nothing');
      return { blocked };
    });

    await step('hmicraft player', async () => {
      const present = await ev<[boolean, boolean]>(
        `window.__TAURI_INTERNALS__.invoke('native_available')`,
      );
      if (!present[1]) return { skipped: 'the app was built without HmiCraft Player' };
      check(await clickButton('Play', '.menu-bar'), 'the Play menu');
      await waitFor('Play › Play in a Windows program', 10_000, () =>
        clickButton('Play in a Windows program', '.menu-bar [role=menu]'),
      );
      const players = await waitFor('HmiCraft Player started', 120_000, () => {
        const ids = childProcesses(pid, 'HmiCraftPlayer.exe');
        return Promise.resolve(ids.length > 0 ? ids : null);
      });
      await sleep(3000);
      check(
        childProcesses(pid, 'HmiCraftPlayer.exe').length === 1,
        'HmiCraft Player still runs after 3 s',
      );
      await ev(`window.__TAURI_INTERNALS__.invoke('native_stop')`);
      await waitFor('HmiCraft Player stopped', 10_000, () =>
        Promise.resolve(childProcesses(pid, 'HmiCraftPlayer.exe').length === 0),
      );
      // Only a debug build takes the deploy folder from the test; a release build asks with the
      // folder dialog, which no test can use.
      if (!/[\\/]debug[\\/][^\\/]+$/.test(app)) {
        return { players, deploy: 'left out: a release build asks for the folder' };
      }

      check(await clickButton('File', '.menu-bar'), 'the File menu');
      await waitFor('File › Deploy', 10_000, () => clickButton('Deploy', '.menu-bar [role=menu]'));
      await waitFor('Deploy › Windows…', 10_000, () =>
        clickButton('Windows…', '.menu-bar [role=menu]'),
      );
      await waitFor('the deploy dialog', 10_000, () =>
        clickButton('Deploy to folder…', '[role=dialog]'),
      );
      const done = await waitFor('the deploy', 180_000, async () => {
        const s = await ev<{ text: string; error: boolean }>(`(() => {
          const alert = document.querySelector('[role=dialog] [role=alert]');
          const status = document.querySelector('[role=dialog] [role=status]');
          return { text: (alert ?? status)?.textContent ?? '', error: alert !== null };
        })()`);
        if (s.error) throw new Error(s.text);
        return s.text.startsWith('Deployed') ? s.text : null;
      });
      check(await clickButton('Done', '[role=dialog]'), 'the Done button');
      const files = readdirSync(deployed).sort();
      for (const f of ['project.hcpkg', 'player.cfg', 'NOTICES.txt', 'licenses']) {
        check(files.includes(f), `the deploy has ${f}`);
      }
      const exe = files.find((f) => f.endsWith('.exe'));
      check(exe !== undefined, 'the deploy has the program');
      check(
        readdirSync(join(deployed, 'licenses')).includes('freetype.txt'),
        'the deploy has the licenses',
      );
      // The deployed program plays on its own, as on another PC.
      const run = spawnSync(join(deployed, exe!), ['--frames', '60', '--quiet'], {
        encoding: 'utf8',
        timeout: 120_000,
      });
      check(run.status === 0, `the deployed program plays (exit ${run.status}: ${run.stderr})`);

      // An integration kit for QNX, into a folder of its own.
      check(await clickButton('File', '.menu-bar'), 'the File menu');
      await waitFor('File › Deploy', 10_000, () => clickButton('Deploy', '.menu-bar [role=menu]'));
      await waitFor('Deploy › QNX (cluster)…', 10_000, () =>
        clickButton('QNX (cluster)…', '.menu-bar [role=menu]'),
      );
      await waitFor('the deploy dialog for a kit', 10_000, () =>
        clickButton('Deploy to folder…', '[role=dialog]'),
      );
      const kitDone = await waitFor('the kit', 300_000, async () => {
        const s = await ev<{ text: string; error: boolean }>(`(() => {
          const alert = document.querySelector('[role=dialog] [role=alert]');
          const status = document.querySelector('[role=dialog] [role=status]');
          return { text: (alert ?? status)?.textContent ?? '', error: alert !== null };
        })()`);
        if (s.error) throw new Error(s.text);
        return s.text.startsWith('Deployed the kit') ? s.text : null;
      });
      check(await clickButton('Done', '[role=dialog]'), 'the Done button');
      const kit = `${deployed}-kit`;
      for (const f of [
        'README.md',
        'AGENTS.md',
        'CLAUDE.md',
        'CMakeLists.txt',
        'include/artz_engine.h',
        'engine/CMakeLists.txt',
        'app/platform.h',
        'app/windows/platform_windows.cpp',
        'data/app.cfg',
        'data/check/frames.txt',
      ]) {
        check(existsSync(join(kit, f)), `the kit has ${f}`);
      }
      const frames = readdirSync(join(kit, 'data/check')).filter((f) => f.endsWith('.png'));
      const listed = readFileSync(join(kit, 'data/check/frames.txt'), 'utf8')
        .split('\n')
        .filter((l) => l.startsWith('frame ')).length;
      check(
        frames.length === listed && listed > 0,
        `a reference frame per screen (${frames.length} of ${listed})`,
      );
      return { players, done, files, kit: kitDone, frames: frames.length };
    });

    await step('recent projects', async () => {
      // The project has a picture by now, or gets it while it closes.
      check(await clickButton('File', '.menu-bar'), 'the File menu');
      await waitFor('File › Close project', 10_000, () =>
        clickButton('Close project', '.menu-bar [role=menu]'),
      );
      const card = await waitFor('the project card with its picture', 30_000, () =>
        ev<{ path: string; text: string } | null>(`(() => {
          const b = document.querySelector('.recent .project-open');
          const img = b?.querySelector('img');
          return img && img.complete && img.naturalWidth > 100
            ? { path: b.title, text: b.textContent }
            : null;
        })()`),
      );
      check(samePath(card.path, sample), `the card opens ${sample} (got ${card.path})`);
      check(card.text.includes('Drive Demo'), `the card names the project (got ${card.text})`);
      return card;
    });
  } catch {
    if (cdp !== null && sid !== '') {
      try {
        const { data } = await (cdp as Cdp).send<{ data: string }>(
          'Page.captureScreenshot',
          { format: 'png' },
          sid,
        );
        writeFileSync(join(OUT, 'desktop-smoke-failure.png'), Buffer.from(data, 'base64'));
      } catch {
        // no screenshot
      }
    }
  } finally {
    (cdp as Cdp | null)?.close();
    await stopApp(proc);
    await removeDir(profile).catch((e: unknown) => problems.push(String(e)));
  }

  const ok = steps.length === 10 && steps.every((s) => s.ok);
  report['ok'] = ok;
  report['sampleRoot'] = sampleRoot;
  report['appLog'] = appLog.slice(-4000);
  writeFileSync(join(OUT, 'desktop-smoke.json'), `${JSON.stringify(report, null, 2)}\n`);
  if (problems.length > 0) console.log(`Page problems:\n  ${problems.join('\n  ')}`);
  console.log(ok ? 'Desktop smoke test passed.' : 'Desktop smoke test FAILED.');
  return ok ? 0 : 1;
}

process.exitCode = await main();
