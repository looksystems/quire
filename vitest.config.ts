import { defineConfig } from 'vitest/config'

// Unit tests for the pure logic in src/lib (links, headings, front matter, search,
// OKF, problems, computations). The app's end-to-end tests are in e2e/.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The Markdown renderer (used for headings) sanitises with DOMPurify, which needs a DOM.
    environment: 'happy-dom',
  },
})
