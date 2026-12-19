import { defineConfig } from 'vitest/config';

/** The module runs in Node as in a browser; the behavior tests run it with today's runner. */
export default defineConfig({
  test: {
    name: '@hmicraft/logic-native',
    environment: 'node',
    include: ['src/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
