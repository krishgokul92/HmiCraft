/**
 * Static HTTP server for the golden page and the fixtures (127.0.0.1, random port).
 *
 * - `/…`                           the built golden page (`pageDir`)
 * - `/fixtures/<name>/__manifest`  the fixture's settings and project documents, as JSON
 * - `/fixtures/<name>/<path>`      a fixture file, or a repository file it links to
 *                                  (`fixture.json` → `links`, e.g. the bundled Inter font)
 * - `/repo/<path>`                 read-only repository files under `allowedRepoDirs`
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
};

/** Project document folders and files (02 § 2.1); everything else in a fixture is not sent. */
function isProjectDocument(rel: string): boolean {
  if (rel === 'project.hmc.json') return true;
  if (!rel.endsWith('.json')) return false;
  return /^(screens|components|scenes|themes|locales|data|assets)\//.test(rel);
}

function listFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full, base));
    else out.push(relative(base, full).split(sep).join('/'));
  }
  return out;
}

export interface ServerOptions {
  repoRoot: string;
  pageDir: string;
  fixturesDir: string;
  /** Repository folders served under `/repo/` (relative to the root). */
  allowedRepoDirs: string[];
}

export interface GoldenServer {
  url: string;
  close(): Promise<void>;
}

function inside(child: string, parent: string): boolean {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

export function readFixtureJson(fixtureDir: string): Record<string, unknown> {
  const path = join(fixtureDir, 'fixture.json');
  return existsSync(path)
    ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>)
    : {};
}

/**
 * The script rules of the desktop editor's CSP (09 § 9.7: no `'unsafe-eval'`, WebAssembly and
 * `blob:` workers allowed), sent with the page of fixtures whose `fixture.json` has `csp: true`,
 * so code that builds functions at run time fails the fixture.
 */
export const DESKTOP_SCRIPT_CSP = "script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:";

function pageHeaders(opts: ServerOptions, url: URL): Record<string, string> {
  const name = url.searchParams.get('fixture');
  if (name === null) return {};
  const dir = resolve(opts.fixturesDir, name);
  if (!inside(dir, opts.fixturesDir) || !existsSync(dir)) return {};
  return readFixtureJson(dir)['csp'] === true
    ? { 'content-security-policy': DESKTOP_SCRIPT_CSP }
    : {};
}

export function startServer(opts: ServerOptions): Promise<GoldenServer> {
  const send = (
    res: ServerResponse,
    status: number,
    body: Buffer | string,
    type: string,
    headers: Record<string, string> = {},
  ): void => {
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers });
    res.end(body);
  };
  const sendFile = (
    res: ServerResponse,
    path: string,
    headers: Record<string, string> = {},
  ): void => {
    if (!existsSync(path) || !statSync(path).isFile()) {
      send(res, 404, 'not found', 'text/plain');
      return;
    }
    send(
      res,
      200,
      readFileSync(path),
      MIME[extname(path).toLowerCase()] ?? 'application/octet-stream',
      headers,
    );
  };

  const server: Server = createServer((req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const path = decodeURIComponent(url.pathname);
      const fx = /^\/fixtures\/([^/]+)\/(.+)$/.exec(path);
      if (fx) {
        const name = fx[1]!;
        const rel = normalize(fx[2]!).split(sep).join('/');
        const dir = resolve(opts.fixturesDir, name);
        if (!inside(dir, opts.fixturesDir) || !existsSync(dir)) {
          send(res, 404, 'no such fixture', 'text/plain');
          return;
        }
        const fixture = readFixtureJson(dir);
        if (rel === '__manifest') {
          const documents = listFiles(dir)
            .filter(isProjectDocument)
            .map((p) => ({ path: p, text: readFileSync(join(dir, p), 'utf8') }));
          send(res, 200, JSON.stringify({ name, fixture, documents }), MIME['.json']!);
          return;
        }
        const links = (fixture['links'] as Record<string, string> | undefined) ?? {};
        const linked = links[rel];
        if (linked !== undefined) {
          const target = resolve(opts.repoRoot, linked);
          if (!inside(target, opts.repoRoot)) {
            send(res, 403, 'link outside the repository', 'text/plain');
            return;
          }
          sendFile(res, target);
          return;
        }
        const target = resolve(dir, rel);
        if (!inside(target, dir)) {
          send(res, 403, 'forbidden', 'text/plain');
          return;
        }
        sendFile(res, target);
        return;
      }
      if (path.startsWith('/repo/')) {
        const target = resolve(opts.repoRoot, path.slice('/repo/'.length));
        const ok = opts.allowedRepoDirs.some((d) => inside(target, resolve(opts.repoRoot, d)));
        if (!ok) {
          send(res, 403, 'forbidden', 'text/plain');
          return;
        }
        sendFile(res, target);
        return;
      }
      const rel = path === '/' ? 'index.html' : path.slice(1);
      const target = resolve(opts.pageDir, rel);
      if (!inside(target, opts.pageDir)) {
        send(res, 403, 'forbidden', 'text/plain');
        return;
      }
      sendFile(res, target, rel === 'index.html' ? pageHeaders(opts, url) : {});
    } catch (e) {
      send(res, 500, e instanceof Error ? e.message : String(e), 'text/plain');
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      resolvePromise({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((r) => {
            server.closeAllConnections();
            server.close(() => r());
          }),
      });
    });
  });
}
