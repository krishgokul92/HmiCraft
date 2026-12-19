import { defineConfig } from 'vitest/config';

/** Unit tests cover the parts without WebGL: Node has none. */
export default defineConfig({
  test: {
    name: '@hmicraft/renderer-native',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
