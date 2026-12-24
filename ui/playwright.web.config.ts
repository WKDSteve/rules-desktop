// Playwright setup of the tests of the web variant: the single file opened from disk, without a hub and without a server.
// `pnpm web:build` makes the file first. The system's Chrome, as for the tests of the hub's page; Firefox and WebKit are
// Playwright's own builds (`pnpm exec playwright install firefox webkit`, done in CI) and run what those browsers do in
// their own way: the folder through an input. Without them installed: `pnpm web:e2e --project=chrome`.

import { defineConfig } from '@playwright/test';
import { normalPriority } from './e2e/priority';

normalPriority();

export default defineConfig({
  testDir: './e2e-web',
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  reporter: 'list',
  outputDir: 'test-results/web',
  use: { trace: 'retain-on-failure', screenshot: 'off', video: 'off' },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'firefox', use: { browserName: 'firefox' }, testMatch: /(readonly|engines)\.spec\.ts/ },
    { name: 'webkit', use: { browserName: 'webkit' }, testMatch: /(readonly|engines)\.spec\.ts/ },
  ],
});
