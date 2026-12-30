import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { build, defineConfig, type Plugin } from 'vite';

import { playerWeb } from './build/player-web';

/** Vite's default CORS origins (localhost), plus `null`: see `playerPage`. */
const LOCALHOST = /^https?:\/\/(?:(?:[^:]+\.)?localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;
/**
 * Source maps are for the developer tools, which only a debug build of the desktop app has. In a release
 * they would be 27 MB of files that nothing can open.
 */
const SOURCE_MAPS = process.env['TAURI_ENV_DEBUG'] === 'true';
const EDITOR_ROOT = fileURLToPath(new URL('.', import.meta.url));
const PLAYER_ENTRY = fileURLToPath(new URL('../player/src/main.ts', import.meta.url));

/**
 * Makes JavaScript safe inside an inline `<script>` element: no `</script` that would end it and
 * no `<!--` that would switch the HTML parser into its escaped-script state. In a module, both
 * can only occur inside strings, templates, regular expressions or comments, where `\x3C` means
 * the same `<`.
 */
const inlineSafe = (code: string): string => code.replace(/<(\/script|!--)/gi, '\\x3C$1');

/** The text of the Play page's inline script element (what its CSP hash covers). */
const playScript = (code: string): string => `\n${inlineSafe(code)}\n    `;

const playHtml = (script: string): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no" />
    <title>HmiCraft Play</title>
  </head>
  <body>
    <script type="module">${script}</script>
  </body>
</html>
`;

/** A CSP hash source of a script's text: `'sha256-<base64>'`. */
const cspHash = (script: string): string =>
  `'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`;

/** The Play page's CSP (09 § 9.7), as src-tauri/src/play.rs builds it for the desktop app. */
export function playCspHeader(scriptSources: readonly string[], feeds: readonly string[]): string {
  return [
    "default-src 'none'",
    `script-src ${[...scriptSources, "'wasm-unsafe-eval'"].join(' ')}`,
    "style-src 'unsafe-inline'",
    'img-src blob: data:',
    'font-src blob: data:',
    'media-src blob:',
    // data: yoga-layout fetches its inlined WebAssembly from a data: URL.
    `connect-src ${['blob:', 'data:', ...feeds].join(' ')}`,
    'worker-src blob:',
    "base-uri 'none'",
    "form-action 'none'",
    'sandbox allow-scripts',
  ].join('; ');
}

/** A `ws://`/`wss://` URL that is safe as a CSP source (as play.rs `check_feed_url`). */
const FEED_SOURCE = /^wss?:\/\/[^\s;,'"/?#]+[^\s;,'"]*$/i;

/**
 * Dev server: `play.html` gets the Play CSP (09 § 9.7) whose `connect-src` lists the feeds in its
 * `feed` query parameters (play-session.ts `playPageUrl`). The page's modules, the dev client and
 * its HMR socket come from the dev server, so its origin is allowed too, and inline scripts
 * (Vite's dev preambles). The desktop app serves the built page from its own scheme instead
 * (src-tauri/src/play.rs).
 */
function playCsp(): Plugin {
  return {
    name: 'hmicraft:play-csp',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://dev.invalid');
        if (url.pathname === '/play.html') {
          const host = req.headers.host ?? 'localhost:1420';
          const feeds = url.searchParams.getAll('feed').filter((f) => FEED_SOURCE.test(f));
          const csp = playCspHeader(
            [`http://${host}`, "'unsafe-inline'"],
            [...feeds, `http://${host}`, `ws://${host}`],
          );
          res.setHeader('Content-Security-Policy', csp);
        }
        next();
      });
    },
  };
}

/**
 * The Play page (08 § 8.1): `play.html`, loaded in `<iframe sandbox="allow-scripts">`.
 *
 * A sandboxed iframe has an opaque origin, so script files it loads as modules are CORS requests
 * with `Origin: null`, and Tauri answers with `Access-Control-Allow-Origin: <window origin>`,
 * which does not match. A classic script would not need CORS, but the runtime uses top-level
 * await (yoga-layout). So the production page **inlines the whole player as one module script**
 * (dynamic imports inlined): nothing is fetched, and Tauri adds a hash of inline scripts to its
 * CSP when it embeds the HTML. A debug build also emits the source map, as
 * `play/player-<hash>.js.map`.
 *
 * In development, `play.html` in this folder is served by the dev server as an ES module page;
 * `server.cors` below allows the `null` origin for that.
 */
function playerPage(): Plugin {
  return {
    name: 'hmicraft:player-page',
    apply: 'build',
    async generateBundle() {
      const result = await build({
        configFile: false,
        root: EDITOR_ROOT,
        publicDir: false,
        logLevel: 'warn',
        build: {
          write: false,
          target: 'es2022',
          sourcemap: SOURCE_MAPS ? 'hidden' : false,
          rolldownOptions: {
            input: { player: PLAYER_ENTRY },
            output: {
              format: 'es',
              codeSplitting: false,
              entryFileNames: 'play/player-[hash].js',
            },
          },
        },
      });
      const outputs = Array.isArray(result) ? result : [result];
      let html = '';
      let hash = '';
      for (const out of outputs) {
        if (!('output' in out)) continue;
        for (const item of out.output) {
          if (item.type === 'chunk') {
            if (!item.isEntry) this.error(`Unexpected player chunk ${item.fileName}`);
            // The map is resolved against the page URL (play.html at the root).
            const script = playScript(
              SOURCE_MAPS ? `${item.code}\n//# sourceMappingURL=${item.fileName}.map` : item.code,
            );
            html = playHtml(script);
            hash = cspHash(script);
          } else if (item.fileName.endsWith('.map')) {
            this.emitFile({ type: 'asset', fileName: item.fileName, source: item.source });
          } else {
            this.error(`The player imports an asset file (${item.fileName}); inline it instead`);
          }
        }
      }
      if (html === '') this.error('The player build produced no script');
      this.emitFile({ type: 'asset', fileName: 'play.html', source: html });
      // The hash of the inline player for the Play page's own CSP (src-tauri/src/play.rs).
      this.emitFile({
        type: 'asset',
        fileName: 'play.csp.json',
        source: `${JSON.stringify({ scriptHashes: [hash] }, null, 2)}\n`,
      });
    },
  };
}

// Tauri expects a fixed dev port and must see its own logs, so don't clear the screen.
export default defineConfig({
  // `playerWeb`: the device-preview / web-export page (08 § 8.4, § 8.6) in `player-web/`.
  plugins: [react(), playerPage(), playerWeb(), playCsp()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
    // The sandboxed Play iframe (play.html) requests its modules with `Origin: null`. Dev only.
    cors: { origin: [LOCALHOST, 'null'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'es2022',
    sourcemap: SOURCE_MAPS,
  },
});
