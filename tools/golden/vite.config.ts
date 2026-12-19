/**
 * Builds the golden page (`page/`) into `dist/page/`. `tools/golden` is not a workspace package,
 * so the HmiCraft packages it imports are aliased to their sources; their own dependencies
 * (pixi.js, three, yoga-layout, …) resolve from each package's node_modules as usual.
 *
 * Plain object (no `vite` import): `run.ts` runs a Vite binary borrowed from the editor.
 */
import { fileURLToPath } from 'node:url';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const pkg = (name: string): { find: RegExp; replacement: string } => ({
  find: new RegExp(`^@hmicraft/${name}$`),
  replacement: here(`../../packages/${name}/src/index.ts`),
});

export default {
  root: here('./page'),
  base: '/',
  logLevel: 'warn',
  clearScreen: false,
  cacheDir: here('./dist/vite-cache'),
  resolve: {
    alias: [
      {
        find: /^@hmicraft\/deploy\/browser$/,
        replacement: here('../../packages/deploy/browser/host.ts'),
      },
      {
        find: /^@hmicraft\/deploy\/pack-documents$/,
        replacement: here('../../packages/deploy/src/pack-documents.ts'),
      },
      {
        find: /^@hmicraft\/logic-native\/files$/,
        replacement: here('../../packages/logic-native/src/files.ts'),
      },
      {
        find: /^@hmicraft\/renderer-native\/files$/,
        replacement: here('../../packages/renderer-native/src/files.ts'),
      },
      {
        find: /^@hmicraft\/std-library\/assets\//,
        replacement: `${here('../../packages/std-library/assets')}/`,
      },
      pkg('deploy'),
      pkg('logic-native'),
      pkg('model'),
      pkg('renderer-native'),
      pkg('runtime-core'),
      pkg('schema'),
      pkg('std-library'),
    ],
  },
  build: {
    outDir: here('./dist/page'),
    emptyOutDir: true,
    target: 'es2022',
    minify: false,
    sourcemap: false,
    reportCompressedSize: false,
    chunkSizeWarningLimit: 100_000,
  },
};
