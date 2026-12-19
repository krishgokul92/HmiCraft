/**
 * Packs projects inside a headless browser, under the desktop editor's content security policy, and
 * compares the packages with those that Node made (native/out/packages, package-proof.mts).
 *
 *   node native/tools/browser-pack.ts <name>=<folder>...
 *
 * Packages that differ, or that only a browser can make, go to native/out/browser-packages/.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative, resolve, sep } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';

import { launchBrowser, Page } from '../../tools/golden/lib/browser.ts';
import { DESKTOP_SCRIPT_CSP } from '../../tools/golden/lib/server.ts';

const REPO = resolve(import.meta.dirname, '../..');
const PAGE = join(REPO, 'native/out/deploy-page');
const NODE_PACKAGES = join(REPO, 'native/out/packages');
const OUT = join(REPO, 'native/out/browser-packages');
const FONT = join(REPO, 'packages/std-library/assets/fonts/InterVariable.woff2');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
};

const projects = new Map(
  process.argv.slice(2).map((a) => {
    const i = a.indexOf('=');
    return [a.slice(0, i), resolve(a.slice(i + 1))] as const;
  }),
);

const vite = join(REPO, 'apps/editor/node_modules/vite/bin/vite.js');
const config = join(REPO, 'native/proofs/deploy/vite.config.ts');
const built = spawnSync(process.execPath, [vite, 'build', '--config', config], {
  cwd: REPO,
  stdio: 'inherit',
});
if (built.status !== 0) process.exit(1);
mkdirSync(OUT, { recursive: true });

function documents(folder: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      if (name.startsWith('.')) continue;
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.json')) {
        const rel = relative(folder, path).split(sep).join('/');
        out.push({ path: rel, text: readFileSync(path, 'utf8') });
      }
    }
  };
  walk(folder);
  return out;
}

/** A file of a project, or the one its fixture links to. */
function projectFile(folder: string, path: string): string {
  const fixture = join(folder, 'fixture.json');
  const links = existsSync(fixture)
    ? (JSON.parse(readFileSync(fixture, 'utf8')) as { links?: Record<string, string> }).links
    : undefined;
  return links?.[path] === undefined ? join(folder, path) : join(REPO, links[path]);
}

const results = new Map<string, Buffer>();
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
  const [, kind = '', name = '', ...rest] = path.split('/');
  const folder = projects.get(name);
  const send = (body: Buffer | string, type = 'application/octet-stream'): void => {
    res.writeHead(200, {
      'content-type': type,
      'content-security-policy': DESKTOP_SCRIPT_CSP,
      'cache-control': 'no-store',
    });
    res.end(body);
  };
  const body: Buffer[] = [];
  req.on('data', (d: Buffer) => body.push(d));
  req.on('end', () => {
    if (kind === 'brotli') return send(brotliDecompressSync(Buffer.concat(body)));
    if (kind === 'default-font') return send(readFileSync(FONT));
    if (kind === 'result') {
      results.set(name, Buffer.concat(body));
      return send('');
    }
    if (kind === 'project' && folder !== undefined) {
      return send(JSON.stringify(documents(folder)), 'application/json');
    }
    const file =
      kind === 'file' && folder !== undefined
        ? projectFile(folder, rest.join('/'))
        : join(PAGE, path === '/' ? 'index.html' : path);
    if (!existsSync(file)) return res.writeHead(404).end();
    return send(readFileSync(file), TYPES[extname(file)]);
  });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const address = server.address();
const port = typeof address === 'object' && address !== null ? address.port : 0;

const browser = await launchBrowser(800, 600, undefined, { text: 'desktop' });
let different = 0;
try {
  const page = await Page.open(browser.cdp, 800, 600);
  page.onConsole((line) => console.log(`  ${line}`));
  await page.navigate(`http://127.0.0.1:${port}/`);
  for (let i = 0; i < 200; i++) {
    if (await page.evaluate<boolean>('window.pack !== undefined').catch(() => false)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  console.log(browser.version);
  for (const name of projects.keys()) {
    const r = await page.evaluate<{ size: number; problems: string[]; ms: number }>(
      `window.pack(${JSON.stringify(name)})`,
      300_000,
    );
    for (const p of r.problems) console.log(`  ${name}: ${p}`);
    const made = results.get(name);
    const nodeFile = join(NODE_PACKAGES, `${name}.hcpkg`);
    const same = made !== undefined && existsSync(nodeFile) && made.equals(readFileSync(nodeFile));
    if (!same) different++;
    if (!same && made !== undefined) writeFileSync(join(OUT, `${name}.hcpkg`), made);
    console.log(
      `${name.padEnd(28)} ${(r.size / 1e6).toFixed(1)} MB in ${r.ms.toFixed(0)} ms, ` +
        (same ? 'the same bytes as from Node' : 'other bytes than from Node'),
    );
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
console.log(`${projects.size} projects, ${different} with other bytes`);
