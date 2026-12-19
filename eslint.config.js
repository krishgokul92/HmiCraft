// @ts-check
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Core packages must stay portable and headless (09 § 9.2, "Dependency rules"):
 * no DOM, no rendering libraries, no React, no Tauri.
 */
const CORE_PACKAGES = ['schema', 'expr', 'model', 'runtime-core', 'protocol'];
const CORE_FILES = CORE_PACKAGES.map((p) => `packages/${p}/**/*.ts`);

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      'apps/editor/src-tauri/**',
      'packages/schema/src/generated/**',
      'packages/renderer-native/src/generated/**',
      'packages/logic-native/src/generated/**',
      'spikes/public/**',
      'spikes/results-local/**',
      // Downloaded sources and build output of the native engine.
      'native/.deps/**',
      'native/build/**',
      'native/out/**',
      'Docs/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: CORE_FILES,
    ignores: ['packages/*/scripts/**'],
    languageOptions: { globals: { ...globals.es2021 } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-*', 'react/*', 'pixi.js', 'pixi.js/*', 'three', 'three/*'],
              message: 'Core packages must not depend on rendering or UI libraries (09 § 9.2).',
            },
            {
              group: [
                '@tauri-apps/*',
                '@hmicraft/editor',
                '@hmicraft/renderer-native',
                '@hmicraft/ui-kit',
              ],
              message: 'Core packages must not depend on the shell, renderer or UI (09 § 9.2).',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...[
          'window',
          'document',
          'navigator',
          'localStorage',
          'requestAnimationFrame',
          'performance',
        ].map((name) => ({
          name,
          message: 'Core packages are headless: inject this through an interface.',
        })),
      ],
    },
  },
  {
    files: [
      'apps/editor/src/**/*.{ts,tsx}',
      'apps/player/src/**/*.ts',
      'spikes/src/**/*.ts',
      'native/proofs/web/*.js',
    ],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['apps/editor/src/**/*.{ts,tsx}'],
    ...reactHooks.configs.flat.recommended,
  },
  {
    files: ['**/scripts/**/*.{ts,mjs,js}', '**/*.config.{js,ts}', 'native/tools/**/*.mjs'],
    languageOptions: { globals: { ...globals.node } },
  },
);
