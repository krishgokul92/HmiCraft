/**
 * Vitest configuration of the micro benchmarks (`micro/*.perf.ts`), run by `run.ts`. Not part of
 * `pnpm test`: one file, one worker, no parallel files, so timings are not disturbed. The HmiCraft
 * packages are aliased to their sources (`tools/perf` is not a workspace package).
 */
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const pkg = (name: string): { find: RegExp; replacement: string } => ({
  find: new RegExp(`^@hmicraft/${name}$`),
  replacement: here(`../../packages/${name}/src/index.ts`),
});

export default defineConfig({
  root: here('../..'),
  resolve: {
    alias: [
      {
        find: /^@hmicraft\/runtime-core\/test-utils$/,
        replacement: here('../../packages/runtime-core/src/test-utils.ts'),
      },
      {
        find: /^@hmicraft\/deploy\/pack-documents$/,
        replacement: here('../../packages/deploy/src/pack-documents.ts'),
      },
      pkg('expr'),
      pkg('model'),
      pkg('runtime-core'),
      pkg('schema'),
    ],
  },
  test: {
    include: ['tools/perf/micro/**/*.perf.ts'],
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 600_000,
    hookTimeout: 60_000,
  },
});
