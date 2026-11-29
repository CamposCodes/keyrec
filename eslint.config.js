// ESLint flat config (ESLint 10). This file is CommonJS on purpose: package.json has no "type"
// field (a sandboxed preload has to be CommonJS), so every .js file in the repo is CommonJS.
// Prettier owns formatting: nothing in here may enable a formatting rule.
'use strict'

const js = require('@eslint/js')
const { defineConfig, globalIgnores } = require('eslint/config')
const pluginVue = require('eslint-plugin-vue')
const tseslint = require('typescript-eslint')

// Node globals for plain-JS tooling (this file, scripts/*.mjs). TypeScript and Vue files are
// checked by the compiler instead, so `no-undef` is off for them and they need no globals.
const nodeGlobals = Object.fromEntries(
  [
    'AbortController',
    'AbortSignal',
    'Blob',
    'Buffer',
    'DOMException',
    'Event',
    'EventTarget',
    'FormData',
    'Headers',
    'MessageChannel',
    'ReadableStream',
    'Request',
    'Response',
    'TextDecoder',
    'TextEncoder',
    'TransformStream',
    'URL',
    'URLSearchParams',
    'WritableStream',
    'atob',
    'btoa',
    'clearImmediate',
    'clearInterval',
    'clearTimeout',
    'console',
    'crypto',
    'fetch',
    'performance',
    'process',
    'queueMicrotask',
    'setImmediate',
    'setInterval',
    'setTimeout',
    'structuredClone',
  ].map((name) => [name, 'readonly']),
)

// Every eslint-plugin-vue rule of type "layout" is a formatting rule. Switching them all off
// keeps the plugin from fighting Prettier, without needing eslint-config-prettier.
const vueLayoutRulesOff = Object.fromEntries(
  Object.entries(pluginVue.rules)
    .filter(([, rule]) => rule.meta?.type === 'layout')
    .map(([name]) => [`vue/${name}`, 'off']),
)

// Electron entry points that only one module may call (ARCH-07, ARCH-13). A rule that is set in
// several config objects takes its options from the last one that matches a file, so the three
// blocks below each name the complete list for the files they cover instead of adding to each other.
const WINDOW_CLASSES = '(?:BrowserWindow|BaseWindow|WebContentsView|BrowserView)'
const NO_DIRECT_WINDOWS = {
  // `new BrowserWindow(...)` and `new electron.BrowserWindow(...)`.
  selector: `NewExpression:matches([callee.name=/^${WINDOW_CLASSES}$/], [callee.property.name=/^${WINDOW_CLASSES}$/])`,
  message:
    'Windows are made by createWindow() in src/main/windows/factory.ts, which locks every webPreference (ARCH-07). Do not construct a BrowserWindow, BaseWindow, WebContentsView or BrowserView anywhere else.',
}
const NO_DIRECT_UTILITY_FORK = {
  // `utilityProcess.fork(...)` and `electron.utilityProcess.fork(...)`.
  selector:
    "CallExpression[callee.property.name='fork']:matches([callee.object.name='utilityProcess'], [callee.object.property.name='utilityProcess'])",
  message:
    'Utility processes are started by the spawner in src/main/utility/ (ARCH-13), which owns the MessagePort channel, the restart policy and the log forwarding. Use it instead of utilityProcess.fork.',
}
const NO_DIRECT_MESSAGE_CHANNEL = {
  selector:
    "NewExpression:matches([callee.name='MessageChannelMain'], [callee.property.name='MessageChannelMain'])",
  message:
    'MessageChannelMain pairs are made by the spawner in src/main/utility/ (ARCH-13), which hands one end to the process it starts. Use it instead of creating channels elsewhere.',
}
// Tests build windows and ports on purpose, and the test seams (src/main/testing, compiled in test
// mode only) stand in for the code that a test replaces.
const TEST_CODE = [
  '**/*.{test,spec}.{ts,mts,cts}',
  '**/*.testkit.ts',
  'tests/**',
  'src/main/testing/**',
]

module.exports = defineConfig([
  globalIgnores(
    [
      // Build, test and packaging output. coverage-*/ is the private report folder of a run that
      // must not share coverage/ with another (`--coverage.reportsDirectory=coverage-<name>`).
      'out/',
      'dist/',
      'release/',
      'coverage/',
      'coverage-*/',
      'playwright-report/',
      'test-results/',
      // Vendored binaries and generated manifests, third-party licence texts, plans and design
      // files, and local agent tooling: none of it is source code.
      'resources/',
      'licenses/',
      'docs/',
      '.claude/',
    ],
    'keyrec/ignores',
  ),

  {
    name: 'keyrec/linter-options',
    linterOptions: {
      // A stale `eslint-disable` or inline config comment suppresses nothing and would hide a
      // future problem, so it is an error.
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
  },

  js.configs.recommended,

  // Plain JavaScript only exists for tooling: this file and scripts. The app is TypeScript.
  // package.json has no "type", so Node runs .js and .cjs as CommonJS and .mjs as ESM.
  {
    name: 'keyrec/javascript-commonjs',
    files: ['**/*.{js,cjs}'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { ...nodeGlobals, __dirname: 'readonly', __filename: 'readonly' },
    },
  },
  {
    name: 'keyrec/javascript-module',
    files: ['**/*.mjs'],
    languageOptions: { sourceType: 'module', globals: nodeGlobals },
  },

  // TypeScript and Vue: typescript-eslint `strictTypeChecked`. Type information comes from the
  // root tsconfig.json, a solution file that references tsconfig.node.json and tsconfig.web.json,
  // the same two projects `npm run typecheck` checks. A .ts or .vue file that none of them
  // includes is reported as a parse error, which is the cue to add it to a tsconfig.
  {
    name: 'keyrec/typescript',
    files: ['**/*.{ts,mts,cts,vue}'],
    extends: [tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: __dirname,
        extraFileExtensions: ['.vue'],
      },
    },
    rules: {
      // The compiler already reports undefined names.
      'no-undef': 'off',
      // The preset forbids numbers in template literals. They are safe, and UI code is full of
      // `${seconds} s` and `${width}px`, so allow them. Every other option stays as in the preset
      // (a rule's options replace the preset's, so all six are spelled out).
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        {
          allowAny: false,
          allowBoolean: false,
          allowNever: false,
          allowNullish: false,
          allowNumber: true,
          allowRegExp: false,
        },
      ],
    },
  },
  {
    // Tests pass mocked methods around unbound on purpose, as in
    // `expect(window.show).toHaveBeenCalled()`, which `unbound-method` would report.
    name: 'keyrec/tests',
    files: ['**/*.{test,spec}.{ts,mts,cts}', 'tests/**/*.{ts,mts,cts}'],
    rules: { '@typescript-eslint/unbound-method': 'off' },
  },

  // One door for each of these (docs/plan/CHANGE-REQUESTS.md, "From ARCH-07" and "From ARCH-13"):
  // windows only through src/main/windows/factory.ts, utility processes and their ports only
  // through src/main/utility/. Every file is covered by exactly one of the three blocks, or by none
  // when it is test code. tests/unit/eslint-config.test.ts checks the split.
  {
    name: 'keyrec/electron-entry-points',
    files: ['**/*.{ts,mts,cts,vue,js,cjs,mjs}'],
    ignores: [...TEST_CODE, 'src/main/windows/factory.ts', 'src/main/utility/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        NO_DIRECT_WINDOWS,
        NO_DIRECT_UTILITY_FORK,
        NO_DIRECT_MESSAGE_CHANNEL,
      ],
    },
  },
  {
    // The factory is the one place that builds windows. It still may not start utility processes.
    name: 'keyrec/electron-entry-points/window-factory',
    files: ['src/main/windows/factory.ts'],
    rules: { 'no-restricted-syntax': ['error', NO_DIRECT_UTILITY_FORK, NO_DIRECT_MESSAGE_CHANNEL] },
  },
  {
    // The spawner is the one place that forks utility processes and makes their ports. It still may
    // not build windows.
    name: 'keyrec/electron-entry-points/utility-spawner',
    files: ['src/main/utility/**/*.{ts,mts,cts}'],
    ignores: TEST_CODE,
    rules: { 'no-restricted-syntax': ['error', NO_DIRECT_WINDOWS] },
  },

  // Vue single-file components: every recommended eslint-plugin-vue rule as an error, with the
  // <script> and the template expressions parsed by typescript-eslint. Scoped to .vue files
  // (the plugin's base config would otherwise force sourceType "module" on every file) and kept
  // after the TypeScript block so that vue-eslint-parser, not the plain TypeScript parser,
  // handles .vue files.
  {
    name: 'keyrec/vue',
    files: ['**/*.vue'],
    extends: [pluginVue.configs['flat/recommended-error']],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    rules: {
      // typescript-eslint turns these core rules off for .ts files only; do the same for .vue.
      ...tseslint.configs.eslintRecommended.rules,
      ...vueLayoutRulesOff,
      // Project conventions (docs/plan/BACKLOG.md, rule 1): <script setup lang="ts"> only.
      'vue/block-lang': ['error', { script: { lang: 'ts' } }],
      'vue/component-api-style': ['error', ['script-setup']],
      // The design system names single-word components (Timer, Toggle, Menu, Select, Toast,
      // Surface). Components are always used as PascalCase tags in SFC templates, so they cannot
      // be mistaken for HTML elements.
      'vue/multi-word-component-names': 'off',
    },
  },
])
