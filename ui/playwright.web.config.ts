// Playwright setup of the tests of the web variant: the single file opened from disk, without a hub and without a server.
// `pnpm web:build` makes the file first. The system's Chrome, as for the tests of the hub's page.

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
  use: { channel: 'chrome', trace: 'retain-on-failure', screenshot: 'off', video: 'off' },
});
