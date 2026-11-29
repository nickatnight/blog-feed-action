import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores(['dist/', 'node_modules/', 'lcov.info', 'docs/']),
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    files: ['src/**/*.ts', 'test/**/*.ts'],
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      // node:test runs top-level test() calls itself; awaiting them is not the documented pattern
      '@typescript-eslint/no-floating-promises': [
        'error',
        { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: 'test' }] },
      ],
    },
  },
  {
    files: ['src/posts.ts'],
    // item_exec is a documented input that runs the user's JS through new Function
    rules: { '@typescript-eslint/no-implied-eval': 'off' },
  },
  {
    files: ['src/render.ts'],
    // custom tags hold whatever the feed or item_exec put there; renderItem stringifies them as is
    rules: { '@typescript-eslint/no-base-to-string': 'off' },
  },
  { files: ['**/*.js'], extends: [tseslint.configs.disableTypeChecked] },
  prettier,
  {
    rules: {
      // wrapped errors drop the original on purpose: git errors carry the token URL, and
      // explainFeedError prints any cause, which would repeat the item_exec message
      'preserve-caught-error': 'off',
      // shortcut: core rule, deprecated for @stylistic/padding-line-between-statements; move there when ESLint removes it
      'padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: 'block-like', next: '*' },
      ],
    },
  },
);
