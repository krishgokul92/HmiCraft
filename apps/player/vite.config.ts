import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

/**
 * Dev server for the player page and its harness (`pnpm --filter @hmicraft/player dev`):
 * http://localhost:5176/harness.html boots the player with the golden demo.
 *
 * `play.html` runs in `<iframe sandbox="allow-scripts">`, an opaque origin: its module scripts are
 * fetched with `Origin: null`, so the dev server must answer them with CORS headers for `null`
 * (Vite's default only allows localhost origins). Dev only; the editor's production build serves
 * the player as one classic script that needs no CORS (see apps/editor/vite.config.ts).
 */
const LOCALHOST = /^https?:\/\/(?:(?:[^:]+\.)?localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

export default defineConfig({
  clearScreen: false,
  server: {
    port: 5176,
    strictPort: true,
    cors: { origin: [LOCALHOST, 'null'] },
  },
  preview: { port: 5176, strictPort: true, cors: { origin: [LOCALHOST, 'null'] } },
  build: {
    target: 'es2022',
    rolldownOptions: {
      input: {
        play: fileURLToPath(new URL('./play.html', import.meta.url)),
        harness: fileURLToPath(new URL('./harness.html', import.meta.url)),
        // The device-preview / web-export page (08 § 8.4, § 8.6); the editor's build emits the
        // shipped copy (apps/editor/build/player-web.ts).
        index: fileURLToPath(new URL('./index.html', import.meta.url)),
      },
    },
  },
});
