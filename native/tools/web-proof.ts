/**
 * Draws recorded scenes with the WebAssembly build in a headless browser, under the same content
 * security policy as the desktop editor, and saves the pictures.
 *
 *   node native/tools/web-proof.ts [--hardware | --app] <scene>...
 *
 * Writes native/out/pictures/<scene>.web.rgba (software graphics) or .web.gpu.rgba (real ones).
 * `--app`: in the window of the built desktop app instead (with folders of its own, so the user's
 * projects and settings stay untouched), as .app.rgba.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';

import { launchBrowser, Page } from '../../tools/golden/lib/browser.ts';
import { DESKTOP_SCRIPT_CSP } from '../../tools/golden/lib/server.ts';
import { launchDesktop, removeDir, stageExecutable } from '../../tools/perf/lib/desktop.ts';

const NATIVE = resolve(import.meta.dirname, '..');
const FOLDERS = [
  join(NATIVE, 'proofs/web'),
  join(NATIVE, 'build/web-release'),
  join(NATIVE, 'out/record'),
];
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.wasm': 'application/wasm',
};

const args = process.argv.slice(2);
const app = args.includes('--app');
const hardware = app || args.includes('--hardware');
const scenes = args.filter((a) => !a.startsWith('--'));
const server = createServer((req, res) => {
  const name = new URL(req.url ?? '/', 'http://localhost').pathname.slice(1) || 'index.html';
  const path = /^[\w.-]+$/.test(name)
    ? FOLDERS.map((f) => join(f, name)).find((p) => existsSync(p))
    : undefined;
  if (path === undefined) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[extname(path)] ?? 'application/octet-stream',
    'content-security-policy': DESKTOP_SCRIPT_CSP,
    'cache-control': 'no-store',
  });
  res.end(readFileSync(path));
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const address = server.address();
const port = typeof address === 'object' && address !== null ? address.port : 0;

/** The page the engine runs in, and how to close what was started for it. */
interface Host {
  navigate(url: string): Promise<unknown>;
  evaluate<T>(expression: string, timeoutMs?: number): Promise<T>;
  readonly version: string;
  close(): Promise<void>;
}

async function browserHost(): Promise<Host> {
  const browser = await launchBrowser(1920, 1080, undefined, {
    gl: hardware ? 'hardware' : 'swiftshader',
    text: 'desktop',
  });
  const page = await Page.open(browser.cdp, 1920, 1080);
  page.onConsole((line) => console.log(`  ${line}`));
  return {
    navigate: (url) => page.navigate(url),
    evaluate: (expression, timeoutMs) => page.evaluate(expression, timeoutMs),
    version: browser.version,
    close: () => browser.close(),
  };
}

async function appHost(): Promise<Host> {
  const work = mkdtempSync(join(tmpdir(), 'hmicraft-native-proof-'));
  const exe = stageExecutable(
    resolve(NATIVE, '../apps/editor/src-tauri/target/release/hmicraft-editor.exe'),
    work,
  );
  const desktop = await launchDesktop(exe, join(work, 'webview'), join(work, 'home'));
  const { cdp } = desktop;
  let target: string | undefined;
  for (let i = 0; i < 100 && target === undefined; i++) {
    const { targetInfos } = await cdp.send<{ targetInfos: { targetId: string; type: string }[] }>(
      'Target.getTargets',
    );
    target = targetInfos.find((t) => t.type === 'page')?.targetId;
    if (target === undefined) await new Promise((r) => setTimeout(r, 100));
  }
  const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', {
    targetId: target,
    flatten: true,
  });
  // Let the app finish its own start first, or it would cut off the visit to our page.
  for (let i = 0; i < 100; i++) {
    const r = await cdp.send<{ result: { value: boolean } }>(
      'Runtime.evaluate',
      {
        expression: "location.href !== 'about:blank' && document.readyState === 'complete'",
        returnByValue: true,
      },
      sessionId,
    );
    if (r.result.value) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  const { product } = await cdp.send<{ product: string }>('Browser.getVersion');
  return {
    navigate: (url) => cdp.send('Page.navigate', { url }, sessionId),
    evaluate: async <T>(expression: string): Promise<T> => {
      const r = await cdp.send<{ result: { value: T }; exceptionDetails?: { text: string } }>(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (r.exceptionDetails !== undefined) throw new Error(JSON.stringify(r.exceptionDetails));
      return r.result.value;
    },
    version: `HmiCraft window, ${product}`,
    close: async () => {
      await desktop.close();
      await removeDir(work);
    },
  };
}

mkdirSync(join(NATIVE, 'out/pictures'), { recursive: true });
const page = app ? await appHost() : await browserHost();
try {
  await page.navigate(`http://127.0.0.1:${port}/`);
  for (let i = 0; i < 200; i++) {
    if (await page.evaluate<boolean>('window.proof !== undefined').catch(() => false)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!(await page.evaluate<boolean>('window.proof !== undefined'))) {
    throw new Error(`The engine did not start: ${await page.evaluate<string>('location.href')}`);
  }
  const name = await page.evaluate<string>(
    `(() => { const gl = document.createElement('canvas').getContext('webgl2'); const e = gl.getExtension('WEBGL_debug_renderer_info'); return gl.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : gl.RENDERER); })()`,
  );
  console.log(`${page.version}, ${name}`);
  for (const scene of scenes) {
    const [w, h] = await page.evaluate<[number, number]>(`proof.open('${scene}.hcr')`, 60_000);
    const pixels = Buffer.from(await page.evaluate<string>('proof.picture()', 60_000), 'base64');
    const size = Buffer.alloc(8);
    size.writeInt32LE(w, 0);
    size.writeInt32LE(h, 4);
    const kind = app ? 'app' : hardware ? 'web.gpu' : 'web';
    writeFileSync(
      join(NATIVE, 'out/pictures', `${scene}.${kind}.rgba`),
      Buffer.concat([size, pixels]),
    );
    const still = await page.evaluate<number>('proof.time(0, 120)', 60_000);
    const moving = await page.evaluate<number>('proof.time(1, 60)', 120_000);
    const fresh = await page.evaluate<number>('proof.time(2, 60)', 120_000);
    const rate = hardware ? await page.evaluate<number>('proof.rate(1)', 60_000) : 0;
    const error = await page.evaluate<number>('proof.error()');
    console.log(
      `${scene.padEnd(24)} ${still.toFixed(3)} ms per frame, ${moving.toFixed(3)} ms when the 3D moves, ${fresh.toFixed(3)} ms when all changes` +
        (hardware ? `, ${rate.toFixed(0)} pictures per second` : '') +
        (error !== 0 ? `, OpenGL error 0x${error.toString(16)}` : ''),
    );
  }
} finally {
  await page.close();
  server.closeAllConnections();
  server.close();
}
