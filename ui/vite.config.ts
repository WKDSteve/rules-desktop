// The Vite and Vitest setup of the page: Svelte plugin, the build into `dist` that the hub embeds, and the unit tests
// under `src/` and `e2e/`.

import { readdirSync, readFileSync } from 'node:fs';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';
import { entriesOf, NOT_IN_HELP } from './src/lib/docTitles';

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

// The page is served by the hub on a fixed origin. Nothing is inlined: no
// data: URL, no inline script (the CSP of the shell allows 'self' only).
export default defineConfig({
  plugins: [svelte()],
  base: './',
  define: { __DOC_INDEX__: JSON.stringify(docIndex) },
  build: {
    outDir: 'dist',
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    sourcemap: false,
  },
  test: {
    environment: 'node',
    // e2e/*.test.ts: the cleanup of the browser tests, checked without a hub (the browser tests are e2e/*.spec.ts).
    include: ['src/**/*.test.ts', 'e2e/**/*.test.ts'],
  },
});
