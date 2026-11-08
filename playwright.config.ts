import { defineConfig } from '@playwright/test'
import { defineBddConfig } from 'playwright-bdd'

// Gherkin features in e2e/features, step definitions in e2e/steps (see e2e/README.md).
const testDir = defineBddConfig({
  features: 'e2e/features/*.feature',
  steps: ['e2e/steps/*.ts'],
})

export default defineConfig({
  testDir,
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  workers: 4,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5175',
    // Wide enough for the widest page-width preset beside the sidebar; dates in a fixed format.
    viewport: { width: 1600, height: 900 },
    locale: 'en-GB',
    timezoneId: 'Europe/London',
    // Copy as Context scenarios read what was copied.
    permissions: ['clipboard-read', 'clipboard-write'],
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    // WebKit is the engine behind the app's WKWebView: closer to the real thing.
    // Its clipboard can't be granted, so scenarios tagged @clipboard run in Chromium only.
    { name: 'webkit', use: { browserName: 'webkit', permissions: [] }, grepInvert: /@clipboard/ },
  ],
  webServer: {
    command: 'pnpm exec vite --config vite.e2e.config.ts',
    url: 'http://localhost:5175',
    reuseExistingServer: !process.env.CI,
    stdout: 'ignore',
  },
})
