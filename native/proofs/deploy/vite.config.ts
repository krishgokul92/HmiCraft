/** Builds the packing page into native/out/deploy-page/ (native/tools/browser-pack.ts). */
import { fileURLToPath } from 'node:url';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default {
  root: here('.'),
  base: '/',
  logLevel: 'warn',
  clearScreen: false,
  cacheDir: here('../../out/vite-cache'),
  build: {
    outDir: here('../../out/deploy-page'),
    emptyOutDir: true,
    target: 'es2022',
    minify: false,
    chunkSizeWarningLimit: 100_000,
  },
};
