// The Vite and Vitest setup of the page: Svelte plugin, the build into `dist` that the hub embeds, the build of the web
// variant (`--mode web`), and the unit tests under `src/` and `e2e/` (those of `web/`: vitest.web.config.ts).

import { readdirSync, readFileSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';
import { buildInfo } from './src/lib/buildInfo';
import { entriesOf, NOT_IN_HELP } from './src/lib/docTitles';
import { bundledPackages } from './web/bundled-packages.mjs';

// The names of the project's documents for the Help menu, without their text (loaded when a document is opened).
const text = (path: string): [string, string] => [path, readFileSync(new URL(path, import.meta.url), 'utf8')];
const docIndex = entriesOf(
  Object.fromEntries([
    text('../README.md'),
    ...readdirSync(new URL('../docs', import.meta.url))
      .filter((name) => name.endsWith('.md') && !NOT_IN_HELP.includes(name))
      .map((name) => text(`../docs/${name}`)),
  ]),
).map(({ id, title }) => ({ id, title }));

// What this build is made of, for the window "Versions": the commit and the release come from the workflow that builds.
// The day of a build that names its commit is now; a build on a developer's machine has none.
const built = process.env['APP_COMMIT'] || process.env['WEB_VERSION'] ? { APP_DATE: new Date().toISOString() } : {};
const build = buildInfo({ ...built, ...process.env }, {
  engineLock: text('../engine.lock')[1],
  packageJson: text('./package.json')[1],
  pnpmLock: text('./pnpm-lock.yaml')[1],
});

const test = {
  environment: 'node' as const,
  // e2e/*.test.ts: the cleanup of the browser tests, checked without a hub (the browser tests are e2e/*.spec.ts).
  include: ['src/**/*.test.ts', 'e2e/**/*.test.ts'],
};

// The page is served by the hub on a fixed origin. Nothing is inlined: no
// data: URL, no inline script (the CSP of the shell allows 'self' only).
const hub = defineConfig({
  plugins: [svelte()],
  base: './',
  define: { __DOC_INDEX__: JSON.stringify(docIndex), __BUILD__: JSON.stringify(build) },
  build: {
    outDir: 'dist',
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
  test,
});

// `vite build --mode web`: the page of the web variant, one script and one style in `dist-web/`, which web/pack.mjs puts
// into the single rules.html. Nothing in it may fetch: no preload, no split chunk, an icon is a data: URL.
const web = defineConfig({
  plugins: [svelte(), bundledPackages()],
  base: './',
  define: {
    __DOC_INDEX__: JSON.stringify(docIndex),
    __BUILD__: JSON.stringify(build),
    __WEB_VERSION__: JSON.stringify(process.env['WEB_VERSION'] ?? 'dev'),
  },
  build: {
    outDir: 'dist-web',
    target: 'es2022',
    assetsInlineLimit: (file) => file.endsWith('.svg'),
    modulePreload: false,
    cssCodeSplit: false,
    sourcemap: false,
    chunkSizeWarningLimit: 800,
    rolldownOptions: { input: 'index.web.html', output: { codeSplitting: false } },
  },
});

export default ({ mode }: { mode: string }) => (mode === 'web' ? web : hub);
