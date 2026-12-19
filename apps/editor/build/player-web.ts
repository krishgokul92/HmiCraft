/**
 * The player web page for on-device preview (08 § 8.4) and web export (08 § 8.6): the editor's
 * build emits `player-web/` next to its own files:
 *
 * ```
 * player-web/
 * ├─ index.html                 the page (apps/player/index.html), relative URLs
 * ├─ player/player-<hash>.js    the player's shell, one module
 * ├─ player/artz_editor-<hash>.wasm, artz_logic-<hash>.wasm, InterVariable-<hash>.woff2
 * │                             the engine's drawing and logic, and its built-in font (09 § 9.4)
 * ├─ THIRD_PARTY_NOTICES.txt    licenses of the packages and the engine in player/
 * └─ manifest.json              every file above, sorted, with its size
 * ```
 *
 * File names only carry content hashes, so identical sources give identical files (a web export
 * of the same project and options is byte-identical). The preview server gets these files from
 * the editor (`src/preview/player-web.ts` reads the manifest from the editor's own origin); the
 * export copies them. In development the dev server builds them on first request.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build, type Plugin, type PluginOption } from 'vite';

const PLAYER_ROOT = fileURLToPath(new URL('../../player/', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PLAYER_INDEX = join(PLAYER_ROOT, 'index.html');
export const PLAYER_WEB_DIR = 'player-web';

/**
 * What the engine's modules (`player/*.wasm`) and its font contain: name, owner and license, and
 * the license text (`native/third_party/licenses/`, the font's next to it).
 */
const ENGINE_PARTS: readonly [string, string][] = [
  [
    'FreeType 2.14.3, (c) The FreeType Project (www.freetype.org): FreeType License',
    'native/third_party/licenses/freetype.txt',
  ],
  ['HarfBuzz 15.2.0, (c) the HarfBuzz authors: MIT', 'native/third_party/licenses/harfbuzz.txt'],
  [
    'Yoga 3.2.1, (c) Facebook, Inc. and its affiliates: MIT',
    'native/third_party/licenses/yoga.txt',
  ],
  ['Brotli 1.1.0, (c) Google Inc.: MIT', 'native/third_party/licenses/brotli.txt'],
  ['stb_image, (c) Sean Barrett: MIT', 'native/third_party/licenses/stb_image.txt'],
  ['Parts of fdlibm, (c) 1993 Sun Microsystems, Inc.', 'native/third_party/licenses/fdlibm.txt'],
  [
    'Shader code after three.js, (c) three.js authors: MIT',
    'native/third_party/licenses/three.js.txt',
  ],
  [
    'The Inter font, (c) 2016 The Inter Project Authors: SIL Open Font License 1.1',
    'packages/std-library/assets/fonts/Inter-OFL.txt',
  ],
];

/** The engine's part of THIRD_PARTY_NOTICES.txt. */
function engineNotice(): string {
  const rule = '-'.repeat(79);
  const parts = ['The engine (player/*.wasm) and its font (player/*.woff2)', rule];
  for (const [what, file] of ENGINE_PARTS) {
    parts.push(
      what,
      '',
      readFileSync(join(REPO_ROOT, file), 'utf8').replace(/\r\n/g, '\n').trim(),
      '',
      rule,
    );
  }
  return parts.join('\n');
}

export interface PlayerWebFile {
  /** Path inside `player-web/`, forward slashes. */
  path: string;
  source: string | Uint8Array;
}

function byteLength(source: string | Uint8Array): number {
  return typeof source === 'string' ? Buffer.byteLength(source, 'utf8') : source.byteLength;
}

/** `<dir>/node_modules/<name>` of a module id inside node_modules, else null. */
function packageOf(id: string): { name: string; dir: string } | null {
  const path = id.replace(/\\/g, '/').replace(/\?.*$/, '');
  const at = path.lastIndexOf('/node_modules/');
  if (at < 0 || path.startsWith('\0')) return null;
  const rest = path.slice(at + '/node_modules/'.length).split('/');
  const name = rest[0]?.startsWith('@') ? `${rest[0]}/${rest[1] ?? ''}` : (rest[0] ?? '');
  if (name === '' || name.startsWith('.')) return null;
  return { name, dir: `${path.slice(0, at)}/node_modules/${name}` };
}

function licenseText(dir: string): string {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return '';
  }
  const file = names.filter((n) => /^(licen[sc]e|copying)(\.(md|txt))?$/i.test(n)).sort()[0];
  return file ? readFileSync(join(dir, file), 'utf8').replace(/\r\n/g, '\n').trim() : '';
}

/** THIRD_PARTY_NOTICES.txt for the packages bundled into the player script. */
export function noticesFor(moduleIds: readonly string[]): string {
  const packages = new Map<string, string>();
  for (const id of moduleIds) {
    const pkg = packageOf(id);
    if (pkg && !packages.has(pkg.name)) packages.set(pkg.name, pkg.dir);
  }
  const rule = '-'.repeat(79);
  const parts = [
    'Third-party software in this HmiCraft prototype player',
    '='.repeat(54),
    '',
    'The player in player/ contains the following open-source packages. Fonts, images,',
    'models and other files in assets/ come from the prototype project itself.',
    '',
  ];
  for (const name of [...packages.keys()].sort()) {
    const dir = packages.get(name)!;
    let version = '';
    let license = 'see below';
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        version?: string;
        license?: string | { type?: string };
      };
      version = pkg.version ?? '';
      license = typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? license);
    } catch {
      // Listed without version and license.
    }
    parts.push(rule, `${name}${version ? ` ${version}` : ''} (${license})`, rule);
    const text = licenseText(dir);
    parts.push(text === '' ? `License: ${license}` : text, '');
  }
  parts.push(rule, engineNotice());
  return `${parts.join('\n').trimEnd()}\n`;
}

/** Builds the player web page and returns its files (sorted by path, manifest included). */
export async function buildPlayerWeb(plugins: PluginOption[] = []): Promise<PlayerWebFile[]> {
  const result = await build({
    configFile: false,
    root: PLAYER_ROOT,
    base: './',
    publicDir: false,
    logLevel: 'warn',
    plugins,
    build: {
      write: false,
      target: 'es2022',
      sourcemap: false,
      modulePreload: { polyfill: false },
      rolldownOptions: {
        input: { index: PLAYER_INDEX },
        output: {
          format: 'es',
          codeSplitting: false,
          entryFileNames: 'player/player-[hash].js',
          assetFileNames: 'player/[name]-[hash][extname]',
        },
      },
    },
  });
  const files: PlayerWebFile[] = [];
  const moduleIds: string[] = [];
  for (const out of Array.isArray(result) ? result : [result]) {
    if (!('output' in out)) continue;
    for (const item of out.output) {
      if (item.type === 'chunk') {
        moduleIds.push(...(item.moduleIds ?? Object.keys(item.modules ?? {})));
        files.push({ path: item.fileName, source: item.code });
      } else {
        files.push({ path: item.fileName, source: item.source });
      }
    }
  }
  if (!files.some((f) => f.path === 'index.html'))
    throw new Error('The player page build has no index.html');
  files.push({ path: 'THIRD_PARTY_NOTICES.txt', source: noticesFor(moduleIds) });
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifest = {
    format: 'hmicraft.player-web',
    files: files.map((f) => ({ path: f.path, size: byteLength(f.source) })),
  };
  files.push({ path: 'manifest.json', source: `${JSON.stringify(manifest, null, 2)}\n` });
  return files;
}

const MIME: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json',
  wasm: 'application/wasm',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
};

/**
 * Emits `player-web/` in the editor's build; serves it from memory in development (built on the
 * first request). `plugins` are used for the player build.
 */
export function playerWeb(plugins: () => PluginOption[] = () => []): Plugin {
  let dev: Promise<Map<string, PlayerWebFile>> | null = null;
  return {
    name: 'hmicraft:player-web',
    async generateBundle() {
      for (const f of await buildPlayerWeb(plugins())) {
        this.emitFile({ type: 'asset', fileName: `${PLAYER_WEB_DIR}/${f.path}`, source: f.source });
      }
    },
    configureServer(server) {
      const prefix = `/${PLAYER_WEB_DIR}/`;
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0] ?? '';
        if (!url.startsWith(prefix)) {
          next();
          return;
        }
        dev ??= buildPlayerWeb(plugins()).then((files) => new Map(files.map((f) => [f.path, f])));
        dev.then(
          (files) => {
            const file = files.get(decodeURIComponent(url.slice(prefix.length)));
            if (!file) {
              res.statusCode = 404;
              res.end();
              return;
            }
            res.setHeader(
              'Content-Type',
              MIME[file.path.split('.').pop() ?? ''] ?? 'application/octet-stream',
            );
            res.setHeader('Cache-Control', 'no-store');
            res.end(typeof file.source === 'string' ? file.source : Buffer.from(file.source));
          },
          (e: unknown) => {
            dev = null;
            next(e);
          },
        );
      });
    },
  };
}
