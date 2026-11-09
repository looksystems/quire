import { defineConfig } from 'vitest/config'

// Dates are shown in the reader's locale; the tests read them in one, wherever they run
// (the same as the end-to-end tests). Set here so the test workers start with it.
process.env.LC_ALL = 'en_GB.UTF-8'
process.env.TZ = 'Europe/London'

// Unit tests for the pure logic in src/lib (links, headings, front matter, search,
// OKF, problems, computations). The app's end-to-end tests are in e2e/.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The Markdown renderer (used for headings) sanitises with DOMPurify, which needs a DOM.
    environment: 'happy-dom',
    // `pnpm coverage`: what the unit tests reach (components and window parts are the e2e tests' job).
    coverage: {
      provider: 'v8',
      include: ['src/lib/**/*.ts'],
      exclude: ['src/lib/**/*.svelte.ts', 'src/lib/__tests__/**'],
      reporter: ['text-summary', 'html'],
    },
  },
})
