// End-to-end test of the lot flow against the dev server (npm run e2e). Uses the real lot records on the
// lot records (app/devData.ts: the data drive or the laptop copy) and skips when they are not there.
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 5199);

export default defineConfig({
  testDir: 'app/e2e',
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...devices['Desktop Chrome'],
    // MapLibre needs WebGL. Headless Chrome gets it from SwiftShader.
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  // E2E_STILL: the dev server neither watches files nor hot-reloads (vite.config.ts), so an edit made while the tests
  // run (another lane at work, a config change) cannot reload the page under a test. A run tests the code as it was
  // when each module was first served.
  webServer: { command: `npx vite --port ${PORT} --strictPort`, env: { E2E_STILL: '1' }, url: `http://localhost:${PORT}`, reuseExistingServer: false, timeout: 60_000 },
});
