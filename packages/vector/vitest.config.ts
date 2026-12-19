import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: '@hmicraft/vector',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
