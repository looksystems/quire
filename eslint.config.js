// Lint for mistakes, not style: formatting is Prettier's job, types are svelte-check's.
import js from '@eslint/js'
import svelte from 'eslint-plugin-svelte'
import globals from 'globals'
import ts from 'typescript-eslint'
import svelteConfig from './svelte.config.js'

export default ts.config(
  { ignores: ['dist/', 'src-tauri/', '.features-gen/', 'test-results/', 'playwright-report/', 'coverage/', 'public/'] },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { parser: ts.parser, extraFileExtensions: ['.svelte'], svelteConfig } },
  },
  {
    rules: {
      // tsc reports unused code (noUnusedLocals / noUnusedParameters) and undefined names.
      '@typescript-eslint/no-unused-vars': 'off',
      'no-undef': 'off',
      // Svelte's version leaves `let { … } = $props()` alone, as Svelte writes it; and
      // `let { a, b } = …` where only some are reassigned later is fine.
      'prefer-const': 'off',
      'svelte/prefer-const': ['error', { destructuring: 'all' }],
      // State is held in $state / $state.raw and replaced, not mutated in place, so plain
      // Maps and Sets are right here; SvelteMap / SvelteSet are for collections that are.
      'svelte/prefer-svelte-reactivity': 'off',
    },
  },
)
