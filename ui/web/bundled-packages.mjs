// Which packages are in the page: a Vite plugin that writes `packages.json` beside the build. The single file is handed
// on by itself, and the licences of what is in it ask for their notice in every copy (web/pack.mjs writes them into its
// head). The list comes from the bundler, module by module, so it cannot miss a package or name one that is gone.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The folder of the package a module belongs to, or null for the app's own. */
export function packageDir(module) {
  const id = module.replace(/^\0/, '').replace(/\?.*$/, '').replaceAll('\\', '/');
  if (!id.includes('/node_modules/')) return null;
  for (let dir = dirname(id); dir.includes('/node_modules/'); dir = dirname(dir)) {
    const file = join(dir, 'package.json');
    if (existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).name) return dir;
  }
  throw new Error(`no package.json above ${id}`);
}

/** The name, the version, the licence and the text of the licence of a package. */
export function packageNotice(dir) {
  const { name, version, license } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const file = readdirSync(dir).find((f) => /^licen[cs]e(\.|$)/i.test(f));
  return { name, version, license: license ?? null, text: file ? readFileSync(join(dir, file), 'utf8').trim() : null };
}

export function bundledPackages() {
  return {
    name: 'bundled-packages',
    generateBundle(_, output) {
      const dirs = new Set();
      for (const chunk of Object.values(output)) {
        if (chunk.type !== 'chunk') continue;
        for (const [id, { renderedLength }] of Object.entries(chunk.modules)) {
          const dir = renderedLength > 0 ? packageDir(id) : null;
          if (dir !== null) dirs.add(dir);
        }
      }
      const list = [...dirs].map(packageNotice).sort((a, b) => a.name.localeCompare(b.name));
      this.emitFile({ type: 'asset', fileName: 'packages.json', source: `${JSON.stringify(list, null, 2)}\n` });
    },
  };
}
