import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { defineConfig, type Plugin } from 'vite';

const PAGES = ['index', 's1-shared-context', 's2-yoga', 's3-pbr', 's4-text', 's5-webview'];

/** Saves results POSTed by spike pages to `spikes/results-local/<spike>-<time>.json`. */
function saveResults(): Plugin {
  return {
    name: 'hmicraft-spike-results',
    configureServer(server) {
      server.middlewares.use('/__spike-results', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = '';
        req.setEncoding('utf8');
        req.on('data', (chunk: string) => {
          body += chunk;
          if (body.length > 5_000_000) req.destroy();
        });
        req.on('end', () => {
          try {
            const parsed = JSON.parse(body) as { spike?: unknown };
            const spike =
              typeof parsed.spike === 'string' ? parsed.spike.replace(/[^\w-]/g, '') : 'unknown';
            const dir = resolve(import.meta.dirname, 'results-local');
            mkdirSync(dir, { recursive: true });
            const file = resolve(
              dir,
              `${spike}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
            );
            writeFileSync(file, `${JSON.stringify(parsed, null, 2)}\n`);
            res.statusCode = 204;
          } catch {
            res.statusCode = 400;
          }
          res.end();
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [saveResults()],
  server: {
    port: 5174,
    strictPort: true,
    // Cross-origin isolation gives performance.now() microsecond resolution (else 100 µs).
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  optimizeDeps: { exclude: ['yoga-layout'] },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: Object.fromEntries(PAGES.map((p) => [p, resolve(import.meta.dirname, `${p}.html`)])),
    },
  },
});
