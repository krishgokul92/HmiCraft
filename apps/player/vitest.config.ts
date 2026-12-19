import { defineConfig } from 'vitest/config';

/** The shell's logic runs headless on Node with runtime-core's NullRenderBackend (no WebGL). */
export default defineConfig({
  test: {
    name: '@hmicraft/player',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
